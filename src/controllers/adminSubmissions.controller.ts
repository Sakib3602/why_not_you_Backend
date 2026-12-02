import { Request, Response } from "express";
import AmResponse from "../models/Amresponse.model";
import AmBattery from "../models/Ambattery.model ";
import ImageQuizResponse from "../models/ImageQuizResponse.model";
import ImageQuiz from "../models/ImageQuiz.model";
import Booking, { BookingStatus } from "../models/booking.model";
import { optionalUserId, recordConsent, REPORT_RETENTION_MS } from "../utils/consent";
import { checkEmailSetup, queueReportEmail } from "../utils/reportMailer";

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function paging(req: Request) {
  const page = Math.max(1, parseInt(String(req.query.page ?? "1"), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? "20"), 10) || 20));
  return { page, limit, skip: (page - 1) * limit };
}

const PAYMENT_STATUSES = ["free", "pending", "paid"];
const BOOKING_STATUSES: BookingStatus[] = ["new", "contacted", "confirmed", "completed", "cancelled"];

const nameOf = (n: any, fallback: string) => n?.en || n?.bn || fallback;

/* ------------------------------------------------------------------ */
/* Selection & Recruitment (AM battery) submissions                     */
/* ------------------------------------------------------------------ */

/** GET /api/admin/selection/responses?slug=&paymentStatus=&search=&page= */
export const listSelectionResponses = async (req: Request, res: Response) => {
  try {
    const { slug, paymentStatus, search } = req.query;
    const { page, limit, skip } = paging(req);
    const query: Record<string, any> = {};
    if (typeof slug === "string" && slug && slug !== "all") query.batterySlug = slug;
    if (typeof paymentStatus === "string" && PAYMENT_STATUSES.includes(paymentStatus)) query.paymentStatus = paymentStatus;
    if (typeof search === "string" && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      query.$or = [
        { "candidateInfo.name": rx },
        { "candidateInfo.position": rx },
        { "candidateInfo.organisation": rx },
        { "candidateInfo.applicantId": rx },
      ];
    }

    const [rows, total, batteries] = await Promise.all([
      AmResponse.find(query)
        .select("batterySlug assignedForm candidateInfo paymentStatus consentAck submittedAt createdAt reportExpiresAt reportDeletedAt paymentTranId computedResult.fitStatement computedResult.needsManualReview computedResult.convergenceFlag")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      AmResponse.countDocuments(query),
      AmBattery.find({}).select("slug name price").lean(),
    ]);

    return res.json({
      success: true,
      responses: rows,
      sources: batteries.map((b: any) => ({ slug: b.slug, name: nameOf(b.name, b.slug), price: b.price || 0 })),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error("Admin selection list error:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch selection submissions" });
  }
};

/** GET /api/admin/selection/responses/:id */
export const getSelectionResponse = async (req: Request, res: Response) => {
  try {
    const response = await AmResponse.findById(req.params.id).select("-answers").lean();
    if (!response) return res.status(404).json({ success: false, message: "Submission not found" });
    const battery = await AmBattery.findOne({ slug: response.batterySlug }).select("slug name price").lean();
    return res.json({ success: true, response, source: battery ? { slug: battery.slug, name: nameOf(battery.name, battery.slug) } : null });
  } catch (err) {
    console.error("Admin selection detail error:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch submission" });
  }
};

/** PATCH /api/admin/selection/responses/:id/payment  { paymentStatus } */
export const updateSelectionPayment = async (req: Request, res: Response) => {
  const { paymentStatus } = req.body || {};
  if (!PAYMENT_STATUSES.includes(paymentStatus)) {
    return res.status(400).json({ success: false, message: "Invalid payment status" });
  }
  const before: any = await AmResponse.findById(req.params.id).select("paymentStatus").lean();
  const updated: any = await AmResponse.findByIdAndUpdate(req.params.id, { paymentStatus }, { returnDocument: "after" })
    .select("-answers")
    .lean();
  if (!updated) return res.status(404).json({ success: false, message: "Submission not found" });
  // Report just unlocked by payment: email it to the candidate.
  if (paymentStatus === "paid" && before?.paymentStatus === "pending" && !updated.reportDeletedAt) {
    queueReportEmail({
      to: updated.candidateInfo?.email,
      name: updated.candidateInfo?.name,
      reportTitle: updated.batterySlug,
      reportPath: `/selection/${updated.batterySlug}/result/${updated._id}`,
    });
  }
  return res.json({ success: true, response: updated });
};

/* ------------------------------------------------------------------ */
/* Intelligence assessment (image quiz) submissions                     */
/* ------------------------------------------------------------------ */

/** GET /api/admin/intelligence/responses?slug=&paymentStatus=&search=&page= */
export const listIntelligenceResponses = async (req: Request, res: Response) => {
  try {
    const { slug, paymentStatus, search } = req.query;
    const { page, limit, skip } = paging(req);
    const query: Record<string, any> = {};
    if (typeof slug === "string" && slug && slug !== "all") query.quizSlug = slug;
    if (typeof paymentStatus === "string" && PAYMENT_STATUSES.includes(paymentStatus)) query.paymentStatus = paymentStatus;
    if (typeof search === "string" && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      query.$or = [
        { "candidateInfo.name": rx },
        { "candidateInfo.email": rx },
        { "candidateInfo.institution": rx },
      ];
    }

    const [rows, total, quizzes] = await Promise.all([
      ImageQuizResponse.find(query)
        .select("quizSlug candidateInfo paymentStatus consentAck submittedAt createdAt reportExpiresAt reportDeletedAt paymentTranId computedResult.score computedResult.total computedResult.percentage")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ImageQuizResponse.countDocuments(query),
      ImageQuiz.find({}).select("slug name price").lean(),
    ]);

    return res.json({
      success: true,
      responses: rows,
      sources: quizzes.map((q: any) => ({ slug: q.slug, name: nameOf(q.name, q.slug), price: q.price || 0 })),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error("Admin intelligence list error:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch intelligence submissions" });
  }
};

/** GET /api/admin/intelligence/responses/:id */
export const getIntelligenceResponse = async (req: Request, res: Response) => {
  try {
    const response = await ImageQuizResponse.findById(req.params.id).select("-answers").lean();
    if (!response) return res.status(404).json({ success: false, message: "Submission not found" });
    const quiz = await ImageQuiz.findOne({ slug: response.quizSlug }).select("slug name").lean();
    return res.json({ success: true, response, source: quiz ? { slug: quiz.slug, name: nameOf(quiz.name, quiz.slug) } : null });
  } catch (err) {
    console.error("Admin intelligence detail error:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch submission" });
  }
};

/** PATCH /api/admin/intelligence/responses/:id/payment  { paymentStatus } */
export const updateIntelligencePayment = async (req: Request, res: Response) => {
  const { paymentStatus } = req.body || {};
  if (!PAYMENT_STATUSES.includes(paymentStatus)) {
    return res.status(400).json({ success: false, message: "Invalid payment status" });
  }
  const before: any = await ImageQuizResponse.findById(req.params.id).select("paymentStatus").lean();
  const updated: any = await ImageQuizResponse.findByIdAndUpdate(req.params.id, { paymentStatus }, { returnDocument: "after" })
    .select("-answers")
    .lean();
  if (!updated) return res.status(404).json({ success: false, message: "Submission not found" });
  // Report just unlocked by payment: email it to the candidate.
  if (paymentStatus === "paid" && before?.paymentStatus === "pending" && !updated.reportDeletedAt) {
    queueReportEmail({
      to: updated.candidateInfo?.email,
      name: updated.candidateInfo?.name,
      reportTitle: updated.quizSlug,
      reportPath: `/image-quiz/${updated.quizSlug}/result/${updated._id}`,
    });
  }
  return res.json({ success: true, response: updated });
};

/* ------------------------------------------------------------------ */
/* Session bookings (counselling & art therapy)                         */
/* ------------------------------------------------------------------ */

const strArr = (v: unknown, max = 10) =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, max).map((x) => x.slice(0, 60)) : [];

/** POST /api/bookings (public) */
export const createBooking = async (req: Request, res: Response) => {
  try {
    const { serviceType, name, phone, specialist, concern, days, times, language, consentAck, consentVersion, termsVersion, privacyVersion, refundsVersion } =
      req.body || {};

    if (!["counselling", "art_therapy"].includes(serviceType)) {
      return res.status(400).json({ success: false, message: "Invalid service type" });
    }
    if (typeof name !== "string" || !name.trim() || typeof phone !== "string" || !phone.trim()) {
      return res.status(400).json({ success: false, message: "Name and phone are required" });
    }
    if (consentAck !== true) {
      return res.status(400).json({
        success: false,
        message: "Please agree to the Terms of Service, Refund Policy and Privacy Policy before booking.",
      });
    }

    const userId = optionalUserId(req);
    const consent = await recordConsent({
      serviceType,
      serviceId: typeof specialist === "string" ? specialist : undefined,
      userId,
      subjectName: name,
      ageConfirmed: true,
      consentVersion,
      termsVersion,
      privacyVersion,
      refundsVersion,
    });

    const booking = await Booking.create({
      serviceType,
      name,
      phone,
      specialist: typeof specialist === "string" ? specialist : undefined,
      concern: typeof concern === "string" ? concern : undefined,
      days: strArr(days),
      times: strArr(times),
      language: strArr(language),
      consentAck: true,
      consentId: consent?._id,
      userId,
      expiresAt: new Date(Date.now() + REPORT_RETENTION_MS),
    });

    return res.status(201).json({ success: true, bookingId: booking._id });
  } catch (err: any) {
    if (err?.name === "ValidationError") {
      return res.status(400).json({ success: false, message: "Please check the form and try again." });
    }
    console.error("Create booking error:", err);
    return res.status(500).json({ success: false, message: "Could not send your request. Please try again." });
  }
};

/** GET /api/admin/bookings?serviceType=&status=&search=&page= */
export const listBookings = async (req: Request, res: Response) => {
  try {
    const { serviceType, status, search } = req.query;
    const { page, limit, skip } = paging(req);
    const query: Record<string, any> = {};
    if (serviceType === "counselling" || serviceType === "art_therapy") query.serviceType = serviceType;
    if (typeof status === "string" && BOOKING_STATUSES.includes(status as BookingStatus)) query.status = status;
    if (typeof search === "string" && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      query.$or = [{ name: rx }, { phone: rx }, { specialist: rx }];
    }

    const [rows, total, statusCounts] = await Promise.all([
      Booking.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Booking.countDocuments(query),
      Booking.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    ]);

    const counts: Record<string, number> = Object.fromEntries(BOOKING_STATUSES.map((s) => [s, 0]));
    statusCounts.forEach((c: any) => (counts[c._id] = c.count));

    return res.json({
      success: true,
      bookings: rows,
      counts,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error("Admin bookings list error:", err);
    return res.status(500).json({ success: false, message: "Failed to fetch bookings" });
  }
};

/** PATCH /api/admin/bookings/:id  { status?, adminNote? } */
export const updateBooking = async (req: Request, res: Response) => {
  const { status, adminNote } = req.body || {};
  const update: Record<string, any> = {};
  if (status !== undefined) {
    if (!BOOKING_STATUSES.includes(status)) return res.status(400).json({ success: false, message: "Invalid status" });
    update.status = status;
    // Kept one year after the service ends (Privacy Policy §19)
    if (status === "completed" || status === "cancelled") {
      update.expiresAt = new Date(Date.now() + REPORT_RETENTION_MS);
    }
  }
  if (adminNote !== undefined) {
    if (typeof adminNote !== "string") return res.status(400).json({ success: false, message: "Invalid note" });
    update.adminNote = adminNote.slice(0, 4000);
  }
  const updated = await Booking.findByIdAndUpdate(req.params.id, update, { returnDocument: "after", runValidators: true }).lean();
  if (!updated) return res.status(404).json({ success: false, message: "Booking not found" });
  return res.json({ success: true, booking: updated });
};

/** DELETE /api/admin/bookings/:id — e.g. on a deletion request (Privacy Policy §21) */
export const deleteBooking = async (req: Request, res: Response) => {
  const deleted = await Booking.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ success: false, message: "Booking not found" });
  return res.json({ success: true });
};

/** GET /api/admin/overview — counts for the admin sidebar badges */
export const getAdminOverview = async (_req: Request, res: Response) => {
  try {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [newBookings, selectionWeek, intelligenceWeek] = await Promise.all([
      Booking.countDocuments({ status: "new" }),
      AmResponse.countDocuments({ createdAt: { $gte: since } }),
      ImageQuizResponse.countDocuments({ createdAt: { $gte: since } }),
    ]);
    return res.json({ success: true, newBookings, selectionWeek, intelligenceWeek });
  } catch (err) {
    console.error("Admin overview error:", err);
    return res.status(500).json({ success: false, message: "Failed to load overview" });
  }
};

/** GET /api/admin/email-check?to= — why report emails are (not) going out, step by step. */
export const emailCheck = async (req: Request, res: Response) => {
  try {
    const to = typeof req.query.to === "string" ? req.query.to.trim() : undefined;
    return res.json({ success: true, ...(await checkEmailSetup(to || undefined)) });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || "Email check failed" });
  }
};
