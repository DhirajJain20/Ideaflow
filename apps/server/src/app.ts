import { env } from "./env.js";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import {
  boardAiRouter,
  internalAiRouter,
  internalBoardObjectsRouter,
} from "./routes/ai.js";
import { authRouter } from "./routes/auth.js";
import { boardsRouter, shareRouter } from "./routes/boards.js";
import { commentsRouter } from "./routes/comments.js";
import { evalRouter } from "./routes/eval.js";
import { notificationsRouter } from "./routes/notifications.js";
import { objectsRouter } from "./routes/objects.js";
import { snapshotsRouter } from "./routes/snapshots.js";
import { workspacesRouter } from "./routes/workspaces.js";

export function createApp() {
  const app = express();
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  );
  app.use(express.json());

  app.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      service: "server",
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/eval", evalRouter);
  app.use("/api/workspaces", workspacesRouter);
  app.use("/api/internal", internalAiRouter);
  // Mount internal X-Internal-Secret route BEFORE requireAuth routers on /api/boards
  app.use("/api/boards", internalBoardObjectsRouter);
  app.use("/api/boards", boardAiRouter);
  app.use("/api/boards", objectsRouter);
  app.use("/api/boards", snapshotsRouter);
  app.use("/api/boards", commentsRouter);
  app.use("/api/boards", boardsRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/share", shareRouter);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Not found" });
  });

  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (
        err instanceof SyntaxError &&
        "status" in err &&
        (err as { status?: number }).status === 400 &&
        "body" in err
      ) {
        res.status(400).json({ error: "Invalid JSON body" });
        return;
      }

      if (err instanceof ZodError) {
        res.status(400).json({
          error: "Validation failed",
          details: err.flatten(),
        });
        return;
      }

      console.error("[mirro/server] Unhandled error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  );

  return app;
}

export const app = createApp();
