import { Request, Response } from "express";
import { NO_QUESTIONS_ERROR, PRICE_ERROR, consumePayment, findUsablePayment, parsePrice, proofFrom } from "../utils/payments";

import cloudinary from "../config/cloudinary";
import ImageQuiz from "../models/ImageQuiz.model";
import ImageQuizResponse from "../models/ImageQuizResponse.model";
import { optionalUserId, recordConsent, reportExpiryFrom } from "../utils/consent";
import { queueReportEmail } from "../utils/reportMailer";

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

function nextItemId(existingCount: number) {
  return `Q${existingCount + 1}`;
}

/** Clean { bn, en } text from the admin; an empty side is dropped so it reads as "not added yet". */
function bilingual(v: any): { bn: string; en?: string } | undefined {
  if (!v || typeof v !== "object") return undefined;
  const bn = typeof v.bn === "string" ? v.bn.trim() : "";
  const en = typeof v.en === "string" ? v.en.trim() : "";
  if (!bn && !en) return undefined;
  return en ? { bn, en } : { bn };
}

/* ==================================================================
   ADMIN
   ================================================================== */

export const createImageQuiz = async (req: Request, res: Response) => {
  try {
    const { slug, coverImage } = req.body;
    const name = bilingual(req.body.name);
    const description = bilingual(req.body.description);
    const price = parsePrice(req.body.price ?? 0);

    if (!slug || !name) {
      return res.status(400).json({ message: "Slug এবং অন্তত একটি ভাষায় নাম আবশ্যক। (Slug and a name in at least one language are required.)" });
    }
    if (price === null) {
      return res.status(400).json({ message: PRICE_ERROR });
    }

    const exists = await ImageQuiz.findOne({ slug });
    if (exists) {
      return res.status(400).json({ message: "এই slug আগে থেকেই ব্যবহৃত হয়েছে।" });
    }

    const quiz = await ImageQuiz.create({
      slug,
      name,
      description,
      coverImage,
      price,
      ageGroup: req.body.ageGroup || null,
      status: "draft",
      items: [],
    });

    res.status(201).json(quiz);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "তৈরি করা যায়নি।" });
  }
};

export const listImageQuizzesAdmin = async (_req: Request, res: Response) => {
  try {
    const quizzes = await ImageQuiz.find().sort({ createdAt: -1 });
    res.json(quizzes);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "তালিকা লোড করা যায়নি।" });
  }
};

export const getImageQuizAdmin = async (req: Request, res: Response) => {
  try {
    const quiz = await ImageQuiz.findOne({ slug: req.params.slug });
    if (!quiz) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    res.json(quiz);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "লোড করা যায়নি।" });
  }
};

// name / description / coverImage / price / status — যেকোনো একটা বা একাধিক আপডেট
export const updateImageQuizMeta = async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const allowed = ["name", "description", "coverImage", "price", "status", "ageGroup"];
    const update: Record<string, any> = {};
    const unset: Record<string, any> = {};

    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        if (key === "ageGroup" && (!req.body[key] || req.body[key] === "none" || req.body[key] === "null")) {
          unset["ageGroup"] = 1;
        } else if (key === "name") {
          const name = bilingual(req.body.name);
          if (!name) return res.status(400).json({ message: "অন্তত একটি ভাষায় নাম দিন। (A name in at least one language is required.)" });
          update.name = name;
        } else if (key === "description") {
          const description = bilingual(req.body.description);
          if (description) update.description = description;
          else unset.description = 1;
        } else if (key === "price") {
          const price = parsePrice(req.body.price);
          if (price === null) return res.status(400).json({ message: PRICE_ERROR });
          update.price = price;
        } else if (key === "status") {
          if (!["draft", "published"].includes(req.body.status)) return res.status(400).json({ message: "Invalid status" });
          if (req.body.status === "published") {
            const current = await ImageQuiz.findOne({ slug }).select("items.id");
            if (current && !current.items.length) return res.status(400).json({ message: NO_QUESTIONS_ERROR });
          }
          update.status = req.body.status;
        } else {
          update[key] = req.body[key];
        }
      }
    }

    const query: Record<string, any> = {};
    if (Object.keys(update).length > 0) query.$set = update;
    if (Object.keys(unset).length > 0) query.$unset = unset;

    const quiz = await ImageQuiz.findOneAndUpdate({ slug }, query, { new: true });
    if (!quiz) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    res.json(quiz);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "আপডেট করা যায়নি।" });
  }
};

export const deleteImageQuiz = async (req: Request, res: Response) => {
  try {
    const quiz = await ImageQuiz.findOne({ slug: req.params.slug });
    if (!quiz) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    // Cloudinary থেকে সব ছবি ক্লিনআপ
    for (const item of quiz.items) {
      if (item.imagePublicId) {
        await cloudinary.uploader.destroy(item.imagePublicId).catch(() => {});
      }
    }

    await quiz.deleteOne();
    res.json({ message: "ডিলিট হয়েছে।" });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "ডিলিট করা যায়নি।" });
  }
};

// multipart/form-data: image (file), optionsCount, correctOptionId, note_bn?, note_en?
export const addImageQuizItem = async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const { optionsCount, correctOptionId, note_bn, note_en } = req.body;
    const file = req.file as (Express.Multer.File & { path: string; filename: string }) | undefined;

    if (!file) return res.status(400).json({ message: "প্রশ্নের ছবি আবশ্যক।" });
    if (!optionsCount || !correctOptionId) {
      return res.status(400).json({ message: "optionsCount ও correctOptionId আবশ্যক।" });
    }

    const count = Number(optionsCount);
    if (!(count >= 2 && count <= 8)) {
      return res.status(400).json({ message: "optionsCount ২ থেকে ৮ এর মধ্যে হতে হবে।" });
    }
    if (!LETTERS.slice(0, count).includes(correctOptionId)) {
      return res.status(400).json({ message: "correctOptionId অপশন সংখ্যার মধ্যে হতে হবে।" });
    }

    const quiz = await ImageQuiz.findOne({ slug });
    if (!quiz) return res.status(404).json({ message: "কুইজ পাওয়া যায়নি।" });

    const id = nextItemId(quiz.items.length);

    // multer-storage-cloudinary সাধারণত file.path -এ secure_url আর file.filename -এ public_id দেয়
    quiz.items.push({
      id,
      imageUrl: file.path,
      imagePublicId: file.filename,
      optionsCount: count,
      correctOptionId,
      note_bn: String(note_bn || "").trim() || undefined,
      note_en: String(note_en || "").trim() || undefined,
    });

    await quiz.save();
    res.status(201).json(quiz);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "যোগ করা যায়নি।" });
  }
};

// multipart/form-data: image (file, optional — না দিলে পুরনো ছবিই থাকবে), optionsCount, correctOptionId, note_bn?, note_en?
// A note sent empty is cleared; a note not sent is kept.
export const updateImageQuizItem = async (req: Request, res: Response) => {
  try {
    const { slug, itemId } = req.params;
    const { optionsCount, correctOptionId, note_bn, note_en } = req.body;
    const file = req.file as (Express.Multer.File & { path: string; filename: string }) | undefined;

    const quiz = await ImageQuiz.findOne({ slug });
    if (!quiz) return res.status(404).json({ message: "কুইজ পাওয়া যায়নি।" });

    const item = quiz.items.find((it) => it.id === itemId);
    if (!item) return res.status(404).json({ message: "প্রশ্ন পাওয়া যায়নি।" });

    const nextOptionsCount = optionsCount ? Number(optionsCount) : item.optionsCount;
    const nextCorrectOptionId = correctOptionId || item.correctOptionId;

    if (!LETTERS.slice(0, nextOptionsCount).includes(nextCorrectOptionId)) {
      return res.status(400).json({ message: "correctOptionId অপশন সংখ্যার মধ্যে হতে হবে।" });
    }

    item.optionsCount = nextOptionsCount;
    item.correctOptionId = nextCorrectOptionId;
    if (note_bn !== undefined) item.note_bn = String(note_bn).trim() || undefined;
    if (note_en !== undefined) item.note_en = String(note_en).trim() || undefined;
    quiz.markModified("items");

    if (file) {
      if (item.imagePublicId) {
        await cloudinary.uploader.destroy(item.imagePublicId).catch(() => {});
      }
      item.imageUrl = file.path;
      item.imagePublicId = file.filename;
    }

    await quiz.save();
    res.json(quiz);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "আপডেট করা যায়নি।" });
  }
};

export const deleteImageQuizItem = async (req: Request, res: Response) => {
  try {
    const { slug, itemId } = req.params;
    const quiz = await ImageQuiz.findOne({ slug });
    if (!quiz) return res.status(404).json({ message: "কুইজ পাওয়া যায়নি।" });

    const item = quiz.items.find((it) => it.id === itemId);
    if (item?.imagePublicId) {
      await cloudinary.uploader.destroy(item.imagePublicId).catch(() => {});
    }

    quiz.items = quiz.items.filter((it) => it.id !== itemId) as any;
    await quiz.save();
    res.json(quiz);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "ডিলিট করা যায়নি।" });
  }
};

/* ==================================================================
   PUBLIC
   ================================================================== */

export const listPublishedImageQuizzes = async (_req: Request, res: Response) => {
  try {
    const quizzes = await ImageQuiz.find({ status: "published" }).select(
      "slug name coverImage price ageGroup"
    );
    res.json(quizzes);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "তালিকা লোড করা যায়নি।" });
  }
};

export const getImageQuizDetailsPublic = async (req: Request, res: Response) => {
  try {
    const quiz = await ImageQuiz.findOne({
      slug: req.params.slug,
      status: "published",
    }).select("slug name description coverImage price items ageGroup");

    if (!quiz) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    res.json({
      slug: quiz.slug,
      name: quiz.name,
      description: quiz.description,
      coverImage: quiz.coverImage,
      price: quiz.price,
      ageGroup: quiz.ageGroup,
      itemCount: quiz.items.length,
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "তথ্য পাওয়া যায়নি।" });
  }
};

export const getImageQuizForTaking = async (req: Request, res: Response) => {
  try {
    const quiz = await ImageQuiz.findOne({ slug: req.params.slug, status: "published" });
    if (!quiz) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    // Paid test: the questions are sent only with a paid, unused payment.
    if ((Number(quiz.price) || 0) > 0 && !(await findUsablePayment("iq", String(req.params.slug), proofFrom(req)))) {
      return res.status(402).json({ message: "পরীক্ষা শুরুর আগে পেমেন্ট সম্পন্ন করুন। (Payment required.)", paymentRequired: true });
    }

    res.json({
      slug: quiz.slug,
      name: quiz.name,
      price: quiz.price,
      coverImage: quiz.coverImage,
      ageGroup: quiz.ageGroup,
      items: quiz.items.map((it) => ({
        id: it.id,
        imageUrl: it.imageUrl,
        optionsCount: it.optionsCount,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "লোড করা যায়নি।" });
  }
};

export const submitImageQuizResponse = async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const { answers, candidateInfo, consentAck, consentVersion } = req.body;

    // Terms §7: consent is required before every assessment.
    if (!consentAck) {
      return res.status(400).json({ message: "পরীক্ষা জমা দেওয়ার আগে সম্মতি প্রয়োজন। (Consent is required before submission.)" });
    }

    const quiz = await ImageQuiz.findOne({ slug, status: "published" });
    if (!quiz) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    const details = quiz.items.map((it) => {
      const selected = answers?.[it.id];
      // The selected option itself is not stored (Privacy Policy §10).
      return {
        itemId: it.id,
        correctOptionId: it.correctOptionId,
        isCorrect: selected === it.correctOptionId,
      };
    });

    const score = details.filter((d) => d.isCorrect).length;
    const total = quiz.items.length;
    const percentage = total > 0 ? Math.round((score / total) * 100) : 0;

    const isPaid = (Number(quiz.price) || 0) > 0;
    const payment = isPaid ? await findUsablePayment("iq", String(slug), proofFrom(req)) : null;
    if (isPaid && !payment) {
      return res.status(402).json({ message: "পরীক্ষা জমার আগে পেমেন্ট প্রয়োজন। (Payment required.)", paymentRequired: true });
    }
    const paymentStatus = isPaid ? "paid" : "free";

    const now = new Date();
    const response: any = await ImageQuizResponse.create({
      quizSlug: String(slug),
      answers: {},
      answersDeletedAt: now,
      candidateInfo,
      computedResult: { score, total, percentage, details },
      consentAck: true,
      consentVersion,
      paymentStatus,
      paymentTranId: payment?.tranId,
      submittedAt: now,
      reportExpiresAt: reportExpiryFrom(now),
    } as any);

    if (payment) await consumePayment(payment, response._id);

    await recordConsent({
      serviceType: "iq",
      serviceId: String(slug),
      responseId: response._id,
      userId: optionalUserId(req),
      subjectName: candidateInfo?.name,
      subjectEmail: candidateInfo?.email,
      consentVersion,
    });

    {
      queueReportEmail({
        to: candidateInfo?.email,
        name: candidateInfo?.name,
        reportTitle: quiz.name?.en || quiz.name?.bn || String(slug),
        reportPath: `/image-quiz/${slug}/result/${response._id}`,
      });
    }

    res.status(201).json({
      responseId: response._id,
      paymentRequired: false,
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "জমা দেওয়া যায়নি।" });
  }
};

export const getImageQuizResult = async (req: Request, res: Response) => {
  try {
    const response = await ImageQuizResponse.findById(req.params.responseId);
    if (!response) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    if (response.reportDeletedAt) {
      return res.status(410).json({
        message: "এক বছরের সংরক্ষণকাল শেষ হওয়ায় এই প্রতিবেদনটি স্থায়ীভাবে মুছে ফেলা হয়েছে। (This report was deleted after its one-year retention period.)",
        reportDeleted: true,
      });
    }

    if (response.paymentStatus === "pending") {
      return res.json({ paymentRequired: true, responseId: response._id });
    }

    const quiz = await ImageQuiz.findOne({ slug: response.quizSlug }).select("name items");

    const noteMap: Record<string, { bn?: string; en?: string }> = {};
    quiz?.items.forEach((it) => (noteMap[it.id] = { bn: it.note_bn, en: it.note_en }));

    res.json({
      paymentRequired: false,
      quizName: quiz?.name,
      candidateInfo: response.candidateInfo,
      result: {
        ...response.computedResult,
        details: response.computedResult?.details.map((d) => ({
          ...d,
          note_bn: noteMap[d.itemId]?.bn,
          note_en: noteMap[d.itemId]?.en,
        })),
      },
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "রিপোর্ট পাওয়া যায়নি।" });
  }
};
