import { useEffect, useState } from "react";
import type { HocuspocusProvider, WebSocketStatus } from "@hocuspocus/provider";
import type * as Y from "yjs";
import { listBoardObjects, type BoardObject } from "@mirro/shared";
import { createBoardYjsConnection } from "../lib/yjs";

export interface UseBoardSyncResult {
  doc: Y.Doc | null;
  provider: HocuspocusProvider | null;
  objectsMap: Y.Map<Y.Map<unknown>> | null;
  objects: BoardObject[];
  status: WebSocketStatus | "connecting" | "connected" | "disconnected";
  isSynced: boolean;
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
  const [status, setStatus] = useState<WebSocketStatus>("connecting" as WebSocketStatus);
  const [isSynced, setIsSynced] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!boardId || !token) {
      setConnection(null);
      setObjects([]);
      setIsSynced(false);
      setStatus("disconnected" as WebSocketStatus);
      setAuthError(null);
      return;
    }

    setAuthError(null);
    setIsSynced(false);
    setStatus("connecting" as WebSocketStatus);

    const conn = createBoardYjsConnection({
      boardId,
      token,
      callbacks: {
        onStatus: (nextStatus) => {
          setStatus(nextStatus);
        },
        onSynced: (state) => {
          setIsSynced(state);
        },
        onAuthenticationFailed: (reason) => {
          setAuthError(reason || "Authentication failed");
          setIsSynced(false);
        },
      },
    });

    setConnection(conn);

    // Batch burst CRDT updates (e.g. 20+ concurrent writes) into one render per frame
    let rafId: number | null = null;
    const flushObjects = () => {
      rafId = null;
      setObjects(listBoardObjects(conn.doc));
    };

    const scheduleFlush = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(flushObjects);
    };

    const handleDeepChange = () => {
      scheduleFlush();
    };

    conn.objectsMap.observeDeep(handleDeepChange);
    // Initial snapshot read
    setObjects(listBoardObjects(conn.doc));

    return () => {
      conn.objectsMap.unobserveDeep(handleDeepChange);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      conn.provider.destroy();
      conn.doc.destroy();
      setConnection(null);
    };
  }, [boardId, token]);

  return {
    doc: connection?.doc ?? null,
    provider: connection?.provider ?? null,
    objectsMap: connection?.objectsMap ?? null,
    objects,
    status,
    isSynced,
    authError,
  };
}
