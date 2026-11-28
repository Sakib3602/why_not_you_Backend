import { Request } from "express";
import jwt from "jsonwebtoken";
import Consent, { ConsentServiceType } from "../models/consent.model";
import ResearchResponse from "../models/researchResponse.model";

/** Privacy Policy §10 / §19: reports are kept for one year from generation. */
export const REPORT_RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

export const reportExpiryFrom = (generatedAt: Date = new Date()) =>
  new Date(generatedAt.getTime() + REPORT_RETENTION_MS);

const str = (v: unknown, max = 200) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

/** User id from the auth cookie, if the person is signed in. Never throws. */
export function optionalUserId(req: Request): string | undefined {
  const fromMiddleware = (req as any).user?.userId;
  if (fromMiddleware) return fromMiddleware;
  try {
    const token = req.cookies?.token;
    if (!token) return undefined;
    const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as { userId?: string };
    return decoded.userId;
  } catch {
    return undefined;
  }
}

/**
 * Optional research consent applies to new Bangla instruments. An instrument
 * opts in or out with data.research.enabled; otherwise "-bd" slugs qualify.
 * Keep in sync with isResearchEligible() in the frontend config/legal.ts.
 */
export function isResearchEligible(slug: string, data?: any): boolean {
  const flag = data?.research?.enabled;
  if (typeof flag === "boolean") return flag;
  return slug.toLowerCase().endsWith("-bd");
}

/** Records a consent. Logs and swallows errors so a submission never fails on it. */
export async function recordConsent(input: {
  serviceType: ConsentServiceType;
  serviceId?: string;
  responseId?: unknown;
  userId?: string;
  subjectName?: unknown;
  subjectEmail?: unknown;
  parentGuardianName?: unknown;
  consentVersion?: unknown;
  termsVersion?: unknown;
  privacyVersion?: unknown;
  refundsVersion?: unknown;
  ageConfirmed?: boolean;
  researchConsent?: boolean;
}) {
  try {
    return await Consent.create({
      serviceType: input.serviceType,
      serviceId: str(input.serviceId),
      responseId: input.responseId as any,
      userId: input.userId as any,
      subjectName: str(input.subjectName),
      subjectEmail: str(input.subjectEmail, 320),
      parentGuardianName: str(input.parentGuardianName),
      consentVersion: str(input.consentVersion, 50),
      termsVersion: str(input.termsVersion, 50),
      privacyVersion: str(input.privacyVersion, 50),
      refundsVersion: str(input.refundsVersion, 50),
      ageConfirmed: input.ageConfirmed,
      researchConsent: !!input.researchConsent,
      givenAt: new Date(),
    });
  } catch (err) {
    console.error("Failed to record consent:", err);
    return null;
  }
}

/** Stores anonymised answers for research. Only call with research consent. */
export async function storeResearchAnswers(slug: string, version: string | undefined, answers: unknown) {
  if (!answers || typeof answers !== "object") return;
  try {
    const now = new Date();
    const collectedMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    await ResearchResponse.create({ instrumentSlug: slug, instrumentVersion: version, collectedMonth, answers });
  } catch (err) {
    console.error("Failed to store research answers:", err);
  }
}
