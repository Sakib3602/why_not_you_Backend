import mongoose, { Document, Schema } from "mongoose";

/**
 * Admin-built assessment ("Custom assessment"). Formerly the "Coming Soon" card.
 *
 * The admin builds everything from the panel: categories, questions (bn/en),
 * the 1–4 answer scale labels, result bands for the total score and for each
 * category, the price and an author credit. Published ones show on the
 * Online Assessment page under the 5 built-in instruments and can be taken.
 *
 * Every answer is a number 1–4 and that number is its score.
 * The collection name is kept so existing rows stay in place.
 */
export type CustomStatus = "draft" | "published";

export interface Bilingual {
  bn: string;
  en?: string;
}

export interface ResultBand {
  id: string;
  min: number;
  max: number;
  label: Bilingual;
  description?: Bilingual;
}

export interface CustomQuestion {
  id: string;
  text_bn: string;
  text_en?: string;
}

export interface CustomCategory {
  id: string;
  name: Bilingual;
  description?: Bilingual;
  questions: CustomQuestion[];
  bands: ResultBand[];
}

export interface AuthorCredit {
  name?: string;
  title?: Bilingual;
  bio?: Bilingual;
}

export interface IComingSoonAssessment extends Document {
  slug: string;
  name: Bilingual;
  description?: Bilingual;
  coverImage?: string;
  coverImagePublicId?: string;
  price: number;
  status: CustomStatus | string;
  author?: AuthorCredit;
  /** Exactly 4 labels: shown under answer buttons 1, 2, 3, 4. */
  scaleLabels: Bilingual[];
  categories: CustomCategory[];
  totalBands: ResultBand[];
  createdAt?: Date;
  updatedAt?: Date;
}

export const SCALE_POINTS = 4;

export const DEFAULT_SCALE_LABELS: Bilingual[] = [
  { bn: "কখনো না", en: "Never" },
  { bn: "মাঝে মাঝে", en: "Sometimes" },
  { bn: "প্রায়ই", en: "Often" },
  { bn: "সবসময়", en: "Always" },
];

const comingSoonSchema = new Schema<IComingSoonAssessment>(
  {
    slug: { type: String, required: true, unique: true, trim: true },
    name: { type: Schema.Types.Mixed, required: true },
    description: { type: Schema.Types.Mixed, default: { bn: "" } },
    coverImage: { type: String, default: "" },
    coverImagePublicId: { type: String },
    price: { type: Number, default: 0, min: 0 },
    // No enum: rows saved by the old Coming Soon module have "active"; they count as draft.
    status: { type: String, default: "draft" },
    author: { type: Schema.Types.Mixed, default: {} },
    scaleLabels: { type: Schema.Types.Mixed, default: () => DEFAULT_SCALE_LABELS },
    categories: { type: Schema.Types.Mixed, default: [] },
    totalBands: { type: Schema.Types.Mixed, default: [] },
  },
  { timestamps: true, minimize: false }
);

const ComingSoonAssessment = mongoose.model<IComingSoonAssessment>(
  "ComingSoonAssessment",
  comingSoonSchema
);

export default ComingSoonAssessment;
