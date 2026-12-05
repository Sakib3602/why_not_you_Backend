import express from "express";
import cors from "cors";
import instrumentRoutes from "./routes/Instrument.routes";
import authRoutes from "./routes/auth.routes";
import cookieParser from "cookie-parser";
import amBatteryRoutes from "./routes/Ambattery.routes";
import imageQuizRoutes from "./routes/imageQuiz.routes";
import comingSoonRoutes from "./routes/comingSoon.routes";
import adminDashboardRoutes from "./routes/AdminDashboard.routes";
import adminSubmissionRoutes, { bookingPublicRoutes } from "./routes/adminSubmissions.routes";
import paymentRoutes from "./routes/payment.routes";
const app = express();

app.use(
  cors({
    origin: ["http://localhost:5173", "https://whynotyoupsy.com", "https://www.whynotyoupsy.com"], 
    credentials: true, 
  })
);

// Default limit is 100kb — bilingual assessment questions/scoring/results exceed that (413).
app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());


app.get("/", (req, res) => {
  res.json({
    message: "API is running",
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/instruments", instrumentRoutes);
app.use("/api/am-battery", amBatteryRoutes);
app.use("/api/image-quiz", imageQuizRoutes);
app.use("/api/coming-soon", comingSoonRoutes);
app.use("/api/admin/dashboard", adminDashboardRoutes);
app.use("/api/bookings", bookingPublicRoutes);
app.use("/api/payments", paymentRoutes);
// After /api/admin/dashboard: this router applies isAdmin to everything under /api/admin
app.use("/api/admin", adminSubmissionRoutes);

export default app;

