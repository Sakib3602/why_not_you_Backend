import type { Model } from "mongoose";
import ResponseModel from "../models/response.model";
import AmResponse from "../models/Amresponse.model";
import ImageQuizResponse from "../models/ImageQuizResponse.model";
import CustomResponse from "../models/CustomResponse.model";
import { REPORT_RETENTION_MS } from "./consent";
import { purgeExpiredReportImages } from "./reportMailer";

/**
 * Privacy Policy §19: reports are deleted one year after generation, while
 * payment records are kept for the period tax law requires. So instead of
 * deleting the whole document, we strip the report, answers and personal
 * details and keep only the payment trail (status, fee, method, dates).
 *
 * Older documents written before `reportExpiresAt` existed fall back to
 * createdAt + 1 year.
 */
async function purge(model: Model<any>, infoField: "personalInfo" | "candidateInfo" | "participantInfo") {
  const now = new Date();
  const cutoff = new Date(now.getTime() - REPORT_RETENTION_MS);
  const result = await model.updateMany(
    {
      reportDeletedAt: { $exists: false },
      $or: [
        { reportExpiresAt: { $lte: now } },
        { reportExpiresAt: { $exists: false }, createdAt: { $lte: cutoff } },
      ],
    },
    [
      {
        $set: {
          answers: {},
          [infoField]: {
            fee: `$${infoField}.fee`,
            paymentMethod: `$${infoField}.paymentMethod`,
          },
          reportDeletedAt: now,
        },
      },
      { $unset: ["computedResult"] },
    ],
    { updatePipeline: true } as any
  );
  return result.modifiedCount ?? 0;
}

export async function purgeExpiredReports() {
  const [tests, selection, iq, custom] = await Promise.all([
    purge(ResponseModel, "personalInfo"),
    purge(AmResponse, "candidateInfo"),
    purge(ImageQuizResponse, "candidateInfo"),
    purge(CustomResponse, "participantInfo"),
  ]);
  if (tests + selection + iq + custom > 0) {
    console.log(`[retention] Deleted expired reports — tests: ${tests}, selection: ${selection}, iq: ${iq}, custom: ${custom}`);
  }
}

/** Runs once at start-up and then every 24 hours. */
export function startRetentionJob(intervalMs = 24 * 60 * 60 * 1000) {
  const run = () => {
    purgeExpiredReports().catch((err) => console.error("[retention] purge failed:", err));
    purgeExpiredReportImages().catch((err) => console.error("[retention] report image purge failed:", err));
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return timer;
}
