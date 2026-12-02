import "dotenv/config";

import app from "./app";
import connectDB from "./config/db";
import { startRetentionJob } from "./utils/retention";


const PORT = process.env.PORT || 5000;

/** Payments and report emails send people to these URLs; localhost on a live server breaks both. */
function warnOnLocalUrls() {
  const live = process.env.NODE_ENV === "production" || String(process.env.SSLCZ_IS_LIVE).toLowerCase() === "true";
  for (const key of ["FRONTEND_URL", "BACKEND_URL"]) {
    const v = process.env[key] || "";
    if (!v) console.warn(`⚠ ${key} is not set. Payment redirects and report links will use localhost.`);
    else if (live && /localhost|127\.0\.0\.1/.test(v)) console.warn(`⚠ ${key}=${v} points to localhost on a live server.`);
  }
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) {
    console.warn("⚠ BREVO_API_KEY / BREVO_SENDER_EMAIL not set: report emails will not be sent.");
  }
}

const startServer = async () => {
  warnOnLocalUrls();
  await connectDB();

  // Privacy Policy §19: delete reports one year after generation
  startRetentionJob();

  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
};

startServer();