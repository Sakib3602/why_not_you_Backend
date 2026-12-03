import mongoose, { Document, Schema } from "mongoose";
import type { Bilingual, AuthorCredit } from "./ComingSoonAssessment.model";

/**
 * One submission of an admin-built (custom) assessment.
 *
 * The scored result is a snapshot: names, descriptions and band texts are copied
 * in at submit time, so later edits by the admin never change an old report.
 * Answers are not kept after scoring (Privacy Policy §10); the report is kept
 * for one year and then purged by utils/retention.ts.
 */
export type CustomPaymentStatus = "free" | "paid";

export interface ScoredBand {
  label: Bilingual;
  description?: Bilingual;
}

export interface CategoryResult {
  id: string;
  name: Bilingual;
  description?: Bilingual;
  score: number;
  max: number;
  percentage: number;
  questionCount: number;
  band?: ScoredBand | null;
}

export interface CustomComputedResult {
  total: number;
  max: number;
  percentage: number;
  band?: ScoredBand | null;
  categories: CategoryResult[];
}

export interface ICustomResponse extends Document {
  assessmentSlug: string;
  assessmentName: Bilingual;
  coverImage?: string;
  author?: AuthorCredit;
  lang: "bn" | "en";
  answers: Record<string, number>;
  participantInfo?: Record<string, any>;
  computedResult?: CustomComputedResult;
  paymentStatus: CustomPaymentStatus;
  paymentTranId?: string;
  consentAck: boolean;
  consentVersion?: string;
  submittedAt?: Date;
  answersDeletedAt?: Date;
  reportExpiresAt?: Date;
  reportDeletedAt?: Date;
  createdAt?: Date;
}

const customResponseSchema = new Schema<ICustomResponse>(
  {
    assessmentSlug: { type: String, required: true, index: true },
    assessmentName: { type: Schema.Types.Mixed },
    coverImage: { type: String },
    author: { type: Schema.Types.Mixed },
    lang: { type: String, enum: ["bn", "en"], default: "bn" },
    // Kept empty ({}) after scoring — see Privacy Policy §10.
    answers: { type: Schema.Types.Mixed, default: {} },
    participantInfo: { type: Schema.Types.Mixed },
    computedResult: { type: Schema.Types.Mixed },
    paymentStatus: { type: String, enum: ["free", "paid"], default: "free" },
    paymentTranId: { type: String, index: true },
    consentAck: { type: Boolean, default: false },
    consentVersion: { type: String },
    submittedAt: { type: Date },
    answersDeletedAt: { type: Date },
    reportExpiresAt: { type: Date, index: true },
    reportDeletedAt: { type: Date },
  },
  { timestamps: true, minimize: false }
);

const CustomResponse = mongoose.model<ICustomResponse>("CustomResponse", customResponseSchema);

export default CustomResponse;
