import crypto from "node:crypto";
import type { Job } from "bullmq";
import {
  BoardSummarySchema,
  type ActionItemPriority,
  type AiJobData,
  type AiJobProgress,
  type BoardObject,
  type BoardSummary,
  type InternalAiApplyInput,
} from "@mirro/shared";
import { workerEnv } from "../env.js";
import {
  applyAiChangesInternal,
  fetchBoardObjectsInternal,
} from "../lib/internalApi.js";
import { generateStructuredJson } from "../llm/gemini.js";

const MAX_SNIPPETS = 150;

const PRIORITY_COLORS: Record<ActionItemPriority, string> = {
  high: "#FEE2E2", // soft rose
  medium: "#FEF3C7", // soft amber
  low: "#DCFCE7", // soft emerald
};

const SUMMARY_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    overview: { type: "STRING" },
    keyThemes: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    actionItems: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          task: { type: "STRING" },
          owner: { type: "STRING" },
          priority: { type: "STRING", enum: ["high", "medium", "low"] },
        },
        required: ["task", "priority"],
      },
    },
    openQuestions: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
  required: ["title", "overview", "keyThemes", "actionItems", "openQuestions"],
} as const;

interface GroupedContent {
  totalObjects: number;
  snippetCount: number;
  groups: Array<{ frameTitle: string; items: string[] }>;
}

function collectBoardContent(objects: readonly BoardObject[]): GroupedContent {
  const frameTitleById = new Map<string, string>();
  for (const obj of objects) {
    if (obj.type === "frame") {
      frameTitleById.set(obj.id, obj.text.trim() || "Untitled Frame");
    }
  }

  const seenText = new Set<string>();
  const bucketMap = new Map<string, string[]>();
  let snippetCount = 0;

  for (const obj of objects) {
    if (snippetCount >= MAX_SNIPPETS) break;
    if (obj.type === "frame") continue;

    const cleanText = obj.text.replace(/\s+/g, " ").trim();
    if (!cleanText) continue;

    const dedupeKey = cleanText.toLowerCase();
    if (seenText.has(dedupeKey)) continue;
    seenText.add(dedupeKey);

    const frameTitle =
      typeof obj.parentFrameId === "string" &&
      frameTitleById.has(obj.parentFrameId)
        ? frameTitleById.get(obj.parentFrameId)!
        : "General";

    const list = bucketMap.get(frameTitle) ?? [];
    list.push(`[${obj.type}] ${cleanText.slice(0, 180)}`);
    bucketMap.set(frameTitle, list);
    snippetCount += 1;
  }

  const groups = Array.from(bucketMap.entries()).map(([frameTitle, items]) => ({
    frameTitle,
    items,
  }));

  return {
    totalObjects: objects.length,
    snippetCount,
    groups,
  };
}

function buildMockSummary(content: GroupedContent): BoardSummary {
  const keyThemes = content.groups
    .map((g) => g.frameTitle)
    .filter((t) => t !== "General")
    .slice(0, 6);

  if (keyThemes.length === 0) {
    keyThemes.push("Core Ideas", "Follow-ups");
  }

  const flatTexts = content.groups
    .flatMap((g) => g.items)
    .map((s) => s.replace(/^\[[^\]]+\]\s*/, ""));

  const actionItems: BoardSummary["actionItems"] = flatTexts
    .slice(0, 3)
    .map((text, idx) => ({
      task: `Follow up on: ${text.slice(0, 90)}`,
      priority: idx === 0 ? "high" : idx === 1 ? "medium" : "low",
    }));

  if (actionItems.length === 0) {
    actionItems.push({
      task: "Add more notes to refine board summary",
      priority: "low",
    });
  }

  return {
    title: keyThemes[0] ? `${keyThemes[0]} Summary` : "Board Summary",
    overview: `Reviewed ${content.snippetCount} unique items across ${content.groups.length} group(s) on a board with ${content.totalObjects} objects. Key focus areas center on ${keyThemes.slice(0, 3).join(", ")}.`,
    keyThemes,
    actionItems,
    openQuestions: [
      "Which action item should be prioritized for the next sprint?",
      "Are any owners still unassigned?",
    ],
  };
}

function buildSummaryCanvasCreates(
  summary: BoardSummary,
  existingObjects: readonly BoardObject[]
): NonNullable<InternalAiApplyInput["creates"]> {
  // Position to the right of existing board bounds (or default open origin)
  let anchorX = 120;
  let anchorY = 120;

  if (existingObjects.length > 0) {
    let minY = Infinity;
    let maxX = -Infinity;
    for (const obj of existingObjects) {
      const right = Math.max(obj.x, obj.x + obj.w);
      const top = Math.min(obj.y, obj.y + obj.h);
      if (right > maxX) maxX = right;
      if (top < minY) minY = top;
    }
    anchorX = Math.round(maxX + 80);
    anchorY = Math.round(minY);
  }

  const FRAME_PADDING = 28;
  const GAP = 18;
  const CARD_W = 580;
  const OVERVIEW_H = 190;
  const STICKY_COLS = 3;
  const STICKY_W = Math.floor((CARD_W - GAP * (STICKY_COLS - 1)) / STICKY_COLS);
  const STICKY_H = 126;

  const actionRows = Math.ceil(summary.actionItems.length / STICKY_COLS);
  const actionsBlockH =
    actionRows > 0 ? actionRows * STICKY_H + (actionRows - 1) * GAP : 0;

  const questionsH = summary.openQuestions.length > 0 ? 130 : 0;

  const frameW = CARD_W + FRAME_PADDING * 2;
  const frameH =
    FRAME_PADDING * 2 +
    OVERVIEW_H +
    (actionsBlockH > 0 ? GAP + actionsBlockH : 0) +
    (questionsH > 0 ? GAP + questionsH : 0);

  const frameId = crypto.randomUUID();
  const creates: NonNullable<InternalAiApplyInput["creates"]> = [
    {
      id: frameId,
      object: {
        type: "frame",
        x: anchorX,
        y: anchorY,
        w: frameW,
        h: frameH,
        text: `AI Summary: ${summary.title}`,
        color: "rgba(248, 250, 252, 0.9)",
      },
    },
  ];

  // Overview rect card
  const themesLine =
    summary.keyThemes.length > 0
      ? `\n\nThemes: ${summary.keyThemes.join(" · ")}`
      : "";
  creates.push({
    id: crypto.randomUUID(),
    object: {
      type: "rect",
      x: anchorX + FRAME_PADDING,
      y: anchorY + FRAME_PADDING,
      w: CARD_W,
      h: OVERVIEW_H,
      text: `${summary.title}\n\n${summary.overview}${themesLine}`,
      color: "#FFFFFF",
      parentFrameId: frameId,
    },
  });

  // Action item sticky notes subtly tinted by priority
  let cursorY = anchorY + FRAME_PADDING + OVERVIEW_H + GAP;
  summary.actionItems.forEach((item, idx) => {
    const col = idx % STICKY_COLS;
    const row = Math.floor(idx / STICKY_COLS);
    const ownerLine = item.owner?.trim() ? `\nOwner: ${item.owner.trim()}` : "";
    creates.push({
      id: crypto.randomUUID(),
      object: {
        type: "sticky",
        x: anchorX + FRAME_PADDING + col * (STICKY_W + GAP),
        y: cursorY + row * (STICKY_H + GAP),
        w: STICKY_W,
        h: STICKY_H,
        text: `[${item.priority.toUpperCase()}] ${item.task}${ownerLine}`,
        color: PRIORITY_COLORS[item.priority],
        parentFrameId: frameId,
      },
    });
  });

  if (summary.openQuestions.length > 0) {
    if (actionsBlockH > 0) {
      cursorY += actionsBlockH + GAP;
    }
    const questionsText =
      "Open Questions:\n" +
      summary.openQuestions.map((q) => `• ${q}`).join("\n");
    creates.push({
      id: crypto.randomUUID(),
      object: {
        type: "rect",
        x: anchorX + FRAME_PADDING,
        y: cursorY,
        w: CARD_W,
        h: questionsH,
        text: questionsText,
        color: "#EEF2FF",
        parentFrameId: frameId,
      },
    });
  }

  return creates;
}

async function setProgress(job: Job<AiJobData>, progress: AiJobProgress) {
  await job.updateProgress(progress);
}

export async function handleSummaryJob(job: Job<AiJobData>): Promise<unknown> {
  const { boardId, userId, payload } = job.data;
  const addToCanvas = payload?.addToCanvas !== false;

  // 1. Read live board content (bounded to ~150 unique snippets)
  await setProgress(job, {
    percent: 15,
    step: "Reading board content...",
  });

  const allObjects = await fetchBoardObjectsInternal(boardId);
  const content = collectBoardContent(allObjects);

  if (content.snippetCount === 0) {
    throw new Error("No text content found on the board to summarize.");
  }

  // 2. Synthesize summary & action items via Gemini (or mock)
  await setProgress(job, {
    percent: 45,
    step: "Synthesizing summary & action items...",
  });

  const prompt = [
    "Summarize the following collaborative whiteboard content.",
    "Group insights carefully into a concise title, a 2-4 sentence overview, key themes, prioritized action items (with owner if mentioned), and open questions.",
    "",
    `Total objects on board: ${content.totalObjects} (showing ${content.snippetCount} unique snippets grouped by frame):`,
    JSON.stringify(content.groups),
  ].join("\n");

  const summary = await generateStructuredJson<BoardSummary>({
    prompt,
    systemInstruction:
      "You are a crisp product strategist turning messy whiteboard notes into executive summaries and concrete, prioritized action items.",
    responseSchema: SUMMARY_RESPONSE_SCHEMA,
    zodSchema: BoardSummarySchema,
    mockFactory: () => buildMockSummary(content),
  });

  // 3. Optionally build canvas summary cards in open space
  await setProgress(job, {
    percent: 75,
    step: addToCanvas
      ? "Placing summary card on canvas..."
      : "Preparing summary record...",
  });

  const creates = addToCanvas
    ? buildSummaryCanvasCreates(summary, allObjects)
    : [];

  // 4. Sync atomically to live Y.Doc with summaryData stored inside AiActionRecord
  await setProgress(job, {
    percent: 90,
    step: "Syncing summary to board...",
  });

  const actionId = crypto.randomUUID();
  await applyAiChangesInternal({
    boardId,
    actionId,
    type: "summary",
    label: `AI: Summary - ${summary.title}`,
    triggeredByUserId: userId,
    creates,
    summaryData: summary,
  });

  await setProgress(job, {
    percent: 100,
    step: "Done!",
  });

  return {
    actionId,
    provider: workerEnv.AI_PROVIDER,
    model: workerEnv.GEMINI_MODEL,
    summary,
    canvasObjectCount: creates.length,
  };
}
