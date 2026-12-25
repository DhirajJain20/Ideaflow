import * as Y from "yjs";
import { getObjectsMap } from "@mirro/shared";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { uuidSchema } from "../lib/http.js";

export const COMPACTION_THRESHOLD = env.COMPACTION_THRESHOLD;

export interface LoadedBoardState {
  snapshotId: string | null;
  lastUpdateId: bigint;
  appliedUpdateCount: number;
}

export interface SnapshotSummary {
  id: string;
  label: string | null;
  createdAt: string;
  lastUpdateId: string;
  sizeBytes: number;
  objectCount: number;
  createdBy: {
    id: string;
    name: string;
  } | null;
}

export interface CompactBoardOptions {
  force?: boolean;
  label?: string;
  createdById?: string;
}

// Per-board compaction lock so concurrent writes crossing COMPACTION_THRESHOLD
// never double-compact the same board.
const activeCompactions = new Map<string, Promise<SnapshotSummary | null>>();

export function countObjectsInState(state: Uint8Array | Buffer): number {
  const tempDoc = new Y.Doc();
  try {
    Y.applyUpdate(tempDoc, new Uint8Array(state));
    return getObjectsMap(tempDoc).size;
  } finally {
    tempDoc.destroy();
  }
}

export async function loadBoardStateIntoDoc(
  boardId: string,
  doc: Y.Doc
): Promise<LoadedBoardState> {
  if (!uuidSchema.safeParse(boardId).success) {
    return { snapshotId: null, lastUpdateId: 0n, appliedUpdateCount: 0 };
  }

  // RepeatableRead ensures a concurrent compaction deleting BoardUpdate rows
  // cannot race between reading the latest snapshot and reading newer updates.
  const { snapshot, updates } = await prisma.$transaction(
    async (tx) => {
      const latestSnapshot = await tx.boardSnapshot.findFirst({
        where: { boardId },
        orderBy: [{ createdAt: "desc" }, { lastUpdateId: "desc" }],
        select: {
          id: true,
          state: true,
          lastUpdateId: true,
        },
      });

      const baseUpdateId = latestSnapshot?.lastUpdateId ?? 0n;

      const newerUpdates = await tx.boardUpdate.findMany({
        where: {
          boardId,
          id: { gt: baseUpdateId },
        },
        orderBy: { id: "asc" },
        select: {
          update: true,
        },
      });

      return { snapshot: latestSnapshot, updates: newerUpdates };
    },
    { isolationLevel: "RepeatableRead" }
  );

  if (snapshot) {
    Y.applyUpdate(doc, new Uint8Array(snapshot.state));
  }

  for (const row of updates) {
    Y.applyUpdate(doc, new Uint8Array(row.update));
  }

  return {
    snapshotId: snapshot?.id ?? null,
    lastUpdateId: snapshot?.lastUpdateId ?? 0n,
    appliedUpdateCount: updates.length,
  };
}

async function runCompaction(
  boardId: string,
  options: CompactBoardOptions
): Promise<SnapshotSummary | null> {
  const force = options.force === true;

  const latestSnapshot = await prisma.boardSnapshot.findFirst({
    where: { boardId },
    orderBy: [{ createdAt: "desc" }, { lastUpdateId: "desc" }],
    select: {
      state: true,
      lastUpdateId: true,
    },
  });

  const latestLastUpdateId = latestSnapshot?.lastUpdateId ?? 0n;

  const pendingCount = await prisma.boardUpdate.count({
    where: {
      boardId,
      id: { gt: latestLastUpdateId },
    },
  });

  if (!force && pendingCount < COMPACTION_THRESHOLD) {
    return null;
  }

  const updates = await prisma.boardUpdate.findMany({
    where: {
      boardId,
      id: { gt: latestLastUpdateId },
    },
    orderBy: { id: "asc" },
    select: {
      id: true,
      update: true,
    },
  });

  const buffers: Uint8Array[] = [];
  if (latestSnapshot) {
    buffers.push(new Uint8Array(latestSnapshot.state));
  }
  for (const row of updates) {
    buffers.push(new Uint8Array(row.update));
  }

  let mergedState: Uint8Array;
  if (buffers.length === 0) {
    const emptyDoc = new Y.Doc();
    mergedState = Y.encodeStateAsUpdate(emptyDoc);
    emptyDoc.destroy();
  } else if (buffers.length === 1) {
    mergedState = buffers[0]!;
  } else {
    mergedState = Y.mergeUpdates(buffers);
  }

  const newLastUpdateId =
    updates.length > 0 ? updates[updates.length - 1]!.id : latestLastUpdateId;
  const objectCount = countObjectsInState(mergedState);

  const created = await prisma.$transaction(async (tx) => {
    const snapshot = await tx.boardSnapshot.create({
      data: {
        boardId,
        label: options.label ?? null,
        state: Buffer.from(mergedState),
        lastUpdateId: newLastUpdateId,
        createdById: options.createdById ?? null,
      },
      select: {
        id: true,
        label: true,
        createdAt: true,
        lastUpdateId: true,
        createdBy: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    // Only delete compacted incremental updates; NEVER delete older snapshots
    // (they power Version History in Milestone 3.2).
    if (newLastUpdateId > 0n) {
      await tx.boardUpdate.deleteMany({
        where: {
          boardId,
          id: { lte: newLastUpdateId },
        },
      });
    }

    return snapshot;
  });

  return {
    id: created.id,
    label: created.label,
    createdAt: created.createdAt.toISOString(),
    lastUpdateId: created.lastUpdateId.toString(),
    sizeBytes: mergedState.byteLength,
    objectCount,
    createdBy: created.createdBy,
  };
}

export async function compactBoardIfNeeded(
  boardId: string,
  options: CompactBoardOptions = {}
): Promise<SnapshotSummary | null> {
  if (!uuidSchema.safeParse(boardId).success) {
    return null;
  }

  const existing = activeCompactions.get(boardId);
  if (existing) {
    if (!options.force) {
      // Auto-compaction already in flight for this board — skip duplicate run.
      return null;
    }
    // Forced manual checkpoint waits for the in-flight run, then executes.
    await existing.catch(() => undefined);
  }

  const task = runCompaction(boardId, options).finally(() => {
    if (activeCompactions.get(boardId) === task) {
      activeCompactions.delete(boardId);
    }
  });

  activeCompactions.set(boardId, task);
  return task;
}
