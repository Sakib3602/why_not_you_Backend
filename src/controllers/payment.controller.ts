import { Request, Response } from "express";
import Payment, { PaymentProductType } from "../models/payment.model";
import { initSession, queryByTranId } from "../utils/sslcommerz";
import {
  PRODUCT_TYPES,
  confirmWithGateway,
  findProduct,
  newAccessToken,
  newTranId,
} from "../utils/payments";
import { optionalUserId } from "../utils/consent";

const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RX = /^\+?[0-9][0-9\s-]{6,18}$/;

const backendUrl = () => (process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, "");
const frontendUrl = () => (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");

/** Sites a buyer may be sent back to. Anything else falls back to FRONTEND_URL (no open redirect). */
const allowedOrigins = () =>
  new Set(
    [frontendUrl(), "https://whynotyoupsy.com", "https://www.whynotyoupsy.com", "http://localhost:5173"].map((o) =>
      o.replace(/\/$/, "").toLowerCase()
    )
  );

function allowedOrigin(origin: unknown): string | undefined {
  if (typeof origin !== "string" || !origin) return undefined;
  const o = origin.replace(/\/$/, "").toLowerCase();
  return allowedOrigins().has(o) ? o : undefined;
}

/**
 * Where the browser lands after the gateway: the site the buyer started from
 * (saved at init), else FRONTEND_URL. The frontend reads ?tran_id and asks /status with its token.
 */
async function returnTo(tranId: string, outcome: "paid" | "failed" | "cancelled") {
  let base = frontendUrl();
  if (tranId) {
    const p = await Payment.findOne({ tranId }).select("returnOrigin").lean().catch(() => null);
    const saved = allowedOrigin((p as any)?.returnOrigin);
    if (saved) base = saved;
  }
  return `${base}/payment/complete?tran_id=${encodeURIComponent(tranId)}&outcome=${outcome}`;
}

/**
 * POST /api/payments/init
 * body: { productType, slug, customer: { name, email, phone } }
 * Returns { gatewayUrl, tranId, token } — the token stays in the buyer's browser.
 */
export const initPayment = async (req: Request, res: Response) => {
  try {
    const { productType, slug, customer } = req.body || {};
    if (!PRODUCT_TYPES.includes(productType) || typeof slug !== "string" || !slug) {
      return res.status(400).json({ success: false, message: "Invalid product" });
    }
    const name = String(customer?.name || "").trim();
    const email = String(customer?.email || "").trim();
    const phone = String(customer?.phone || "").trim();
    if (!name || !EMAIL_RX.test(email) || !PHONE_RX.test(phone)) {
      return res.status(400).json({ success: false, message: "Name, a valid email and a valid phone number are required for payment." });
    }

    const product = await findProduct(productType as PaymentProductType, slug);
    if (!product) return res.status(404).json({ success: false, message: "Assessment not found" });
    if (product.price <= 0) return res.status(400).json({ success: false, message: "This assessment is free; no payment is needed." });
    if (!product.ready) {
      return res.status(400).json({
        success: false,
        message: "এই মূল্যায়নে এখনো প্রশ্ন যোগ করা হয়নি, তাই পেমেন্ট চালু নেই। (This assessment has no questions yet, so payment is not open.)",
      });
    }

    const tranId = newTranId();
    const token = newAccessToken();
    const payment = await Payment.create({
      tranId,
      accessToken: token,
      productType: product.type,
      productSlug: product.slug,
      productName: product.name,
      amount: product.price,
      currency: "BDT",
      status: "initiated",
      customer: { name, email, phone },
      userId: optionalUserId(req),
      returnOrigin: allowedOrigin(req.headers.origin),
    });

    const api = `${backendUrl()}/api/payments`;
    const session = await initSession({
      tranId,
      amount: product.price,
      productName: product.name,
      productCategory: product.category,
      customer: { name, email, phone },
      successUrl: `${api}/success`,
      failUrl: `${api}/fail`,
      cancelUrl: `${api}/cancel`,
      ipnUrl: `${api}/ipn`,
      valueA: tranId,
      valueB: product.type,
      valueC: product.slug,
    });

    if (!session.ok || !session.gatewayUrl) {
      payment.status = "failed";
      payment.failReason = session.reason;
      await payment.save();
      return res.status(502).json({ success: false, message: session.reason || "Could not start the payment. Please try again." });
    }

    payment.sessionKey = session.sessionKey;
    await payment.save();
    return res.json({ success: true, gatewayUrl: session.gatewayUrl, tranId, token, amount: product.price });
  } catch (err) {
    console.error("Payment init error:", err);
    return res.status(500).json({ success: false, message: "Could not start the payment. Please try again." });
  }
};

/** SSLCOMMERZ posts the browser here (form data) after a successful payment. */
export const paymentSuccess = async (req: Request, res: Response) => {
  const body = req.body || {};
  const tranId = String(body.tran_id || body.value_a || "");
  try {
    if (!body.val_id) return res.redirect(303, await returnTo(tranId, "failed"));
    const { ok } = await confirmWithGateway(String(body.val_id), tranId);
    return res.redirect(303, await returnTo(tranId, ok ? "paid" : "failed"));
  } catch (err) {
    console.error("Payment success callback error:", err);
    return res.redirect(303, await returnTo(tranId, "failed"));
  }
};

async function closeUnpaid(tranId: string, status: "failed" | "cancelled", reason?: string) {
  if (!tranId) return;
  await Payment.updateOne({ tranId, status: "initiated" }, { $set: { status, failReason: reason } });
}

export const paymentFail = async (req: Request, res: Response) => {
  const tranId = String(req.body?.tran_id || req.body?.value_a || "");
  await closeUnpaid(tranId, "failed", req.body?.error || req.body?.status).catch(() => {});
  return res.redirect(303, await returnTo(tranId, "failed"));
};

export const paymentCancel = async (req: Request, res: Response) => {
  const tranId = String(req.body?.tran_id || req.body?.value_a || "");
  await closeUnpaid(tranId, "cancelled").catch(() => {});
  return res.redirect(303, await returnTo(tranId, "cancelled"));
};

/** IPN: server-to-server notice. Never trusted on its own; always re-validated with the gateway. */
export const paymentIpn = async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const tranId = String(body.tran_id || "");
    if (body.status === "VALID" && body.val_id) {
      await confirmWithGateway(String(body.val_id), tranId);
    } else if (body.status === "FAILED") {
      await closeUnpaid(tranId, "failed", "IPN: FAILED");
    } else if (body.status === "CANCELLED") {
      await closeUnpaid(tranId, "cancelled");
    }
  } catch (err) {
    console.error("Payment IPN error:", err);
  }
  return res.status(200).json({ received: true });
};

/**
 * GET /api/payments/:tranId/status?token=
 * The buyer's browser checks its payment after returning from the gateway.
 * If the callback was missed, the gateway is queried directly.
 */
export const paymentStatus = async (req: Request, res: Response) => {
  try {
    const tranId = String(req.params.tranId || "");
    const token = String(req.query.token || "");
    const p = await Payment.findOne({ tranId }).select("+accessToken");
    if (!p || !token || p.accessToken !== token) {
      return res.status(404).json({ success: false, message: "Payment not found" });
    }

    if (p.status === "initiated") {
      const elements = await queryByTranId(tranId);
      const valid = elements?.find((e) => e?.status === "VALID" || e?.status === "VALIDATED");
      if (valid?.val_id) await confirmWithGateway(String(valid.val_id), tranId);
    }

    const fresh = await Payment.findOne({ tranId });
    return res.json({
      success: true,
      payment: {
        tranId,
        status: fresh!.status,
        used: !!fresh!.usedAt,
        productType: fresh!.productType,
        productSlug: fresh!.productSlug,
        productName: fresh!.productName,
        amount: fresh!.amount,
        paidAt: fresh!.paidAt,
        responseId: fresh!.responseId,
      },
    });
  } catch (err) {
    console.error("Payment status error:", err);
    return res.status(500).json({ success: false, message: "Could not check the payment" });
  }
};
