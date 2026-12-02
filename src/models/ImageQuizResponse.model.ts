import mongoose, { Document, Schema } from "mongoose";

export type ImageQuizPaymentStatus = "free" | "pending" | "paid";

export interface ImageQuizResultDetail {
  itemId: string;
  correctOptionId: string;
  selected?: string; // no longer stored for new submissions (answers are not kept)
  isCorrect: boolean;
}

export interface ImageQuizComputedResult {
  score: number;
  total: number;
  percentage: number;
  details: ImageQuizResultDetail[];
}

export interface IImageQuizResponse extends Document {
  quizSlug: string;
  answers: Record<string, string>; // itemId -> selected option letter
  candidateInfo?: Record<string, any>;
  computedResult?: ImageQuizComputedResult;
  paymentStatus: ImageQuizPaymentStatus;
  paymentTranId?: string;
  consentAck: boolean;
  consentVersion?: string;
  submittedAt?: Date;
  // Privacy Policy §10/§19: answers are deleted once the report is generated;
  // the report is kept for one year, then purged by utils/retention.ts.
  researchConsent?: boolean;
  answersDeletedAt?: Date;
  reportExpiresAt?: Date;
  reportDeletedAt?: Date;
}

const imageQuizResponseSchema = new Schema<IImageQuizResponse>(
  {
    quizSlug: {
      type: String,
      required: true,
    },

    // Kept empty ({}) after scoring — see Privacy Policy §10.
    answers: {
      type: Schema.Types.Mixed,
      default: {},
    },

    candidateInfo: {
      type: Schema.Types.Mixed,
    },

    computedResult: {
      type: Schema.Types.Mixed,
    },

    paymentStatus: {
      type: String,
      enum: ["free", "pending", "paid"],
      default: "pending",
    },
    // SSLCOMMERZ transaction that paid for this submission (see payment.model.ts)
    paymentTranId: { type: String, index: true },

    consentAck: {
      type: Boolean,
      default: false,
    },

    consentVersion: {
      type: String,
    },

    submittedAt: {
      type: Date,
    },

    researchConsent: { type: Boolean, default: false },
    answersDeletedAt: { type: Date },
    reportExpiresAt: { type: Date, index: true },
    reportDeletedAt: { type: Date },
  },
  { timestamps: true }
);

imageQuizResponseSchema.index({ quizSlug: 1 });

const ImageQuizResponse = mongoose.model<IImageQuizResponse>(
  "ImageQuizResponse",
  imageQuizResponseSchema
);

export default ImageQuizResponse;
