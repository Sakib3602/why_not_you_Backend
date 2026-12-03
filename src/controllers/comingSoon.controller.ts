import { Request, Response } from "express";

import cloudinary from "../config/cloudinary";
import ComingSoonAssessment, {
  DEFAULT_SCALE_LABELS,
  SCALE_POINTS,
  type Bilingual,
  type CustomCategory,
  type IComingSoonAssessment,
  type ResultBand,
} from "../models/ComingSoonAssessment.model";
import CustomResponse from "../models/CustomResponse.model";
import { scoreCustomAssessment } from "../utils/scoring/customScoring";
import { consumePayment, findUsablePayment, proofFrom } from "../utils/payments";
import { optionalUserId, recordConsent, reportExpiryFrom } from "../utils/consent";
import { queueReportEmail, sendReportEmail } from "../utils/reportMailer";

/**
 * Admin-built ("custom") assessments, served under /api/coming-soon.
 * The route keeps its old name; these used to be "Coming Soon" cards.
 */

type UploadedFile = Express.Multer.File & { path: string; filename: string };

const newId = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function destroyImage(publicId?: string) {
  if (publicId) await cloudinary.uploader.destroy(publicId).catch(() => {});
}

const str = (v: unknown, max = 5000) => String(v ?? "").trim().slice(0, max);

function bi(raw: any, max = 5000): Bilingual {
  const bn = str(raw?.bn, max);
  const en = str(raw?.en, max);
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

const isPublished = (doc: { status?: string }) => doc.status === "published";
const reportPathFor = (slug: string, id: unknown) => `/assessment/${slug}/result/${id}`;

/* ------------------------------------------------------------------
   Sanitizers (everything from the admin form passes through these)
   ------------------------------------------------------------------ */

function cleanScaleLabels(raw: unknown): { value?: Bilingual[]; error?: string } {
  const list = parseJson(raw);
  if (!Array.isArray(list) || list.length !== SCALE_POINTS) {
    return { error: `ঠিক ${SCALE_POINTS}টি স্কেল লেবেল দিন। (Exactly ${SCALE_POINTS} answer labels are needed.)` };
  }
  const value = list.map((l) => bi(l, 200));
  if (value.some((l) => !hasText(l))) {
    return { error: "প্রতিটি স্কেল লেবেল লিখুন (১–৪)। (Every answer label 1–4 needs text.)" };
  }
  return { value };
}

function cleanBands(raw: unknown, where: string): { value?: ResultBand[]; error?: string } {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw)) return { error: `${where}: result bands must be a list.` };
  const value: ResultBand[] = [];
  for (const b of raw) {
    const min = Number(b?.min);
    const max = Number(b?.max);
    const label = bi(b?.label, 200);
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return { error: `${where}: every result band needs a numeric min and max score.` };
    }
    if (min > max) return { error: `${where}: a band's min score (${min}) is above its max (${max}).` };
    if (!hasText(label)) return { error: `${where}: every result band needs a label (e.g. "Good").` };
    value.push({
      id: str(b?.id, 40) || newId("B"),
      min,
      max,
      label,
      description: bi(b?.description),
    });
  }
  value.sort((a, b) => a.min - b.min);
  for (let i = 1; i < value.length; i++) {
    if (value[i].min <= value[i - 1].max) {
      return {
        error: `${where}: score ranges ${value[i - 1].min}–${value[i - 1].max} and ${value[i].min}–${value[i].max} overlap.`,
      };
    }
  }
  return { value };
}

function cleanCategories(raw: unknown): { value?: CustomCategory[]; error?: string } {
  if (!Array.isArray(raw)) return { error: "Categories must be a list." };
  const value: CustomCategory[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    const name = bi(c?.name, 300);
    const where = `Category ${i + 1}${name.en || name.bn ? ` (${name.en || name.bn})` : ""}`;
    if (!hasText(name)) return { error: `${where}: a name is required.` };

    const questions = [];
    const qs = Array.isArray(c?.questions) ? c.questions : [];
    for (let j = 0; j < qs.length; j++) {
      const text_bn = str(qs[j]?.text_bn, 2000);
      const text_en = str(qs[j]?.text_en, 2000);
      if (!text_bn && !text_en) return { error: `${where}, question ${j + 1}: question text is empty.` };
      questions.push({ id: str(qs[j]?.id, 40) || newId("Q"), text_bn, ...(text_en ? { text_en } : {}) });
    }

    const bands = cleanBands(c?.bands, where);
    if (bands.error) return { error: bands.error };

    value.push({
      id: str(c?.id, 40) || newId("C"),
      name,
      description: bi(c?.description),
      questions,
      bands: bands.value!,
    });
  }
  return { value };
}

/** What still stops this assessment from being published (empty = ready). */
function publishProblems(doc: IComingSoonAssessment): string[] {
  const out: string[] = [];
  if (!hasText(doc.name)) out.push("Add a name.");
  const cats = doc.categories || [];
  if (cats.length === 0) out.push("Add at least one category.");
  cats.forEach((c, i) => {
    if (!c.questions?.length) out.push(`Category ${i + 1} (${c.name?.en || c.name?.bn}) has no questions.`);
  });
  const labels = doc.scaleLabels || [];
  if (labels.length !== SCALE_POINTS || labels.some((l) => !hasText(l))) out.push("Fill in all 4 answer labels.");
  return out;
}

/** Fields from the multipart meta form (create + update). */
function applyMeta(row: IComingSoonAssessment, body: any): string | undefined {
  const { nameBn, nameEn, descBn, descEn, price } = body;

  if (nameBn !== undefined || nameEn !== undefined) {
    const name = bi({ bn: nameBn, en: nameEn }, 300);
    if (!hasText(name)) return "নাম খালি রাখা যাবে না। (Name is required.)";
    row.name = name;
    row.markModified("name");
  }
  if (descBn !== undefined || descEn !== undefined) {
    row.description = bi({ bn: descBn, en: descEn });
    row.markModified("description");
  }
  if (price !== undefined) {
    const p = Number(price);
    if (!Number.isFinite(p) || p < 0) return "দাম ০ বা তার বেশি হতে হবে। (Price must be 0 or more.)";
    row.price = Math.round(p);
  }
  if (["authorName", "authorTitleBn", "authorTitleEn", "authorBioBn", "authorBioEn"].some((k) => body[k] !== undefined)) {
    row.author = {
      name: str(body.authorName, 200),
      title: bi({ bn: body.authorTitleBn, en: body.authorTitleEn }, 300),
      bio: bi({ bn: body.authorBioBn, en: body.authorBioEn }, 3000),
    };
    row.markModified("author");
  }
  if (body.scaleLabels !== undefined) {
    const labels = cleanScaleLabels(body.scaleLabels);
    if (labels.error) return labels.error;
    row.scaleLabels = labels.value!;
    row.markModified("scaleLabels");
  }
  return undefined;
}

const questionCount = (doc: { categories?: CustomCategory[] }) =>
  (doc.categories || []).reduce((n, c) => n + (c.questions?.length || 0), 0);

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
        description: r.description,
        coverImage: r.coverImage,
        price: Number(r.price) || 0,
        questionCount: questionCount(r),
        categoryCount: (r.categories || []).length,
      }));
    res.json({ items });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "Server error" });
  }
};

export const getDetailsPublic = async (req: Request, res: Response) => {
  try {
    const r: any = await ComingSoonAssessment.findOne({ slug: req.params.slug, status: "published" }).lean();
    if (!r) return res.status(404).json({ message: "পাওয়া যায়নি। (Not found.)" });
    res.json({
      slug: r.slug,
      name: r.name,
      description: r.description,
      coverImage: r.coverImage,
      price: Number(r.price) || 0,
      author: r.author,
      questionCount: questionCount(r),
      categories: (r.categories || []).map((c: CustomCategory) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        questionCount: c.questions?.length || 0,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "Server error" });
  }
};

export const getForTaking = async (req: Request, res: Response) => {
  try {
    const slug = String(req.params.slug);
    const r: any = await ComingSoonAssessment.findOne({ slug, status: "published" }).lean();
    if (!r) return res.status(404).json({ message: "পাওয়া যায়নি। (Not found.)" });

    // Paid test: the questions are sent only with a paid, unused payment.
    if ((Number(r.price) || 0) > 0 && !(await findUsablePayment("custom", slug, proofFrom(req)))) {
      return res.status(402).json({ message: "পরীক্ষা শুরুর আগে পেমেন্ট সম্পন্ন করুন। (Payment required.)", paymentRequired: true });
    }

    res.json({
      slug: r.slug,
      name: r.name,
      coverImage: r.coverImage,
      price: Number(r.price) || 0,
      scaleLabels: r.scaleLabels?.length === SCALE_POINTS ? r.scaleLabels : DEFAULT_SCALE_LABELS,
      categories: (r.categories || []).map((c: CustomCategory) => ({
        id: c.id,
        name: c.name,
        questions: c.questions || [],
      })),
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "Server error" });
  }
};

const INFO_KEYS = ["name", "email", "phone", "age", "gender", "studyStatus", "institution", "referral", "referralOrganisation"];

export const submitResponse = async (req: Request, res: Response) => {
  try {
    const slug = String(req.params.slug);
    const { answers, participantInfo, consentAck, consentVersion, lang } = req.body || {};

    // Terms §7: consent is required before every assessment.
    if (!consentAck) {
      return res.status(400).json({ message: "পরীক্ষা জমা দেওয়ার আগে সম্মতি প্রয়োজন। (Consent is required before submission.)" });
    }

    const doc = await ComingSoonAssessment.findOne({ slug, status: "published" });
    if (!doc) return res.status(404).json({ message: "পাওয়া যায়নি। (Not found.)" });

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

    const scored = scoreCustomAssessment(doc, answers || {});
    if (scored.error) return res.status(400).json({ message: scored.error });

    const isPaid = (Number(doc.price) || 0) > 0;
    const payment = isPaid ? await findUsablePayment("custom", slug, proofFrom(req)) : null;
    if (isPaid && !payment) {
      return res.status(402).json({ message: "পরীক্ষা জমার আগে পেমেন্ট প্রয়োজন। (Payment required.)", paymentRequired: true });
    }

    const now = new Date();
    const response = await CustomResponse.create({
      assessmentSlug: slug,
      assessmentName: doc.name,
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
    const counts = await CustomResponse.aggregate([{ $group: { _id: "$assessmentSlug", n: { $sum: 1 } } }]);
    const bySlug = new Map(counts.map((c: any) => [c._id, c.n]));
    res.json(
      rows.map((r: any) => ({
        ...r,
        status: isPublished(r) ? "published" : "draft",
        questionCount: questionCount(r),
        responseCount: bySlug.get(r.slug) || 0,
      }))
    );
  } catch (err: any) {
    res.status(500).json({ message: err.message || "তালিকা লোড করা যায়নি।" });
  }
};

const adminView = (row: IComingSoonAssessment) => {
  const o: any = row.toObject();
  return {
    ...o,
    status: isPublished(o) ? "published" : "draft",
    scaleLabels: o.scaleLabels?.length === SCALE_POINTS ? o.scaleLabels : DEFAULT_SCALE_LABELS,
    categories: o.categories || [],
    totalBands: o.totalBands || [],
    problems: publishProblems(row),
  };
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

// multipart/form-data: slug, nameBn, nameEn?, descBn?, descEn?, price?, author*, scaleLabels?, cover?
export const createAssessment = async (req: Request, res: Response) => {
  const file = req.file as UploadedFile | undefined;
  try {
    const slug = str(req.body.slug, 100).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || slug === "admin" || slug === "result") {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: "Slug: শুধু ইংরেজি ছোট হাতের অক্ষর, সংখ্যা ও - ব্যবহার করুন। (Use a-z, 0-9 and -.)" });
    }
    if (await ComingSoonAssessment.findOne({ slug })) {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: "এই slug আগে থেকেই ব্যবহৃত হয়েছে।" });
    }

    const row = new ComingSoonAssessment({
      slug,
      name: { bn: "" },
      status: "draft",
      coverImage: file?.path || "",
      coverImagePublicId: file?.filename,
      scaleLabels: DEFAULT_SCALE_LABELS,
      categories: [],
      totalBands: [],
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

// multipart/form-data: any meta field, cover (file)?, removeCover?
export const updateMeta = async (req: Request, res: Response) => {
  const file = req.file as UploadedFile | undefined;
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) {
      await destroyImage(file?.filename);
      return res.status(404).json({ message: "পাওয়া যায়নি।" });
    }

    const err = applyMeta(row, req.body);
    if (err) {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: err });
    }

    if (file) {
      await destroyImage(row.coverImagePublicId);
      row.coverImage = file.path;
      row.coverImagePublicId = file.filename;
    } else if (req.body.removeCover === "true" || req.body.removeCover === true) {
      await destroyImage(row.coverImagePublicId);
      row.coverImage = "";
      row.coverImagePublicId = undefined;
    }

    if (isPublished(row) && publishProblems(row).length) row.status = "draft";
    await row.save();
    res.json(adminView(row));
  } catch (err: any) {
    await destroyImage(file?.filename);
    res.status(500).json({ message: err.message || "আপডেট করা যায়নি।" });
  }
};

// JSON: { categories: [...], totalBands: [...] } — replaces both
export const updateContent = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    const cats = cleanCategories(req.body?.categories);
    if (cats.error) return res.status(400).json({ message: cats.error });
    const bands = cleanBands(req.body?.totalBands, "Total score");
    if (bands.error) return res.status(400).json({ message: bands.error });

    row.categories = cats.value!;
    row.totalBands = bands.value!;
    row.markModified("categories");
    row.markModified("totalBands");

    // A published assessment that no longer has questions goes back to draft.
    if (isPublished(row) && publishProblems(row).length) row.status = "draft";
    await row.save();
    res.json(adminView(row));
  } catch (err: any) {
    res.status(500).json({ message: err.message || "সেভ করা যায়নি।" });
  }
};

export const setStatus = async (req: Request, res: Response) => {
  try {
    const { status } = req.body || {};
    if (status !== "draft" && status !== "published") {
      return res.status(400).json({ message: "status হবে draft অথবা published।" });
    }
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    if (status === "published") {
      const problems = publishProblems(row);
      if (problems.length) return res.status(400).json({ message: `Cannot publish yet: ${problems.join(" ")}` });
    }
    row.status = status;
    await row.save();
    res.json(adminView(row));
  } catch (err: any) {
    res.status(500).json({ message: err.message || "স্ট্যাটাস বদলানো যায়নি।" });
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
    const rows: any[] = await CustomResponse.find({ assessmentSlug: req.params.slug })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    res.json(
      rows.map((r) => ({
        _id: r._id,
        participant: r.participantInfo || {},
        total: r.computedResult?.total,
        max: r.computedResult?.max,
        band: r.computedResult?.band?.label,
        paymentStatus: r.paymentStatus,
        paymentTranId: r.paymentTranId,
        submittedAt: r.submittedAt || r.createdAt,
        reportDeletedAt: r.reportDeletedAt,
        reportPath: reportPathFor(r.assessmentSlug, r._id),
      }))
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
