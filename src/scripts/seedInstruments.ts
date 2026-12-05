
import dotenv from "dotenv";
import mongoose from "mongoose";
import fs from "fs";
import path from "path";

import Instrument from "../models/instrument.model";

dotenv.config();

async function seed() {
  try {
    const mongoUri = process.env.MONGO_URI;

    if (!mongoUri) {
      throw new Error("MONGO_URI is missing in .env file");
    }

    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB");

    const files = [
      {
        file: "cfi-bd.config.json",
        slug: "cfi-bd",
        scoringType: "vector_matching",
        price: 200,
        coverImage: "https://res.cloudinary.com/wnbhqu1g/image/upload/v1796185572/WhatsApp_Image_2026-11-09_at_12.12.51_AM.jpg",
      },
      {
        file: "Fadss.config.json",
        slug: "fadss",
        scoringType: "sum_and_band",
        price: 200,
        coverImage: "https://res.cloudinary.com/wnbhqu1g/image/upload/v1796185613/WhatsApp_Image_2026-11-08_at_11.49.14_PM_1.jpg",
      },
      {
        file: "pcs-bd.config.json",
        slug: "pcs-bd",
        scoringType: "domain_pomp_composite",
        price: 200,
        coverImage: "https://res.cloudinary.com/dpwuivub7/image/upload/v1796459931/fc1df6ae-b837-48c1-b4ed-b71c9a62e4b2_t8tq2t.jpg",
      },
      {
        file: "rrs-24.config.json",
        slug: "rrs-24",
        scoringType: "domain_mean_average",
        price: 200,
        coverImage: "https://res.cloudinary.com/dpwuivub7/image/upload/v1796459929/fc160eca-3376-47db-9985-08f45190b44b_rgkm0y.jpg",
      },
      {
        file: "mcrrs-bd.config.json",
        slug: "mcrrs-bd",
        scoringType: "mcrrs_triage",
        price: 200,
        coverImage: "https://res.cloudinary.com/dpwuivub7/image/upload/v1796459927/3381a35a-cdde-4c7b-8a53-685625289a5e_lpvwkg.jpg",
      },
    ];

    for (const f of files) {
      const filePath = path.resolve(
        __dirname,
        "..",
        "data",
        f.file
      );

      if (!fs.existsSync(filePath)) {
        throw new Error(`Config file not found: ${filePath}`);
      }

      const raw = fs.readFileSync(filePath, "utf-8");
      const fullJson = JSON.parse(raw);

      await Instrument.findOneAndUpdate(
        { instrumentSlug: f.slug },
        {
          $set: {
            instrumentSlug: f.slug,
            instrumentName: fullJson.instrumentName,
            description: fullJson.description || { bn: "" },
            coverImage: f.coverImage || fullJson.coverImage || "",
            scoringType: f.scoringType,
            version: fullJson.version || "1.0",
            price: f.price,
            estimatedMinutes: fullJson.estimatedMinutes,
            itemCount: fullJson.itemCount,
            isActive: true,
            data: fullJson,
          },
        },
        {
          upsert: true,
          returnDocument: "after",
          runValidators: true,
        }
      );

      console.log(`✅ Seeded: ${f.slug}`);
    }

    console.log("✅ All instruments seeded successfully.");
  } catch (error) {
    console.error("❌ Seed failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB");
  }
}

seed();
