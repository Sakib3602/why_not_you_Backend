import mongoose, { Document, Schema } from "mongoose";

export interface IUser extends Document {
  name: string;
  email: string;
  password: string;
  role: string; 
  // Terms §5 and Privacy §7: recorded at sign-up
  ageConfirmed?: boolean;
  termsAcceptedAt?: Date;
  termsVersion?: string;
  privacyVersion?: string;
}

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },

    password: {
      type: String,
      required: true,
    },

    role: {
      type: String,
      default: "USER",
    },

    ageConfirmed: { type: Boolean },
    termsAcceptedAt: { type: Date },
    termsVersion: { type: String },
    privacyVersion: { type: String },
  },
  {
    timestamps: true, 
  }
);

const User = mongoose.model<IUser>("User", userSchema);

export default User;