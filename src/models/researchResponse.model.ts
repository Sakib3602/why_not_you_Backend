import mongoose, { Document, Schema } from "mongoose";

/**
 * Privacy Policy §10: optional, anonymous research answers. Stored only with
 * separate research consent, with NO name, email, phone, user id or response
 * id, and only a month-level date, so a row cannot be linked back to a person.
 * `timestamps` is deliberately off to avoid exact-time linkage.
 */
export interface IResearchResponse extends Document {
  instrumentSlug: string;
  instrumentVersion?: string;
  collectedMonth: string; // "YYYY-MM"
  answers: Record<string, any>;
}

const researchResponseSchema = new Schema<IResearchResponse>(
  {
    instrumentSlug: { type: String, required: true },
    instrumentVersion: { type: String },
    collectedMonth: { type: String, required: true },
    answers: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: false, versionKey: false }
);

researchResponseSchema.index({ instrumentSlug: 1, collectedMonth: 1 });

const ResearchResponse = mongoose.model<IResearchResponse>("ResearchResponse", researchResponseSchema);

export default ResearchResponse;
