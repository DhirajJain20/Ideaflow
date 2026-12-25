import { Router } from "express";
import * as Y from "yjs";
import { z } from "zod";
import { getObjectsMap, listBoardObjects } from "@mirro/shared";
import { prisma } from "../db.js";
import { asyncHandler, parseBody, uuidSchema } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";
import { requireBoardRole } from "../middleware/rbac.js";
import { withBoardConnection } from "../sync/hocuspocus.js";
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

snapshotsRouter.get(
  "/:boardId/snapshots/:snapshotId/preview",
  requireBoardRole(["owner", "editor", "commenter", "viewer"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    const snapshotId = req.params.snapshotId;

    if (!boardId || !snapshotId || !uuidSchema.safeParse(snapshotId).success) {
      res.status(404).json({ error: "Snapshot not found" });
      return;
    }

    const snapshot = await prisma.boardSnapshot.findFirst({
      where: { id: snapshotId, boardId },
      select: {
        id: true,
        label: true,
        createdAt: true,
        state: true,
      },
    });

    if (!snapshot) {
      res.status(404).json({ error: "Snapshot not found" });
      return;
    }

    const tempDoc = new Y.Doc();
    try {
      Y.applyUpdate(tempDoc, new Uint8Array(snapshot.state));
      const objects = listBoardObjects(tempDoc);

      res.status(200).json({
        id: snapshot.id,
        label: snapshot.label,
        createdAt: snapshot.createdAt.toISOString(),
        objectCount: objects.length,
        objects,
      });
    } finally {
      tempDoc.destroy();
    }
  })
);

snapshotsRouter.post(
  "/:boardId/snapshots/:snapshotId/restore",
  requireBoardRole(["owner"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    const snapshotId = req.params.snapshotId;

    if (!boardId || !snapshotId || !uuidSchema.safeParse(snapshotId).success) {
      res.status(404).json({ error: "Snapshot not found" });
      return;
    }

    const snapshot = await prisma.boardSnapshot.findFirst({
      where: { id: snapshotId, boardId },
      select: {
        id: true,
        label: true,
        createdAt: true,
        state: true,
      },
    });

    if (!snapshot) {
      res.status(404).json({ error: "Snapshot not found" });
      return;
    }

    // 1. Safety checkpoint before mutating the live document
    await compactBoardIfNeeded(boardId, {
      force: true,
      label: "Before restore",
      createdById: req.user?.id,
    });

    // 2. Decode target snapshot into an isolated Y.Doc
    const targetDoc = new Y.Doc();
    let restoredObjectCount = 0;

    try {
      Y.applyUpdate(targetDoc, new Uint8Array(snapshot.state));
      const targetObjects = getObjectsMap(targetDoc);
      restoredObjectCount = targetObjects.size;

      // 3. Diff targetObjects into the live Hocuspocus Y.Doc in ONE atomic transaction
      await withBoardConnection(
        boardId,
        { user: req.user, role: req.boardRole },
        async (connection) => {
          await connection.transact((liveDoc) => {
            const liveObjects = getObjectsMap(liveDoc);

            // Delete keys absent from targetObjects
            const keysToDelete: string[] = [];
            liveObjects.forEach((_val, key) => {
              if (!targetObjects.has(key)) {
                keysToDelete.push(key);
              }
            });
            for (const key of keysToDelete) {
              liveObjects.delete(key);
            }

            // Insert missing maps or sync keys field-by-field on existing nested maps
            targetObjects.forEach((targetVal, id) => {
              if (!(targetVal instanceof Y.Map)) return;

              const existingVal = liveObjects.get(id);
              if (!(existingVal instanceof Y.Map)) {
                const cloned = new Y.Map<unknown>();
                targetVal.forEach((v, k) => {
                  cloned.set(k, v);
                });
                liveObjects.set(id, cloned);
                return;
              }

              const fieldKeysToDelete: string[] = [];
              existingVal.forEach((_v, k) => {
                if (!targetVal.has(k)) {
                  fieldKeysToDelete.push(k);
                }
              });
              for (const k of fieldKeysToDelete) {
                existingVal.delete(k);
              }

              targetVal.forEach((v, k) => {
                if (existingVal.get(k) !== v) {
                  existingVal.set(k, v);
                }
              });
            });
          });
        }
      );
    } finally {
      targetDoc.destroy();
    }

    // 4. Record a checkpoint reflecting the restored state (older snapshots preserved)
    const restoreLabel = `Restored: ${snapshot.label || snapshot.createdAt.toISOString()}`;
    await compactBoardIfNeeded(boardId, {
      force: true,
      label: restoreLabel,
      createdById: req.user?.id,
    });

    res.status(200).json({
      restoredFromId: snapshot.id,
      objectCount: restoredObjectCount,
    });
  })
);
