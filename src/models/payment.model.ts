import mongoose, { Document, Schema } from "mongoose";

/**
 * One online payment through SSLCOMMERZ.
 *
 * A payment is created before the customer is sent to the gateway (status
 * "initiated"), marked "paid" only after the SSLCOMMERZ validation API
 * confirms it, and "used" once the paid assessment is submitted, so one
 * payment unlocks exactly one attempt.
 */

export type PaymentProductType = "test" | "selection" | "iq" | "custom";
export type PaymentState = "initiated" | "paid" | "failed" | "cancelled";

export interface IPayment extends Document {
  tranId: string;
  /** Secret given only to the buyer's browser; proves they own this payment. */
  accessToken: string;
  productType: PaymentProductType;
  productSlug: string;
  productName: string;
  amount: number;
  currency: string;
  status: PaymentState;
  customer: { name: string; email: string; phone: string };
  userId?: string;
  /** Site the buyer started from (allow-listed); they are sent back there after paying. */
  returnOrigin?: string;

  sessionKey?: string;
  valId?: string;
  bankTranId?: string;
  cardType?: string;
  cardBrand?: string;
  cardIssuer?: string;
  storeAmount?: number;
  riskLevel?: string;
  riskTitle?: string;
  gatewayStatus?: string;
  failReason?: string;

  paidAt?: Date;
  usedAt?: Date;
  responseId?: mongoose.Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    tranId: { type: String, required: true, unique: true, index: true },
    accessToken: { type: String, required: true, select: false },
    productType: { type: String, enum: ["test", "selection", "iq", "custom"], required: true, index: true },
    productSlug: { type: String, required: true, index: true },
    productName: { type: String, default: "" },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "BDT" },
    status: { type: String, enum: ["initiated", "paid", "failed", "cancelled"], default: "initiated", index: true },
    customer: {
      name: { type: String, default: "" },
      email: { type: String, default: "" },
      phone: { type: String, default: "" },
    },
    userId: { type: String },
    returnOrigin: { type: String },

    sessionKey: String,
    valId: String,
    bankTranId: String,
    cardType: String,
    cardBrand: String,
    cardIssuer: String,
    storeAmount: Number,
    riskLevel: String,
    riskTitle: String,
    gatewayStatus: String,
    failReason: String,

    paidAt: { type: Date, index: true },
    usedAt: Date,
    responseId: { type: Schema.Types.ObjectId },
  },
  { timestamps: true }
);

paymentSchema.index({ status: 1, paidAt: -1 });

export default mongoose.model<IPayment>("Payment", paymentSchema);
