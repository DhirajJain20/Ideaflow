import { workerEnv } from "./env.js";
import { Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import type { AiJobData, AiJobProgress } from "@mirro/shared";
import { handleClusterJob } from "./handlers/cluster.js";
import { handleDiagramJob } from "./handlers/diagram.js";
import { handleSummaryJob } from "./handlers/summary.js";

const AI_QUEUE_NAME = "mirro-ai";

const connection = new Redis(workerEnv.REDIS_URL, {
  maxRetriesPerRequest: null,
});

connection.on("error", (err) => {
  console.error("[mirro/worker] Redis connection error:", err.message);
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function setProgress(job: Job<AiJobData>, progress: AiJobProgress) {
  await job.updateProgress(progress);
}

async function processJob(job: Job<AiJobData>): Promise<unknown> {
  const { type, boardId } = job.data;

  switch (type) {
    case "ping": {
      await setProgress(job, {
        percent: 20,
        step: "Worker picked up ping job",
      });
      await sleep(300);

      await setProgress(job, {
        percent: 60,
        step: `Checking ${workerEnv.AI_PROVIDER} provider config`,
      });
      await sleep(300);

      await setProgress(job, {
        percent: 100,
        step: "Worker ready",
      });

      return {
        pong: true,
        boardId,
        model: workerEnv.GEMINI_MODEL,
        provider: workerEnv.AI_PROVIDER,
      };
    }

    case "cluster":
      return handleClusterJob(job);

    case "diagram":
      return handleDiagramJob(job);

    case "summary":
      return handleSummaryJob(job);

    default:
      throw new Error(`Unsupported AI job type: ${String(type)}`);
  }
}

const worker = new Worker<AiJobData>(AI_QUEUE_NAME, processJob, {
  connection,
  concurrency: 3,
});

worker.on("ready", () => {
  console.log(
    `[mirro/worker] Listening on queue "${AI_QUEUE_NAME}" (provider=${workerEnv.AI_PROVIDER}, model=${workerEnv.GEMINI_MODEL})`
  );
});

worker.on("completed", (job) => {
  console.log(
    `[mirro/worker] Job ${String(job.id)} (${job.data.type}) completed`
  );
});

worker.on("failed", (job, err) => {
  console.error(
    `[mirro/worker] Job ${String(job?.id)} (${job?.data.type}) failed:`,
    err.message
  );
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[mirro/worker] Received ${signal}, shutting down...`);
  try {
    await worker.close();
    await connection.quit();
    process.exit(0);
  } catch (err) {
    console.error("[mirro/worker] Error during shutdown:", err);
    process.exit(1);
  }
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
