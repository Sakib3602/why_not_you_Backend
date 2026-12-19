import crypto from "crypto";
import Payment, { IPayment, PaymentProductType } from "../models/payment.model";
import Instrument from "../models/instrument.model";
import AmBattery from "../models/Ambattery.model ";
import ImageQuiz from "../models/ImageQuiz.model";
import ComingSoonAssessment from "../models/ComingSoonAssessment.model";
import { validatePayment, ValidationResult } from "./sslcommerz";

export const PRODUCT_TYPES: PaymentProductType[] = ["test", "selection", "iq", "custom"];

/** SSLCOMMERZ refuses amounts outside this range (BDT). */
const MIN_PRICE = 10;
const MAX_PRICE = 500000;
export const PRICE_ERROR = "মূল্য ০ (বিনামূল্যে) অথবা ৳১০ থেকে ৳৫,০০,০০০ এর মধ্যে হতে হবে। (Price must be 0 (free) or between ৳10 and ৳500,000.)";

/** A price an admin may set, rounded to whole taka; null when the gateway could not charge it. */
export function parsePrice(v: unknown): number | null {
  if (typeof v !== "number" && (typeof v !== "string" || !v.trim())) return null;
  const n = Math.round(Number(v));
  return n === 0 || (n >= MIN_PRICE && n <= MAX_PRICE) ? Math.abs(n) : null;
}

export const NO_QUESTIONS_ERROR = "প্রকাশ করার আগে অন্তত একটি প্রশ্ন যোগ করুন। (Add at least one question before publishing.)";

/** Selection batteries serve one of the forms A/B/C, so only items on those forms count. */
export const selectionHasQuestions = (config: any): boolean =>
  Array.isArray(config?.items) && config.items.some((it: any) => ["A", "B", "C"].includes(it?.form));

export interface ProductInfo {
  type: PaymentProductType;
  slug: string;
  name: string;
  price: number;
  category: string;
  /** False when there are no questions to open, so nobody pays for an empty assessment. */
  ready: boolean;
}

const nameOf = (n: any, fallback: string) => n?.en || n?.bn || fallback;

/** Price always comes from the database, never from the client. */
export async function findProduct(type: PaymentProductType, slug: string): Promise<ProductInfo | null> {
  if (type === "test") {
    const i: any = await Instrument.findOne({ instrumentSlug: slug, isActive: true }).select("instrumentSlug instrumentName price").lean();
    return i ? { type, slug, name: nameOf(i.instrumentName, slug), price: Number(i.price) || 0, category: "Psychological assessment", ready: true } : null;
  }
  if (type === "selection") {
    const b: any = await AmBattery.findOne({ slug, status: "published" }).select("slug name price config.items.form").lean();
    return b ? { type, slug, name: nameOf(b.name, slug), price: Number(b.price) || 0, category: "Selection assessment", ready: selectionHasQuestions(b.config) } : null;
  }
  if (type === "custom") {
    const c: any = await ComingSoonAssessment.findOne({ slug, status: "published" }).select("slug name price").lean();
    return c ? { type, slug, name: nameOf(c.name, slug), price: Number(c.price) || 0, category: "Online assessment", ready: true } : null;
  }
  const q: any = await ImageQuiz.findOne({ slug, status: "published" }).select("slug name price items.id").lean();
  return q ? { type, slug, name: nameOf(q.name, slug), price: Number(q.price) || 0, category: "Intelligence assessment", ready: (q.items?.length || 0) > 0 } : null;
}

export const newTranId = () => `WNY${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
export const newAccessToken = () => crypto.randomBytes(24).toString("hex");

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export interface PaymentProof {
  tranId?: string;
  token?: string;
}

/** Reads a proof from a request body (`payment`), query (`tran_id`, `token`) or headers. */
export function proofFrom(req: any): PaymentProof {
  const b = req.body?.payment || {};
  return {
    tranId: b.tranId || req.query?.tran_id || req.headers?.["x-payment-tran"],
    token: b.token || req.query?.token || req.headers?.["x-payment-token"],
  };
}

/**
 * A paid, unused payment for exactly this product, owned by whoever holds the token.
 * Returns null when the proof is missing or does not match.
 */
export async function findUsablePayment(
  type: PaymentProductType,
  slug: string,
  proof: PaymentProof
): Promise<IPayment | null> {
  if (!proof.tranId || !proof.token || typeof proof.tranId !== "string" || typeof proof.token !== "string") return null;
  const p = await Payment.findOne({ tranId: proof.tranId }).select("+accessToken");
  if (!p) return null;
  if (!safeEqual(p.accessToken, proof.token)) return null;
  if (p.productType !== type || p.productSlug !== slug) return null;
  if (p.status !== "paid" || p.usedAt) return null;
  return p;
}

/** Marks the payment as spent on this submission, atomically, so it cannot unlock a second attempt. */
export async function consumePayment(p: IPayment, responseId: any): Promise<boolean> {
  const r = await Payment.updateOne(
    { _id: p._id, status: "paid", usedAt: { $exists: false } },
    { $set: { usedAt: new Date(), responseId } }
  );
  return r.modifiedCount === 1;
}

/**
 * Confirms a gateway callback with the SSLCOMMERZ validation API and, if every
 * check passes, marks the payment paid. Safe to call more than once (success
 * redirect and IPN can both arrive).
 */
export async function confirmWithGateway(valId: string, tranIdHint?: string): Promise<{ payment: IPayment | null; ok: boolean; reason?: string }> {
  const v: ValidationResult | null = await validatePayment(valId);
  if (!v) return { payment: null, ok: false, reason: "Validation API unreachable" };

  const tranId = v.tran_id || tranIdHint;
  const payment = tranId ? await Payment.findOne({ tranId }) : null;
  if (!payment) return { payment: null, ok: false, reason: "Unknown transaction" };
  if (payment.status === "paid") return { payment, ok: true };

  const statusOk = v.status === "VALID" || v.status === "VALIDATED";
  const amountOk = Math.abs(Number(v.amount) - payment.amount) < 0.01;
  const currencyOk = (v.currency || "BDT") === payment.currency;
  const tranOk = v.tran_id === payment.tranId;

  if (!(statusOk && amountOk && currencyOk && tranOk)) {
    const reason = !statusOk ? `Gateway status ${v.status}` : !amountOk ? "Amount mismatch" : !currencyOk ? "Currency mismatch" : "Transaction mismatch";
    payment.gatewayStatus = v.status;
    payment.failReason = reason;
    if (payment.status === "initiated") payment.status = "failed";
    await payment.save();
    return { payment, ok: false, reason };
  }

  payment.status = "paid";
  payment.paidAt = new Date();
  payment.valId = v.val_id || valId;
  payment.bankTranId = v.bank_tran_id;
  payment.cardType = v.card_type;
  payment.cardBrand = v.card_brand;
  payment.cardIssuer = v.card_issuer;
  payment.storeAmount = v.store_amount ? Number(v.store_amount) : undefined;
  payment.riskLevel = v.risk_level;
  payment.riskTitle = v.risk_title;
  payment.gatewayStatus = v.status;
  payment.failReason = undefined;
  await payment.save();
  return { payment, ok: true };
}
