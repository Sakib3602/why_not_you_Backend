import axios from "axios";
import crypto from "crypto";
import puppeteer, { Browser } from "puppeteer";
import cloudinary from "../config/cloudinary";
import { REPORT_RETENTION_MS } from "./consent";

/**
 * Renders the candidate's report page from the frontend exactly as it prints,
 * turns it into images and emails it in the HTML body via Brevo (no attachment).
 *
 * Email clients (Gmail, Outlook) drop Tailwind CSS and SVG charts, so the report
 * is sent as images to keep it identical to the site. The images are stored in
 * Cloudinary as "authenticated" assets (only reachable through signed URLs) and
 * deleted with the report after the one-year retention period.
 *
 * Env: BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME, FRONTEND_URL,
 *      CLOUDINARY_*; optional PUPPETEER_EXECUTABLE_PATH
 */

const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IMAGE_FOLDER = "report-emails";
const IMAGE_TAG = "report-email";
const RENDER_WIDTH = 800; // CSS px; close to an A4 print width
const SLICE_HEIGHT = 1100; // CSS px per image
const EMAIL_WIDTH = 600; // px the images are shown at in the email

let browserPromise: Promise<Browser> | null = null;

function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = puppeteer
      .launch({
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      })
      .then((b) => {
        b.on("disconnected", () => (browserPromise = null));
        return b;
      })
      .catch((err) => {
        browserPromise = null;
        throw err;
      });
  }
  return browserPromise;
}

const frontendBase = () => (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");

/** Opens the report page in print mode and returns it as vertical JPEG slices. */
export async function renderReportImages(reportPath: string): Promise<Buffer[]> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: RENDER_WIDTH, height: SLICE_HEIGHT, deviceScaleFactor: 2 });
    // Print styles: no navbar/footer/buttons, same look as "Download / Print PDF".
    await page.emulateMediaType("print");
    await page.goto(`${frontendBase()}${reportPath}`, { waitUntil: "networkidle0", timeout: 60_000 });
    await page
      .waitForFunction(() => !document.querySelector(".animate-spin"), { timeout: 30_000 })
      .catch(() => undefined);
    await page.evaluate(() => (document as any).fonts?.ready);
    await new Promise((r) => setTimeout(r, 800)); // let charts/animations settle

    const height = await page.evaluate(() =>
      Math.ceil(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight))
    );

    // Scroll one viewport at a time and capture what is visible. (Capturing
    // beyond the viewport makes Chrome resize it, which re-lays out the report.)
    const slices: Buffer[] = [];
    for (let y = 0; y < height; y += SLICE_HEIGHT) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await new Promise((r) => setTimeout(r, 150));
      // Clip is in document coordinates; the last scroll is clamped at the
      // bottom, and the clip keeps only the part not captured yet.
      const shot = await page.screenshot({
        type: "jpeg",
        quality: 85,
        captureBeyondViewport: false,
        clip: { x: 0, y, width: RENDER_WIDTH, height: Math.min(SLICE_HEIGHT, height - y) },
      });
      slices.push(Buffer.from(shot));
    }
    return slices;
  } finally {
    await page.close().catch(() => undefined);
  }
}

/** Uploads the slices as private Cloudinary assets and returns signed URLs. */
async function uploadSlices(slices: Buffer[]): Promise<string[]> {
  const batch = crypto.randomBytes(16).toString("hex"); // unguessable
  const urls: string[] = [];
  for (let i = 0; i < slices.length; i++) {
    const up = await cloudinary.uploader.upload(`data:image/jpeg;base64,${slices[i].toString("base64")}`, {
      folder: `${IMAGE_FOLDER}/${batch}`,
      public_id: String(i + 1).padStart(2, "0"),
      type: "authenticated",
      tags: [IMAGE_TAG],
      resource_type: "image",
    });
    urls.push(
      cloudinary.url(up.public_id, {
        type: "authenticated",
        sign_url: true,
        secure: true,
        version: up.version,
        format: "jpg",
      })
    );
  }
  return urls;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function buildEmailHtml(name: string | undefined, reportTitle: string, reportUrl: string, imageUrls: string[]) {
  const who = name ? escapeHtml(name) : "there";
  const title = escapeHtml(reportTitle);
  const sender = escapeHtml(process.env.BREVO_SENDER_NAME || "Why Not You");
  const images = imageUrls
    .map(
      (src, i) =>
        `<img src="${src}" width="${EMAIL_WIDTH}" alt="${i === 0 ? `${title} report` : ""}" style="display:block;width:100%;max-width:${EMAIL_WIDTH}px;height:auto;border:0;margin:0;" />`
    )
    .join("\n");

  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#FAF7F2;font-family:Arial,Helvetica,sans-serif;color:#2C3338;">
  <div style="max-width:${EMAIL_WIDTH}px;margin:0 auto;padding:24px 12px;">
    <div style="padding:0 4px 20px;">
      <p style="line-height:1.6;margin:0 0 10px;">Dear ${who},</p>
      <p style="line-height:1.6;margin:0 0 10px;">
        Thank you for completing the <strong>${title}</strong> assessment with Why Not You. Your full report is below.
      </p>
      <p style="line-height:1.6;margin:0 0 10px;">
        প্রিয় ${who}, মূল্যায়নটি সম্পন্ন করার জন্য ধন্যবাদ। আপনার পূর্ণাঙ্গ রিপোর্টটি নিচে দেওয়া হলো।
      </p>
      <p style="line-height:1.5;margin:0;font-size:12px;color:#596573;">
        Can't see the report? <a href="${reportUrl}" style="color:#2C3338;">View it online</a>.
        This report is confidential and is not a medical diagnosis.
      </p>
    </div>
    <div style="background:#ffffff;border:1px solid #EAEFF0;">
${images}
    </div>
    <p style="line-height:1.6;margin:20px 4px 0;font-size:13px;">Warm regards,<br/>${sender}</p>
  </div>
</body></html>`;
}

export interface ReportEmailInput {
  to?: string;
  name?: string;
  reportTitle: string;
  /** Frontend path of the report page, e.g. /tests/rrs-24/result/<id> */
  reportPath: string;
}

/** Renders the report and sends it through Brevo. Throws on failure. */
export async function sendReportEmail({ to, name, reportTitle, reportPath }: ReportEmailInput) {
  const email = (to || "").trim();
  if (!EMAIL_RX.test(email)) throw new Error("No valid recipient email");

  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  if (!apiKey || !senderEmail) throw new Error("Brevo is not configured (BREVO_API_KEY / BREVO_SENDER_EMAIL)");

  const slices = await renderReportImages(reportPath);
  const imageUrls = await uploadSlices(slices);

  await axios.post(
    "https://api.brevo.com/v3/smtp/email",
    {
      sender: { email: senderEmail, name: process.env.BREVO_SENDER_NAME || "Why Not You" },
      to: [{ email, ...(name ? { name } : {}) }],
      subject: `Your ${reportTitle} report – Why Not You`,
      htmlContent: buildEmailHtml(name, reportTitle, `${frontendBase()}${reportPath}`, imageUrls),
    },
    {
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      timeout: 30_000,
    }
  );
}

/**
 * Fire-and-forget wrapper for controllers: the HTTP response is never delayed
 * or failed because of email problems. Errors are only logged.
 */
export function queueReportEmail(input: ReportEmailInput) {
  if (!input.to || !EMAIL_RX.test(input.to.trim())) return;
  setImmediate(() => {
    sendReportEmail(input)
      .then(() => console.log(`[report-mail] sent ${input.reportPath} -> ${input.to}`))
      .catch((err) =>
        console.error(`[report-mail] failed ${input.reportPath}:`, err?.response?.data || err?.message || err)
      );
  });
}

/** Privacy Policy §19: delete emailed report images older than the retention period. */
export async function purgeExpiredReportImages() {
  const cutoff = Date.now() - REPORT_RETENTION_MS;
  const expired: string[] = [];
  let next_cursor: string | undefined;
  do {
    const res: any = await cloudinary.api.resources_by_tag(IMAGE_TAG, {
      type: "authenticated",
      resource_type: "image",
      max_results: 500,
      next_cursor,
    } as any);
    for (const r of res.resources || []) {
      if (new Date(r.created_at).getTime() <= cutoff) expired.push(r.public_id);
    }
    next_cursor = res.next_cursor;
  } while (next_cursor);

  for (let i = 0; i < expired.length; i += 100) {
    await cloudinary.api.delete_resources(expired.slice(i, i + 100), {
      type: "authenticated",
      resource_type: "image",
    } as any);
  }
  if (expired.length) console.log(`[retention] Deleted ${expired.length} expired emailed report images`);
}
