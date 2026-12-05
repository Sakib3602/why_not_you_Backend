import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";

import User from "../models/user.model";
import { ASSESSMENT_EDITOR } from "../middleware/auth.middleware";

/**
 * Creates the second admin login, limited to the custom-assessment pages
 * (build, test run, publish). It cannot open payments, users, submissions
 * or any other setting.
 *
 *   npm run create-editor -- <email> "<name>" <password>
 *
 * Run again with the same email to reset the password. An existing ADMIN
 * account is never downgraded.
 */
async function main() {
  const [email, name, password] = process.argv.slice(2);
  if (!email || !name || !password) {
    console.error('Usage: npm run create-editor -- <email> "<name>" <password>');
    process.exit(1);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That is not a valid email address.");
  if (password.length < 8) throw new Error("Use a password of at least 8 characters.");
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is missing in .env");

  await mongoose.connect(process.env.MONGO_URI);
  const hashed = await bcrypt.hash(password, 10);
  const existing = await User.findOne({ email: email.toLowerCase().trim() });

  if (existing?.role === "ADMIN") {
    throw new Error(`${email} is already the main admin; use a different email for the assessment-only login.`);
  }
  if (existing) {
    existing.name = name;
    existing.password = hashed;
    existing.role = ASSESSMENT_EDITOR;
    await existing.save();
    console.log(`Updated ${existing.email}: assessment-only login, new password set.`);
  } else {
    const u = await User.create({ name, email, password: hashed, role: ASSESSMENT_EDITOR });
    console.log(`Created ${u.email}: assessment-only login.`);
  }
}

main()
  .catch((err) => {
    console.error(err.message || err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
