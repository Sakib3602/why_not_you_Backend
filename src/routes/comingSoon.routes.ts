import { Router, Request, Response, NextFunction } from "express";

import { isAdmin, isAssessmentEditor } from "../middleware/auth.middleware";
import comingSoonUpload from "../middleware/comingSoonUpload.middleware";
import {
  listPublished,
  getDetailsPublic,
  getForTaking,
  submitResponse,
  getResult,
  listAdmin,
  getAdmin,
  createAssessment,
  updateMeta,
  updateQuestions,
  updateScoring,
  updateResults,
  setStatus,
  duplicateAssessment,
  deleteAssessment,
  listResponsesAdmin,
  resendEmailAdmin,
} from "../controllers/comingSoon.controller";

const router = Router();

// কভার আপলোড ব্যর্থ হলে (Cloudinary / ফাইল সাইজ / ফরম্যাট) HTML 500 এর বদলে পরিষ্কার JSON মেসেজ
const coverUpload = (req: Request, res: Response, next: NextFunction) => {
  comingSoonUpload.single("cover")(req, res, (err: any) => {
    if (!err) return next();
    console.error("[custom-assessment] cover upload failed:", err);
    const message =
      err?.code === "LIMIT_FILE_SIZE"
        ? "কভার ছবি ৮MB এর বেশি হতে পারবে না।"
        : `কভার ছবি আপলোড হয়নি: ${err?.message || err?.error?.message || "Cloudinary error"}`;
    return res.status(err?.code?.startsWith?.("LIMIT_") ? 400 : 502).json({ message });
  });
};

/* Admin (or the assessment-only login) — registered before "/:slug" so "/admin" is never read as a slug */
router.get("/admin", isAssessmentEditor, listAdmin);
// Respondents' details: main admin only (the assessment-only login never sees them).
router.post("/admin/responses/:responseId/resend-email", isAdmin, resendEmailAdmin);
router.get("/admin/:slug", isAssessmentEditor, getAdmin);
router.post("/admin", isAssessmentEditor, coverUpload, createAssessment);
router.patch("/admin/:slug", isAssessmentEditor, coverUpload, updateMeta);
router.put("/admin/:slug/questions", isAssessmentEditor, updateQuestions);
router.put("/admin/:slug/scoring", isAssessmentEditor, updateScoring);
router.put("/admin/:slug/results", isAssessmentEditor, updateResults);
router.patch("/admin/:slug/status", isAssessmentEditor, setStatus);
router.post("/admin/:slug/duplicate", isAssessmentEditor, duplicateAssessment);
router.delete("/admin/:slug", isAssessmentEditor, deleteAssessment);
router.get("/admin/:slug/responses", isAdmin, listResponsesAdmin);

/* Public — admin-built assessments on the Online Assessment page. ?test=1 from a signed-in admin = free test run (drafts too). */
router.get("/", listPublished);
router.get("/result/:responseId", getResult);
router.get("/:slug", getDetailsPublic);
router.get("/:slug/take", getForTaking);
router.post("/:slug/submit", submitResponse);

export default router;
