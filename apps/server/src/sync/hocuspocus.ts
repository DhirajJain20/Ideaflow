import crypto from "node:crypto";
import {
  Hocuspocus,
  type afterUnloadDocumentPayload,
  type onAuthenticatePayload,
  type onLoadDocumentPayload,
  type onStoreDocumentPayload,
} from "@hocuspocus/server";
import * as Y from "yjs";
import type { Role } from "@mirro/shared";
import { verifyToken } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { uuidSchema } from "../lib/http.js";
import { getUserBoardRole } from "../middleware/rbac.js";

export interface HocuspocusAuthContext {
  user: {
    id: string;
    email: string;
  };
  role: Role;
}

interface PersistedDocState {
  stateVector: Uint8Array;
  fullStateHash: string;
}

const EMPTY_UPDATE_BYTES = 2;

/**
 * Persistence strategy: Tracked state vector diff in `onStoreDocument`
 * (baseline seeded in `onLoadDocument`), with no DB writes in `onChange`.
 *
 * Tracking both `stateVector` and `fullStateHash` ensures:
 * - Zero duplicate `BoardUpdate` rows when no edits occurred
 * - Pure deletions (which do not advance the state vector) are still persisted
 * - Per-document serialization prevents overlapping diffs against stale state
 * - State advances only after `prisma.boardUpdate.create` succeeds
 */
const persistedDocs = new Map<string, PersistedDocState>();
const persistChains = new Map<string, Promise<void>>();
const unloadWaiters = new Map<string, Set<() => void>>();

function notifyUnloadWaiters(documentName: string): void {
  const waiters = unloadWaiters.get(documentName);
  if (!waiters) return;
  unloadWaiters.delete(documentName);
  for (const resolve of waiters) {
    resolve();
  }
}

function waitForUnloadOrActive(
  documentName: string,
  instance: Hocuspocus
): Promise<void> {
  const doc = instance.documents.get(documentName);
  if (!doc || doc.isDestroyed || doc.getConnectionsCount() > 0) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    let waiters = unloadWaiters.get(documentName);
    if (!waiters) {
      waiters = new Set();
      unloadWaiters.set(documentName, waiters);
    }
    const done = () => {
      clearTimeout(timer);
      waiters?.delete(done);
      resolve();
    };
    const timer = setTimeout(done, 2000);
    timer.unref();
    waiters.add(done);
  });
}

function hashBytes(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function captureDocState(doc: Y.Doc): PersistedDocState {
  return {
    stateVector: Y.encodeStateVector(doc),
    fullStateHash: hashBytes(Y.encodeStateAsUpdate(doc)),
  };
}

function isValidBoardId(documentName: string): boolean {
  return uuidSchema.safeParse(documentName).success;
}

function enqueuePersist(
  documentName: string,
  task: () => Promise<void>
): Promise<void> {
  const prev = persistChains.get(documentName) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  persistChains.set(documentName, next);
  return next;
}

export async function persistDocumentDiff(
  documentName: string,
  document: Y.Doc
): Promise<boolean> {
  if (!isValidBoardId(documentName)) {
    return false;
  }

  let wrote = false;

  await enqueuePersist(documentName, async () => {
    // Capture fullState, nextVector, and diff synchronously BEFORE any await.
    // Capturing nextVector AFTER `await prisma.boardUpdate.create(...)` would
    // advance the vector past concurrent writes that arrived during the await,
    // causing subsequent diffs to be empty and silently dropping those objects.
    const fullState = Y.encodeStateAsUpdate(document);
    const nextHash = hashBytes(fullState);
    const nextVector = Y.encodeStateVector(document);
    const prev = persistedDocs.get(documentName);

    if (prev && prev.fullStateHash === nextHash) {
      return;
    }

    const prevVector = prev?.stateVector ?? new Uint8Array([0]);
    const diff = Y.encodeStateAsUpdate(document, prevVector);

    if (diff.byteLength <= EMPTY_UPDATE_BYTES && prev) {
      return;
    }

    if (diff.byteLength <= EMPTY_UPDATE_BYTES && !prev) {
      persistedDocs.set(documentName, {
        stateVector: nextVector,
        fullStateHash: nextHash,
      });
      return;
    }

    await prisma.boardUpdate.create({
      data: {
        boardId: documentName,
        update: Buffer.from(diff),
      },
    });

    persistedDocs.set(documentName, {
      stateVector: nextVector,
      fullStateHash: nextHash,
    });
    wrote = true;
  });

  return wrote;
}

export async function handleAuthenticate(
  data: Pick<onAuthenticatePayload, "token" | "documentName" | "connection">
): Promise<HocuspocusAuthContext> {
  const rawToken = data.token?.trim();
  if (!rawToken) {
    throw new Error("Authentication token required");
  }

  let payload;
  try {
    payload = verifyToken(rawToken);
  } catch {
    throw new Error("Invalid authentication token");
  }

  const role = await getUserBoardRole(payload.sub, data.documentName);
  if (!role) {
    throw new Error("Forbidden: no access to board");
  }

  data.connection.readOnly = role === "viewer" || role === "commenter";

  return {
    user: {
      id: payload.sub,
      email: payload.email,
    },
    role,
  };
}

export async function handleLoadDocument(
  data: Pick<onLoadDocumentPayload, "documentName" | "document">
): Promise<void> {
  const { documentName, document } = data;

  if (!isValidBoardId(documentName)) {
    return;
  }

  const snapshot = await prisma.boardSnapshot.findFirst({
    where: { boardId: documentName },
    orderBy: [{ createdAt: "desc" }],
    select: {
      state: true,
      lastUpdateId: true,
    },
  });

  let lastUpdateId = 0n;
  if (snapshot) {
    Y.applyUpdate(document, new Uint8Array(snapshot.state));
    lastUpdateId = snapshot.lastUpdateId;
  }

  const updates = await prisma.boardUpdate.findMany({
    where: {
      boardId: documentName,
      id: { gt: lastUpdateId },
    },
    orderBy: { id: "asc" },
    select: { update: true },
  });

  for (const row of updates) {
    Y.applyUpdate(document, new Uint8Array(row.update));
  }

  persistedDocs.set(documentName, captureDocState(document));
}

export async function handleStoreDocument(
  data: Pick<onStoreDocumentPayload, "documentName" | "document">
): Promise<void> {
  await persistDocumentDiff(data.documentName, data.document);
}

export async function handleAfterStoreDocument(
  data: Pick<onStoreDocumentPayload, "documentName" | "document">
): Promise<void> {
  // If a WebSocket client connected mid-close, Hocuspocus will not unload the
  // document, so release any closing barrier waiter immediately.
  if (data.document.getConnectionsCount() > 0) {
    notifyUnloadWaiters(data.documentName);
  }
}

export async function handleAfterUnloadDocument(
  data: Pick<afterUnloadDocumentPayload, "documentName" | "instance">
): Promise<void> {
  try {
    // Only clear tracking state if no newer document instance replaced it.
    if (!data.instance.documents.has(data.documentName)) {
      const pending = persistChains.get(data.documentName);
      if (pending) {
        await pending.catch(() => undefined);
        persistChains.delete(data.documentName);
      }
      persistedDocs.delete(data.documentName);
    }
  } finally {
    notifyUnloadWaiters(data.documentName);
  }
}

export function createHocuspocusServer(options?: {
  port?: number;
  debounce?: number;
  maxDebounce?: number;
  quiet?: boolean;
}): Hocuspocus {
  return new Hocuspocus({
    name: "mirro-sync",
    port: options?.port ?? env.WS_PORT,
    debounce: options?.debounce ?? 1000,
    maxDebounce: options?.maxDebounce ?? 5000,
    quiet: options?.quiet ?? true,
    stopOnSignals: false,
    onAuthenticate: handleAuthenticate,
    onLoadDocument: handleLoadDocument,
    onStoreDocument: handleStoreDocument,
    afterStoreDocument: handleAfterStoreDocument,
    afterUnloadDocument: handleAfterUnloadDocument,
  });
}

export const hocuspocusServer = createHocuspocusServer();

export type HocuspocusDirectConnection = Awaited<
  ReturnType<Hocuspocus["openDirectConnection"]>
>;

interface ActiveBoardConnection {
  connectionPromise: Promise<HocuspocusDirectConnection>;
  refCount: number;
}

const activeBoardConnections = new Map<string, ActiveBoardConnection>();
const closingBoardConnections = new Map<string, Promise<void>>();

/**
 * Concurrency-safe wrapper around Hocuspocus `openDirectConnection`.
 *
 * Hocuspocus v2 has an async gap between `createDocument()` and
 * `addDirectConnection()` that can race with `unloadDocument()` under many
 * concurrent requests. Reference-counting a single shared DirectConnection per
 * boardId (with a closing barrier) ensures the live Y.Doc is never closed
 * while other REST requests are active.
 */
export async function withBoardConnection<T>(
  boardId: string,
  context: Record<string, unknown>,
  fn: (connection: HocuspocusDirectConnection) => Promise<T>,
  instance: Hocuspocus = hocuspocusServer
): Promise<T> {
  while (closingBoardConnections.has(boardId)) {
    await closingBoardConnections.get(boardId)?.catch(() => undefined);
  }

  let entry = activeBoardConnections.get(boardId);
  if (!entry) {
    const connectionPromise = instance.openDirectConnection(boardId, context);
    entry = { connectionPromise, refCount: 0 };
    activeBoardConnections.set(boardId, entry);
  }

  entry.refCount += 1;

  let connection: HocuspocusDirectConnection | null = null;
  try {
    connection = await entry.connectionPromise;
    if (!connection.document) {
      throw new Error(`Document unavailable for board ${boardId}`);
    }
    return await fn(connection);
  } finally {
    entry.refCount -= 1;
    if (entry.refCount === 0 && activeBoardConnections.get(boardId) === entry) {
      activeBoardConnections.delete(boardId);
      if (connection) {
        const closingPromise = Promise.resolve(connection.disconnect())
          .then(async () => {
            // Hocuspocus v2 fires `afterStoreDocument -> unloadDocument` without
            // awaiting it inside `disconnect()`. Wait for that single unload
            // cycle to complete (instead of calling unloadDocument() a second
            // time) when no WS or direct connections remain.
            await waitForUnloadOrActive(boardId, instance);
          })
          .finally(() => {
            notifyUnloadWaiters(boardId);
            if (closingBoardConnections.get(boardId) === closingPromise) {
              closingBoardConnections.delete(boardId);
            }
          });
        closingBoardConnections.set(boardId, closingPromise);
        await closingPromise;
      }
    }
  }
}
