import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load repo root .env (works whether started from repo root or apps/server).
// Existing process.env values are never overwritten.
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

const nodeEnv = process.env.NODE_ENV ?? "development";
const isProduction = nodeEnv === "production";

const rawJwtSecret = process.env.JWT_SECRET?.trim();
let jwtSecret: string;

if (rawJwtSecret && rawJwtSecret.length > 0) {
  jwtSecret = rawJwtSecret;
} else if (isProduction) {
  throw new Error("Missing required environment variable: JWT_SECRET");
} else {
  console.warn(
    "[mirro/server] WARNING: JWT_SECRET is not set; using insecure dev fallback secret."
  );
  jwtSecret = "dev-secret-change-me";
}

function parsePort(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw !== undefined && raw !== "" ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new Error(`Invalid ${name} value: ${String(raw)}`);
  }
  return value;
}

function parsePositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw !== undefined && raw !== "" ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid ${name} value: ${String(raw)}`);
  }
  return value;
}

export const env = {
  NODE_ENV: nodeEnv,
  IS_PRODUCTION: isProduction,
  JWT_SECRET: jwtSecret,
  REDIS_URL: process.env.REDIS_URL?.trim() || "redis://localhost:6379",
  INTERNAL_SERVICE_SECRET: process.env.INTERNAL_SERVICE_SECRET?.trim() ?? "",
  API_INTERNAL_URL:
    process.env.API_INTERNAL_URL?.trim() || "http://localhost:4000",
  API_PORT: parsePort("API_PORT", 4000),
  WS_PORT: parsePort("WS_PORT", 4001),
  COMPACTION_THRESHOLD: parsePositiveInt("COMPACTION_THRESHOLD", 50),
  ENABLE_EVAL_HOOKS: process.env.ENABLE_EVAL_HOOKS === "true",
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN ?? "http://localhost:5173",
} as const;
