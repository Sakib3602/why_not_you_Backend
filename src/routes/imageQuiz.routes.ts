import { Router } from "express";

import {
  createImageQuiz,
  listImageQuizzesAdmin,
  getImageQuizAdmin,
  updateImageQuizMeta,
  deleteImageQuiz,
  addImageQuizItem,
  updateImageQuizItem,
  deleteImageQuizItem,
  listPublishedImageQuizzes,
  getImageQuizDetailsPublic,
  getImageQuizForTaking,
  submitImageQuizResponse,
  getImageQuizResult,
} from "../controllers/imageQuiz.controller";
import upload from "../middleware/imageUpload.middleware";
import { isAdmin } from "../middleware/auth.middleware";

const router = Router();

/* ---------------------------------------------------------------
   Admin routes
   --------------------------------------------------------------- */
router.post("/admin", isAdmin, createImageQuiz);
router.get("/admin", isAdmin, listImageQuizzesAdmin);
router.get("/admin/:slug", isAdmin, getImageQuizAdmin);
router.patch("/admin/:slug", isAdmin, updateImageQuizMeta);
router.delete("/admin/:slug", isAdmin, deleteImageQuiz);

router.post("/admin/:slug/items", isAdmin, upload.single("image"), addImageQuizItem);
router.put("/admin/:slug/items/:itemId", isAdmin, upload.single("image"), updateImageQuizItem);
router.delete("/admin/:slug/items/:itemId", isAdmin, deleteImageQuizItem);

/* ---------------------------------------------------------------
   Public routes
   --------------------------------------------------------------- */
router.get("/", listPublishedImageQuizzes);
router.get("/result/:responseId", getImageQuizResult); // ⚠ /:slug এর আগে থাকতে হবে
router.get("/:slug", getImageQuizDetailsPublic);
router.get("/:slug/quiz", getImageQuizForTaking);
router.post("/:slug/submit", submitImageQuizResponse);

export default router;
