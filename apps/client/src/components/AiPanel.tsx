import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  GitBranch,
  History,
  Layers,
  Lock,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import type { Role } from "@mirro/shared";
import { ApiError, api, type AiJobStatusResponse } from "../lib/api";

type AiTab = "cluster" | "diagram" | "summary" | "actions";

interface AiPanelProps {
  boardId: string;
  role: Role;
  open: boolean;
  onClose: () => void;
}

const POLL_INTERVAL_MS = 600;

export function AiPanel({ boardId, role, open, onClose }: AiPanelProps) {
  const [activeTab, setActiveTab] = useState<AiTab>("cluster");
  const [jobState, setJobState] = useState<AiJobStatusResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  const canRunAi = role === "owner" || role === "editor";

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  useEffect(() => {
    stopPolling();
    setJobState(null);
    setError(null);
  }, [boardId, stopPolling]);

  const pollJob = useCallback(
    async (jobId: string) => {
      try {
        const res = await api.getAiJob(boardId, jobId);
        if (!isMountedRef.current) return;
        setJobState(res);

        if (res.status === "completed" || res.status === "failed") {
          stopPolling();
          if (res.status === "failed") {
            setError(res.error ?? "AI job failed.");
          }
          return;
        }

        pollTimerRef.current = window.setTimeout(() => {
          void pollJob(jobId);
        }, POLL_INTERVAL_MS);
      } catch (err) {
        if (!isMountedRef.current) return;
        stopPolling();
        setError(
          err instanceof ApiError ? err.message : "Failed to check job status."
        );
      }
    },
    [boardId, stopPolling]
  );

  const handleTestPing = async () => {
    if (!canRunAi || submitting) return;
    stopPolling();
    setSubmitting(true);
    setError(null);
    setJobState(null);

    try {
      const created = await api.createAiJob(boardId, { type: "ping" });
      if (!isMountedRef.current) return;
      setJobState({
        jobId: created.jobId,
        status: "queued",
        progress: 0,
        step: "Queued",
        result: null,
        error: null,
      });
      pollTimerRef.current = window.setTimeout(() => {
        void pollJob(created.jobId);
      }, 150);
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(
        err instanceof ApiError ? err.message : "Failed to enqueue AI job."
      );
    } finally {
      if (isMountedRef.current) setSubmitting(false);
    }
  };

  if (!open) return null;

  const isRunning =
    jobState !== null &&
    jobState.status !== "completed" &&
    jobState.status !== "failed";

  return (
    <aside className="pointer-events-auto fixed bottom-3 right-3 top-16 z-30 flex w-80 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">AI Assistant</h2>
        </div>
        <button
          type="button"
          title="Close AI panel"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50/70 p-1 text-[11px] font-medium">
        {(
          [
            { id: "cluster", label: "Cluster", Icon: Layers },
            { id: "diagram", label: "Diagram", Icon: GitBranch },
            { id: "summary", label: "Summary", Icon: Sparkles },
            { id: "actions", label: "Actions", Icon: History },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 transition ${
              activeTab === id
                ? "bg-white text-indigo-700 shadow-sm"
                : "text-slate-500 hover:text-slate-800"
            }`}
          >
            <Icon className="h-3 w-3 shrink-0" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {!canRunAi && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Your role (<strong>{role}</strong>) is read-only for AI actions.
              Only owners and editors can run AI jobs.
            </span>
          </div>
        )}

        {activeTab === "cluster" && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <h3 className="text-xs font-semibold text-slate-900">
              Auto-Cluster Stickies
            </h3>
            <p className="text-xs leading-relaxed text-slate-600">
              Group related sticky notes into labeled frames automatically.
              Coming in Milestone 4.2.
            </p>
          </div>
        )}

        {activeTab === "diagram" && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <h3 className="text-xs font-semibold text-slate-900">
              Generate Diagram
            </h3>
            <p className="text-xs leading-relaxed text-slate-600">
              Turn a prompt into structured nodes and connectors on the board.
              Coming in Milestone 4.3.
            </p>
          </div>
        )}

        {activeTab === "summary" && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <h3 className="text-xs font-semibold text-slate-900">
              Board Summary
            </h3>
            <p className="text-xs leading-relaxed text-slate-600">
              Extract overview, key themes, and action items from board notes.
              Coming in Milestone 4.4.
            </p>
          </div>
        )}

        {activeTab === "actions" && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <h3 className="text-xs font-semibold text-slate-900">
              AI Action History
            </h3>
            <p className="text-xs leading-relaxed text-slate-600">
              Inspect and undo AI-applied board changes atomically.
              Coming in Milestones 4.2–4.4.
            </p>
          </div>
        )}

        {/* Temporary end-to-end BullMQ worker smoke control (Milestone 4.1) */}
        <div className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700">
              Worker Health Check
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Enqueue a <code className="rounded bg-white px-1 py-0.5 text-[11px]">ping</code> job to verify the Redis/BullMQ worker and live progress polling.
          </p>

          <button
            type="button"
            disabled={!canRunAi || submitting || isRunning}
            onClick={() => void handleTestPing()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {submitting
              ? "Queueing..."
              : isRunning
                ? "Running..."
                : "Test AI Worker"}
          </button>

          {jobState && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-700">
                  {jobState.step}
                </span>
                <span className="tabular-nums font-semibold text-indigo-700">
                  {Math.round(jobState.progress)}%
                </span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    jobState.status === "failed"
                      ? "bg-rose-500"
                      : jobState.status === "completed"
                        ? "bg-emerald-500"
                        : "bg-indigo-600"
                  }`}
                  style={{
                    width: `${Math.max(4, Math.min(100, jobState.progress))}%`,
                  }}
                />
              </div>

              {jobState.status === "completed" && (
                <div className="flex items-start gap-1.5 text-[11px] text-emerald-700">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="break-words">
                    Completed: {JSON.stringify(jobState.result)}
                  </span>
                </div>
              )}

              {jobState.status === "failed" && (
                <div className="flex items-start gap-1.5 text-[11px] text-rose-700">
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="break-words">
                    {jobState.error ?? "Job failed"}
                  </span>
                </div>
              )}
            </div>
          )}

          {error && !jobState?.error && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700">
              {error}
            </p>
          )}
        </div>
      </div>
    </aside>
  );
}
