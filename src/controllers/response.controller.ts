import { Request, Response } from "express";

import Instrument from "../models/instrument.model";
import ResponseModel from "../models/response.model";
import { computeScore } from "../utils/scoring/Index";
import cfiBdConfig from "../data/cfi-bd.config.json";
import {
  isResearchEligible,
  optionalUserId,
  recordConsent,
  reportExpiryFrom,
  storeResearchAnswers,
} from "../utils/consent";
import { queueReportEmail } from "../utils/reportMailer";
import { consumePayment, findUsablePayment, proofFrom } from "../utils/payments";



export const submitResponse = async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const { answers, personalInfo, consentAck, consentVersion, researchConsent, parentGuardianName } = req.body;

    const instrument = await Instrument.findOne({
      instrumentSlug: slug,
      isActive: true,
    });

    if (!instrument) {
      return res.status(404).json({
        message: "Instrument not found",
      });
    }

    if (instrument.data.consent?.required && !consentAck) {
      return res.status(400).json({
        message: "Consent is required before submission",
      });
    }

    // Paid test: only a paid, unused SSLCOMMERZ payment for this test may submit.
    const isPaid = (Number(instrument.price) || 0) > 0;
    const payment = isPaid ? await findUsablePayment("test", String(slug), proofFrom(req)) : null;
    if (isPaid && !payment) {
      return res.status(402).json({ message: "Payment required before taking this assessment", paymentRequired: true });
    }

    // CFI-BD is scored with the bundled config (previously re-scored on every read
    // from stored answers; answers are no longer stored, so score once here).
    const scoringData = slug === "cfi-bd" ? cfiBdConfig : instrument.data;
    const computedResult = computeScore(instrument.scoringType, scoringData, answers);

    // Signed-in users are linked; otherwise this is a guest submission.
    const userId = optionalUserId(req);
    const now = new Date();
    const wantsResearch = !!researchConsent && isResearchEligible(String(slug), instrument.data);

    // Privacy Policy §10: individual answers are not kept once the report exists.
    const response: any = await ResponseModel.create({
      instrumentSlug: String(slug),
      userId,
      answers: {},
      answersDeletedAt: now,
      personalInfo,
      computedResult,
      consentAck: !!consentAck,
      consentVersion,
      researchConsent: wantsResearch,
      paymentStatus: isPaid ? "paid" : "free",
      paymentTranId: payment?.tranId,
      submittedAt: now,
      reportExpiresAt: reportExpiryFrom(now),
    } as any);

    if (payment) await consumePayment(payment, response._id);

    await recordConsent({
      serviceType: "test",
      serviceId: String(slug),
      responseId: response._id,
      userId,
      subjectName: personalInfo?.name,
      subjectEmail: personalInfo?.email,
      parentGuardianName,
      consentVersion,
      researchConsent: wantsResearch,
    });

    if (wantsResearch) {
      await storeResearchAnswers(String(slug), instrument.version, answers);
    }

    if (response.paymentStatus !== "pending") {
      // Email the same report the candidate sees, as a PDF (Brevo).
      queueReportEmail({
        to: personalInfo?.email,
        name: personalInfo?.name,
        reportTitle: instrument.instrumentName?.en || instrument.instrumentName?.bn || String(slug),
        reportPath: `/tests/${slug}/result/${response._id}`,
      });

      return res.status(201).json({
        message: "Submitted successfully",
        responseId: response._id,
        result: computedResult,
      });
    }

    return res.status(201).json({
      message: "Submitted successfully, payment required to view result",
      responseId: response._id,
      paymentRequired: true,
      amount: instrument.price,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Server error",
    });
  }
};

export const getResult = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const response = await ResponseModel.findById(id);

    if (!response) {
      return res.status(404).json({
        message: "Response not found",
      });
    }

    if (response.reportDeletedAt) {
      return res.status(410).json({
        message:
          "This report has been permanently deleted after its one-year retention period, as our Privacy Policy explains.",
        reportDeleted: true,
      });
    }

    if (response.paymentStatus === "pending") {
      return res.status(402).json({
        message: "Payment required",
        responseId: response._id,
      });
    }

    let result = response.computedResult;
    // Legacy CFI-BD records still carry answers and are re-scored; new ones do not.
    const hasStoredAnswers = response.answers && Object.keys(response.answers).length > 0;
    if (response.instrumentSlug === "cfi-bd" && hasStoredAnswers) {
      const instrument = await Instrument.findOne({
        instrumentSlug: "cfi-bd",
        isActive: true,
      });
      if (instrument) {
        result = computeScore(instrument.scoringType, cfiBdConfig, response.answers);
      }
    }

    return res.status(200).json({
      result,
      response: {
        instrumentSlug: response.instrumentSlug,
        personalInfo: response.personalInfo,
        submittedAt: response.submittedAt,
        paymentStatus: response.paymentStatus,
        reportExpiresAt: response.reportExpiresAt,
      },
    });
  } catch (error) {
    return res.status(500).json({
      message: "Server error",
    });
  }
};