import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";
import cloudinary from "../config/cloudinary";

// Coming Soon assessment-এর কভার ছবি — আলাদা ফোল্ডারে যাবে
const storage = new CloudinaryStorage({
  cloudinary,
  params: async () => ({
    folder: "why-not-you/coming-soon",
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
    transformation: [{ width: 1600, crop: "limit" }],
  }),
});

const comingSoonUpload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB
});

export default comingSoonUpload;
