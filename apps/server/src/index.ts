import { env } from "./env.js";
import { closeAiQueue } from "./ai/queue.js";
import { app } from "./app.js";
import { prisma } from "./db.js";
import { hocuspocusServer } from "./sync/hocuspocus.js";

const httpServer = app.listen(env.API_PORT, () => {
  console.log(`[mirro/server] REST API listening on http://localhost:${env.API_PORT}`);
});

void hocuspocusServer
  .listen()
  .then(() => {
    console.log(
      `[mirro/server] Hocuspocus WS listening on ws://localhost:${env.WS_PORT}`
    );
  })
  .catch((err) => {
    console.error("[mirro/server] Failed to start Hocuspocus:", err);
    process.exit(1);
  });

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[mirro/server] Received ${signal}, shutting down gracefully...`);

  const forceExitTimer = setTimeout(() => {
    console.error("[mirro/server] Forced shutdown after timeout.");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    // Ensure any documents opened without WebSocket clients (e.g. direct connections)
    // are unloaded before destroy(), since Hocuspocus v2 destroy() waits for count === 0.
    for (const doc of Array.from(hocuspocusServer.documents.values())) {
      await hocuspocusServer.unloadDocument(doc);
    }

    await hocuspocusServer.destroy();

    await new Promise<void>((resolve, reject) => {
      httpServer.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    await closeAiQueue();
    await prisma.$disconnect();
    console.log("[mirro/server] Shutdown complete.");
    process.exit(0);
  } catch (err) {
    console.error("[mirro/server] Error during shutdown:", err);
    process.exit(1);
  }
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

export { app, hocuspocusServer };
