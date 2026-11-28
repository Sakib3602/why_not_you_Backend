import mongoose, { Document, Schema, Types } from "mongoose";

export type BookingServiceType = "counselling" | "art_therapy";
export type BookingStatus = "new" | "contacted" | "confirmed" | "completed" | "cancelled";

export interface IBooking extends Document {
  serviceType: BookingServiceType;
  name: string;
  phone: string;
  specialist?: string;
  concern?: string;
  days: string[];
  times: string[];
  language: string[];
  status: BookingStatus;
  adminNote?: string;
  consentAck: boolean;
  consentId?: Types.ObjectId;
  userId?: Types.ObjectId;
  /**
   * Privacy Policy §19: booking details are kept one year after the service
   * ends. Starts at one year from the request and is pushed forward when the
   * booking is completed or cancelled. MongoDB's TTL index deletes the record.
   */
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const bookingSchema = new Schema<IBooking>(
  {
    serviceType: { type: String, enum: ["counselling", "art_therapy"], required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    phone: { type: String, required: true, trim: true, maxlength: 40 },
    specialist: { type: String, trim: true, maxlength: 200 },
    concern: { type: String, trim: true, maxlength: 4000 },
    days: { type: [String], default: [] },
    times: { type: [String], default: [] },
    language: { type: [String], default: [] },
    status: {
      type: String,
      enum: ["new", "contacted", "confirmed", "completed", "cancelled"],
      default: "new",
    },
    adminNote: { type: String, trim: true, maxlength: 4000 },
    consentAck: { type: Boolean, required: true },
    consentId: { type: Schema.Types.ObjectId, ref: "Consent" },
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

bookingSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
bookingSchema.index({ status: 1, createdAt: -1 });
bookingSchema.index({ serviceType: 1, createdAt: -1 });

const Booking = mongoose.model<IBooking>("Booking", bookingSchema);

export default Booking;
