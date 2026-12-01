import mongoose, { Document, Schema } from "mongoose";

/**
 * "Coming Soon" assessment — Online Assessment পেজে শুধু কভার ছবি + "Coming Soon" দেখায়।
 * এখানে প্রশ্ন জমা রাখা হয়, কিন্তু কোনো স্কোরিং / রিপোর্ট তৈরি হয় না।
 * পুরনো Instrument মডেলের সাথে এর কোনো সম্পর্ক নেই।
 */
export type ComingSoonStatus = "draft" | "active";

export interface ComingSoonQuestion {
  id: string;
  text_bn: string;
  text_en?: string;
  options: string[];
}

export interface IComingSoonAssessment extends Document {
  slug: string;
  name: { bn: string; en?: string };
  description?: { bn?: string; en?: string };
  coverImage?: string;
  coverImagePublicId?: string;
  status: ComingSoonStatus;
  questions: ComingSoonQuestion[];
}

const questionSchema = new Schema<ComingSoonQuestion>(
  {
    id: { type: String, required: true },
    text_bn: { type: String, required: true, trim: true },
    text_en: { type: String, trim: true },
    options: { type: [String], default: [] },
  },
  { _id: false }
);

const comingSoonSchema = new Schema<IComingSoonAssessment>(
  {
    slug: { type: String, required: true, unique: true, trim: true },
    name: { type: Schema.Types.Mixed, required: true },
    description: { type: Schema.Types.Mixed, default: { bn: "" } },
    coverImage: { type: String, default: "" },
    coverImagePublicId: { type: String },
    // draft হলে public পেজে দেখাবে না, active হলে "Coming Soon" কার্ড হিসেবে দেখাবে
    status: { type: String, enum: ["draft", "active"], default: "draft" },
    questions: { type: [questionSchema], default: [] },
  },
  { timestamps: true }
);

const ComingSoonAssessment = mongoose.model<IComingSoonAssessment>(
  "ComingSoonAssessment",
  comingSoonSchema
);

export default ComingSoonAssessment;
