import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";

import cloudinary from "../config/cloudinary";
import { ASSESSMENT_EDITOR } from "../middleware/auth.middleware";
import ComingSoonAssessment, {
  ALL_QUESTIONS_ID,
  ALL_QUESTIONS_NAME,
  DEFAULT_LABELS,
  type Bilingual,
  type CustomCategory,
  type CustomQuestion,
  type IComingSoonAssessment,
  type LevelColour,
  type ResultBand,
} from "../models/ComingSoonAssessment.model";
import CustomResponse from "../models/CustomResponse.model";
import {
  normalizeAssessment,
  rangeCheck,
  scoreCustomAssessment,
  type NormalizedScale,
} from "../utils/scoring/customScoring";
import { consumePayment, findUsablePayment, proofFrom } from "../utils/payments";
import { optionalUserId, recordConsent, reportExpiryFrom } from "../utils/consent";
import { queueReportEmail, sendReportEmail } from "../utils/reportMailer";

/**
 * Admin-built ("custom") Likert scales, served under /api/coming-soon.
 * The route keeps its old name; these used to be "Coming Soon" cards.
 *
 * The admin panel saves one page at a time:
 *   1 Details            PATCH /admin/:slug            (multipart, with the tab image)
 *   2 Subscales & qs     PUT   /admin/:slug/questions
 *   3 Scoring            PUT   /admin/:slug/scoring
 *   4 Results            PUT   /admin/:slug/results    (refused unless the range check passes)
 *   5 Save & publish     PATCH /admin/:slug/status, POST /admin/:slug/duplicate, test run (?test=1)
 */

type UploadedFile = Express.Multer.File & { path: string; filename: string };

const newId = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function destroyImage(publicId?: string) {
  if (publicId) await cloudinary.uploader.destroy(publicId).catch(() => {});
}

const str = (v: unknown, max = 5000) => String(v ?? "").trim().slice(0, max);
/** Like str() but keeps line breaks and paragraphs exactly as typed (only trims the ends). */
const text = (v: unknown, max = 20000) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);

function bi(raw: any, max = 5000): Bilingual {
  const bn = text(raw?.bn, max);
  const en = text(raw?.en, max);
  return en ? { bn, en } : { bn };
}

const hasText = (b?: Bilingual) => !!(b?.bn || b?.en);

function parseJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

const truthy = (v: unknown) => v === true || v === "true" || v === "1" || v === 1;

const isPublished = (doc: { status?: string }) => doc.status === "published";
const statusOf = (doc: { status?: string }) =>
  doc.status === "published" ? "published" : doc.status === "inactive" ? "inactive" : "draft";
const reportPathFor = (slug: string, id: unknown) => `/assessment/${slug}/result/${id}`;

/** True when the request carries an admin's (or the assessment-only) login cookie (test runs). Never throws. */
function requestIsAdmin(req: Request): boolean {
  try {
    const token = req.cookies?.token;
    if (!token) return false;
    const d = jwt.verify(token, process.env.JWT_SECRET as string) as { role?: string };
    return d.role === "ADMIN" || d.role === ASSESSMENT_EDITOR;
  } catch {
    return false;
  }
}

/** ?test=1 from a signed-in admin: works on drafts, free, kept apart from real answers. */
const isTestRun = (req: Request) => truthy(req.query?.test) && requestIsAdmin(req);

const questionCount = (doc: { categories?: CustomCategory[] }) =>
  (doc.categories || []).reduce((n, c) => n + (c.questions?.length || 0), 0);

/* ------------------------------------------------------------------
   What blocks publishing
   ------------------------------------------------------------------ */

function contentProblems(doc: IComingSoonAssessment | any, s: NormalizedScale = normalizeAssessment(doc)): string[] {
  const out: string[] = [];
  if (!hasText(doc.name)) out.push("Add the scale name (page 1).");
  if (s.categories.length === 0 || questionCount(s) === 0) out.push("Add questions (page 2).");
  s.categories.forEach((c, i) => {
    if (s.hasSubscales && !c.questions.length) out.push(`Subscale ${i + 1} (${c.name?.en || c.name?.bn || "unnamed"}) has no questions.`);
  });
  if (s.scaleLabels.some((l) => !hasText(l))) out.push("Fill in every answer button label (page 1).");
  if (!rangeCheck(s, doc.name).ok) out.push("Results: the range check has not passed (page 4).");
  return out;
}

function publishProblems(doc: IComingSoonAssessment): string[] {
  const out = contentProblems(doc);
  if (!doc.testRunAt) out.push("Do one test run (page 5).");
  return out;
}

/**
 * After an edit: a published scale that no longer works goes back to draft so a
 * respondent never gets an empty report. Later saves raise the version.
 */
function afterEdit(row: IComingSoonAssessment): string | undefined {
  if (row.publishedAt) row.version = (row.version || 1) + 1;
  if (isPublished(row)) {
    const problems = contentProblems(row);
    if (problems.length) {
      row.status = "draft";
      return `Moved back to draft: ${problems.join(" ")}`;
    }
  }
  return undefined;
}

const adminView = (row: IComingSoonAssessment, notice?: string) => {
  const o: any = row.toObject();
  const s = normalizeAssessment(o);
  return {
    ...o,
    ...s,
    status: statusOf(o),
    shortDescription: o.shortDescription || { bn: "" },
    description: o.description || { bn: "" },
    instructions: o.instructions || { bn: "" },
    consentRequired: o.consentRequired !== false,
    timeMinutes: Number(o.timeMinutes) || 0,
    version: o.version || 1,
    questionCount: questionCount(s),
    rangeCheck: rangeCheck(s, o.name),
    problems: publishProblems(row),
    ...(notice ? { notice } : {}),
  };
};

/* ------------------------------------------------------------------
   Page 1 · Details (multipart form)
   ------------------------------------------------------------------ */

function cleanScaleLabels(raw: unknown, points: number): { value?: Bilingual[]; error?: string } {
  const list = parseJson(raw);
  if (!Array.isArray(list) || list.length !== points) {
    return { error: `ঠিক ${points}টি বোতামের নাম দিন। (Exactly ${points} answer labels are needed.)` };
  }
  const value = list.map((l) => bi(l, 200));
  if (value.some((l) => !hasText(l))) {
    return { error: "প্রতিটি বোতামের নাম লিখুন। (Every answer button needs a label.)" };
  }
  return { value };
}

const META_BI: [string, keyof IComingSoonAssessment, number][] = [
  ["desc", "description", 20000],
  ["short", "shortDescription", 600],
  ["instr", "instructions", 20000],
];

function applyMeta(row: IComingSoonAssessment, body: any): string | undefined {
  const { nameBn, nameEn, price, timeMinutes, consentRequired, scalePoints } = body;

  if (nameBn !== undefined || nameEn !== undefined) {
    const name = bi({ bn: nameBn, en: nameEn }, 300);
    if (!hasText(name)) return "নাম খালি রাখা যাবে না। (Scale name is required.)";
    row.name = name;
    row.markModified("name");
  }
  for (const [prefix, field, max] of META_BI) {
    if (body[`${prefix}Bn`] !== undefined || body[`${prefix}En`] !== undefined) {
      (row as any)[field] = bi({ bn: body[`${prefix}Bn`], en: body[`${prefix}En`] }, max);
      row.markModified(field as string);
    }
  }
  if (price !== undefined) {
    const p = Number(price);
    if (!Number.isFinite(p) || p < 0) return "দাম ০ বা তার বেশি হতে হবে। (Price must be 0 or more.)";
    row.price = Math.round(p);
  }
  if (timeMinutes !== undefined) {
    const t = Number(timeMinutes);
    if (!Number.isFinite(t) || t < 0 || t > 600) return "সময় ০–৬০০ মিনিটের মধ্যে দিন। (Time needed must be 0–600 minutes.)";
    row.timeMinutes = Math.round(t);
  }
  if (consentRequired !== undefined) row.consentRequired = truthy(consentRequired);
  if (["authorName", "authorTitleBn", "authorTitleEn", "authorBioBn", "authorBioEn"].some((k) => body[k] !== undefined)) {
    row.author = {
      name: str(body.authorName, 200),
      title: bi({ bn: body.authorTitleBn, en: body.authorTitleEn }, 300),
      bio: bi({ bn: body.authorBioBn, en: body.authorBioEn }, 3000),
    };
    row.markModified("author");
  }

  let points = normalizeAssessment(row).scalePoints;
  if (scalePoints !== undefined) {
    const p = Number(scalePoints);
    if (p !== 4 && p !== 5) return "বোতাম হবে ৫ অথবা ৪টি। (Answer buttons must be 5 or 4.)";
    points = p;
    row.scalePoints = p;
  }
  if (body.scaleLabels !== undefined) {
    const labels = cleanScaleLabels(body.scaleLabels, points);
    if (labels.error) return labels.error;
    row.scaleLabels = labels.value!;
    row.markModified("scaleLabels");
  } else if (scalePoints !== undefined && (row.scaleLabels || []).length !== points) {
    row.scaleLabels = DEFAULT_LABELS[points as 4 | 5];
    row.markModified("scaleLabels");
  }
  return undefined;
}

/* ------------------------------------------------------------------
   Page 2 · Subscales & questions
   ------------------------------------------------------------------ */

function cleanQuestions(
  raw: unknown,
  hasSubscales: boolean,
  existing: NormalizedScale
): { value?: CustomCategory[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: "Add at least one box of questions." };
  const old = new Map(existing.categories.map((c) => [c.id, c]));

  const cats: CustomCategory[] = [];
  const seen = new Map<number, string>();
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    const id = hasSubscales ? str(c?.id, 40) || newId("C") : ALL_QUESTIONS_ID;
    const name = hasSubscales ? bi(c?.name, 300) : ALL_QUESTIONS_NAME;
    const where = hasSubscales ? `Subscale ${i + 1}${hasText(name) ? ` (${name.en || name.bn})` : ""}` : "All questions";
    if (hasSubscales && !hasText(name)) return { error: `${where}: a name is required.` };

    const qs = Array.isArray(c?.questions) ? c.questions : [];
    if (!qs.length) return { error: `${where}: add at least 1 question.` };

    const questions: CustomQuestion[] = [];
    for (let j = 0; j < qs.length; j++) {
      const q = qs[j];
      const text_bn = text(q?.text_bn, 2000);
      const text_en = text(q?.text_en, 2000);
      const number = Number(q?.number);
      if (!Number.isInteger(number) || number < 1) return { error: `${where}: every question needs a number of 1 or more.` };
      if (!text_bn && !text_en) return { error: `${where}, question ${number}: the question text is empty.` };
      if (seen.has(number)) return { error: `Two questions have number ${number} (${seen.get(number)} and ${where}). Give each question its own number.` };
      seen.set(number, where);
      questions.push({ id: str(q?.id, 40) || newId("Q"), number, text_bn, ...(text_en ? { text_en } : {}), reverse: !!q?.reverse });
    }

    const prev = old.get(id);
    cats.push({
      id,
      name,
      description: hasSubscales ? bi(c?.description, 3000) : { bn: "" },
      questions,
      // Levels and the total-score tick belong to pages 3 and 4; kept as they were.
      bands: prev?.bands || [],
      includeInTotal: prev ? prev.includeInTotal !== false : true,
    });
  }
  if (!hasSubscales && cats.length !== 1) return { error: "A scale without subscales has one box, All questions." };
  return { value: cats };
}

/* ------------------------------------------------------------------
   Page 4 · Results (levels)
   ------------------------------------------------------------------ */

const COLOURS: LevelColour[] = ["green", "yellow", "red"];

function cleanBands(raw: unknown, where: string): { value?: ResultBand[]; error?: string } {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw)) return { error: `${where}: levels must be a list.` };
  const value: ResultBand[] = [];
  for (const b of raw) {
    const min = Number(b?.min);
    const max = Number(b?.max);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { error: `${where}: every level needs a From and a To number.` };
    value.push({
      id: str(b?.id, 40) || newId("B"),
      min,
      max,
      label: bi(b?.label, 200),
      description: bi(b?.description),
      suggestions: bi(b?.suggestions),
      colour: COLOURS.includes(b?.colour) ? b.colour : undefined,
    });
  }
  value.sort((a, b) => a.min - b.min);
  return { value };
}

/* ==================================================================
   PUBLIC
   ================================================================== */

export const listPublished = async (_req: Request, res: Response) => {
  try {
    const rows = await ComingSoonAssessment.find({ status: "published" }).sort({ createdAt: 1 }).lean();
    const items = rows
      .filter((r) => questionCount(r as any) > 0)
      .map((r: any) => ({
        _id: r._id,
        slug: r.slug,
        name: r.name,
        shortDescription: r.shortDescription,
        description: r.description,
        coverImage: r.coverImage,
        price: Number(r.price) || 0,
        timeMinutes: Number(r.timeMinutes) || 0,
        questionCount: questionCount(r),
        categoryCount: r.hasSubscales === false ? 0 : (r.categories || []).length,
      }));
    res.json({ items });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "Server error" });
  }
};

/** Published scale, or (test run by an admin) any scale that is not deleted. */
async function findForRespondent(req: Request) {
  const test = isTestRun(req);
  const filter: any = { slug: String(req.params.slug) };
  if (!test) filter.status = "published";
  return { doc: await ComingSoonAssessment.findOne(filter), test };
}

export const getDetailsPublic = async (req: Request, res: Response) => {
  try {
    const { doc, test } = await findForRespondent(req);
    if (!doc) return res.status(404).json({ message: "পাওয়া যায়নি। (Not found.)" });
    const r: any = doc.toObject();
    const s = normalizeAssessment(r);
    res.json({
      slug: r.slug,
      name: r.name,
      shortDescription: r.shortDescription,
      description: r.description,
      instructions: r.instructions,
      consentRequired: r.consentRequired !== false,
      timeMinutes: Number(r.timeMinutes) || 0,
      coverImage: r.coverImage,
      price: test ? 0 : Number(r.price) || 0,
      author: r.author,
      scalePoints: s.scalePoints,
      hasSubscales: s.hasSubscales,
      questionCount: questionCount(s),
      isTest: test,
      categories: s.hasSubscales
        ? s.categories.map((c) => ({ id: c.id, name: c.name, description: c.description, questionCount: c.questions.length }))
        : [],
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "Server error" });
  }
};

export const getForTaking = async (req: Request, res: Response) => {
  try {
    const { doc, test } = await findForRespondent(req);
    if (!doc) return res.status(404).json({ message: "পাওয়া যায়নি। (Not found.)" });
    const slug = doc.slug;

    // Paid scale: the questions are sent only with a paid, unused payment.
    if (!test && (Number(doc.price) || 0) > 0 && !(await findUsablePayment("custom", slug, proofFrom(req)))) {
      return res.status(402).json({ message: "পরীক্ষা শুরুর আগে পেমেন্ট সম্পন্ন করুন। (Payment required.)", paymentRequired: true });
    }

    const s = normalizeAssessment(doc.toObject());
    // One list sorted by question number, whatever subscale a question is in.
    const questions = s.categories
      .flatMap((c) =>
        c.questions.map((q) => ({
          id: q.id,
          number: q.number,
          text_bn: q.text_bn,
          text_en: q.text_en,
          category: s.hasSubscales ? c.name : undefined,
        }))
      )
      .sort((a, b) => a.number - b.number);

    res.json({
      slug,
      name: doc.name,
      coverImage: doc.coverImage,
      price: test ? 0 : Number(doc.price) || 0,
      isTest: test,
      scalePoints: s.scalePoints,
      scaleLabels: s.scaleLabels,
      questions,
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "Server error" });
  }
};

const INFO_KEYS = ["name", "email", "phone", "age", "gender", "studyStatus", "institution", "referral", "referralOrganisation"];

const reportNoFor = (id: Types.ObjectId, at: Date, test: boolean) => {
  const ymd = at.toISOString().slice(0, 10).replace(/-/g, "");
  return `WNY-${test ? "T" : ""}${ymd}-${id.toString().slice(-6).toUpperCase()}`;
};

export const submitResponse = async (req: Request, res: Response) => {
  try {
    const { answers, participantInfo, consentAck, consentVersion, lang, scaleConsent } = req.body || {};

    // Terms §7: consent is required before every assessment.
    if (!consentAck) {
      return res.status(400).json({ message: "পরীক্ষা জমা দেওয়ার আগে সম্মতি প্রয়োজন। (Consent is required before submission.)" });
    }

    const { doc, test } = await findForRespondent(req);
    if (!doc) return res.status(404).json({ message: "পাওয়া যায়নি। (Not found.)" });
    const slug = doc.slug;

    if (doc.consentRequired !== false && !scaleConsent) {
      return res.status(400).json({ message: "নির্দেশনা ও সম্মতিতে টিক দিন। (Please agree to the instructions and consent.)" });
    }

    const info: Record<string, string> = {};
    for (const k of INFO_KEYS) {
      const v = str(participantInfo?.[k], k === "email" ? 320 : 300);
      if (v) info[k] = v;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email || "")) {
      return res.status(400).json({ message: "সঠিক ইমেইল দিন। (A valid email is required.)" });
    }
    if (!info.name || !info.age || !info.gender) {
      return res.status(400).json({ message: "নাম, বয়স ও লিঙ্গ আবশ্যক। (Name, age range and gender are required.)" });
    }

    const scored = scoreCustomAssessment(doc.toObject(), answers || {});
    if (scored.error) return res.status(400).json({ message: scored.error });

    const isPaid = !test && (Number(doc.price) || 0) > 0;
    const payment = isPaid ? await findUsablePayment("custom", slug, proofFrom(req)) : null;
    if (isPaid && !payment) {
      return res.status(402).json({ message: "পরীক্ষা জমার আগে পেমেন্ট প্রয়োজন। (Payment required.)", paymentRequired: true });
    }

    const now = new Date();
    const _id = new Types.ObjectId();
    const response = await CustomResponse.create({
      _id,
      assessmentSlug: slug,
      assessmentName: doc.name,
      assessmentVersion: doc.version || 1,
      introduction: doc.description,
      reportNo: reportNoFor(_id, now, test),
      isTest: test,
      coverImage: doc.coverImage,
      author: doc.author,
      lang: lang === "en" ? "en" : "bn",
      answers: {},
      answersDeletedAt: now,
      participantInfo: info,
      computedResult: scored.result,
      paymentStatus: isPaid ? "paid" : "free",
      paymentTranId: payment?.tranId,
      consentAck: true,
      consentVersion: str(consentVersion, 50) || undefined,
      submittedAt: now,
      reportExpiresAt: reportExpiryFrom(now),
    });

    if (payment) await consumePayment(payment, response._id);

    if (test) {
      await ComingSoonAssessment.updateOne({ _id: doc._id }, { $set: { testRunAt: now } });
    } else {
      await recordConsent({
        serviceType: "custom",
        serviceId: slug,
        responseId: response._id,
        userId: optionalUserId(req),
        subjectName: info.name,
        subjectEmail: info.email,
        consentVersion,
      });
      queueReportEmail({
        to: info.email,
        name: info.name,
        reportTitle: doc.name?.en || doc.name?.bn || slug,
        reportPath: reportPathFor(slug, response._id),
      });
    }

    res.status(201).json({ responseId: response._id });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "জমা দেওয়া যায়নি। (Could not submit.)" });
  }
};

export const getResult = async (req: Request, res: Response) => {
  try {
    const r: any = await CustomResponse.findById(req.params.responseId).lean().catch(() => null);
    if (!r) return res.status(404).json({ message: "রিপোর্ট পাওয়া যায়নি। (Report not found.)" });
    if (r.reportDeletedAt) {
      return res.status(410).json({
        message: "এক বছরের সংরক্ষণকাল শেষ হওয়ায় এই প্রতিবেদনটি স্থায়ীভাবে মুছে ফেলা হয়েছে। (This report was deleted after its one-year retention period.)",
        reportDeleted: true,
      });
    }
    res.json({
      responseId: r._id,
      slug: r.assessmentSlug,
      name: r.assessmentName,
      introduction: r.introduction,
      reportNo: r.reportNo,
      isTest: !!r.isTest,
      coverImage: r.coverImage,
      author: r.author,
      lang: r.lang,
      participant: { name: r.participantInfo?.name, age: r.participantInfo?.age, gender: r.participantInfo?.gender },
      submittedAt: r.submittedAt || r.createdAt,
      result: r.computedResult,
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "Server error" });
  }
};

/* ==================================================================
   ADMIN
   ================================================================== */

export const listAdmin = async (_req: Request, res: Response) => {
  try {
    const rows = await ComingSoonAssessment.find().sort({ createdAt: -1 }).lean();
    const counts = await CustomResponse.aggregate([
      { $match: { isTest: { $ne: true } } },
      { $group: { _id: "$assessmentSlug", n: { $sum: 1 } } },
    ]);
    const bySlug = new Map(counts.map((c: any) => [c._id, c.n]));
    res.json(
      rows.map((r: any) => ({
        _id: r._id,
        slug: r.slug,
        name: r.name,
        coverImage: r.coverImage,
        price: Number(r.price) || 0,
        status: statusOf(r),
        version: r.version || 1,
        scalePoints: normalizeAssessment(r).scalePoints,
        questionCount: questionCount(r),
        responseCount: bySlug.get(r.slug) || 0,
        createdAt: r.createdAt,
      }))
    );
  } catch (err: any) {
    res.status(500).json({ message: err.message || "তালিকা লোড করা যায়নি।" });
  }
};

export const getAdmin = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    res.json(adminView(row));
  } catch (err: any) {
    res.status(500).json({ message: err.message || "লোড করা যায়নি।" });
  }
};

const validSlug = (slug: string) => /^[a-z0-9][a-z0-9-]*$/.test(slug) && slug !== "admin" && slug !== "result";

// multipart/form-data: slug + any Details field, cover?
export const createAssessment = async (req: Request, res: Response) => {
  const file = req.file as UploadedFile | undefined;
  try {
    const slug = str(req.body.slug, 100).toLowerCase();
    if (!validSlug(slug)) {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: "Slug: শুধু ইংরেজি ছোট হাতের অক্ষর, সংখ্যা ও - ব্যবহার করুন। (Use a-z, 0-9 and -.)" });
    }
    if (await ComingSoonAssessment.findOne({ slug })) {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: "এই slug আগে থেকেই ব্যবহৃত হয়েছে। (This slug is already used.)" });
    }

    const row = new ComingSoonAssessment({
      slug,
      name: { bn: "" },
      status: "draft",
      coverImage: file?.path || "",
      coverImagePublicId: file?.filename,
      scalePoints: 5,
      scaleLabels: DEFAULT_LABELS[5],
      hasSubscales: true,
      categories: [],
      scoring: { subscaleMethod: "sum", showTotal: true, totalMethod: "sum", display: "raw" },
      totalBands: [],
      version: 1,
    });
    const err = applyMeta(row, { nameBn: "", ...req.body });
    if (err) {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: err });
    }
    await row.save();
    res.status(201).json(adminView(row));
  } catch (err: any) {
    await destroyImage(file?.filename);
    res.status(500).json({ message: err.message || "তৈরি করা যায়নি।" });
  }
};

// Page 1 · multipart/form-data: any Details field, cover (file)?, removeCover?
export const updateMeta = async (req: Request, res: Response) => {
  const file = req.file as UploadedFile | undefined;
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) {
      await destroyImage(file?.filename);
      return res.status(404).json({ message: "পাওয়া যায়নি।" });
    }
    // Freeze the old shape first, so a pre-panel row keeps its 4 buttons.
    if (row.scalePoints === undefined) row.scalePoints = normalizeAssessment(row.toObject()).scalePoints;

    const err = applyMeta(row, req.body);
    if (err) {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: err });
    }

    if (file) {
      await destroyImage(row.coverImagePublicId);
      row.coverImage = file.path;
      row.coverImagePublicId = file.filename;
    } else if (truthy(req.body.removeCover)) {
      await destroyImage(row.coverImagePublicId);
      row.coverImage = "";
      row.coverImagePublicId = undefined;
    }

    const notice = afterEdit(row);
    await row.save();
    res.json(adminView(row, notice));
  } catch (err: any) {
    await destroyImage(file?.filename);
    res.status(500).json({ message: err.message || "আপডেট করা যায়নি।" });
  }
};

/** Writes the normalized shape back, so old rows become full 5-page rows on their first save. */
function writeShape(row: IComingSoonAssessment, s: NormalizedScale) {
  row.scalePoints = s.scalePoints;
  row.scaleLabels = s.scaleLabels;
  row.hasSubscales = s.hasSubscales;
  row.categories = s.categories;
  row.scoring = s.scoring;
  row.totalBands = s.totalBands;
  for (const f of ["scaleLabels", "categories", "scoring", "totalBands"]) row.markModified(f);
}

// Page 2 · JSON: { hasSubscales, categories: [{ id?, name, description, questions: [{ id?, number, text_bn, text_en, reverse }] }] }
export const updateQuestions = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    const s = normalizeAssessment(row.toObject());

    const hasSubscales = req.body?.hasSubscales !== false;
    const cats = cleanQuestions(req.body?.categories, hasSubscales, s);
    if (cats.error) return res.status(400).json({ message: cats.error });

    s.hasSubscales = hasSubscales;
    s.categories = cats.value!;
    if (!hasSubscales) s.scoring.showTotal = true;
    writeShape(row, s);

    const notice = afterEdit(row);
    await row.save();
    res.json(adminView(row, notice));
  } catch (err: any) {
    res.status(500).json({ message: err.message || "সেভ করা যায়নি।" });
  }
};

// Page 3 · JSON: { subscaleMethod, showTotal, totalMethod, display, includeInTotal: { [subscaleId]: boolean } }
export const updateScoring = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    const s = normalizeAssessment(row.toObject());
    const b = req.body || {};

    const method = (v: unknown) => (v === "average" ? "average" : "sum") as "sum" | "average";
    s.scoring = {
      subscaleMethod: method(b.subscaleMethod),
      showTotal: s.hasSubscales ? b.showTotal !== false : true,
      totalMethod: method(b.totalMethod),
      display: b.display === "percentage" ? "percentage" : "raw",
    };
    const include = b.includeInTotal && typeof b.includeInTotal === "object" ? b.includeInTotal : {};
    s.categories = s.categories.map((c) => ({ ...c, includeInTotal: include[c.id] === undefined ? c.includeInTotal !== false : !!include[c.id] }));
    if (s.hasSubscales && s.scoring.showTotal && !s.categories.some((c) => c.includeInTotal)) {
      return res.status(400).json({ message: "Tick at least one subscale for the total score, or set Show a total score to No." });
    }
    writeShape(row, s);

    const notice = afterEdit(row);
    await row.save();
    res.json(adminView(row, notice));
  } catch (err: any) {
    res.status(500).json({ message: err.message || "সেভ করা যায়নি।" });
  }
};

// Page 4 · JSON: { totalBands: [...], subscaleBands: { [subscaleId]: [...] } } — refused unless the range check passes
export const updateResults = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    const s = normalizeAssessment(row.toObject());

    const total = cleanBands(req.body?.totalBands, "Total score");
    if (total.error) return res.status(400).json({ message: total.error });
    const sub = req.body?.subscaleBands && typeof req.body.subscaleBands === "object" ? req.body.subscaleBands : {};
    const cats = [];
    for (const c of s.categories) {
      const bands = cleanBands(sub[c.id] ?? c.bands, c.name?.en || c.name?.bn || "Subscale");
      if (bands.error) return res.status(400).json({ message: bands.error });
      cats.push({ ...c, bands: bands.value! });
    }
    s.totalBands = total.value!;
    s.categories = cats;

    const check = rangeCheck(s, row.name);
    if (!check.ok) {
      return res.status(400).json({ message: "Range check failed: nothing was saved. Fix the cards marked in red.", rangeCheck: check });
    }
    writeShape(row, s);

    const notice = afterEdit(row);
    await row.save();
    res.json(adminView(row, notice));
  } catch (err: any) {
    res.status(500).json({ message: err.message || "সেভ করা যায়নি।" });
  }
};

// Page 5 · { status: "draft" | "published" | "inactive" }
export const setStatus = async (req: Request, res: Response) => {
  try {
    const { status } = req.body || {};
    if (!["draft", "published", "inactive"].includes(status)) {
      return res.status(400).json({ message: "status হবে draft, published অথবা inactive।" });
    }
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    if (status === "published") {
      const problems = publishProblems(row);
      if (problems.length) return res.status(400).json({ message: `Cannot publish yet: ${problems.join(" ")}` });
      if (!row.publishedAt) row.publishedAt = new Date();
      writeShape(row, normalizeAssessment(row.toObject()));
    }
    row.status = status;
    await row.save();
    res.json(adminView(row));
  } catch (err: any) {
    res.status(500).json({ message: err.message || "স্ট্যাটাস বদলানো যায়নি।" });
  }
};

// Page 5 · { slug } — copies the whole scale as a new draft
export const duplicateAssessment = async (req: Request, res: Response) => {
  try {
    const src = await ComingSoonAssessment.findOne({ slug: req.params.slug }).lean();
    if (!src) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    const slug = str(req.body?.slug, 100).toLowerCase();
    if (!validSlug(slug)) return res.status(400).json({ message: "Slug: use a-z, 0-9 and -." });
    if (await ComingSoonAssessment.findOne({ slug })) return res.status(400).json({ message: "This slug is already used." });

    // The copy gets its own image, so deleting one scale never removes the other's picture.
    let coverImage = src.coverImage || "";
    let coverImagePublicId: string | undefined;
    if (coverImage) {
      try {
        const up = await cloudinary.uploader.upload(coverImage, { folder: "why-not-you/coming-soon" });
        coverImage = up.secure_url;
        coverImagePublicId = up.public_id;
      } catch {
        /* keep the shared URL; it is never destroyed through the copy (no public id) */
      }
    }

    const s = normalizeAssessment(src);
    const { _id, createdAt, updatedAt, __v, publishedAt, testRunAt, ...rest } = src as any;
    const copy = new ComingSoonAssessment({
      ...rest,
      ...s,
      slug,
      name: { bn: src.name?.bn ? `${src.name.bn} (কপি)` : "", ...(src.name?.en ? { en: `${src.name.en} (copy)` } : {}) },
      coverImage,
      coverImagePublicId,
      status: "draft",
      version: 1,
    });
    await copy.save();
    res.status(201).json(adminView(copy));
  } catch (err: any) {
    res.status(500).json({ message: err.message || "কপি করা যায়নি।" });
  }
};

export const deleteAssessment = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    // Submitted reports are snapshots and stay viewable for their retention period.
    await destroyImage(row.coverImagePublicId);
    await row.deleteOne();
    res.json({ message: "ডিলিট হয়েছে।" });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "ডিলিট করা যায়নি।" });
  }
};

/* ---------------- Submissions ---------------- */

export const listResponsesAdmin = async (req: Request, res: Response) => {
  try {
    const filter: any = { assessmentSlug: req.params.slug };
    if (!truthy(req.query.tests)) filter.isTest = { $ne: true };
    const rows: any[] = await CustomResponse.find(filter).sort({ createdAt: -1 }).limit(500).lean();
    res.json(
      rows.map((r) => {
        const t = r.computedResult?.totalScore;
        const first = r.computedResult?.categories?.[0];
        return {
          _id: r._id,
          reportNo: r.reportNo,
          isTest: !!r.isTest,
          version: r.assessmentVersion,
          participant: r.participantInfo || {},
          total: t ? t.score : r.computedResult?.format ? first?.score : r.computedResult?.total,
          max: t ? t.max : r.computedResult?.format ? first?.max : r.computedResult?.max,
          band: (t ? t.band : r.computedResult?.band)?.label,
          paymentStatus: r.paymentStatus,
          paymentTranId: r.paymentTranId,
          submittedAt: r.submittedAt || r.createdAt,
          reportDeletedAt: r.reportDeletedAt,
          reportPath: reportPathFor(r.assessmentSlug, r._id),
        };
      })
    );
  } catch (err: any) {
    res.status(500).json({ message: err.message || "লোড করা যায়নি।" });
  }
};

export const resendEmailAdmin = async (req: Request, res: Response) => {
  try {
    const r: any = await CustomResponse.findById(req.params.responseId).lean().catch(() => null);
    if (!r) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    if (r.reportDeletedAt) return res.status(410).json({ message: "This report was deleted after its retention period." });
    await sendReportEmail({
      to: r.participantInfo?.email,
      name: r.participantInfo?.name,
      reportTitle: r.assessmentName?.en || r.assessmentName?.bn || r.assessmentSlug,
      reportPath: reportPathFor(r.assessmentSlug, r._id),
    });
    res.json({ message: `Report emailed to ${r.participantInfo?.email}.` });
  } catch (err: any) {
    res.status(502).json({ message: err.message || "Email could not be sent." });
  }
};
