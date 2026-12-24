import { useEffect, useState } from "react";
import type { PeerPresence } from "../hooks/usePresence";
import type { Viewport } from "../store/canvasStore";

const STALE_CURSOR_MS = 5000;

interface LiveCursorsOverlayProps {
  peers: readonly PeerPresence[];
  viewport: Viewport;
}

export function LiveCursorsOverlay({
  peers,
  viewport,
}: LiveCursorsOverlayProps) {
  const [now, setNow] = useState(() => Date.now());
  const hasVisibleCursor = peers.some((p) => p.cursor !== null);

  useEffect(() => {
    if (!hasVisibleCursor) return;
    const interval = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [hasVisibleCursor]);

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {peers.map((peer) => {
        if (!peer.cursor) return null;

        const screenX = peer.cursor.x * viewport.scale + viewport.x;
        const screenY = peer.cursor.y * viewport.scale + viewport.y;
        const isStale =
          peer.cursor.updatedAt !== undefined &&
          now - peer.cursor.updatedAt > STALE_CURSOR_MS;

        return (
          <div
            key={peer.clientId}
            className="absolute left-0 top-0 transition-[transform,opacity] duration-75 ease-linear"
            style={{
              transform: `translate3d(${screenX}px, ${screenY}px, 0)`,
              opacity: isStale ? 0.3 : 1,
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              className="drop-shadow-sm"
            >
              <path
                d="M2.5 2L14.5 7.5L9.2 9.2L7.5 14.5L2.5 2Z"
                fill={peer.user.color}
                stroke="#ffffff"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
            <span
              className="ml-3 -mt-1 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium text-white shadow-sm"
              style={{ backgroundColor: peer.user.color }}
            >
              {peer.user.name}
            </span>
          </div>
        );
      })}
    </div>
  );
}
