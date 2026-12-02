import mongoose, { Document, Schema, Types } from "mongoose";

export type PaymentStatus = "free" | "pending" | "paid";

export interface IResponse extends Document {
  instrumentSlug: string;
  userId?: Types.ObjectId;
  answers: Record<string, any>;
  personalInfo?: Record<string, any>; // PCS-BD এর মতো instrument এ নাম/ইমেইল/পেশা ইত্যাদি
  computedResult?: Record<string, any>;
  consentAck: boolean;
  consentVersion?: string;
  paymentStatus: PaymentStatus;
  paymentTranId?: string;
  submittedAt?: Date;
  // Privacy Policy §10/§19: answers are deleted once the report is generated;
  // the report is kept for one year, then purged by utils/retention.ts.
  researchConsent?: boolean;
  answersDeletedAt?: Date;
  reportExpiresAt?: Date;
  reportDeletedAt?: Date;
}

const responseSchema = new Schema<IResponse>(
  {
    instrumentSlug: {
      type: String,
      required: true,
    },

    userId: {
      type: Schema.Types.ObjectId,
      ref: "User", // আপনার existing User মডেলের সাথে লিংক
    },

    // Kept empty ({}) after scoring — see Privacy Policy §10.
    answers: {
      type: Schema.Types.Mixed,
      default: {},
    },

    personalInfo: {
      type: Schema.Types.Mixed,
    },

    computedResult: {
      type: Schema.Types.Mixed,
    },

    consentAck: {
      type: Boolean,
      default: false,
    },

    consentVersion: {
      type: String,
    },

    paymentStatus: {
      type: String,
      enum: ["free", "pending", "paid"],
      default: "pending",
    },
    // SSLCOMMERZ transaction that paid for this submission (see payment.model.ts)
    paymentTranId: { type: String, index: true },

    submittedAt: {
      type: Date,
    },

    researchConsent: { type: Boolean, default: false },
    answersDeletedAt: { type: Date },
    reportExpiresAt: { type: Date, index: true },
    reportDeletedAt: { type: Date },
  },
  {
    timestamps: true,
  }
);

responseSchema.index({ instrumentSlug: 1, userId: 1 });

const Response = mongoose.model<IResponse>("Response", responseSchema);

export default Response;