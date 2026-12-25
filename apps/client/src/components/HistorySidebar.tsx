import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Clock,
  RefreshCw,
  RotateCcw,
  Save,
  X,
} from "lucide-react";
import type { BoardObject, Role } from "@mirro/shared";
import { ApiError, api, type SnapshotSummary } from "../lib/api";

interface HistorySidebarProps {
  boardId: string;
  role: Role;
  open: boolean;
  onClose: () => void;
  onNotify: (message: string) => void;
}

function formatRelativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function formatBytesKB(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  return `${(sizeBytes / 1024).toFixed(1)} KB`;
}

function summarizeObjects(objects: readonly BoardObject[]): string {
  if (objects.length === 0) return "Empty board";
  const counts = new Map<string, number>();
  for (const obj of objects) {
    counts.set(obj.type, (counts.get(obj.type) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([type, count]) => `${count} ${type}`)
    .join(", ");
}

export function HistorySidebar({
  boardId,
  role,
  open,
  onClose,
  onNotify,
}: HistorySidebarProps) {
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [pendingUpdatesCount, setPendingUpdatesCount] = useState(0);
  const [compactionThreshold, setCompactionThreshold] = useState(50);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [previewMap, setPreviewMap] = useState<Record<string, string>>({});
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  const canSave = role === "owner" || role === "editor";
  const canRestore = role === "owner";

  const fetchSnapshots = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listSnapshots(boardId);
      setSnapshots(res.snapshots);
      setPendingUpdatesCount(res.pendingUpdatesCount);
      setCompactionThreshold(res.compactionThreshold);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load version history."
      );
    } finally {
      setLoading(false);
    }
  }, [boardId]);

  useEffect(() => {
    if (!open) return;
    void fetchSnapshots();
  }, [open, fetchSnapshots]);

  const handleSaveVersion = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSave || saving) return;

    setSaving(true);
    setError(null);
    try {
      const trimmed = label.trim();
      const res = await api.createSnapshot(boardId, trimmed || undefined);
      setLabel("");
      onNotify(
        `Saved version: ${res.snapshot.label ?? "Checkpoint"} (${res.snapshot.objectCount} objects)`
      );
      await fetchSnapshots();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to save version."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePreview = async (snapshot: SnapshotSummary) => {
    if (expandedId === snapshot.id) {
      setExpandedId(null);
      return;
    }

    setExpandedId(snapshot.id);
    if (previewMap[snapshot.id] !== undefined) return;

    setPreviewLoadingId(snapshot.id);
    try {
      const res = await api.previewSnapshot(boardId, snapshot.id);
      setPreviewMap((prev) => ({
        ...prev,
        [snapshot.id]: summarizeObjects(res.objects),
      }));
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load preview."
      );
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const handleRestore = async (snapshot: SnapshotSummary) => {
    if (!canRestore || restoringId) return;

    setRestoringId(snapshot.id);
    setError(null);
    try {
      const res = await api.restoreSnapshot(boardId, snapshot.id);
      setConfirmRestoreId(null);
      onNotify(
        `Restored to "${snapshot.label ?? formatRelativeTime(snapshot.createdAt)}" (${res.objectCount} objects)`
      );
      await fetchSnapshots();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to restore snapshot."
      );
    } finally {
      setRestoringId(null);
    }
  };

  if (!open) return null;

  return (
    <aside className="pointer-events-auto fixed bottom-3 right-3 top-16 z-30 flex w-80 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Version History
          </h2>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Refresh"
            onClick={() => void fetchSnapshots()}
            disabled={loading}
            className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            title="Close history"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Save version form */}
      {canSave && (
        <form
          onSubmit={handleSaveVersion}
          className="border-b border-slate-200 bg-slate-50/70 p-3 space-y-2"
        >
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label (e.g. Before brainstorm)"
            maxLength={120}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save version"}
          </button>
        </form>
      )}

      {/* Pending updates note */}
      <div className="border-b border-slate-100 bg-slate-50/40 px-4 py-2 text-[11px] text-slate-500">
        {pendingUpdatesCount === 0
          ? "All changes saved in latest version"
          : `${pendingUpdatesCount} unsnapshotted update${pendingUpdatesCount === 1 ? "" : "s"} (auto-compacts at ${compactionThreshold})`}
      </div>

      {error && (
        <div className="mx-3 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Snapshot list */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {loading && snapshots.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-400">
            Loading versions...
          </p>
        ) : snapshots.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-400">
            No saved versions yet.
          </p>
        ) : (
          snapshots.map((snapshot) => {
            const isExpanded = expandedId === snapshot.id;
            const isConfirming = confirmRestoreId === snapshot.id;
            const isRestoring = restoringId === snapshot.id;

            return (
              <div
                key={snapshot.id}
                className="rounded-xl border border-slate-200 bg-white transition hover:border-indigo-200"
              >
                <button
                  type="button"
                  onClick={() => void handleTogglePreview(snapshot)}
                  className="w-full px-3 py-2.5 text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-slate-900">
                      {snapshot.label ?? "Auto-compacted snapshot"}
                    </span>
                    <span
                      title={new Date(snapshot.createdAt).toLocaleString()}
                      className="shrink-0 text-[11px] text-slate-400"
                    >
                      {formatRelativeTime(snapshot.createdAt)}
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                    <span>{snapshot.createdBy?.name ?? "System"}</span>
                    <span>·</span>
                    <span>{snapshot.objectCount} objects</span>
                    <span>·</span>
                    <span>{formatBytesKB(snapshot.sizeBytes)}</span>
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-slate-100 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600 space-y-2">
                    <div>
                      <span className="font-medium text-slate-700">
                        Preview:{" "}
                      </span>
                      {previewLoadingId === snapshot.id
                        ? "Loading..."
                        : (previewMap[snapshot.id] ?? "—")}
                    </div>

                    <div className="text-[10px] text-slate-400">
                      {new Date(snapshot.createdAt).toLocaleString()}
                    </div>

                    {canRestore && (
                      <div className="pt-0.5">
                        {isConfirming ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] font-medium text-amber-700">
                              Restore?
                            </span>
                            <button
                              type="button"
                              disabled={isRestoring}
                              onClick={() => void handleRestore(snapshot)}
                              className="rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                            >
                              {isRestoring ? "Restoring..." : "Confirm"}
                            </button>
                            <button
                              type="button"
                              disabled={isRestoring}
                              onClick={() => setConfirmRestoreId(null)}
                              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRestoreId(snapshot.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
