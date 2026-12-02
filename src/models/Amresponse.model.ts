import mongoose, { Document, Schema } from "mongoose";
import { AmForm } from "./Ambattery.model ";


export type AmPaymentStatus = "free" | "pending" | "paid";

export interface IAmResponse extends Document {
  batterySlug: string;
  assignedForm: AmForm;
  answers: Record<string, any>; // itemId -> raw response (likert value বা selected optionId)
  candidateInfo?: Record<string, any>; // name, applicantId, position, organisation, testDate ইত্যাদি
  computedResult?: Record<string, any>;
  consentAck: boolean;
  consentVersion?: string;
  paymentStatus: AmPaymentStatus;
  paymentTranId?: string;
  submittedAt?: Date;
  // Privacy Policy §10/§19: answers are deleted once the report is generated;
  // the report is kept for one year, then purged by utils/retention.ts.
  researchConsent?: boolean;
  answersDeletedAt?: Date;
  reportExpiresAt?: Date;
  reportDeletedAt?: Date;
}

const amResponseSchema = new Schema<IAmResponse>(
  {
    batterySlug: {
      type: String,
      required: true,
    },

    assignedForm: {
      type: String,
      enum: ["A", "B", "C"],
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
  { timestamps: true }
);

amResponseSchema.index({ batterySlug: 1 });

const AmResponse = mongoose.model<IAmResponse>("AmResponse", amResponseSchema);

export default AmResponse;