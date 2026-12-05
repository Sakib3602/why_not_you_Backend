// Updates only the cover images of three instruments; nothing else is touched.
// Run: npm run update-covers
import dotenv from "dotenv";
import mongoose from "mongoose";
import Instrument from "../models/instrument.model";

dotenv.config();

const COVERS: Record<string, string> = {
  "pcs-bd": "https://res.cloudinary.com/dpwuivub7/image/upload/v1796459931/fc1df6ae-b837-48c1-b4ed-b71c9a62e4b2_t8tq2t.jpg",
  "rrs-24": "https://res.cloudinary.com/dpwuivub7/image/upload/v1796459929/fc160eca-3376-47db-9985-08f45190b44b_rgkm0y.jpg",
  "mcrrs-bd": "https://res.cloudinary.com/dpwuivub7/image/upload/v1796459927/3381a35a-cdde-4c7b-8a53-685625289a5e_lpvwkg.jpg",
};

async function run() {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error("MONGO_URI is missing in .env file");
  await mongoose.connect(uri);
  try {
    for (const [slug, url] of Object.entries(COVERS)) {
      const r = await Instrument.updateOne(
        { instrumentSlug: slug },
        { $set: { coverImage: url, "data.coverImage": url } }
      );
      console.log(r.matchedCount ? `✅ ${slug}: cover updated` : `⚠️ ${slug}: not found in database`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error("❌ Failed:", err);
  process.exitCode = 1;
});
