import mongoose, { Document, Schema } from "mongoose";

/**
 * Admin-built Likert scale ("Custom assessment"). Formerly the "Coming Soon" card.
 *
 * Built from the 5-page admin panel (Details · Subscales & questions · Scoring ·
 * Results · Save & publish). Published ones show on the Online Assessment page
 * under the 5 built-in instruments and can be taken.
 *
 * Every answer is a number 1..k (k = 4 or 5 buttons). A normal question scores
 * the answer; a reverse question scores (k + 1 − answer).
 *
 * Rows saved before the 5-page panel have no scalePoints / scoring / question
 * numbers: they are read as 4 buttons, subscales on, Sum, total shown, raw score,
 * questions numbered in order. See normalizeAssessment().
 *
 * The collection name is kept so existing rows stay in place.
 */
export type CustomStatus = "draft" | "published" | "inactive";
export type LevelColour = "green" | "yellow" | "red";
export type ScoreMethod = "sum" | "average";
export type ScoreDisplay = "raw" | "percentage";

export interface Bilingual {
  bn: string;
  en?: string;
}

/** A result level ("band"): a score range with its texts. */
export interface ResultBand {
  id: string;
  min: number;
  max: number;
  label: Bilingual;
  /** Interpretation: what this score means for the respondent. */
  description?: Bilingual;
  suggestions?: Bilingual;
  colour?: LevelColour;
}

export interface CustomQuestion {
  id: string;
  /** Position in the single list the respondent sees (1, 2, 3 …), across subscales. */
  number: number;
  text_bn: string;
  text_en?: string;
  reverse?: boolean;
}

/** A subscale. A scale without subscales has exactly one, named "All questions". */
export interface CustomCategory {
  id: string;
  name: Bilingual;
  description?: Bilingual;
  questions: CustomQuestion[];
  bands: ResultBand[];
  /** Counted in the total score (Scoring, rule 3). Default true. */
  includeInTotal?: boolean;
}

export interface AuthorCredit {
  name?: string;
  title?: Bilingual;
  bio?: Bilingual;
}

export interface ScoringSettings {
  subscaleMethod: ScoreMethod;
  showTotal: boolean;
  totalMethod: ScoreMethod;
  display: ScoreDisplay;
}

export interface IComingSoonAssessment extends Document {
  slug: string;
  name: Bilingual;
  /** Tab card text (2–3 lines). */
  shortDescription?: Bilingual;
  /** Full description: shown before the questions and on the report's introduction page. */
  description?: Bilingual;
  instructions?: Bilingual;
  /** Respondent must tick "I agree" before starting. */
  consentRequired?: boolean;
  timeMinutes?: number;
  coverImage?: string;
  coverImagePublicId?: string;
  price: number;
  status: CustomStatus | string;
  author?: AuthorCredit;
  /** 4 or 5. */
  scalePoints?: number;
  /** One label per button (scalePoints of them). */
  scaleLabels: Bilingual[];
  hasSubscales?: boolean;
  categories: CustomCategory[];
  scoring?: ScoringSettings;
  totalBands: ResultBand[];
  /** Raised on every save after the first publish; reports keep the version they were scored with. */
  version?: number;
  publishedAt?: Date;
  /** Last free test run by an admin (Publish needs one). */
  testRunAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export const DEFAULT_SCALE_POINTS = 5;
/** Rows from before the 5-page panel were always 4 buttons. */
export const LEGACY_SCALE_POINTS = 4;

export const DEFAULT_LABELS: Record<4 | 5, Bilingual[]> = {
  5: [
    { bn: "সম্পূর্ণ অসম্মত", en: "Strongly disagree" },
    { bn: "অসম্মত", en: "Disagree" },
    { bn: "নিশ্চিত নই", en: "Not sure" },
    { bn: "সম্মত", en: "Agree" },
    { bn: "সম্পূর্ণ সম্মত", en: "Strongly agree" },
  ],
  4: [
    { bn: "সম্পূর্ণ অসম্মত", en: "Strongly disagree" },
    { bn: "অসম্মত", en: "Disagree" },
    { bn: "সম্মত", en: "Agree" },
    { bn: "সম্পূর্ণ সম্মত", en: "Strongly agree" },
  ],
};

export const DEFAULT_SCORING: ScoringSettings = {
  subscaleMethod: "sum",
  showTotal: true,
  totalMethod: "sum",
  display: "raw",
};

export const ALL_QUESTIONS_ID = "all";
export const ALL_QUESTIONS_NAME: Bilingual = { bn: "সব প্রশ্ন", en: "All questions" };

const comingSoonSchema = new Schema<IComingSoonAssessment>(
  {
    slug: { type: String, required: true, unique: true, trim: true },
    name: { type: Schema.Types.Mixed, required: true },
    shortDescription: { type: Schema.Types.Mixed, default: { bn: "" } },
    description: { type: Schema.Types.Mixed, default: { bn: "" } },
    instructions: { type: Schema.Types.Mixed, default: { bn: "" } },
    consentRequired: { type: Boolean, default: true },
    timeMinutes: { type: Number, default: 0, min: 0 },
    coverImage: { type: String, default: "" },
    coverImagePublicId: { type: String },
    price: { type: Number, default: 0, min: 0 },
    // No enum: rows saved by the old Coming Soon module have "active"; they count as draft.
    status: { type: String, default: "draft" },
    author: { type: Schema.Types.Mixed, default: {} },
    // No default: a missing value marks a row from before the 5-page panel (4 buttons).
    scalePoints: { type: Number },
    scaleLabels: { type: Schema.Types.Mixed, default: () => DEFAULT_LABELS[5] },
    hasSubscales: { type: Boolean },
    categories: { type: Schema.Types.Mixed, default: [] },
    scoring: { type: Schema.Types.Mixed },
    totalBands: { type: Schema.Types.Mixed, default: [] },
    version: { type: Number, default: 1 },
    publishedAt: { type: Date },
    testRunAt: { type: Date },
  },
  { timestamps: true, minimize: false }
);

const ComingSoonAssessment = mongoose.model<IComingSoonAssessment>(
  "ComingSoonAssessment",
  comingSoonSchema
);

export default ComingSoonAssessment;
