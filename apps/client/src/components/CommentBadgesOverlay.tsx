import { MessageSquare } from "lucide-react";
import type { BoardObject } from "@mirro/shared";
import type { Viewport } from "../store/canvasStore";

interface CommentBadgesOverlayProps {
  visibleObjects: readonly BoardObject[];
  unresolvedCountsByObjectId: ReadonlyMap<string, number>;
  viewport: Viewport;
  onBadgeClick: (objectId: string) => void;
}

export function CommentBadgesOverlay({
  visibleObjects,
  unresolvedCountsByObjectId,
  viewport,
  onBadgeClick,
}: CommentBadgesOverlayProps) {
  if (unresolvedCountsByObjectId.size === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {visibleObjects.map((obj) => {
        const count = unresolvedCountsByObjectId.get(obj.id);
        if (!count || count <= 0) return null;

        const maxX = Math.max(obj.x, obj.x + obj.w);
        const minY = Math.min(obj.y, obj.y + obj.h);
        const screenX = maxX * viewport.scale + viewport.x;
        const screenY = minY * viewport.scale + viewport.y;

        return (
          <button
            key={obj.id}
            type="button"
            title={`${count} unresolved comment${count === 1 ? "" : "s"}`}
            onClick={(e) => {
              e.stopPropagation();
              onBadgeClick(obj.id);
            }}
            className="pointer-events-auto absolute left-0 top-0 inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 shadow-sm transition hover:scale-105 hover:bg-indigo-50"
            style={{
              transform: `translate3d(${screenX - 10}px, ${screenY - 12}px, 0)`,
            }}
          >
            <MessageSquare className="h-3 w-3 fill-indigo-100" />
            <span>{count}</span>
          </button>
        );
      })}
    </div>
  );
}
