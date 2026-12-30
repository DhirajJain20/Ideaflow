import crypto from "node:crypto";
import type { Job } from "bullmq";
import {
  ClusterResultSchema,
  type AiJobData,
  type AiJobProgress,
  type BoardObject,
  type ClusterResult,
  type InternalAiApplyInput,
} from "@mirro/shared";
import { workerEnv } from "../env.js";
import {
  applyAiChangesInternal,
  fetchBoardObjectsInternal,
} from "../lib/internalApi.js";
import { generateStructuredJson } from "../llm/gemini.js";

const CLUSTER_PALETTE = [
  { frameBg: "#EEF2FF", stickyBg: "#E0E7FF" }, // indigo
  { frameBg: "#ECFDF5", stickyBg: "#D1FAE5" }, // emerald
  { frameBg: "#FFFBEB", stickyBg: "#FEF3C7" }, // amber
  { frameBg: "#FDF2F8", stickyBg: "#FCE7F3" }, // pink
  { frameBg: "#F0F9FF", stickyBg: "#E0F2FE" }, // sky
  { frameBg: "#F5F3FF", stickyBg: "#EDE9FE" }, // violet
] as const;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const CLUSTER_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    themes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          label: { type: "STRING" },
          color: { type: "STRING" },
          stickyIds: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
        },
        required: ["label", "color", "stickyIds"],
      },
    },
  },
  required: ["themes"],
} as const;

const KEYWORD_BUCKETS: ReadonlyArray<{
  label: string;
  keywords: readonly string[];
  color: string;
}> = [
  {
    label: "CI & Testing",
    keywords: ["ci", "build", "flaky", "test", "pipeline", "deploy", "staging", "env"],
    color: CLUSTER_PALETTE[0].frameBg,
  },
  {
    label: "Team & Collaboration",
    keywords: ["review", "pr", "approval", "demo", "team", "retro", "great", "awesome", "fast"],
    color: CLUSTER_PALETTE[1].frameBg,
  },
  {
    label: "Docs & Onboarding",
    keywords: ["doc", "onboarding", "guide", "api", "readme", "wiki", "confusing", "missing"],
    color: CLUSTER_PALETTE[2].frameBg,
  },
];

function buildMockClusters(
  stickies: ReadonlyArray<{ id: string; text: string }>
): ClusterResult {
  const buckets = new Map<string, { label: string; color: string; stickyIds: string[] }>();

  for (let i = 0; i < stickies.length; i++) {
    const item = stickies[i]!;
    const lower = item.text.toLowerCase();

    let matched = KEYWORD_BUCKETS.find((b) =>
      b.keywords.some((kw) => lower.includes(kw))
    );
    if (!matched) {
      const fallbackIdx = i % KEYWORD_BUCKETS.length;
      matched = KEYWORD_BUCKETS[fallbackIdx]!;
    }

    let entry = buckets.get(matched.label);
    if (!entry) {
      entry = { label: matched.label, color: matched.color, stickyIds: [] };
      buckets.set(matched.label, entry);
    }
    entry.stickyIds.push(item.id);
  }

  let themes = Array.from(buckets.values()).filter((t) => t.stickyIds.length > 0);

  // Guarantee at least 2 clusters when mock keyword matching collapses into 1
  if (themes.length < 2 && stickies.length >= 2) {
    const mid = Math.ceil(stickies.length / 2);
    themes = [
      {
        label: "Group A",
        color: CLUSTER_PALETTE[0].frameBg,
        stickyIds: stickies.slice(0, mid).map((s) => s.id),
      },
      {
        label: "Group B",
        color: CLUSTER_PALETTE[1].frameBg,
        stickyIds: stickies.slice(mid).map((s) => s.id),
      },
    ];
  }

  return { themes };
}

interface ReconciledTheme {
  label: string;
  frameColor: string;
  stickyColor: string;
  stickyIds: string[];
}

function reconcileClusters(
  raw: ClusterResult,
  validIds: ReadonlySet<string>,
  orderedIds: readonly string[]
): ReconciledTheme[] {
  const assigned = new Set<string>();
  const themes: ReconciledTheme[] = [];

  for (let i = 0; i < raw.themes.length; i++) {
    const theme = raw.themes[i]!;
    const uniqueIds: string[] = [];

    for (const id of theme.stickyIds) {
      if (!validIds.has(id) || assigned.has(id)) continue;
      assigned.add(id);
      uniqueIds.push(id);
    }

    if (uniqueIds.length === 0) continue;

    const fallbackPalette = CLUSTER_PALETTE[themes.length % CLUSTER_PALETTE.length]!;
    const safeFrameColor = HEX_COLOR_RE.test(theme.color)
      ? theme.color
      : fallbackPalette.frameBg;

    themes.push({
      label: theme.label.trim() || `Theme ${themes.length + 1}`,
      frameColor: fallbackPalette.frameBg,
      stickyColor: fallbackPalette.stickyBg,
      stickyIds: uniqueIds,
    });

    // Keep LLM pastel frame color if it's already a very light hex tint
    if (HEX_COLOR_RE.test(safeFrameColor)) {
      const r = parseInt(safeFrameColor.slice(1, 3), 16);
      const g = parseInt(safeFrameColor.slice(3, 5), 16);
      const b = parseInt(safeFrameColor.slice(5, 7), 16);
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (luminance >= 0.82) {
        themes[themes.length - 1]!.frameColor = safeFrameColor;
      }
    }
  }

  // Place any ungrouped stickies into an "Other" cluster so zero notes are lost
  const ungrouped = orderedIds.filter((id) => !assigned.has(id));
  if (ungrouped.length > 0) {
    const palette = CLUSTER_PALETTE[themes.length % CLUSTER_PALETTE.length]!;
    themes.push({
      label: "Other",
      frameColor: palette.frameBg,
      stickyColor: palette.stickyBg,
      stickyIds: ungrouped,
    });
  }

  return themes;
}

async function setProgress(job: Job<AiJobData>, progress: AiJobProgress) {
  await job.updateProgress(progress);
}

export async function handleClusterJob(job: Job<AiJobData>): Promise<unknown> {
  const { boardId, userId, payload } = job.data;

  // 1. Read live objects and filter stickies
  await setProgress(job, {
    percent: 10,
    step: "Reading selected sticky notes...",
  });

  const allObjects = await fetchBoardObjectsInternal(boardId);
  const rawObjectIds = Array.isArray(payload?.objectIds)
    ? payload.objectIds.filter((id): id is string => typeof id === "string")
    : undefined;
  const filterSet =
    rawObjectIds && rawObjectIds.length > 0 ? new Set(rawObjectIds) : null;

  const stickies = allObjects.filter(
    (obj) =>
      obj.type === "sticky" && (filterSet === null || filterSet.has(obj.id))
  );

  if (stickies.length < 2) {
    throw new Error(
      `Need at least 2 sticky notes to cluster (found ${stickies.length}).`
    );
  }

  const stickyById = new Map<string, BoardObject>();
  const validIds = new Set<string>();
  const orderedIds: string[] = [];
  const compactItems = stickies.map((s) => {
    stickyById.set(s.id, s);
    validIds.add(s.id);
    orderedIds.push(s.id);
    return {
      id: s.id,
      text: s.text.trim() || "(empty note)",
    };
  });

  // 2. Group themes with AI (or deterministic mock)
  await setProgress(job, {
    percent: 35,
    step: "Grouping themes with AI...",
  });

  const prompt = [
    "Group the following whiteboard sticky notes into 2 to 6 concise themes.",
    "Every sticky note ID must appear in at most one theme.",
    "Return a short theme label (2-4 words), a very light pastel hex color (e.g. #EEF2FF, #ECFDF5, #FFFBEB, #FDF2F8), and the matching stickyIds.",
    "",
    JSON.stringify(compactItems),
  ].join("\n");

  const aiResult = await generateStructuredJson<ClusterResult>({
    prompt,
    systemInstruction:
      "You are an expert workshop facilitator organizing brainstorm sticky notes into clear, concise thematic clusters.",
    responseSchema: CLUSTER_RESPONSE_SCHEMA,
    zodSchema: ClusterResultSchema,
    mockFactory: () => buildMockClusters(compactItems),
  });

  const reconciled = reconcileClusters(aiResult, validIds, orderedIds);
  if (reconciled.length === 0) {
    throw new Error("Could not form any valid clusters from the sticky notes.");
  }

  // 3. Lay out labeled frames without overlapping coordinates
  await setProgress(job, {
    percent: 70,
    step: "Laying out labeled frames...",
  });

  const anchorX = Math.round(Math.min(...stickies.map((s) => s.x)));
  const anchorY = Math.round(Math.min(...stickies.map((s) => s.y)));

  const FRAME_PADDING = 28;
  const STICKY_GAP = 20;
  const FRAME_GAP_X = 64;
  const FRAME_GAP_Y = 80; // Extra headroom for frame title label drawn at y - 22
  const MAX_FRAMES_PER_ROW = 3;

  const creates: NonNullable<InternalAiApplyInput["creates"]> = [];
  const updates: NonNullable<InternalAiApplyInput["updates"]> = [];
  const summaryThemes: Array<{
    frameId: string;
    label: string;
    color: string;
    stickyIds: string[];
  }> = [];

  // Compute each cluster's inner grid size first so rows align neatly
  const frameLayouts = reconciled.map((theme) => {
    const count = theme.stickyIds.length;
    const innerCols = count <= 2 ? count : count <= 4 ? 2 : 3;
    const colWidths: number[] = Array(innerCols).fill(0);
    const rowHeights: number[] = [];

    theme.stickyIds.forEach((id, idx) => {
      const obj = stickyById.get(id)!;
      const col = idx % innerCols;
      const row = Math.floor(idx / innerCols);
      const w = Math.max(80, Math.round(obj.w));
      const h = Math.max(60, Math.round(obj.h));
      colWidths[col] = Math.max(colWidths[col] ?? 0, w);
      rowHeights[row] = Math.max(rowHeights[row] ?? 0, h);
    });

    const contentW =
      colWidths.reduce((sum, w) => sum + w, 0) +
      Math.max(0, innerCols - 1) * STICKY_GAP;
    const contentH =
      rowHeights.reduce((sum, h) => sum + h, 0) +
      Math.max(0, rowHeights.length - 1) * STICKY_GAP;

    return {
      theme,
      frameId: crypto.randomUUID(),
      innerCols,
      colWidths,
      rowHeights,
      frameW: contentW + FRAME_PADDING * 2,
      frameH: contentH + FRAME_PADDING * 2,
    };
  });

  let cursorX = anchorX;
  let cursorY = anchorY;
  let rowMaxH = 0;

  frameLayouts.forEach((layout, frameIdx) => {
    if (frameIdx > 0 && frameIdx % MAX_FRAMES_PER_ROW === 0) {
      cursorX = anchorX;
      cursorY += rowMaxH + FRAME_GAP_Y;
      rowMaxH = 0;
    }

    const frameX = cursorX;
    const frameY = cursorY;

    creates.push({
      id: layout.frameId,
      object: {
        type: "frame",
        x: frameX,
        y: frameY,
        w: layout.frameW,
        h: layout.frameH,
        text: layout.theme.label,
        color: layout.theme.frameColor,
      },
    });

    // Place every sticky inside its assigned frame with zero overlap
    const colOffsets: number[] = [];
    let runningX = frameX + FRAME_PADDING;
    for (const colW of layout.colWidths) {
      colOffsets.push(runningX);
      runningX += colW + STICKY_GAP;
    }

    const rowOffsets: number[] = [];
    let runningY = frameY + FRAME_PADDING;
    for (const rowH of layout.rowHeights) {
      rowOffsets.push(runningY);
      runningY += rowH + STICKY_GAP;
    }

    layout.theme.stickyIds.forEach((stickyId, idx) => {
      const col = idx % layout.innerCols;
      const row = Math.floor(idx / layout.innerCols);
      updates.push({
        id: stickyId,
        patch: {
          x: colOffsets[col]!,
          y: rowOffsets[row]!,
          parentFrameId: layout.frameId,
          color: layout.theme.stickyColor,
        },
      });
    });

    summaryThemes.push({
      frameId: layout.frameId,
      label: layout.theme.label,
      color: layout.theme.frameColor,
      stickyIds: layout.theme.stickyIds,
    });

    cursorX += layout.frameW + FRAME_GAP_X;
    rowMaxH = Math.max(rowMaxH, layout.frameH);
  });

  // 4. Sync atomically to live Y.Doc via internal bridge
  await setProgress(job, {
    percent: 90,
    step: "Syncing clusters to board...",
  });

  const actionId = crypto.randomUUID();
  const label = `AI: Cluster ${stickies.length} stickies into ${reconciled.length} themes`;

  await applyAiChangesInternal({
    boardId,
    actionId,
    type: "cluster",
    label,
    triggeredByUserId: userId,
    creates,
    updates,
  });

  await setProgress(job, {
    percent: 100,
    step: "Done!",
  });

  return {
    actionId,
    provider: workerEnv.AI_PROVIDER,
    model: workerEnv.GEMINI_MODEL,
    themeCount: summaryThemes.length,
    stickyCount: stickies.length,
    themes: summaryThemes,
  };
}
