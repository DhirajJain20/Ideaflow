import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  GitBranch,
  History,
  Layers,
  Lock,
  Redo2,
  Sparkles,
  Undo2,
  X,
  XCircle,
} from "lucide-react";
import type {
  ActionItemPriority,
  AiActionRecord,
  BoardObject,
  BoardSummary,
  Role,
} from "@mirro/shared";
import { ApiError, api, type AiJobStatusResponse } from "../lib/api";

export type AiTab = "cluster" | "diagram" | "summary" | "actions";

interface ClusterSummaryTheme {
  frameId: string;
  label: string;
  color: string;
  stickyIds: string[];
}

interface ClusterJobResult {
  actionId: string;
  provider?: string;
  model?: string;
  themeCount: number;
  stickyCount: number;
  themes: ClusterSummaryTheme[];
}

interface DiagramBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DiagramJobResult {
  actionId: string;
  provider?: string;
  model?: string;
  title: string;
  nodeCount: number;
  edgeCount: number;
  bounds: DiagramBounds;
}

interface SummaryJobResult {
  actionId: string;
  provider?: string;
  model?: string;
  summary: BoardSummary;
  canvasObjectCount: number;
}

export interface ExternalClusterRequest {
  id: number;
  objectIds: string[];
}

interface AiPanelProps {
  boardId: string;
  role: Role;
  open: boolean;
  requestedTab?: { id: number; tab: AiTab } | null;
  objects: readonly BoardObject[];
  selectedIds: readonly string[];
  aiActions: readonly AiActionRecord[];
  latestSummary: BoardSummary | null;
  externalClusterRequest?: ExternalClusterRequest | null;
  getViewportCenter?: () => { x: number; y: number };
  onFocusBounds?: (bounds: DiagramBounds) => void;
  onUndoAiAction?: (actionId: string) => boolean;
  onRedoAiAction?: (actionId: string) => boolean;
  onClose: () => void;
  onNotify?: (message: string) => void;
}

const PRIORITY_BADGE_STYLES: Record<ActionItemPriority, string> = {
  high: "bg-rose-100 text-rose-700 border-rose-200",
  medium: "bg-amber-100 text-amber-800 border-amber-200",
  low: "bg-emerald-100 text-emerald-700 border-emerald-200",
};

function formatSummaryMarkdown(summary: BoardSummary): string {
  const lines: string[] = [
    `# ${summary.title}`,
    "",
    summary.overview,
    "",
  ];
  if (summary.keyThemes.length > 0) {
    lines.push("## Key Themes");
    for (const theme of summary.keyThemes) {
      lines.push(`- ${theme}`);
    }
    lines.push("");
  }
  if (summary.actionItems.length > 0) {
    lines.push("## Action Items");
    for (const item of summary.actionItems) {
      const owner = item.owner ? ` (@${item.owner})` : "";
      lines.push(`- [ ] **[${item.priority.toUpperCase()}]** ${item.task}${owner}`);
    }
    lines.push("");
  }
  if (summary.openQuestions.length > 0) {
    lines.push("## Open Questions");
    for (const q of summary.openQuestions) {
      lines.push(`- ${q}`);
    }
  }
  return lines.join("\n").trim();
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function isSummaryResult(value: unknown): value is SummaryJobResult {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SummaryJobResult>;
  return !!candidate.summary && typeof candidate.summary.title === "string";
}

const POLL_INTERVAL_MS = 600;

const DIAGRAM_EXAMPLES = [
  "Draw the architecture of a URL shortener",
  "Design a realtime chat system with WebSockets",
  "Map an e-commerce checkout and payment flow",
] as const;

function isClusterResult(value: unknown): value is ClusterJobResult {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ClusterJobResult>;
  return (
    typeof candidate.themeCount === "number" &&
    typeof candidate.stickyCount === "number" &&
    Array.isArray(candidate.themes)
  );
}

function isDiagramResult(value: unknown): value is DiagramJobResult {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<DiagramJobResult>;
  return (
    typeof candidate.title === "string" &&
    typeof candidate.nodeCount === "number" &&
    typeof candidate.edgeCount === "number" &&
    !!candidate.bounds &&
    typeof candidate.bounds.x === "number" &&
    typeof candidate.bounds.y === "number" &&
    typeof candidate.bounds.w === "number" &&
    typeof candidate.bounds.h === "number"
  );
}

export function AiPanel({
  boardId,
  role,
  open,
  requestedTab,
  objects,
  selectedIds,
  aiActions,
  latestSummary,
  externalClusterRequest,
  getViewportCenter,
  onFocusBounds,
  onUndoAiAction,
  onRedoAiAction,
  onClose,
  onNotify,
}: AiPanelProps) {
  const [activeTab, setActiveTab] = useState<AiTab>("cluster");
  const [diagramPrompt, setDiagramPrompt] = useState("");
  const [addSummaryToCanvas, setAddSummaryToCanvas] = useState(true);
  const [copiedMd, setCopiedMd] = useState(false);
  const [jobState, setJobState] = useState<AiJobStatusResponse | null>(null);
  const [activeJobKind, setActiveJobKind] = useState<
    "ping" | "cluster" | "diagram" | "summary" | null
  >(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const handledExternalReqRef = useRef<number | null>(null);
  const handledTabReqRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      !requestedTab ||
      handledTabReqRef.current === requestedTab.id
    ) {
      return;
    }
    handledTabReqRef.current = requestedTab.id;
    setActiveTab(requestedTab.tab);
  }, [requestedTab]);

  const canRunAi = role === "owner" || role === "editor";

  const allStickies = useMemo(
    () => objects.filter((obj) => obj.type === "sticky"),
    [objects]
  );

  const selectedStickies = useMemo(() => {
    const selectedSet = new Set(selectedIds);
    return allStickies.filter((obj) => selectedSet.has(obj.id));
  }, [allStickies, selectedIds]);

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
    setActiveJobKind(null);
    setError(null);
  }, [boardId, stopPolling]);

  const pollJob = useCallback(
    async (jobId: string, kind: "ping" | "cluster" | "diagram" | "summary") => {
      try {
        const res = await api.getAiJob(boardId, jobId);
        if (!isMountedRef.current) return;
        setJobState(res);

        if (res.status === "completed" || res.status === "failed") {
          stopPolling();
          if (res.status === "failed") {
            setError(res.error ?? "AI job failed.");
          } else if (kind === "cluster" && isClusterResult(res.result)) {
            onNotify?.(
              `Clustered ${res.result.stickyCount} stickies into ${res.result.themeCount} themes`
            );
          } else if (kind === "diagram" && isDiagramResult(res.result)) {
            onFocusBounds?.(res.result.bounds);
            onNotify?.(
              `Generated "${res.result.title}" (${res.result.nodeCount} nodes, ${res.result.edgeCount} edges)`
            );
          } else if (kind === "summary" && isSummaryResult(res.result)) {
            onNotify?.(`Summary ready: ${res.result.summary.title}`);
          }
          return;
        }

        pollTimerRef.current = window.setTimeout(() => {
          void pollJob(jobId, kind);
        }, POLL_INTERVAL_MS);
      } catch (err) {
        if (!isMountedRef.current) return;
        stopPolling();
        setError(
          err instanceof ApiError ? err.message : "Failed to check job status."
        );
      }
    },
    [boardId, onFocusBounds, onNotify, stopPolling]
  );

  const startClusterJob = useCallback(
    async (objectIds?: string[]) => {
      if (!canRunAi || submitting) return;
      stopPolling();
      setActiveTab("cluster");
      setActiveJobKind("cluster");
      setSubmitting(true);
      setError(null);
      setJobState(null);

      try {
        const created = await api.createClusterJob(boardId, objectIds);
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
          void pollJob(created.jobId, "cluster");
        }, 150);
      } catch (err) {
        if (!isMountedRef.current) return;
        setError(
          err instanceof ApiError ? err.message : "Failed to start clustering."
        );
      } finally {
        if (isMountedRef.current) setSubmitting(false);
      }
    },
    [boardId, canRunAi, pollJob, stopPolling, submitting]
  );

  useEffect(() => {
    if (
      !open ||
      !externalClusterRequest ||
      handledExternalReqRef.current === externalClusterRequest.id
    ) {
      return;
    }
    handledExternalReqRef.current = externalClusterRequest.id;
    if (externalClusterRequest.objectIds.length >= 2) {
      void startClusterJob(externalClusterRequest.objectIds);
    }
  }, [externalClusterRequest, open, startClusterJob]);

  const handleGenerateDiagram = async () => {
    const trimmed = diagramPrompt.trim();
    if (!canRunAi || submitting || !trimmed) return;

    stopPolling();
    setActiveTab("diagram");
    setActiveJobKind("diagram");
    setSubmitting(true);
    setError(null);
    setJobState(null);

    try {
      const center = getViewportCenter?.();
      const created = await api.createDiagramJob(boardId, {
        prompt: trimmed,
        ...(center ? { originX: center.x, originY: center.y } : {}),
      });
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
        void pollJob(created.jobId, "diagram");
      }, 150);
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to start diagram generation."
      );
    } finally {
      if (isMountedRef.current) setSubmitting(false);
    }
  };

  const handleSummarizeBoard = async () => {
    if (!canRunAi || submitting) return;
    stopPolling();
    setActiveTab("summary");
    setActiveJobKind("summary");
    setSubmitting(true);
    setError(null);
    setJobState(null);

    try {
      const created = await api.createSummaryJob(boardId, addSummaryToCanvas);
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
        void pollJob(created.jobId, "summary");
      }, 150);
    } catch (err) {
      if (!isMountedRef.current) return;
      setError(
        err instanceof ApiError ? err.message : "Failed to summarize board."
      );
    } finally {
      if (isMountedRef.current) setSubmitting(false);
    }
  };

  const handleCopySummary = async (summary: BoardSummary) => {
    try {
      await navigator.clipboard.writeText(formatSummaryMarkdown(summary));
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      setError("Failed to copy Markdown to clipboard.");
    }
  };

  const handleTestPing = async () => {
    if (!canRunAi || submitting) return;
    stopPolling();
    setActiveJobKind("ping");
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
        void pollJob(created.jobId, "ping");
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

  const clusterResult =
    activeJobKind === "cluster" &&
    jobState?.status === "completed" &&
    isClusterResult(jobState.result)
      ? jobState.result
      : null;

  const diagramResult =
    activeJobKind === "diagram" &&
    jobState?.status === "completed" &&
    isDiagramResult(jobState.result)
      ? jobState.result
      : null;

  const displayedSummary: BoardSummary | null =
    (activeJobKind === "summary" &&
    jobState?.status === "completed" &&
    isSummaryResult(jobState.result)
      ? jobState.result.summary
      : null) ?? latestSummary;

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
          <div className="space-y-3">
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <h3 className="text-xs font-semibold text-slate-900">
                Auto-Cluster Stickies
              </h3>
              <p className="text-xs leading-relaxed text-slate-600">
                Group related sticky notes into labeled, color-tinted frames
                without overlapping.
              </p>

              <div className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-[11px] text-slate-600 border border-slate-200">
                <span>
                  <strong className="text-slate-900">
                    {selectedStickies.length}
                  </strong>{" "}
                  sticky note{selectedStickies.length === 1 ? "" : "s"} selected
                </span>
                <span className="text-slate-400">
                  {allStickies.length} total
                </span>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={
                    !canRunAi ||
                    submitting ||
                    isRunning ||
                    selectedStickies.length < 2
                  }
                  onClick={() =>
                    void startClusterJob(selectedStickies.map((s) => s.id))
                  }
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Cluster Selected
                </button>

                <button
                  type="button"
                  disabled={
                    !canRunAi ||
                    submitting ||
                    isRunning ||
                    allStickies.length < 2
                  }
                  onClick={() => void startClusterJob()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs font-medium text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Cluster All Stickies ({allStickies.length})
                </button>
              </div>
            </div>

            {activeJobKind === "cluster" && jobState && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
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

                {clusterResult && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Created {clusterResult.themeCount} themes (
                        {clusterResult.stickyCount} stickies)
                      </span>
                    </div>
                    <ul className="space-y-1">
                      {clusterResult.themes.map((theme) => (
                        <li
                          key={theme.frameId}
                          className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="flex items-center gap-2 truncate font-medium text-slate-800">
                            <span
                              className="h-3 w-3 shrink-0 rounded border border-slate-300"
                              style={{ backgroundColor: theme.color }}
                            />
                            <span className="truncate">{theme.label}</span>
                          </span>
                          <span className="ml-2 shrink-0 text-slate-500">
                            {theme.stickyIds.length}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {jobState.status === "failed" && (
                  <div className="flex items-start gap-1.5 text-[11px] text-rose-700">
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="break-words">
                      {jobState.error ?? "Clustering failed"}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === "diagram" && (
          <div className="space-y-3">
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <h3 className="text-xs font-semibold text-slate-900">
                Generate Diagram
              </h3>
              <p className="text-xs leading-relaxed text-slate-600">
                Describe an architecture or workflow to place editable shapes
                and anchored arrows at your current viewport center.
              </p>

              <textarea
                rows={3}
                maxLength={1000}
                value={diagramPrompt}
                disabled={!canRunAi || submitting || isRunning}
                onChange={(e) => setDiagramPrompt(e.target.value)}
                placeholder="e.g. Draw the architecture of a URL shortener"
                className="w-full resize-none rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100 disabled:text-slate-400"
              />

              <div className="space-y-1">
                <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                  Examples
                </span>
                <div className="flex flex-col gap-1">
                  {DIAGRAM_EXAMPLES.map((example) => (
                    <button
                      key={example}
                      type="button"
                      disabled={!canRunAi || submitting || isRunning}
                      onClick={() => setDiagramPrompt(example)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-[11px] text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={
                  !canRunAi || submitting || isRunning || !diagramPrompt.trim()
                }
                onClick={() => void handleGenerateDiagram()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <GitBranch className="h-3.5 w-3.5" />
                {submitting && activeJobKind === "diagram"
                  ? "Queueing..."
                  : isRunning && activeJobKind === "diagram"
                    ? "Generating..."
                    : "Generate Diagram"}
              </button>
            </div>

            {activeJobKind === "diagram" && jobState && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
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

                {diagramResult && (
                  <div className="space-y-1.5 pt-1 text-[11px] text-emerald-700">
                    <div className="flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{diagramResult.title}</span>
                    </div>
                    <p className="text-slate-600">
                      {diagramResult.nodeCount} editable nodes ·{" "}
                      {diagramResult.edgeCount} anchored connectors
                    </p>
                  </div>
                )}

                {jobState.status === "failed" && (
                  <div className="flex items-start gap-1.5 text-[11px] text-rose-700">
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="break-words">
                      {jobState.error ?? "Diagram generation failed"}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === "summary" && (
          <div className="space-y-3">
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <h3 className="text-xs font-semibold text-slate-900">
                Board Summary
              </h3>
              <p className="text-xs leading-relaxed text-slate-600">
                Synthesize an overview, key themes, prioritized action items,
                and open questions from the live board.
              </p>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={addSummaryToCanvas}
                  disabled={!canRunAi || submitting || isRunning}
                  onChange={(e) => setAddSummaryToCanvas(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Also place summary cards on canvas</span>
              </label>

              <button
                type="button"
                disabled={!canRunAi || submitting || isRunning}
                onClick={() => void handleSummarizeBoard()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {submitting && activeJobKind === "summary"
                  ? "Queueing..."
                  : isRunning && activeJobKind === "summary"
                    ? "Summarizing..."
                    : "Summarize Board"}
              </button>
            </div>

            {activeJobKind === "summary" &&
              jobState &&
              jobState.status !== "completed" && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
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
                          : "bg-indigo-600"
                      }`}
                      style={{
                        width: `${Math.max(4, Math.min(100, jobState.progress))}%`,
                      }}
                    />
                  </div>
                  {jobState.status === "failed" && (
                    <div className="flex items-start gap-1.5 text-[11px] text-rose-700">
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="break-words">
                        {jobState.error ?? "Summary failed"}
                      </span>
                    </div>
                  )}
                </div>
              )}

            {displayedSummary && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-900">
                    {displayedSummary.title}
                  </h4>
                  <button
                    type="button"
                    title="Copy as Markdown"
                    onClick={() => void handleCopySummary(displayedSummary)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                  >
                    {copiedMd ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy MD
                      </>
                    )}
                  </button>
                </div>

                <p className="text-xs leading-relaxed text-slate-600">
                  {displayedSummary.overview}
                </p>

                {displayedSummary.keyThemes.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      Key Themes
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {displayedSummary.keyThemes.map((theme, idx) => (
                        <span
                          key={`${theme}-${idx}`}
                          className="rounded-full border border-indigo-100 bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700"
                        >
                          {theme}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {displayedSummary.actionItems.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      Action Items
                    </span>
                    <ul className="space-y-1.5">
                      {displayedSummary.actionItems.map((item, idx) => (
                        <li
                          key={idx}
                          className="space-y-1 rounded-lg border border-slate-100 bg-slate-50 p-2 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${PRIORITY_BADGE_STYLES[item.priority]}`}
                            >
                              {item.priority}
                            </span>
                            {item.owner && (
                              <span className="truncate text-[10px] font-medium text-slate-500">
                                @{item.owner}
                              </span>
                            )}
                          </div>
                          <p className="text-slate-800">{item.task}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {displayedSummary.openQuestions.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      Open Questions
                    </span>
                    <ul className="list-disc space-y-1 pl-4 text-[11px] text-slate-600">
                      {displayedSummary.openQuestions.map((q, idx) => (
                        <li key={idx}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === "actions" && (
          <div className="space-y-2.5">
            {aiActions.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-center text-xs text-slate-500">
                No AI actions recorded on this board yet.
              </div>
            ) : (
              aiActions.map((action) => (
                <div
                  key={action.actionId}
                  className={`space-y-2 rounded-xl border p-3 transition ${
                    action.undone
                      ? "border-slate-200 bg-slate-50 opacity-75"
                      : "border-slate-200 bg-white shadow-sm"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {action.label}
                      </p>
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        {action.type.toUpperCase()} · {action.patches.length}{" "}
                        object{action.patches.length === 1 ? "" : "s"} ·{" "}
                        {formatTime(action.createdAt)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                        action.undone
                          ? "border-slate-200 bg-slate-100 text-slate-500"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {action.undone ? "Undone" : "Applied"}
                    </span>
                  </div>

                  <div className="flex items-center justify-end gap-1.5">
                    {action.undone ? (
                      <button
                        type="button"
                        disabled={!canRunAi}
                        onClick={() => onRedoAiAction?.(action.actionId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Redo2 className="h-3 w-3" />
                        Redo AI
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!canRunAi}
                        onClick={() => onUndoAiAction?.(action.actionId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Undo2 className="h-3 w-3" />
                        Undo AI
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {error && !jobState?.error && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700">
            {error}
          </p>
        )}

        {/* Temporary end-to-end BullMQ worker smoke control */}
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/40 p-3">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Worker Health Check
          </span>

          <button
            type="button"
            disabled={!canRunAi || submitting || isRunning}
            onClick={() => void handleTestPing()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {submitting && activeJobKind === "ping"
              ? "Queueing..."
              : isRunning && activeJobKind === "ping"
                ? "Running..."
                : "Test AI Worker"}
          </button>

          {activeJobKind === "ping" && jobState && (
            <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-700">
                  {jobState.step}
                </span>
                <span className="tabular-nums font-semibold text-indigo-700">
                  {Math.round(jobState.progress)}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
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
                <p className="break-words text-[10px] text-emerald-700">
                  {JSON.stringify(jobState.result)}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
