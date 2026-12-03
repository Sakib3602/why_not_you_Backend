import {
  SCALE_POINTS,
  type IComingSoonAssessment,
  type ResultBand,
} from "../../models/ComingSoonAssessment.model";
import type { CustomComputedResult, ScoredBand } from "../../models/CustomResponse.model";

/** The band whose min–max range contains the score (first match), or null. */
export function pickBand(bands: ResultBand[] | undefined, score: number): ScoredBand | null {
  const hit = (bands || []).find((b) => score >= Number(b.min) && score <= Number(b.max));
  return hit ? { label: hit.label, description: hit.description } : null;
}

const pct = (score: number, max: number) => (max > 0 ? Math.round((score / max) * 100) : 0);

/**
 * Scores a submission. Every answer must be a whole number 1–4 and that number
 * is its score. Returns an error message when an answer is missing or invalid.
 */
export function scoreCustomAssessment(
  doc: Pick<IComingSoonAssessment, "categories" | "totalBands">,
  answers: Record<string, unknown>
): { result?: CustomComputedResult; error?: string } {
  const categories = [];
  let total = 0;
  let max = 0;

  for (const cat of doc.categories || []) {
    let score = 0;
    for (const q of cat.questions || []) {
      const v = Number(answers?.[q.id]);
      if (!Number.isInteger(v) || v < 1 || v > SCALE_POINTS) {
        return { error: "সব প্রশ্নের উত্তর দিন। (Please answer every question.)" };
      }
      score += v;
    }
    const catMax = (cat.questions || []).length * SCALE_POINTS;
    total += score;
    max += catMax;
    categories.push({
      id: cat.id,
      name: cat.name,
      description: cat.description,
      score,
      max: catMax,
      percentage: pct(score, catMax),
      questionCount: (cat.questions || []).length,
      band: pickBand(cat.bands, score),
    });
  }

  return {
    result: {
      total,
      max,
      percentage: pct(total, max),
      band: pickBand(doc.totalBands, total),
      categories,
    },
  };
}
