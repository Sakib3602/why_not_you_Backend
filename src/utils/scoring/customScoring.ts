import {
  ALL_QUESTIONS_ID,
  ALL_QUESTIONS_NAME,
  DEFAULT_LABELS,
  DEFAULT_SCORING,
  LEGACY_SCALE_POINTS,
  type Bilingual,
  type CustomCategory,
  type LevelColour,
  type ResultBand,
  type ScoreDisplay,
  type ScoreMethod,
  type ScoringSettings,
} from "../../models/ComingSoonAssessment.model";
import type { CustomComputedResult, ScoredBand } from "../../models/CustomResponse.model";

/**
 * Scoring for admin-built Likert scales. The four rules of the Scoring page,
 * applied in order:
 *   1. Reverse questions: score = (k + 1) − answer.
 *   2. Subscale score: Sum, or Average (sum ÷ the subscale's own question count).
 *   3. Total score (if shown): Sum of every question in the ticked subscales,
 *      or that sum ÷ their question count (not an average of averages).
 *   4. Shown as the raw score, or as a percentage of the possible range:
 *      (score − lowest) ÷ (highest − lowest) × 100.
 * Averages and percentages are rounded to 2 decimals before a level is picked,
 * so every possible score falls in exactly one level.
 */

export interface NormalizedScale {
  scalePoints: number;
  scaleLabels: Bilingual[];
  hasSubscales: boolean;
  categories: CustomCategory[];
  scoring: ScoringSettings;
  totalBands: ResultBand[];
}

const COLOURS: LevelColour[] = ["green", "yellow", "red"];

/** Reads any stored row (old or new) into the full 5-page shape. */
export function normalizeAssessment(doc: any): NormalizedScale {
  const scalePoints = doc?.scalePoints === 4 || doc?.scalePoints === 5 ? doc.scalePoints : LEGACY_SCALE_POINTS;
  const labels: Bilingual[] = Array.isArray(doc?.scaleLabels) && doc.scaleLabels.length === scalePoints
    ? doc.scaleLabels
    : DEFAULT_LABELS[scalePoints as 4 | 5];

  let n = 0;
  const categories: CustomCategory[] = (doc?.categories || []).map((c: any) => ({
    id: c.id,
    name: c.name || { bn: "" },
    description: c.description || { bn: "" },
    includeInTotal: c.includeInTotal !== false,
    bands: (c.bands || []).map(normalizeBand),
    questions: (c.questions || []).map((q: any) => {
      n += 1;
      return {
        id: q.id,
        number: Number.isFinite(Number(q.number)) && Number(q.number) > 0 ? Number(q.number) : n,
        text_bn: q.text_bn || "",
        ...(q.text_en ? { text_en: q.text_en } : {}),
        reverse: !!q.reverse,
      };
    }),
  }));

  const s = doc?.scoring || {};
  const hasSubscales = doc?.hasSubscales !== false;
  return {
    scalePoints,
    scaleLabels: labels,
    hasSubscales,
    categories,
    scoring: {
      subscaleMethod: s.subscaleMethod === "average" ? "average" : DEFAULT_SCORING.subscaleMethod,
      showTotal: hasSubscales ? s.showTotal !== false : true,
      totalMethod: s.totalMethod === "average" ? "average" : DEFAULT_SCORING.totalMethod,
      display: s.display === "percentage" ? "percentage" : DEFAULT_SCORING.display,
    },
    totalBands: (doc?.totalBands || []).map(normalizeBand),
  };
}

function normalizeBand(b: any): ResultBand {
  return {
    id: b.id,
    min: Number(b.min),
    max: Number(b.max),
    label: b.label || { bn: "" },
    description: b.description || { bn: "" },
    suggestions: b.suggestions || { bn: "" },
    colour: COLOURS.includes(b.colour) ? b.colour : undefined,
  };
}

export const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Lowest and highest possible score for n questions with k buttons. */
export function possibleRange(n: number, k: number, method: ScoreMethod, display: ScoreDisplay) {
  if (n <= 0) return { min: 0, max: 0 };
  if (display === "percentage") return { min: 0, max: 100 };
  return method === "sum" ? { min: n, max: n * k } : { min: 1, max: k };
}

/** Smallest step between two possible scores: 1 for raw sums, 0.01 otherwise. */
export const scoreStep = (method: ScoreMethod, display: ScoreDisplay) =>
  display === "raw" && method === "sum" ? 1 : 0.01;

/** Questions counted in the total score. */
export function totalCategories(s: NormalizedScale) {
  return s.hasSubscales ? s.categories.filter((c) => c.includeInTotal !== false) : s.categories;
}

const countQ = (cats: CustomCategory[]) => cats.reduce((n, c) => n + (c.questions?.length || 0), 0);

/** One scored thing (the total, or one subscale) and what its levels are checked against. */
export interface ScoreTarget {
  key: string; // "total" or the subscale id
  name: Bilingual;
  questionCount: number;
  method: ScoreMethod;
  min: number;
  max: number;
  step: number;
  bands: ResultBand[];
}

/** The cards on the Results page: the total (if shown) and each subscale (if any). */
export function scoreTargets(s: NormalizedScale, scaleName?: Bilingual): ScoreTarget[] {
  const k = s.scalePoints;
  const out: ScoreTarget[] = [];
  if (s.scoring.showTotal) {
    const n = countQ(totalCategories(s));
    out.push({
      key: "total",
      name: scaleName || { bn: "মোট স্কোর", en: "Total score" },
      questionCount: n,
      method: s.scoring.totalMethod,
      ...possibleRange(n, k, s.scoring.totalMethod, s.scoring.display),
      step: scoreStep(s.scoring.totalMethod, s.scoring.display),
      bands: s.totalBands,
    });
  }
  if (s.hasSubscales) {
    for (const c of s.categories) {
      const n = c.questions?.length || 0;
      out.push({
        key: c.id,
        name: c.name,
        questionCount: n,
        method: s.scoring.subscaleMethod,
        ...possibleRange(n, k, s.scoring.subscaleMethod, s.scoring.display),
        step: scoreStep(s.scoring.subscaleMethod, s.scoring.display),
        bands: c.bands || [],
      });
    }
  }
  return out;
}

const filled = (b?: Bilingual) => !!(b?.bn?.trim() && b?.en?.trim());
const fmt = (v: number) => String(round2(v));

/** Range check for one card. Returns the problems (empty = passed). */
export function checkLevels(t: ScoreTarget): string[] {
  const out: string[] = [];
  const bands = [...t.bands].sort((a, b) => a.min - b.min);
  if (bands.length < 2) out.push("Add at least 2 levels.");

  bands.forEach((b, i) => {
    const name = b.label?.en || b.label?.bn || `Level ${i + 1}`;
    if (!Number.isFinite(b.min) || !Number.isFinite(b.max)) out.push(`${name}: From and To must be numbers.`);
    else if (b.min > b.max) out.push(`${name}: From (${fmt(b.min)}) is above To (${fmt(b.max)}).`);
    const empty: string[] = [];
    if (!filled(b.label)) empty.push("level name");
    if (!filled(b.description)) empty.push("interpretation");
    if (!filled(b.suggestions)) empty.push("suggestions");
    if (empty.length) out.push(`${name}: fill in both languages of the ${empty.join(", ")}.`);
  });

  if (!bands.length) return out;
  const eps = t.step / 1000;

  for (let i = 1; i < bands.length; i++) {
    const a = bands[i - 1];
    const b = bands[i];
    if (b.min <= a.max + eps) {
      out.push(`${a.label?.en || a.label?.bn} (${fmt(a.min)}–${fmt(a.max)}) and ${b.label?.en || b.label?.bn} (${fmt(b.min)}–${fmt(b.max)}) overlap.`);
    } else if (b.min - a.max > t.step + eps) {
      const from = a.max + t.step;
      const to = b.min - t.step;
      out.push(
        Math.abs(to - from) < eps
          ? `No level covers a score of ${fmt(from)}. Change ${b.label?.en || b.label?.bn || "the next level"} to start at ${fmt(from)}.`
          : `No level covers scores ${fmt(from)} to ${fmt(to)}.`
      );
    }
  }
  if (bands[0].min > t.min + eps) out.push(`Levels start at ${fmt(bands[0].min)}, but the lowest possible score is ${fmt(t.min)}.`);
  const top = bands[bands.length - 1];
  if (top.max < t.max - eps) out.push(`Levels end at ${fmt(top.max)}, but the highest possible score is ${fmt(t.max)}.`);
  return out;
}

export interface RangeCheckResult {
  ok: boolean;
  cards: { key: string; name: Bilingual; min: number; max: number; problems: string[] }[];
}

export function rangeCheck(s: NormalizedScale, scaleName?: Bilingual): RangeCheckResult {
  const cards = scoreTargets(s, scaleName).map((t) => ({
    key: t.key,
    name: t.name,
    min: t.min,
    max: t.max,
    problems: checkLevels(t),
  }));
  return { ok: cards.length > 0 && cards.every((c) => c.problems.length === 0), cards };
}

/** The level whose From–To range contains the (rounded) score, or null. */
export function pickBand(bands: ResultBand[] | undefined, score: number): ScoredBand | null {
  const v = round2(score);
  const hit = (bands || []).find((b) => v >= Number(b.min) - 1e-9 && v <= Number(b.max) + 1e-9);
  return hit
    ? { label: hit.label, description: hit.description, suggestions: hit.suggestions, colour: hit.colour }
    : null;
}

/** Score as shown (raw or percentage), and its position 0–100 in the possible range (for charts). */
function shown(raw: number, n: number, k: number, method: ScoreMethod, display: ScoreDisplay) {
  const value = method === "sum" ? raw : n > 0 ? raw / n : 0;
  const rawRange = possibleRange(n, k, method, "raw");
  const span = rawRange.max - rawRange.min;
  const position = span > 0 ? ((value - rawRange.min) / span) * 100 : 0;
  const score = display === "percentage" ? position : value;
  const range = possibleRange(n, k, method, display);
  return { score: round2(score), min: range.min, max: range.max, percentage: round2(position) };
}

/**
 * Scores a submission. Every answer must be a whole number 1..k.
 * Returns an error message when an answer is missing or invalid.
 */
export function scoreCustomAssessment(
  doc: any,
  answers: Record<string, unknown>
): { result?: CustomComputedResult; error?: string } {
  const s = normalizeAssessment(doc);
  const k = s.scalePoints;

  const qScore = new Map<string, number>();
  for (const c of s.categories) {
    for (const q of c.questions) {
      const v = Number(answers?.[q.id]);
      if (!Number.isInteger(v) || v < 1 || v > k) {
        return { error: "সব প্রশ্নের উত্তর দিন। (Please answer every question.)" };
      }
      qScore.set(q.id, q.reverse ? k + 1 - v : v);
    }
  }
  const sumOf = (cats: CustomCategory[]) =>
    cats.reduce((t, c) => t + c.questions.reduce((u, q) => u + (qScore.get(q.id) || 0), 0), 0);

  const categories = s.hasSubscales
    ? s.categories.map((c) => {
        const n = c.questions.length;
        const r = shown(sumOf([c]), n, k, s.scoring.subscaleMethod, s.scoring.display);
        return {
          id: c.id,
          name: c.name,
          description: c.description,
          includeInTotal: c.includeInTotal !== false,
          questionCount: n,
          ...r,
          band: pickBand(c.bands, r.score),
        };
      })
    : [];

  let total: CustomComputedResult["totalScore"] = null;
  if (s.scoring.showTotal) {
    const cats = totalCategories(s);
    const n = countQ(cats);
    const r = shown(sumOf(cats), n, k, s.scoring.totalMethod, s.scoring.display);
    total = { ...r, questionCount: n, band: pickBand(s.totalBands, r.score) };
  }

  return {
    result: {
      format: 2,
      scalePoints: k,
      hasSubscales: s.hasSubscales,
      display: s.scoring.display,
      subscaleMethod: s.scoring.subscaleMethod,
      totalMethod: s.scoring.totalMethod,
      showTotal: s.scoring.showTotal,
      totalScore: total,
      // Older report pages read these four.
      total: total?.score ?? 0,
      max: total?.max ?? 0,
      percentage: total?.percentage ?? 0,
      band: total?.band ?? null,
      categories,
    },
  };
}

export { ALL_QUESTIONS_ID, ALL_QUESTIONS_NAME };
