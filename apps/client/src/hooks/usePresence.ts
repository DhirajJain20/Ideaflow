import { useCallback, useEffect, useRef, useState } from "react";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { Role } from "@mirro/shared";

const CURSOR_THROTTLE_MS = 35;

const PRESENCE_COLORS = [
  "#4f46e5", // indigo
  "#059669", // emerald
  "#e11d48", // rose
  "#d97706", // amber
  "#0284c7", // sky
  "#7c3aed", // violet
  "#0d9488", // teal
  "#ea580c", // orange
  "#db2777", // pink
  "#0891b2", // cyan
] as const;

export interface PresenceUser {
  id: string;
  name: string;
  role: Role;
  color: string;
}

export interface PeerCursor {
  x: number;
  y: number;
  updatedAt?: number;
}

export interface PeerPresence {
  clientId: number;
  user: PresenceUser;
  cursor: PeerCursor | null;
}

interface AwarenessStateShape {
  user?: Partial<PresenceUser>;
  cursor?: PeerCursor | null;
}

export function getPresenceColor(key: string): string {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % PRESENCE_COLORS.length;
  return PRESENCE_COLORS[index] ?? PRESENCE_COLORS[0];
}

export interface UsePresenceResult {
  peers: PeerPresence[];
  onlineUsers: PresenceUser[];
  updateCursor: (worldX: number, worldY: number) => void;
  clearCursor: () => void;
}

export function usePresence(
  provider: HocuspocusProvider | null,
  localUser: { id: string; name: string; role: Role } | null
): UsePresenceResult {
  const [peers, setPeers] = useState<PeerPresence[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<PresenceUser[]>([]);

  const lastSentAtRef = useRef<number>(0);
  const pendingCursorRef = useRef<PeerCursor | null>(null);
  const throttleTimerRef = useRef<number | null>(null);

  const localUserId = localUser?.id;
  const localUserName = localUser?.name;
  const localUserRole = localUser?.role;

  useEffect(() => {
    const awareness = provider?.awareness;
    if (!awareness) {
      setPeers([]);
      setOnlineUsers([]);
      return;
    }

    const fallbackId = String(awareness.clientID);
    const id = localUserId ?? fallbackId;
    const color = getPresenceColor(id);

    if (localUserName && localUserRole) {
      awareness.setLocalState({
        user: {
          id,
          name: localUserName,
          role: localUserRole,
          color,
        },
        cursor: null,
      });
    }

    const syncPeers = () => {
      const states = awareness.getStates() as Map<number, AwarenessStateShape>;
      const nextPeers: PeerPresence[] = [];
      const uniqueUsers = new Map<string, PresenceUser>();

      states.forEach((state, clientId) => {
        if (clientId === awareness.clientID) return;
        const user = state?.user;
        if (
          !user ||
          typeof user.id !== "string" ||
          typeof user.name !== "string" ||
          typeof user.role !== "string"
        ) {
          return;
        }

        const resolvedUser: PresenceUser = {
          id: user.id,
          name: user.name,
          role: user.role,
          color:
            typeof user.color === "string" && user.color
              ? user.color
              : getPresenceColor(user.id),
        };

        const rawCursor = state?.cursor;
        const cursor =
          rawCursor &&
          typeof rawCursor.x === "number" &&
          typeof rawCursor.y === "number"
            ? {
                x: rawCursor.x,
                y: rawCursor.y,
                updatedAt:
                  typeof rawCursor.updatedAt === "number"
                    ? rawCursor.updatedAt
                    : undefined,
              }
            : null;

        nextPeers.push({
          clientId,
          user: resolvedUser,
          cursor,
        });

        if (!uniqueUsers.has(resolvedUser.id)) {
          uniqueUsers.set(resolvedUser.id, resolvedUser);
        }
      });

      setPeers(nextPeers);
      setOnlineUsers(Array.from(uniqueUsers.values()));
    };

    awareness.on("change", syncPeers);
    syncPeers();

    return () => {
      awareness.off("change", syncPeers);
      if (throttleTimerRef.current !== null) {
        window.clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      pendingCursorRef.current = null;
      awareness.setLocalState(null);
      setPeers([]);
      setOnlineUsers([]);
    };
  }, [provider, localUserId, localUserName, localUserRole]);

  const updateCursor = useCallback(
    (worldX: number, worldY: number) => {
      const awareness = provider?.awareness;
      if (!awareness) return;

      const nextCursor: PeerCursor = {
        x: worldX,
        y: worldY,
        updatedAt: Date.now(),
      };

      const elapsed = nextCursor.updatedAt! - lastSentAtRef.current;

      if (elapsed >= CURSOR_THROTTLE_MS) {
        if (throttleTimerRef.current !== null) {
          window.clearTimeout(throttleTimerRef.current);
          throttleTimerRef.current = null;
        }
        pendingCursorRef.current = null;
        lastSentAtRef.current = nextCursor.updatedAt!;
        awareness.setLocalStateField("cursor", nextCursor);
        return;
      }

      pendingCursorRef.current = nextCursor;
      if (throttleTimerRef.current === null) {
        throttleTimerRef.current = window.setTimeout(() => {
          throttleTimerRef.current = null;
          const pending = pendingCursorRef.current;
          pendingCursorRef.current = null;
          if (pending && provider?.awareness) {
            lastSentAtRef.current = Date.now();
            provider.awareness.setLocalStateField("cursor", {
              ...pending,
              updatedAt: lastSentAtRef.current,
            });
          }
        }, CURSOR_THROTTLE_MS - elapsed);
      }
    },
    [provider]
  );

  const clearCursor = useCallback(() => {
    if (throttleTimerRef.current !== null) {
      window.clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }
    pendingCursorRef.current = null;
    provider?.awareness?.setLocalStateField("cursor", null);
  }, [provider]);

  return { peers, onlineUsers, updateCursor, clearCursor };
}
