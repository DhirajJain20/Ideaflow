import { Queue } from "bullmq";
import { Redis } from "ioredis";
import type { AiJobData } from "@mirro/shared";
import { env } from "../env.js";

export const AI_QUEUE_NAME = "mirro-ai" as const;

export const redisConnection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

redisConnection.on("error", (err) => {
  console.error("[mirro/server] Redis connection error:", err.message);
});

export const aiQueue = new Queue<AiJobData>(AI_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: { age: 3600, count: 500 },
    removeOnFail: { age: 3600, count: 500 },
  },
});

export async function closeAiQueue(): Promise<void> {
  await aiQueue.close();
  await redisConnection.quit();
}
