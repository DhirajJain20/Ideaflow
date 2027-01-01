import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import {
  AiJobProgressSchema,
  ClusterRequestSchema,
  CreateAiJobSchema,
  DiagramRequestSchema,
  InternalAiApplySchema,
  SummaryRequestSchema,
  createBoardObjectInDoc,
  getObjectsMap,
  listBoardObjects,
  patchBoardObjectInDoc,
  redoAiActionInDoc,
  undoAiActionInDoc,
  upsertAiActionInDoc,
  yMapToBoardObject,
  type AiActionPatch,
  type ToggleAiActionResult,
} from "@mirro/shared";
import { aiQueue } from "../ai/queue.js";
import { env } from "../env.js";
import { asyncHandler, parseBody, uuidSchema } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";
import { requireBoardRole } from "../middleware/rbac.js";
import { withBoardConnection } from "../sync/hocuspocus.js";

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function requireInternalSecret(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const configured = env.INTERNAL_SERVICE_SECRET;
  const provided = req.header("X-Internal-Secret")?.trim() ?? "";

  if (!configured || !provided || !timingSafeEquals(provided, configured)) {
    res.status(401).json({ error: "Unauthorized internal request" });
    return;
  }

  next();
}

export const boardAiRouter = Router();
boardAiRouter.use(requireAuth);

boardAiRouter.post(
  "/:boardId/ai/jobs",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId || !req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const data = parseBody(CreateAiJobSchema, req.body, res);
    if (!data) return;

    const job = await aiQueue.add(data.type, {
      boardId,
      userId: req.user.id,
      type: data.type,
      ...(data.payload !== undefined ? { payload: data.payload } : {}),
    });

    res.status(202).json({
      jobId: String(job.id),
      status: "queued",
    });
  })
);

boardAiRouter.post(
  "/:boardId/ai/cluster",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId || !req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const data = parseBody(ClusterRequestSchema, req.body ?? {}, res);
    if (!data) return;

    const job = await aiQueue.add("cluster", {
      boardId,
      userId: req.user.id,
      type: "cluster",
      payload: data.objectIds !== undefined ? { objectIds: data.objectIds } : {},
    });

    res.status(202).json({
      jobId: String(job.id),
      status: "queued",
    });
  })
);

boardAiRouter.post(
  "/:boardId/ai/diagram",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId || !req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const data = parseBody(DiagramRequestSchema, req.body, res);
    if (!data) return;

    const job = await aiQueue.add("diagram", {
      boardId,
      userId: req.user.id,
      type: "diagram",
      payload: {
        prompt: data.prompt,
        ...(data.originX !== undefined ? { originX: data.originX } : {}),
        ...(data.originY !== undefined ? { originY: data.originY } : {}),
      },
    });

    res.status(202).json({
      jobId: String(job.id),
      status: "queued",
    });
  })
);

boardAiRouter.post(
  "/:boardId/ai/summary",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId || !req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const data = parseBody(SummaryRequestSchema, req.body ?? {}, res);
    if (!data) return;

    const job = await aiQueue.add("summary", {
      boardId,
      userId: req.user.id,
      type: "summary",
      payload: {
        addToCanvas: data.addToCanvas,
      },
    });

    res.status(202).json({
      jobId: String(job.id),
      status: "queued",
    });
  })
);

boardAiRouter.post(
  "/:boardId/ai/actions/:actionId/undo",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    const actionId = req.params.actionId;
    if (!boardId || !actionId || !req.user) {
      res.status(404).json({ error: "Action not found" });
      return;
    }

    let result: ToggleAiActionResult | null = null;
    await withBoardConnection(
      boardId,
      { user: req.user, role: req.boardRole },
      async (connection) => {
        await connection.transact((doc) => {
          result = undoAiActionInDoc(doc, actionId);
        });
      }
    );

    if (!result) {
      res.status(404).json({ error: "AI action not found" });
      return;
    }

    const resolved = result as ToggleAiActionResult;
    res.status(200).json({
      actionId,
      undone: true,
      changed: resolved.changed,
      action: resolved.action,
    });
  })
);

boardAiRouter.post(
  "/:boardId/ai/actions/:actionId/redo",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    const actionId = req.params.actionId;
    if (!boardId || !actionId || !req.user) {
      res.status(404).json({ error: "Action not found" });
      return;
    }

    let result: ToggleAiActionResult | null = null;
    await withBoardConnection(
      boardId,
      { user: req.user, role: req.boardRole },
      async (connection) => {
        await connection.transact((doc) => {
          result = redoAiActionInDoc(doc, actionId);
        });
      }
    );

    if (!result) {
      res.status(404).json({ error: "AI action not found" });
      return;
    }

    const resolved = result as ToggleAiActionResult;
    res.status(200).json({
      actionId,
      undone: false,
      changed: resolved.changed,
      action: resolved.action,
    });
  })
);

boardAiRouter.get(
  "/:boardId/ai/jobs/:jobId",
  requireBoardRole(["owner", "editor", "commenter", "viewer"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    const jobId = req.params.jobId;
    if (!boardId || !jobId) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const job = await aiQueue.getJob(jobId);
    if (!job || job.data.boardId !== boardId) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const state = await job.getState();
    const parsedProgress = AiJobProgressSchema.safeParse(job.progress);
    const progress = parsedProgress.success
      ? parsedProgress.data.percent
      : typeof job.progress === "number"
        ? job.progress
        : state === "completed"
          ? 100
          : 0;
    const step = parsedProgress.success
      ? parsedProgress.data.step
      : state === "completed"
        ? "Completed"
        : state === "failed"
          ? "Failed"
          : state === "active"
            ? "Processing..."
            : "Queued";

    res.status(200).json({
      jobId: String(job.id),
      status: state,
      progress,
      step,
      result: state === "completed" ? (job.returnvalue ?? null) : null,
      error: state === "failed" ? (job.failedReason ?? "Job failed") : null,
    });
  })
);

export const internalBoardObjectsRouter = Router();

internalBoardObjectsRouter.get(
  "/:boardId/objects-internal",
  requireInternalSecret,
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId || !uuidSchema.safeParse(boardId).success) {
      res.status(400).json({ error: "Invalid boardId" });
      return;
    }

    const objects = await withBoardConnection(
      boardId,
      { user: { id: "internal-worker", email: "worker@mirro.local" }, role: "owner" },
      async (connection) => {
        if (!connection.document) {
          throw new Error(`Document unavailable for board ${boardId}`);
        }
        return listBoardObjects(connection.document);
      }
    );

    res.status(200).json({ objects });
  })
);

export const internalAiRouter = Router();
internalAiRouter.use(requireInternalSecret);

internalAiRouter.post(
  "/ai/apply",
  asyncHandler(async (req, res) => {
    const data = parseBody(InternalAiApplySchema, req.body, res);
    if (!data) return;

    const createdIds: string[] = [];
    const updatedIds: string[] = [];

    await withBoardConnection(
      data.boardId,
      {
        user: { id: data.triggeredByUserId, email: "worker@mirro.local" },
        role: "owner",
      },
      async (connection) => {
        await connection.transact((doc) => {
          const objectsMap = getObjectsMap(doc);
          const patches: AiActionPatch[] = [];

          for (const item of data.creates ?? []) {
            const newId = createBoardObjectInDoc(
              doc,
              item.object,
              item.id,
              data.triggeredByUserId
            );
            const yObj = objectsMap.get(newId);
            const after = yObj ? { ...yMapToBoardObject(yObj) } : null;
            patches.push({ id: newId, before: null, after });
            createdIds.push(newId);
          }

          for (const item of data.updates ?? []) {
            const existing = objectsMap.get(item.id);
            if (!existing) continue;

            const before = { ...yMapToBoardObject(existing) };
            const updated = patchBoardObjectInDoc(
              doc,
              item.id,
              item.patch,
              data.triggeredByUserId
            );
            if (updated) {
              patches.push({
                id: item.id,
                before,
                after: { ...updated },
              });
              updatedIds.push(item.id);
            }
          }

          upsertAiActionInDoc(doc, {
            actionId: data.actionId,
            type: data.type,
            label: data.label,
            triggeredByUserId: data.triggeredByUserId,
            createdAt: Date.now(),
            undone: false,
            patches,
            ...(data.summaryData !== undefined
              ? { summaryData: data.summaryData }
              : {}),
          });
        });
      }
    );

    res.status(200).json({
      applied: true,
      actionId: data.actionId,
      createdIds,
      updatedIds,
    });
  })
);
