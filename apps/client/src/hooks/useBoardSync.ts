import { useEffect, useState } from "react";
import type { HocuspocusProvider, WebSocketStatus } from "@hocuspocus/provider";
import type * as Y from "yjs";
import { listBoardObjects, type BoardObject } from "@mirro/shared";
import { createBoardYjsConnection } from "../lib/yjs";

export type SyncStatus = "synced" | "connecting" | "offline";

export interface UseBoardSyncResult {
  doc: Y.Doc | null;
  provider: HocuspocusProvider | null;
  objectsMap: Y.Map<Y.Map<unknown>> | null;
  objects: BoardObject[];
  status: WebSocketStatus | "connecting" | "connected" | "disconnected";
  syncStatus: SyncStatus;
  isOnline: boolean;
  isSynced: boolean;
  isIndexedDbSynced: boolean;
  loadTimeMs: number | null;
  authError: string | null;
}

export function useBoardSync(
  boardId: string | undefined,
  token: string | null
): UseBoardSyncResult {
  const [connection, setConnection] = useState<{
    doc: Y.Doc;
    provider: HocuspocusProvider;
    objectsMap: Y.Map<Y.Map<unknown>>;
  } | null>(null);
  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [status, setStatus] = useState<WebSocketStatus>(
    "connecting" as WebSocketStatus
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [isSynced, setIsSynced] = useState(false);
  const [isIndexedDbSynced, setIsIndexedDbSynced] = useState(false);
  const [loadTimeMs, setLoadTimeMs] = useState<number | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!boardId || !token) {
      setConnection(null);
      setObjects([]);
      setIsSynced(false);
      setIsIndexedDbSynced(false);
      setLoadTimeMs(null);
      setStatus("disconnected" as WebSocketStatus);
      setAuthError(null);
      return;
    }

    let active = true;
    let initialLoadRecorded = false;
    const startedAt = performance.now();

    setAuthError(null);
    setIsSynced(false);
    setIsIndexedDbSynced(false);
    setLoadTimeMs(null);
    setStatus(
      (navigator.onLine ? "connecting" : "disconnected") as WebSocketStatus
    );

    // Batch burst CRDT updates (and hydration) into a single rAF render
    let rafId: number | null = null;
    let connRef: ReturnType<typeof createBoardYjsConnection> | null = null;

    const flushObjects = () => {
      rafId = null;
      if (!active || !connRef) return;
      setObjects(listBoardObjects(connRef.doc));
    };

    const scheduleFlush = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(flushObjects);
    };

    const conn = createBoardYjsConnection({
      boardId,
      token,
      callbacks: {
        onStatus: (nextStatus) => {
          if (active) setStatus(nextStatus);
        },
        onSynced: (state) => {
          if (!active) return;
          setIsSynced(state);
          if (state && !initialLoadRecorded) {
            initialLoadRecorded = true;
            // Flush synced objects cleanly on next animation frame and capture timing
            if (rafId !== null) {
              window.cancelAnimationFrame(rafId);
              rafId = null;
            }
            const nextObjects = listBoardObjects(conn.doc);
            setObjects(nextObjects);
            setLoadTimeMs(Math.round(performance.now() - startedAt));
          }
        },
        onAuthenticationFailed: (reason) => {
          if (!active) return;
          setAuthError(reason || "Authentication failed");
          setIsSynced(false);
        },
      },
    });
    connRef = conn;
    setConnection(conn);

    const handleDeepChange = () => {
      scheduleFlush();
    };

    conn.objectsMap.observeDeep(handleDeepChange);

    // Hydrate cached offline objects via the same batched rAF scheduler
    void conn.persistence.whenSynced.then(() => {
      if (!active) return;
      setIsIndexedDbSynced(true);
      if (conn.objectsMap.size > 0) {
        scheduleFlush();
      }
      if (!navigator.onLine && !initialLoadRecorded) {
        initialLoadRecorded = true;
        setLoadTimeMs(Math.round(performance.now() - startedAt));
      }
    });

    return () => {
      active = false;
      conn.objectsMap.unobserveDeep(handleDeepChange);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      void conn.persistence.destroy();
      conn.provider.destroy();
      conn.doc.destroy();
      setConnection(null);
    };
  }, [boardId, token]);

  const syncStatus: SyncStatus =
    !isOnline || status === "disconnected" || authError !== null
      ? "offline"
      : status === "connected" && isSynced
        ? "synced"
        : "connecting";

  return {
    doc: connection?.doc ?? null,
    provider: connection?.provider ?? null,
    objectsMap: connection?.objectsMap ?? null,
    objects,
    status,
    syncStatus,
    isOnline,
    isSynced,
    isIndexedDbSynced,
    loadTimeMs,
    authError,
  };
}
