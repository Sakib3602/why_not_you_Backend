import { Request, Response } from "express";
import AmBattery from "../models/Ambattery.model ";
import { computeAmBatteryScore } from "../utils/scoring/Ambatteryscoring";
import AmResponse from "../models/Amresponse.model";
import { optionalUserId, recordConsent, reportExpiryFrom } from "../utils/consent";
import { queueReportEmail } from "../utils/reportMailer";
import { consumePayment, findUsablePayment, proofFrom } from "../utils/payments";



export const submitAmResponse = async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const { assignedForm, answers, candidateInfo, consentAck, consentVersion } = req.body;

    if (!assignedForm || !answers) {
      return res.status(400).json({ message: "assignedForm ও answers আবশ্যক" });
    }

    const battery = await AmBattery.findOne({ slug, status: "published" });
    if (!battery) return res.status(404).json({ message: "Battery not found" });

    // Terms §7 / Privacy §11: candidate consent is required for every assessment.
    if (!consentAck) {
      return res.status(400).json({ message: "Consent is required before submission" });
    }

    const isPaid = (Number(battery.price) || 0) > 0;
    const payment = isPaid ? await findUsablePayment("selection", String(slug), proofFrom(req)) : null;
    if (isPaid && !payment) {
      return res.status(402).json({ message: "Payment required before taking this assessment", paymentRequired: true });
    }

    const computedResult = computeAmBatteryScore(battery.config, answers, assignedForm);

    const now = new Date();
    // Privacy Policy §11: the candidate's individual answers are deleted after scoring.
    const response: any = await AmResponse.create({
      batterySlug: String(slug),
      assignedForm,
      answers: {},
      answersDeletedAt: now,
      candidateInfo,
      computedResult,
      consentAck: !!consentAck,
      consentVersion,
      paymentStatus: isPaid ? "paid" : "free",
      paymentTranId: payment?.tranId,
      submittedAt: now,
      reportExpiresAt: reportExpiryFrom(now),
    } as any);

    if (payment) await consumePayment(payment, response._id);

    await recordConsent({
      serviceType: "selection",
      serviceId: String(slug),
      responseId: response._id,
      userId: optionalUserId(req),
      subjectName: candidateInfo?.name,
      subjectEmail: candidateInfo?.email,
      consentVersion,
    });

    if (response.paymentStatus !== "pending") {
      queueReportEmail({
        to: candidateInfo?.email,
        name: candidateInfo?.name,
        reportTitle: battery.name?.en || battery.name?.bn || String(slug),
        reportPath: `/selection/${slug}/result/${response._id}`,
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
      amount: battery.price,
    });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * GET /api/am-battery/response/:id
 */
export const getAmResult = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const response = await AmResponse.findById(id);
    if (!response) return res.status(404).json({ message: "Response not found" });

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

    return res.status(200).json({
      result: response.computedResult,
      candidateInfo: response.candidateInfo,
      assignedForm: response.assignedForm,
      batterySlug: response.batterySlug,
    });
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};