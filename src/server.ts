import "dotenv/config";

import app from "./app";
import connectDB from "./config/db";
import { startRetentionJob } from "./utils/retention";


const PORT = process.env.PORT || 5000;

const startServer = async () => {
  await connectDB();

  // Privacy Policy §19: delete reports one year after generation
  startRetentionJob();

  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
};

startServer();