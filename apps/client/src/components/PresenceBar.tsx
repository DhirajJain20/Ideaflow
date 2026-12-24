import { WifiOff } from "lucide-react";
import type { PresenceUser } from "../hooks/usePresence";

const MAX_VISIBLE_AVATARS = 4;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return (parts[0]?.slice(0, 2) ?? "?").toUpperCase();
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

interface PresenceBarProps {
  onlineUsers: readonly PresenceUser[];
}

export function PresenceBar({ onlineUsers }: PresenceBarProps) {
  if (onlineUsers.length === 0) return null;

  const visible = onlineUsers.slice(0, MAX_VISIBLE_AVATARS);
  const overflowCount = Math.max(0, onlineUsers.length - MAX_VISIBLE_AVATARS);

  return (
    <div className="pointer-events-auto flex items-center rounded-xl border border-slate-200 bg-white/95 px-2.5 py-1.5 shadow-sm backdrop-blur">
      <div className="flex -space-x-2">
        {visible.map((user) => (
          <div
            key={user.id}
            title={`${user.name} (${user.role})`}
            className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white text-[11px] font-semibold text-white shadow-sm"
            style={{ backgroundColor: user.color }}
          >
            {getInitials(user.name)}
          </div>
        ))}
        {overflowCount > 0 && (
          <div
            title={`${overflowCount} more collaborator${overflowCount === 1 ? "" : "s"}`}
            className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-200 text-[11px] font-semibold text-slate-700"
          >
            +{overflowCount}
          </div>
        )}
      </div>
    </div>
  );
}

export function OfflineBanner() {
  return (
    <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50/95 px-3.5 py-1.5 text-xs font-medium text-amber-800 shadow-sm backdrop-blur">
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Offline — edits saved locally and will sync on reconnect</span>
    </div>
  );
}
