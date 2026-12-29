import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load repo root .env (works whether started from repo root or apps/worker).
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

const rawProvider = (process.env.AI_PROVIDER ?? "gemini").trim().toLowerCase();
const aiProvider: "gemini" | "mock" =
  rawProvider === "mock" ? "mock" : "gemini";

export const workerEnv = {
  REDIS_URL: process.env.REDIS_URL?.trim() || "redis://localhost:6379",
  GEMINI_API_KEY: process.env.GEMINI_API_KEY?.trim() ?? "",
  GEMINI_MODEL:
    process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
  AI_PROVIDER: aiProvider,
  INTERNAL_SERVICE_SECRET: process.env.INTERNAL_SERVICE_SECRET?.trim() ?? "",
  API_INTERNAL_URL:
    process.env.API_INTERNAL_URL?.trim() || "http://localhost:4000",
} as const;
