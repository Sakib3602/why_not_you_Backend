import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";
import cloudinary from "../config/cloudinary";

// Cover images for assessments (online tests, selection batteries, intelligence tests)
const storage = new CloudinaryStorage({
  cloudinary,
  params: async () => ({
    folder: "why-not-you/covers",
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
    transformation: [{ width: 1920, crop: "limit" }],
  }),
});

const coverUpload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB
});

export default coverUpload;
