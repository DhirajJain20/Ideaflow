import {
  HocuspocusProvider,
  type WebSocketStatus,
} from "@hocuspocus/provider";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { getObjectsMap } from "@mirro/shared";

export const LOCAL_ORIGIN = "mirro-local-user" as const;

const DEFAULT_WS_URL = (
  import.meta.env.VITE_WS_URL ?? "ws://localhost:4001"
).replace(/\/$/, "");

export interface BoardYjsCallbacks {
  onStatus?: (status: WebSocketStatus) => void;
  onSynced?: (state: boolean) => void;
  onAuthenticationFailed?: (reason: string) => void;
}

export interface BoardYjsConnection {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  persistence: IndexeddbPersistence;
  objectsMap: Y.Map<Y.Map<unknown>>;
}

export function createBoardYjsConnection(params: {
  boardId: string;
  token: string;
  wsUrl?: string;
  callbacks?: BoardYjsCallbacks;
}): BoardYjsConnection {
  const doc = new Y.Doc();
  const objectsMap = getObjectsMap(doc);

  // Local IndexedDB cache for offline reload & CRDT merge on reconnect.
  // y-indexeddb applies loaded updates with the persistence instance as origin
  // (NOT LOCAL_ORIGIN), so they never pollute Y.UndoManager.
  const persistence = new IndexeddbPersistence(
    `mirro-board-${params.boardId}`,
    doc
  );

  const provider = new HocuspocusProvider({
    url: params.wsUrl ?? DEFAULT_WS_URL,
    name: params.boardId,
    document: doc,
    token: params.token,
    // Disable BroadcastChannel so multi-tab role overrides always sync through
    // the Hocuspocus server and respect real server-side RBAC / readOnly.
    broadcast: false,
    onStatus: ({ status }) => {
      params.callbacks?.onStatus?.(status);
    },
    onSynced: ({ state }) => {
      params.callbacks?.onSynced?.(state);
    },
    onAuthenticationFailed: ({ reason }) => {
      params.callbacks?.onAuthenticationFailed?.(reason);
    },
  });

  return { doc, provider, persistence, objectsMap };
}
