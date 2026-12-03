import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * Privacy Policy §7: for each consent we record the date and time, the service,
 * the version of the consent statement and, for a child, the consenting
 * parent or guardian. Kept as long as the information it covers (no TTL).
 */
export type ConsentServiceType =
  | "account"
  | "test"
  | "selection"
  | "iq"
  | "custom"
  | "counselling"
  | "art_therapy"
  | "workshop";

export interface IConsent extends Document {
  serviceType: ConsentServiceType;
  serviceId?: string; // instrument / battery / quiz slug, or specialist
  responseId?: Types.ObjectId; // the report this consent covers, when there is one
  userId?: Types.ObjectId;
  subjectName?: string;
  subjectEmail?: string;
  parentGuardianName?: string;
  consentVersion?: string; // version of the consent statement shown
  termsVersion?: string;
  privacyVersion?: string;
  refundsVersion?: string;
  ageConfirmed?: boolean;
  researchConsent: boolean;
  givenAt: Date;
  withdrawnAt?: Date;
}

const consentSchema = new Schema<IConsent>(
  {
    serviceType: {
      type: String,
      enum: ["account", "test", "selection", "iq", "custom", "counselling", "art_therapy", "workshop"],
      required: true,
    },
    serviceId: { type: String },
    responseId: { type: Schema.Types.ObjectId },
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    subjectName: { type: String, trim: true, maxlength: 200 },
    subjectEmail: { type: String, trim: true, lowercase: true, maxlength: 320 },
    parentGuardianName: { type: String, trim: true, maxlength: 200 },
    consentVersion: { type: String, maxlength: 50 },
    termsVersion: { type: String, maxlength: 50 },
    privacyVersion: { type: String, maxlength: 50 },
    refundsVersion: { type: String, maxlength: 50 },
    ageConfirmed: { type: Boolean },
    researchConsent: { type: Boolean, default: false },
    givenAt: { type: Date, default: () => new Date(), required: true },
    withdrawnAt: { type: Date },
  },
  { timestamps: true }
);

consentSchema.index({ responseId: 1 });
consentSchema.index({ userId: 1, serviceType: 1 });
consentSchema.index({ subjectEmail: 1 });

const Consent = mongoose.model<IConsent>("Consent", consentSchema);

export default Consent;
