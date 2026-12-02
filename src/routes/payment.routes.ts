import { Router, urlencoded } from "express";
import {
  initPayment,
  paymentCancel,
  paymentFail,
  paymentIpn,
  paymentStatus,
  paymentSuccess,
} from "../controllers/payment.controller";

/** Mounted at /api/payments */
const router = Router();

// SSLCOMMERZ posts form data to these four
const form = urlencoded({ extended: false });
router.post("/success", form, paymentSuccess);
router.post("/fail", form, paymentFail);
router.post("/cancel", form, paymentCancel);
router.post("/ipn", form, paymentIpn);

router.post("/init", initPayment);
router.get("/:tranId/status", paymentStatus);

export default router;
