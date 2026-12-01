import { Router, Request, Response, NextFunction } from "express";

import { isAdmin } from "../middleware/auth.middleware";
import comingSoonUpload from "../middleware/comingSoonUpload.middleware";
import {
  listActiveComingSoon,
  listComingSoonAdmin,
  getComingSoonAdmin,
  createComingSoon,
  updateComingSoonMeta,
  setComingSoonStatus,
  deleteComingSoon,
  addComingSoonQuestion,
  updateComingSoonQuestion,
  deleteComingSoonQuestion,
} from "../controllers/comingSoon.controller";

const router = Router();

// কভার আপলোড ব্যর্থ হলে (Cloudinary / ফাইল সাইজ / ফরম্যাট) HTML 500 এর বদলে পরিষ্কার JSON মেসেজ
const coverUpload = (req: Request, res: Response, next: NextFunction) => {
  comingSoonUpload.single("cover")(req, res, (err: any) => {
    if (!err) return next();
    console.error("[coming-soon] cover upload failed:", err);
    const message =
      err?.code === "LIMIT_FILE_SIZE"
        ? "কভার ছবি ৮MB এর বেশি হতে পারবে না।"
        : `কভার ছবি আপলোড হয়নি: ${err?.message || err?.error?.message || "Cloudinary error"}`;
    return res.status(err?.code?.startsWith?.("LIMIT_") ? 400 : 502).json({ message });
  });
};

/* Public — Online Assessment পেজে "Coming Soon" কার্ড */
router.get("/", listActiveComingSoon);

/* Admin */
router.get("/admin", isAdmin, listComingSoonAdmin);
router.get("/admin/:slug", isAdmin, getComingSoonAdmin);
router.post("/admin", isAdmin, coverUpload, createComingSoon);
router.patch("/admin/:slug", isAdmin, coverUpload, updateComingSoonMeta);
router.patch("/admin/:slug/status", isAdmin, setComingSoonStatus);
router.delete("/admin/:slug", isAdmin, deleteComingSoon);

router.post("/admin/:slug/questions", isAdmin, addComingSoonQuestion);
router.put("/admin/:slug/questions/:questionId", isAdmin, updateComingSoonQuestion);
router.delete("/admin/:slug/questions/:questionId", isAdmin, deleteComingSoonQuestion);

export default router;
