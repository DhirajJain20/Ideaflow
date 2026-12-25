import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler, parseBody } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";
import { requireBoardRole } from "../middleware/rbac.js";
import {
  COMPACTION_THRESHOLD,
  compactBoardIfNeeded,
  countObjectsInState,
} from "../sync/persistence.js";

const CreateSnapshotSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
});

export const snapshotsRouter = Router();

snapshotsRouter.use(requireAuth);

snapshotsRouter.get(
  "/:boardId/snapshots",
  requireBoardRole(["owner", "editor", "commenter", "viewer"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const rows = await prisma.boardSnapshot.findMany({
      where: { boardId },
      orderBy: [{ createdAt: "desc" }, { lastUpdateId: "desc" }],
      select: {
        id: true,
        label: true,
        createdAt: true,
        lastUpdateId: true,
        state: true,
        createdBy: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    const latestLastUpdateId = rows[0]?.lastUpdateId ?? 0n;

    const pendingUpdatesCount = await prisma.boardUpdate.count({
      where: {
        boardId,
        id: { gt: latestLastUpdateId },
      },
    });

    // Serialize strictly without raw BigInt or binary state Buffer
    const snapshots = rows.map((row) => ({
      id: row.id,
      label: row.label,
      createdAt: row.createdAt.toISOString(),
      lastUpdateId: row.lastUpdateId.toString(),
      sizeBytes: row.state.byteLength,
      objectCount: countObjectsInState(row.state),
      createdBy: row.createdBy,
    }));

    res.status(200).json({
      snapshots,
      pendingUpdatesCount,
      compactionThreshold: COMPACTION_THRESHOLD,
    });
  })
);

snapshotsRouter.post(
  "/:boardId/snapshots",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const data = parseBody(CreateSnapshotSchema, req.body ?? {}, res);
    if (!data) return;

    const snapshot = await compactBoardIfNeeded(boardId, {
      force: true,
      label: data.label,
      createdById: req.user?.id,
    });

    if (!snapshot) {
      res.status(500).json({ error: "Failed to create snapshot" });
      return;
    }

    res.status(201).json({ snapshot });
  })
);
