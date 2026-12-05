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
  /** Interpretation */
  description?: Bilingual;
  suggestions?: Bilingual;
  colour?: "green" | "yellow" | "red";
}

export interface CategoryResult {
  id: string;
  name: Bilingual;
  description?: Bilingual;
  includeInTotal?: boolean;
  /** As shown: raw (sum or average) or percentage. */
  score: number;
  min?: number;
  max: number;
  /** Position in the possible range, 0–100 (for the chart). */
  percentage: number;
  questionCount: number;
  band?: ScoredBand | null;
}

export interface TotalResult {
  score: number;
  min: number;
  max: number;
  percentage: number;
  questionCount: number;
  band?: ScoredBand | null;
}

/**
 * format 2 = scored by the 5-page panel. Reports from before it have only
 * total / max / percentage / band / categories (4 buttons, sums).
 */
export interface CustomComputedResult {
  format?: 2;
  scalePoints?: number;
  hasSubscales?: boolean;
  display?: "raw" | "percentage";
  subscaleMethod?: "sum" | "average";
  totalMethod?: "sum" | "average";
  showTotal?: boolean;
  totalScore?: TotalResult | null;
  total: number;
  max: number;
  percentage: number;
  band?: ScoredBand | null;
  categories: CategoryResult[];
}

export interface ICustomResponse extends Document {
  assessmentSlug: string;
  assessmentName: Bilingual;
  /** Scale version this report was scored with (later edits never change it). */
  assessmentVersion?: number;
  /** Full description at submit time: the report's introduction page. */
  introduction?: Bilingual;
  reportNo?: string;
  /** Admin's free test run: not counted with real submissions. */
  isTest?: boolean;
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
    assessmentVersion: { type: Number },
    introduction: { type: Schema.Types.Mixed },
    reportNo: { type: String, index: true },
    isTest: { type: Boolean, default: false, index: true },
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
