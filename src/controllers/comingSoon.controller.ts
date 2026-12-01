import { Request, Response } from "express";

import cloudinary from "../config/cloudinary";
import ComingSoonAssessment from "../models/ComingSoonAssessment.model";

type UploadedFile = Express.Multer.File & { path: string; filename: string };

const newQuestionId = () =>
  `Q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function cleanOptions(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      list = raw.split("\n");
    }
  }
  if (!Array.isArray(list)) return [];
  return list.map((o) => String(o ?? "").trim()).filter(Boolean);
}

async function destroyImage(publicId?: string) {
  if (publicId) await cloudinary.uploader.destroy(publicId).catch(() => {});
}

/* ==================================================================
   PUBLIC — শুধু published গুলো, কোনো প্রশ্ন বা প্রশ্ন-সংখ্যা ছাড়া (শুধু Coming Soon কার্ড)
   ================================================================== */

export const listActiveComingSoon = async (_req: Request, res: Response) => {
  try {
    const rows = await ComingSoonAssessment.find({ status: "active" })
      .sort({ createdAt: -1 })
      .lean();

    const items = rows.map((r) => ({
      _id: r._id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      coverImage: r.coverImage,
    }));

    res.json({ items });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "Server error" });
  }
};

/* ==================================================================
   ADMIN
   ================================================================== */

export const listComingSoonAdmin = async (_req: Request, res: Response) => {
  try {
    const rows = await ComingSoonAssessment.find().sort({ createdAt: -1 });
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "তালিকা লোড করা যায়নি।" });
  }
};

export const getComingSoonAdmin = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    res.json(row);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "লোড করা যায়নি।" });
  }
};

// multipart/form-data: slug, nameBn, nameEn?, descBn?, descEn?, cover (file)?
export const createComingSoon = async (req: Request, res: Response) => {
  const file = req.file as UploadedFile | undefined;
  try {
    const slug = String(req.body.slug || "").trim().toLowerCase();
    const nameBn = String(req.body.nameBn || "").trim();

    if (!slug || !nameBn) {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: "Slug ও নাম আবশ্যক।" });
    }

    if (await ComingSoonAssessment.findOne({ slug })) {
      await destroyImage(file?.filename);
      return res.status(400).json({ message: "এই slug আগে থেকেই ব্যবহৃত হয়েছে।" });
    }

    const row = await ComingSoonAssessment.create({
      slug,
      name: { bn: nameBn, en: String(req.body.nameEn || "").trim() || undefined },
      description: {
        bn: String(req.body.descBn || "").trim(),
        en: String(req.body.descEn || "").trim() || undefined,
      },
      coverImage: file?.path || "",
      coverImagePublicId: file?.filename,
      status: "draft",
      questions: [],
    });

    res.status(201).json(row);
  } catch (err: any) {
    await destroyImage(file?.filename);
    res.status(500).json({ message: err.message || "তৈরি করা যায়নি।" });
  }
};

// multipart/form-data: nameBn?, nameEn?, descBn?, descEn?, cover (file)?, removeCover?
export const updateComingSoonMeta = async (req: Request, res: Response) => {
  const file = req.file as UploadedFile | undefined;
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) {
      await destroyImage(file?.filename);
      return res.status(404).json({ message: "পাওয়া যায়নি।" });
    }

    const { nameBn, nameEn, descBn, descEn, removeCover } = req.body;

    if (nameBn !== undefined) {
      if (!String(nameBn).trim()) {
        await destroyImage(file?.filename);
        return res.status(400).json({ message: "নাম খালি রাখা যাবে না।" });
      }
      row.name = { bn: String(nameBn).trim(), en: String(nameEn ?? "").trim() || undefined };
      row.markModified("name");
    }
    if (descBn !== undefined || descEn !== undefined) {
      row.description = {
        bn: String(descBn ?? "").trim(),
        en: String(descEn ?? "").trim() || undefined,
      };
      row.markModified("description");
    }

    if (file) {
      await destroyImage(row.coverImagePublicId);
      row.coverImage = file.path;
      row.coverImagePublicId = file.filename;
    } else if (removeCover === "true" || removeCover === true) {
      await destroyImage(row.coverImagePublicId);
      row.coverImage = "";
      row.coverImagePublicId = undefined;
    }

    await row.save();
    res.json(row);
  } catch (err: any) {
    await destroyImage(file?.filename);
    res.status(500).json({ message: err.message || "আপডেট করা যায়নি।" });
  }
};

export const setComingSoonStatus = async (req: Request, res: Response) => {
  try {
    const { status } = req.body;
    if (status !== "draft" && status !== "active") {
      return res.status(400).json({ message: "status হবে draft অথবা active।" });
    }
    const row = await ComingSoonAssessment.findOneAndUpdate(
      { slug: req.params.slug },
      { $set: { status } },
      { new: true }
    );
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    res.json(row);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "স্ট্যাটাস বদলানো যায়নি।" });
  }
};

export const deleteComingSoon = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });
    await destroyImage(row.coverImagePublicId);
    await row.deleteOne();
    res.json({ message: "ডিলিট হয়েছে।" });
  } catch (err: any) {
    res.status(500).json({ message: err.message || "ডিলিট করা যায়নি।" });
  }
};

/* ---------------- Questions ---------------- */

// JSON: { text_bn, text_en?, options: string[] }
export const addComingSoonQuestion = async (req: Request, res: Response) => {
  try {
    const text_bn = String(req.body.text_bn || "").trim();
    if (!text_bn) return res.status(400).json({ message: "প্রশ্ন লিখুন।" });

    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    row.questions.push({
      id: newQuestionId(),
      text_bn,
      text_en: String(req.body.text_en || "").trim() || undefined,
      options: cleanOptions(req.body.options),
    });
    await row.save();
    res.status(201).json(row);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "প্রশ্ন যোগ করা যায়নি।" });
  }
};

export const updateComingSoonQuestion = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    const q = row.questions.find((x) => x.id === req.params.questionId);
    if (!q) return res.status(404).json({ message: "প্রশ্ন পাওয়া যায়নি।" });

    if (req.body.text_bn !== undefined) {
      const text_bn = String(req.body.text_bn).trim();
      if (!text_bn) return res.status(400).json({ message: "প্রশ্ন খালি রাখা যাবে না।" });
      q.text_bn = text_bn;
    }
    if (req.body.text_en !== undefined) q.text_en = String(req.body.text_en).trim() || undefined;
    if (req.body.options !== undefined) q.options = cleanOptions(req.body.options);

    row.markModified("questions");
    await row.save();
    res.json(row);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "আপডেট করা যায়নি।" });
  }
};

export const deleteComingSoonQuestion = async (req: Request, res: Response) => {
  try {
    const row = await ComingSoonAssessment.findOne({ slug: req.params.slug });
    if (!row) return res.status(404).json({ message: "পাওয়া যায়নি।" });

    const before = row.questions.length;
    row.questions = row.questions.filter((x) => x.id !== req.params.questionId);
    if (row.questions.length === before) {
      return res.status(404).json({ message: "প্রশ্ন পাওয়া যায়নি।" });
    }
    await row.save();
    res.json(row);
  } catch (err: any) {
    res.status(500).json({ message: err.message || "ডিলিট করা যায়নি।" });
  }
};
