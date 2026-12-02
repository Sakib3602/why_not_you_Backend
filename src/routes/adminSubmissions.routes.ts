import { Router, Request, Response, NextFunction } from "express";
import coverUpload from "../middleware/coverUpload.middleware";
import { isAdmin } from "../middleware/auth.middleware";
import {
  listSelectionResponses,
  getSelectionResponse,
  updateSelectionPayment,
  listIntelligenceResponses,
  getIntelligenceResponse,
  updateIntelligencePayment,
  createBooking,
  listBookings,
  updateBooking,
  deleteBooking,
  getAdminOverview,
  emailCheck,
} from "../controllers/adminSubmissions.controller";
import { getPaymentSummary, listPayments } from "../controllers/adminPayments.controller";

/** Public: POST /api/bookings — "Book a session" forms */
export const bookingPublicRoutes = Router();
bookingPublicRoutes.post("/", createBooking);

/** Admin only: mounted at /api/admin. Holds personal data, so every route checks isAdmin. */
const router = Router();
router.use(isAdmin);

router.get("/overview", getAdminOverview);
router.get("/email-check", emailCheck);

/** POST /api/admin/uploads/cover (multipart "image") → { url } of the uploaded Cloudinary image */
router.post(
  "/uploads/cover",
  (req: Request, res: Response, next: NextFunction) =>
    coverUpload.single("image")(req, res, (err: any) => {
      if (err) {
        const msg = err.code === "LIMIT_FILE_SIZE" ? "Image is larger than 8 MB." : err.message || "Upload failed.";
        return res.status(400).json({ success: false, message: msg });
      }
      next();
    }),
  (req: Request, res: Response) => {
    const file = (req as any).file;
    if (!file?.path) return res.status(400).json({ success: false, message: "Choose a JPG, PNG or WebP image." });
    return res.json({ success: true, url: file.path });
  }
);

router.get("/selection/responses", listSelectionResponses);
router.get("/selection/responses/:id", getSelectionResponse);
router.patch("/selection/responses/:id/payment", updateSelectionPayment);

router.get("/intelligence/responses", listIntelligenceResponses);
router.get("/intelligence/responses/:id", getIntelligenceResponse);
router.patch("/intelligence/responses/:id/payment", updateIntelligencePayment);

router.get("/payments/summary", getPaymentSummary);
router.get("/payments", listPayments);

router.get("/bookings", listBookings);
router.patch("/bookings/:id", updateBooking);
router.delete("/bookings/:id", deleteBooking);

export default router;
