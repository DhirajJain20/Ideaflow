import crypto from "node:crypto";
import type { Job } from "bullmq";
import {
  DiagramSchema,
  type AiJobData,
  type AiJobProgress,
  type Diagram,
  type DiagramNode,
  type InternalAiApplyInput,
} from "@mirro/shared";
import { workerEnv } from "../env.js";
import { applyAiChangesInternal } from "../lib/internalApi.js";
import { generateStructuredJson } from "../llm/gemini.js";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const TIER_DEFAULT_COLORS: Record<number, string> = {
  0: "#EEF2FF", // clients / entry
  1: "#E0F2FE", // gateway / services
  2: "#FEF3C7", // cache / queue / workers
  3: "#DCFCE7", // databases / storage
  4: "#F3E8FF", // analytics / external
};

const DIAGRAM_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    nodes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          key: { type: "STRING" },
          label: { type: "STRING" },
          shape: { type: "STRING", enum: ["rect", "ellipse", "sticky"] },
          tier: { type: "INTEGER" },
          color: { type: "STRING" },
        },
        required: ["key", "label", "shape", "tier"],
      },
    },
    edges: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          from: { type: "STRING" },
          to: { type: "STRING" },
          label: { type: "STRING" },
        },
        required: ["from", "to"],
      },
    },
  },
  required: ["title", "nodes", "edges"],
} as const;

function buildMockUrlShortenerDiagram(): Diagram {
  return {
    title: "URL Shortener Architecture",
    nodes: [
      { key: "client", label: "Web / Mobile Client", shape: "rect", tier: 0, color: "#EEF2FF" },
      { key: "gateway", label: "API Gateway", shape: "rect", tier: 1, color: "#E0F2FE" },
      { key: "service", label: "Shortener Service", shape: "rect", tier: 1, color: "#E0F2FE" },
      { key: "cache", label: "Redis Cache", shape: "ellipse", tier: 2, color: "#FEF3C7" },
      { key: "base62", label: "Base62 Generator", shape: "sticky", tier: 2, color: "#FCE7F3" },
      { key: "queue", label: "Analytics Queue", shape: "rect", tier: 2, color: "#FED7AA" },
      { key: "db", label: "Postgres DB", shape: "ellipse", tier: 3, color: "#DCFCE7" },
    ],
    edges: [
      { from: "client", to: "gateway", label: "HTTPS" },
      { from: "gateway", to: "service", label: "route" },
      { from: "service", to: "cache", label: "lookup" },
      { from: "service", to: "base62", label: "encode" },
      { from: "service", to: "queue", label: "click event" },
      { from: "cache", to: "db", label: "cache miss" },
      { from: "service", to: "db", label: "persist" },
    ],
  };
}

function sanitizeNodeColor(raw: string | undefined, tier: number, shape: DiagramNode["shape"]): string {
  if (raw && HEX_COLOR_RE.test(raw.trim())) {
    const hex = raw.trim();
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (luminance >= 0.72) {
      return hex;
    }
  }
  if (shape === "sticky") return "#FEF9C3";
  return TIER_DEFAULT_COLORS[tier] ?? "#F1F5F9";
}

function getNodeSize(shape: DiagramNode["shape"]): { w: number; h: number } {
  switch (shape) {
    case "ellipse":
      return { w: 170, h: 84 };
    case "sticky":
      return { w: 170, h: 110 };
    case "rect":
    default:
      return { w: 184, h: 78 };
  }
}

async function setProgress(job: Job<AiJobData>, progress: AiJobProgress) {
  await job.updateProgress(progress);
}

export async function handleDiagramJob(job: Job<AiJobData>): Promise<unknown> {
  const { boardId, userId, payload } = job.data;

  // 1. Analyze & sanitize prompt
  await setProgress(job, {
    percent: 15,
    step: "Analyzing prompt...",
  });

  const rawPrompt = typeof payload?.prompt === "string" ? payload.prompt : "";
  const promptText = rawPrompt.trim();
  if (!promptText || promptText.length > 1000) {
    throw new Error("Diagram prompt must be between 1 and 1000 characters.");
  }

  const originX =
    typeof payload?.originX === "number" && Number.isFinite(payload.originX)
      ? payload.originX
      : undefined;
  const originY =
    typeof payload?.originY === "number" && Number.isFinite(payload.originY)
      ? payload.originY
      : undefined;

  // 2. Design architecture diagram via Gemini (or deterministic mock)
  await setProgress(job, {
    percent: 40,
    step: "Designing architecture diagram...",
  });

  const llmPrompt = [
    `Create a clear, concise architecture or process diagram for: "${promptText}"`,
    "",
    "Rules:",
    "- Provide 5 to 12 distinct nodes with unique short keys (lowercase letters/numbers/underscores).",
    "- Assign each node a logical integer tier from 0 to 4 (left-to-right flow):",
    "  0 = clients/actors/entry points",
    "  1 = API gateway / primary services / core steps",
    "  2 = cache / queues / workers / helpers",
    "  3 = databases / primary storage",
    "  4 = analytics / monitoring / external systems",
    "- Use shape 'rect' for services/steps, 'ellipse' for databases/caches/external stores, 'sticky' for notes/generators/helpers.",
    "- Keep node labels short (2-4 words) and edge labels very short (1-2 words, optional).",
    "- Use only very light pastel hex colors (e.g. #EEF2FF, #E0F2FE, #FEF3C7, #DCFCE7, #FCE7F3, #F3E8FF) so dark text is readable.",
    "- Every edge 'from' and 'to' must reference a defined node key.",
  ].join("\n");

  const diagram = await generateStructuredJson<Diagram>({
    prompt: llmPrompt,
    systemInstruction:
      "You are a principal systems architect drawing clean, minimal, readable architecture diagrams.",
    responseSchema: DIAGRAM_RESPONSE_SCHEMA,
    zodSchema: DiagramSchema,
    mockFactory: () => buildMockUrlShortenerDiagram(),
  });

  // 3. Calculate non-overlapping tiered left-to-right layout
  await setProgress(job, {
    percent: 70,
    step: "Calculating non-overlapping layout...",
  });

  // Deduplicate node keys and clamp tiers to 0..4
  const seenKeys = new Set<string>();
  const uniqueNodes: DiagramNode[] = [];
  for (const node of diagram.nodes) {
    const key = node.key.trim();
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniqueNodes.push({
      ...node,
      key,
      label: node.label.trim() || key,
      tier: Math.max(0, Math.min(4, Math.round(node.tier))),
    });
  }

  if (uniqueNodes.length < 2) {
    throw new Error("Diagram generator returned fewer than 2 valid nodes.");
  }

  // Group into ordered tier columns
  const tierMap = new Map<number, DiagramNode[]>();
  for (const node of uniqueNodes) {
    const list = tierMap.get(node.tier) ?? [];
    list.push(node);
    tierMap.set(node.tier, list);
  }
  const orderedTiers = Array.from(tierMap.keys()).sort((a, b) => a - b);

  const COL_GAP = 110;
  const ROW_GAP = 54;
  const FRAME_MARGIN = 60;

  // Measure column widths & heights so columns are centered vertically
  const columns = orderedTiers.map((tier) => {
    const nodes = tierMap.get(tier)!;
    const sized = nodes.map((node) => ({ node, ...getNodeSize(node.shape) }));
    const colW = Math.max(...sized.map((item) => item.w));
    const colH =
      sized.reduce((sum, item) => sum + item.h, 0) +
      Math.max(0, sized.length - 1) * ROW_GAP;
    return { tier, sized, colW, colH };
  });

  const totalContentW =
    columns.reduce((sum, col) => sum + col.colW, 0) +
    Math.max(0, columns.length - 1) * COL_GAP;
  const totalContentH = Math.max(...columns.map((col) => col.colH));

  const frameW = totalContentW + FRAME_MARGIN * 2;
  const frameH = totalContentH + FRAME_MARGIN * 2;

  const frameX = Math.round(
    originX !== undefined ? originX - frameW / 2 : 160
  );
  const frameY = Math.round(
    originY !== undefined ? originY - frameH / 2 : 140
  );

  const frameId = crypto.randomUUID();
  const title = diagram.title.trim() || "Architecture Diagram";

  const creates: NonNullable<InternalAiApplyInput["creates"]> = [
    {
      id: frameId,
      object: {
        type: "frame",
        x: frameX,
        y: frameY,
        w: frameW,
        h: frameH,
        text: title,
        color: "rgba(248, 250, 252, 0.85)",
      },
    },
  ];

  interface PlacedNode {
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }

  const placedByKey = new Map<string, PlacedNode>();

  let cursorX = frameX + FRAME_MARGIN;
  for (const col of columns) {
    const colTopOffset = (totalContentH - col.colH) / 2;
    let cursorY = frameY + FRAME_MARGIN + colTopOffset;

    for (const item of col.sized) {
      const nodeId = crypto.randomUUID();
      const x = Math.round(cursorX + (col.colW - item.w) / 2);
      const y = Math.round(cursorY);

      placedByKey.set(item.node.key, {
        id: nodeId,
        x,
        y,
        w: item.w,
        h: item.h,
      });

      creates.push({
        id: nodeId,
        object: {
          type: item.node.shape,
          x,
          y,
          w: item.w,
          h: item.h,
          text: item.node.label,
          color: sanitizeNodeColor(item.node.color, item.node.tier, item.node.shape),
          parentFrameId: frameId,
        },
      });

      cursorY += item.h + ROW_GAP;
    }

    cursorX += col.colW + COL_GAP;
  }

  // Create anchored connectors with fallback center-to-center (x, y, w, h)
  let edgeCount = 0;
  for (const edge of diagram.edges) {
    const fromKey = edge.from.trim();
    const toKey = edge.to.trim();
    if (fromKey === toKey) continue;

    const fromNode = placedByKey.get(fromKey);
    const toNode = placedByKey.get(toKey);
    if (!fromNode || !toNode) continue;

    const fromCx = fromNode.x + fromNode.w / 2;
    const fromCy = fromNode.y + fromNode.h / 2;
    const toCx = toNode.x + toNode.w / 2;
    const toCy = toNode.y + toNode.h / 2;

    creates.push({
      id: crypto.randomUUID(),
      object: {
        type: "connector",
        x: Math.round(fromCx),
        y: Math.round(fromCy),
        w: Math.round(toCx - fromCx),
        h: Math.round(toCy - fromCy),
        text: edge.label?.trim() ?? "",
        color: "#475569",
        fromId: fromNode.id,
        toId: toNode.id,
      },
    });
    edgeCount += 1;
  }

  // 4. Persist atomically to live Y.Doc via internal bridge
  await setProgress(job, {
    percent: 90,
    step: "Writing editable shapes to board...",
  });

  const actionId = crypto.randomUUID();
  await applyAiChangesInternal({
    boardId,
    actionId,
    type: "diagram",
    label: `AI: Diagram - ${title}`,
    triggeredByUserId: userId,
    creates,
  });

  await setProgress(job, {
    percent: 100,
    step: "Done!",
  });

  return {
    actionId,
    provider: workerEnv.AI_PROVIDER,
    model: workerEnv.GEMINI_MODEL,
    title,
    nodeCount: placedByKey.size,
    edgeCount,
    bounds: { x: frameX, y: frameY, w: frameW, h: frameH },
  };
}
