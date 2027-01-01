import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Arrow, Layer, Rect, Stage } from "react-konva";
import type Konva from "konva";
import {
  ArrowLeft,
  Clock,
  Lock,
  Maximize2,
  MessageSquare,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Undo2,
} from "lucide-react";
import {
  createBoardObjectInDoc,
  patchBoardObjectInDoc,
  type BoardObject,
  type BoardObjectType,
  type CreateObjectInput,
  type Role,
} from "@mirro/shared";
import { useAiActions } from "../hooks/useAiActions";
import { useBoardSync } from "../hooks/useBoardSync";
import { usePresence } from "../hooks/usePresence";
import { useUndoManager } from "../hooks/useUndoManager";
import {
  api,
  type BoardMember,
  type CommentThread,
  type NotificationItem,
} from "../lib/api";
import {
  getBoundaryPoint,
  getLayerTier,
  getObjectBoundingBox,
  hitTestConnectableObject,
  normalizeRect,
  rectsIntersect,
} from "../lib/geometry";
import { LOCAL_ORIGIN } from "../lib/yjs";
import { clampScale, useCanvasStore } from "../store/canvasStore";
import {
  filterVisibleObjects,
  getVisibleWorldBounds,
} from "../utils/viewport";
import {
  AiPanel,
  type AiTab,
  type ExternalClusterRequest,
} from "./AiPanel";
import { CanvasToolbar } from "./CanvasToolbar";
import { CommentBadgesOverlay } from "./CommentBadgesOverlay";
import { CommentsDrawer, type CommentsTab } from "./CommentsDrawer";
import { HistorySidebar } from "./HistorySidebar";
import { LiveCursorsOverlay } from "./LiveCursorsOverlay";
import { NotificationsBell } from "./NotificationsBell";
import { OfflineBanner, PresenceBar } from "./PresenceBar";
import { PropertiesBar } from "./PropertiesBar";
import { SelectionTransformer } from "./SelectionTransformer";
import { BoardObjectRenderer } from "./shapes/BoardObjectRenderer";
import { TextEditorOverlay } from "./TextEditorOverlay";

const GRID_BASE_SPACING = 28;
const ZOOM_STEP = 1.2;
const DRAG_SYNC_THROTTLE_MS = 60;

const ROLE_BADGE_STYLES: Record<Role, string> = {
  owner: "bg-indigo-50 text-indigo-700 border-indigo-200",
  editor: "bg-emerald-50 text-emerald-700 border-emerald-200",
  commenter: "bg-amber-50 text-amber-700 border-amber-200",
  viewer: "bg-slate-100 text-slate-700 border-slate-200",
};

interface BoardCanvasProps {
  boardId: string;
  token: string | null;
  userId?: string;
  userName?: string;
  boardTitle: string;
  role: Role;
  initialFocusObjectId?: string | null;
}

interface MarqueeDraft {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

interface ConnectorDraft {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  fromId: string | null;
  hoverToId: string | null;
}

interface DragSession {
  active: boolean;
  leaderId: string;
  leaderStartX: number;
  leaderStartY: number;
  initialPositions: Map<string, { x: number; y: number }>;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

function sortObjectsForRender(objects: BoardObject[]): BoardObject[] {
  return [...objects].sort((a, b) => {
    const tierDiff = getLayerTier(a.type) - getLayerTier(b.type);
    if (tierDiff !== 0) return tierDiff;
    const zDiff = (a.zIndex ?? 0) - (b.zIndex ?? 0);
    if (zDiff !== 0) return zDiff;
    return a.id.localeCompare(b.id);
  });
}

function buildDefaultObject(
  type: BoardObjectType,
  centerX: number,
  centerY: number,
  defaultColor: string
): CreateObjectInput {
  switch (type) {
    case "sticky":
      return {
        type,
        x: Math.round(centerX - 90),
        y: Math.round(centerY - 70),
        w: 180,
        h: 140,
        text: "New note",
        color: defaultColor,
      };
    case "rect":
      return {
        type,
        x: Math.round(centerX - 90),
        y: Math.round(centerY - 55),
        w: 180,
        h: 110,
        text: "",
        color: "#ffffff",
      };
    case "ellipse":
      return {
        type,
        x: Math.round(centerX - 70),
        y: Math.round(centerY - 70),
        w: 140,
        h: 140,
        text: "",
        color: "#e0f2fe",
      };
    case "text":
      return {
        type,
        x: Math.round(centerX - 90),
        y: Math.round(centerY - 16),
        w: 180,
        h: 36,
        text: "Text label",
        color: "#0f172a",
      };
    case "connector":
      return {
        type,
        x: Math.round(centerX - 80),
        y: Math.round(centerY - 20),
        w: 160,
        h: 40,
        text: "",
        color: "#475569",
      };
    case "frame":
      return {
        type,
        x: Math.round(centerX - 210),
        y: Math.round(centerY - 150),
        w: 420,
        h: 300,
        text: "Frame",
      };
  }
}

export function BoardCanvas({
  boardId,
  token,
  userId,
  userName,
  boardTitle,
  role,
  initialFocusObjectId,
}: BoardCanvasProps) {
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const groupNodesRef = useRef<Map<string, Konva.Node>>(new Map());
  const transformNodesRef = useRef<Map<string, Konva.Node>>(new Map());
  const panStateRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
  }>({ active: false, lastX: 0, lastY: 0 });
  const dragSessionRef = useRef<DragSession | null>(null);
  const dragThrottleTimerRef = useRef<number | null>(null);
  const pendingDragPositionsRef = useRef<Map<string, { x: number; y: number }>>(
    new Map()
  );

  const [size, setSize] = useState({ width: 0, height: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<MarqueeDraft | null>(null);
  const [connectorDraft, setConnectorDraft] = useState<ConnectorDraft | null>(
    null
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTabRequest, setAiTabRequest] = useState<{
    id: number;
    tab: AiTab;
  } | null>(null);
  const aiTabSeqRef = useRef(0);
  const [aiBannerAction, setAiBannerAction] = useState<{
    actionId: string;
    label: string;
    type: string;
  } | null>(null);
  const seenAiActionIdsRef = useRef<Set<string>>(new Set());
  const aiHydratedBoardRef = useRef<string | null>(null);
  const aiBannerTimerRef = useRef<number | null>(null);
  const [clusterRequest, setClusterRequest] =
    useState<ExternalClusterRequest | null>(null);
  const clusterReqSeqRef = useRef(0);
  const [commentsTab, setCommentsTab] = useState<CommentsTab>("all");
  const [comments, setComments] = useState<CommentThread[]>([]);
  const [members, setMembers] = useState<BoardMember[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [showFps, setShowFps] = useState(true);
  const [fps, setFps] = useState<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const focusedObjectRef = useRef<string | null>(null);

  const refreshComments = useCallback(async () => {
    try {
      const res = await api.listComments(boardId);
      setComments(res.comments);
    } catch {
      // Ignore transient polling failures (e.g. offline mode)
    }
  }, [boardId]);

  useEffect(() => {
    let active = true;
    void api
      .listBoardMembers(boardId)
      .then((res) => {
        if (active) setMembers(res.members);
      })
      .catch(() => undefined);

    void refreshComments();

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshComments();
      }
    }, 5000);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshComments();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [boardId, refreshComments]);

  const unresolvedCountsByObjectId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const thread of comments) {
      if (thread.resolved || !thread.objectId) continue;
      const prev = counts.get(thread.objectId) ?? 0;
      counts.set(thread.objectId, prev + 1 + thread.replies.length);
    }
    return counts;
  }, [comments]);

  const totalUnresolvedCount = useMemo(
    () => comments.filter((c) => !c.resolved).length,
    [comments]
  );

  useEffect(() => {
    if (!showFps) {
      setFps(null);
      return;
    }

    let frameId = 0;
    let frames = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      frames += 1;
      const elapsed = now - lastTime;
      if (elapsed >= 500) {
        setFps(Math.round((frames * 1000) / elapsed));
        frames = 0;
        lastTime = now;
      }
      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [showFps]);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const viewport = useCanvasStore((s) => s.viewport);
  const activeTool = useCanvasStore((s) => s.activeTool);
  const selectedIds = useCanvasStore((s) => s.selectedIds);
  const defaultColor = useCanvasStore((s) => s.defaultColor);
  const readOnly = useCanvasStore((s) => s.readOnly);
  const panBy = useCanvasStore((s) => s.panBy);
  const zoomAroundPoint = useCanvasStore((s) => s.zoomAroundPoint);
  const resetViewport = useCanvasStore((s) => s.resetViewport);
  const setActiveTool = useCanvasStore((s) => s.setActiveTool);
  const setSelectedIds = useCanvasStore((s) => s.setSelectedIds);
  const setDefaultColor = useCanvasStore((s) => s.setDefaultColor);
  const setViewport = useCanvasStore((s) => s.setViewport);

  const { doc, provider, objectsMap, objects, syncStatus, loadTimeMs, authError } =
    useBoardSync(boardId, token);
  const {
    actions: aiActions,
    latestSummary,
    undoAiAction,
    redoAiAction,
  } = useAiActions(doc);

  // Show a sleek floating bottom-center toast when a new non-undone AI action lands
  useEffect(() => {
    if (syncStatus !== "synced") return;

    if (aiHydratedBoardRef.current !== boardId) {
      aiHydratedBoardRef.current = boardId;
      seenAiActionIdsRef.current = new Set(aiActions.map((a) => a.actionId));
      return;
    }

    const newest = aiActions.find(
      (a) => !seenAiActionIdsRef.current.has(a.actionId) && !a.undone
    );
    for (const a of aiActions) {
      seenAiActionIdsRef.current.add(a.actionId);
    }

    if (newest) {
      setAiBannerAction({
        actionId: newest.actionId,
        label: newest.label,
        type: newest.type,
      });
      if (aiBannerTimerRef.current !== null) {
        window.clearTimeout(aiBannerTimerRef.current);
      }
      aiBannerTimerRef.current = window.setTimeout(() => {
        aiBannerTimerRef.current = null;
        setAiBannerAction(null);
      }, 12_000);
    }
  }, [aiActions, boardId, syncStatus]);

  useEffect(() => {
    return () => {
      if (aiBannerTimerRef.current !== null) {
        window.clearTimeout(aiBannerTimerRef.current);
      }
    };
  }, []);
  const { undo, redo, stopCapturing, canUndo, canRedo } =
    useUndoManager(objectsMap);
  const localPresenceUser = useMemo(
    () =>
      userId
        ? { id: userId, name: userName ?? "Collaborator", role }
        : null,
    [role, userId, userName]
  );
  const { peers, onlineUsers, updateCursor, clearCursor } = usePresence(
    provider,
    localPresenceUser
  );

  const objectsById = useMemo(() => {
    const map = new Map<string, BoardObject>();
    for (const obj of objects) {
      map.set(obj.id, obj);
    }
    return map;
  }, [objects]);

  // Viewport culling: only render objects inside expanded world bounds (+250px margin)
  const visibleObjects = useMemo(() => {
    if (size.width <= 0 || size.height <= 0) return [];
    const bounds = getVisibleWorldBounds(viewport, size, 250);
    return filterVisibleObjects(objects, bounds, selectedIds, objectsById);
  }, [objects, objectsById, selectedIds, size, viewport]);

  const sortedVisibleObjects = useMemo(
    () => sortObjectsForRender(visibleObjects),
    [visibleObjects]
  );

  // Disable sticky drop shadows when zoomed out or rendering many shapes
  const showStickyShadows =
    viewport.scale >= 0.45 && visibleObjects.length <= 250;

  const handleFitAll = useCallback(() => {
    if (size.width <= 0 || size.height <= 0) return;
    if (objects.length === 0) {
      resetViewport();
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const obj of objects) {
      const box = getObjectBoundingBox(obj, objectsById);
      if (box.x < minX) minX = box.x;
      if (box.y < minY) minY = box.y;
      if (box.x + box.w > maxX) maxX = box.x + box.w;
      if (box.y + box.h > maxY) maxY = box.y + box.h;
    }

    const contentW = Math.max(1, maxX - minX);
    const contentH = Math.max(1, maxY - minY);
    const padding = 64;
    const availW = Math.max(100, size.width - padding * 2);
    const availH = Math.max(100, size.height - padding * 2);
    const nextScale = clampScale(Math.min(availW / contentW, availH / contentH));
    const centerX = minX + contentW / 2;
    const centerY = minY + contentH / 2;

    setViewport({
      scale: nextScale,
      x: size.width / 2 - centerX * nextScale,
      y: size.height / 2 - centerY * nextScale,
    });
  }, [objects, objectsById, resetViewport, setViewport, size.height, size.width]);

  const editingObject = editingId ? (objectsById.get(editingId) ?? null) : null;

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedStickyIds = useMemo(() => {
    const ids: string[] = [];
    for (const id of selectedIds) {
      const obj = objectsById.get(id);
      if (obj?.type === "sticky") ids.push(id);
    }
    return ids;
  }, [objectsById, selectedIds]);

  const getViewportCenter = useCallback(() => {
    const vp = useCanvasStore.getState().viewport;
    return {
      x: (size.width / 2 - vp.x) / vp.scale,
      y: (size.height / 2 - vp.y) / vp.scale,
    };
  }, [size.height, size.width]);

  const handleFocusBounds = useCallback(
    (bounds: { x: number; y: number; w: number; h: number }) => {
      if (size.width <= 0 || size.height <= 0) return;
      const rightDrawerOffset = 340;
      const availW = Math.max(160, size.width - rightDrawerOffset - 96);
      const availH = Math.max(160, size.height - 160);
      const nextScale = clampScale(
        Math.min(1.1, availW / Math.max(1, bounds.w), availH / Math.max(1, bounds.h))
      );
      const centerX = bounds.x + bounds.w / 2;
      const centerY = bounds.y + bounds.h / 2;
      const usableCenterX = (size.width - rightDrawerOffset) / 2;

      setViewport({
        scale: nextScale,
        x: usableCenterX - centerX * nextScale,
        y: size.height / 2 - centerY * nextScale,
      });
    },
    [setViewport, size.height, size.width]
  );

  const selectedObject = useMemo(() => {
    const firstId = selectedIds.length === 1 ? selectedIds[0] : undefined;
    if (!firstId) return null;
    return objectsById.get(firstId) ?? null;
  }, [objectsById, selectedIds]);

  const jumpToObject = useCallback(
    (objectId: string) => {
      const obj = objectsById.get(objectId);
      setSelectedIds([objectId]);
      setHistoryOpen(false);
      setAiOpen(false);
      setCommentsTab("selected");
      setCommentsOpen(true);

      if (obj && size.width > 0 && size.height > 0) {
        const box = getObjectBoundingBox(obj, objectsById);
        const targetCenterX = box.x + box.w / 2;
        const targetCenterY = box.y + box.h / 2;
        const currentScale = useCanvasStore.getState().viewport.scale;
        const nextScale = clampScale(Math.max(currentScale, 0.85));
        setViewport({
          scale: nextScale,
          x: size.width / 2 - targetCenterX * nextScale,
          y: size.height / 2 - targetCenterY * nextScale,
        });
      }
    },
    [objectsById, setSelectedIds, setViewport, size.height, size.width]
  );

  useEffect(() => {
    if (!initialFocusObjectId) {
      focusedObjectRef.current = null;
      return;
    }
    if (
      focusedObjectRef.current === initialFocusObjectId ||
      size.width <= 0 ||
      size.height <= 0
    ) {
      return;
    }
    if (objectsById.has(initialFocusObjectId)) {
      focusedObjectRef.current = initialFocusObjectId;
      jumpToObject(initialFocusObjectId);
    }
  }, [
    initialFocusObjectId,
    jumpToObject,
    objectsById,
    size.height,
    size.width,
  ]);

  const handleNotificationSelect = useCallback(
    (notification: NotificationItem) => {
      if (notification.boardId === boardId) {
        if (notification.objectId) {
          jumpToObject(notification.objectId);
        } else {
          setHistoryOpen(false);
          setAiOpen(false);
          setCommentsTab("all");
          setCommentsOpen(true);
        }
        return;
      }

      const qs = notification.objectId
        ? `?objectId=${encodeURIComponent(notification.objectId)}`
        : "";
      navigate(`/board/${notification.boardId}${qs}`);
    },
    [boardId, jumpToObject, navigate]
  );

  const firstSelectedColor = useMemo(() => {
    const firstId = selectedIds[0];
    if (!firstId) return undefined;
    const obj = objectsById.get(firstId);
    return typeof obj?.color === "string" ? obj.color : undefined;
  }, [objectsById, selectedIds]);

  // Clear stale selections if objects are deleted remotely or via undo
  useEffect(() => {
    if (selectedIds.length === 0) return;
    const next = selectedIds.filter((id) => objectsById.has(id));
    if (next.length !== selectedIds.length) {
      setSelectedIds(next);
    }
  }, [objectsById, selectedIds, setSelectedIds]);

  // Reset editing/selection when switching boards
  useEffect(() => {
    setSelectedIds([]);
    setEditingId(null);
    setMarquee(null);
    setConnectorDraft(null);
  }, [boardId, setSelectedIds]);

  // Cleanup any pending throttled drag sync on unmount
  useEffect(() => {
    return () => {
      if (dragThrottleTimerRef.current !== null) {
        window.clearTimeout(dragThrottleTimerRef.current);
        dragThrottleTimerRef.current = null;
      }
    };
  }, []);

  const registerGroupNode = useCallback(
    (id: string, node: Konva.Node | null) => {
      if (node) {
        groupNodesRef.current.set(id, node);
      } else {
        groupNodesRef.current.delete(id);
      }
    },
    []
  );

  const registerTransformNode = useCallback(
    (id: string, node: Konva.Node | null) => {
      if (node) {
        transformNodesRef.current.set(id, node);
      } else {
        transformNodesRef.current.delete(id);
      }
    },
    []
  );

  const getWorldPointer = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return null;
    const pointer = stage.getPointerPosition();
    if (!pointer) return null;
    return {
      x: (pointer.x - viewport.x) / viewport.scale,
      y: (pointer.y - viewport.y) / viewport.scale,
    };
  }, [viewport.scale, viewport.x, viewport.y]);

  const flushPendingDragPatches = useCallback(() => {
    if (!doc || pendingDragPositionsRef.current.size === 0) return;
    const snapshot = Array.from(pendingDragPositionsRef.current.entries());
    pendingDragPositionsRef.current.clear();

    doc.transact(() => {
      for (const [id, pos] of snapshot) {
        patchBoardObjectInDoc(doc, id, { x: pos.x, y: pos.y }, userId);
      }
    }, LOCAL_ORIGIN);
  }, [doc, userId]);

  const handleDeleteSelected = useCallback(() => {
    if (!doc || !objectsMap || readOnly || selectedIds.length === 0) return;
    const idsToDelete = [...selectedIds];
    doc.transact(() => {
      for (const id of idsToDelete) {
        objectsMap.delete(id);
      }
    }, LOCAL_ORIGIN);
    stopCapturing();
    setSelectedIds([]);
  }, [doc, objectsMap, readOnly, selectedIds, setSelectedIds, stopCapturing]);

  // Track container dimensions crisply via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      setSize({
        width: el.clientWidth,
        height: el.clientHeight,
      });
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Track Spacebar panning & keyboard shortcuts (Undo / Redo / Delete)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target) || editingId !== null) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (readOnly) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }

      if (mod && ((key === "z" && e.shiftKey) || key === "y")) {
        e.preventDefault();
        redo();
        return;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && selectedIds.length > 0) {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }

      if (e.key === "Escape") {
        if (connectorDraft) {
          setConnectorDraft(null);
          setActiveTool("select");
        } else if (selectedIds.length > 0) {
          setSelectedIds([]);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };

    const onBlur = () => {
      setSpacePressed(false);
      panStateRef.current.active = false;
      setIsPanning(false);
      setMarquee(null);
      setConnectorDraft(null);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    connectorDraft,
    editingId,
    handleDeleteSelected,
    readOnly,
    redo,
    selectedIds.length,
    setActiveTool,
    setSelectedIds,
    undo,
  ]);

  // Stop panning even if mouseup occurs outside the canvas
  useEffect(() => {
    const onWindowMouseUp = () => {
      if (panStateRef.current.active) {
        panStateRef.current.active = false;
        setIsPanning(false);
      }
    };

    window.addEventListener("mouseup", onWindowMouseUp);
    return () => window.removeEventListener("mouseup", onWindowMouseUp);
  }, []);

  const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;

    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    const factor = Math.exp(-e.evt.deltaY * 0.0015);
    zoomAroundPoint(pointer.x, pointer.y, viewport.scale * factor);
  };

  const handleMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const button = e.evt.button;
    const isMiddleButton = button === 1;
    const isPrimaryPan =
      button === 0 && (spacePressed || activeTool === "pan");

    if (isMiddleButton || isPrimaryPan) {
      e.evt.preventDefault();
      panStateRef.current = {
        active: true,
        lastX: e.evt.clientX,
        lastY: e.evt.clientY,
      };
      setIsPanning(true);
      return;
    }

    if (button !== 0) return;

    // Connector drag-to-create (allowed starting on empty stage OR on a shape)
    if (activeTool === "connector" && !readOnly) {
      const world = getWorldPointer();
      if (!world) return;
      const hitFrom = hitTestConnectableObject(objects, world.x, world.y);
      setConnectorDraft({
        startX: world.x,
        startY: world.y,
        currentX: world.x,
        currentY: world.y,
        fromId: hitFrom?.id ?? null,
        hoverToId: null,
      });
      return;
    }

    // Marquee selection on empty stage (only in select tool without Space)
    const clickedEmptyStage = e.target === e.target.getStage();
    if (activeTool === "select" && clickedEmptyStage) {
      const world = getWorldPointer();
      if (!world) return;
      setMarquee({
        startX: world.x,
        startY: world.y,
        currentX: world.x,
        currentY: world.y,
      });
    }
  };

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const world = getWorldPointer();
    if (world && !panStateRef.current.active) {
      updateCursor(world.x, world.y);
    }

    if (panStateRef.current.active) {
      const dx = e.evt.clientX - panStateRef.current.lastX;
      const dy = e.evt.clientY - panStateRef.current.lastY;
      panStateRef.current.lastX = e.evt.clientX;
      panStateRef.current.lastY = e.evt.clientY;
      panBy(dx, dy);
      return;
    }

    if (connectorDraft) {
      if (!world) return;
      const hoverTo = hitTestConnectableObject(
        objects,
        world.x,
        world.y,
        connectorDraft.fromId ?? undefined
      );
      setConnectorDraft((prev) =>
        prev
          ? {
              ...prev,
              currentX: world.x,
              currentY: world.y,
              hoverToId: hoverTo?.id ?? null,
            }
          : null
      );
      return;
    }

    if (marquee) {
      if (!world) return;
      setMarquee((prev) =>
        prev ? { ...prev, currentX: world.x, currentY: world.y } : null
      );
    }
  };

  const handleMouseUp = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (panStateRef.current.active) {
      panStateRef.current.active = false;
      setIsPanning(false);
      return;
    }

    if (connectorDraft) {
      const draft = connectorDraft;
      setConnectorDraft(null);

      if (doc && !readOnly) {
        const world = getWorldPointer() ?? {
          x: draft.currentX,
          y: draft.currentY,
        };
        const hitTo = hitTestConnectableObject(
          objects,
          world.x,
          world.y,
          draft.fromId ?? undefined
        );
        const dx = world.x - draft.startX;
        const dy = world.y - draft.startY;
        const distance = Math.hypot(dx, dy);

        if ((draft.fromId && hitTo) || distance >= 8) {
          let newId = "";
          const input: CreateObjectInput = {
            type: "connector",
            x: Math.round(draft.startX),
            y: Math.round(draft.startY),
            w: Math.round(dx),
            h: Math.round(dy),
            text: "",
            color: "#475569",
            ...(draft.fromId && hitTo
              ? { fromId: draft.fromId, toId: hitTo.id }
              : {}),
          };

          doc.transact(() => {
            newId = createBoardObjectInDoc(doc, input, undefined, userId);
          }, LOCAL_ORIGIN);
          stopCapturing();
          setSelectedIds(newId ? [newId] : []);
          setActiveTool("select");
        }
      }
      return;
    }

    if (marquee) {
      const box = normalizeRect(
        marquee.startX,
        marquee.startY,
        marquee.currentX,
        marquee.currentY
      );
      setMarquee(null);

      if (box.w < 4 && box.h < 4) {
        if (!e.evt.shiftKey) {
          setSelectedIds([]);
        }
        return;
      }

      const hits = objects
        .filter((obj) => rectsIntersect(box, getObjectBoundingBox(obj, objectsById)))
        .map((obj) => obj.id);

      if (e.evt.shiftKey) {
        setSelectedIds(Array.from(new Set([...selectedIds, ...hits])));
      } else {
        setSelectedIds(hits);
      }
    }
  };

  const handleSelectObject = useCallback(
    (obj: BoardObject, e: Konva.KonvaEventObject<MouseEvent>) => {
      if (activeTool !== "select") return;
      e.cancelBubble = true;

      if (e.evt.shiftKey) {
        const current = useCanvasStore.getState().selectedIds;
        if (current.includes(obj.id)) {
          setSelectedIds(current.filter((id) => id !== obj.id));
        } else {
          setSelectedIds([...current, obj.id]);
        }
      } else {
        setSelectedIds([obj.id]);
      }
    },
    [activeTool, setSelectedIds]
  );

  const handleShapeDragStart = useCallback(
    (obj: BoardObject, e: Konva.KonvaEventObject<DragEvent>) => {
      if (readOnly || activeTool !== "select") return;
      e.cancelBubble = true;

      const currentSelected = useCanvasStore.getState().selectedIds;
      const movingIds = currentSelected.includes(obj.id)
        ? currentSelected
        : [obj.id];

      if (!currentSelected.includes(obj.id)) {
        setSelectedIds([obj.id]);
      }

      const initialPositions = new Map<string, { x: number; y: number }>();
      for (const id of movingIds) {
        const targetObj = objectsById.get(id);
        if (!targetObj) continue;
        // Skip linked connectors whose endpoints follow connected shapes
        if (
          targetObj.type === "connector" &&
          typeof targetObj.fromId === "string" &&
          typeof targetObj.toId === "string" &&
          objectsById.has(targetObj.fromId) &&
          objectsById.has(targetObj.toId)
        ) {
          continue;
        }
        initialPositions.set(id, { x: targetObj.x, y: targetObj.y });
      }

      dragSessionRef.current = {
        active: true,
        leaderId: obj.id,
        leaderStartX: obj.x,
        leaderStartY: obj.y,
        initialPositions,
      };
    },
    [activeTool, objectsById, readOnly, setSelectedIds]
  );

  const handleShapeDragMove = useCallback(
    (obj: BoardObject, e: Konva.KonvaEventObject<DragEvent>) => {
      const session = dragSessionRef.current;
      if (!session || !session.active || session.leaderId !== obj.id) return;

      const node = e.target;
      const dx = node.x() - session.leaderStartX;
      const dy = node.y() - session.leaderStartY;

      for (const [id, startPos] of session.initialPositions.entries()) {
        const nextPos = {
          x: Math.round(startPos.x + dx),
          y: Math.round(startPos.y + dy),
        };
        pendingDragPositionsRef.current.set(id, nextPos);

        if (id !== obj.id) {
          const siblingNode = groupNodesRef.current.get(id);
          siblingNode?.position(nextPos);
        }
      }

      if (dragThrottleTimerRef.current === null) {
        dragThrottleTimerRef.current = window.setTimeout(() => {
          dragThrottleTimerRef.current = null;
          flushPendingDragPatches();
        }, DRAG_SYNC_THROTTLE_MS);
      }
    },
    [flushPendingDragPatches]
  );

  const handleShapeDragEnd = useCallback(
    (obj: BoardObject, e: Konva.KonvaEventObject<DragEvent>) => {
      const session = dragSessionRef.current;
      dragSessionRef.current = null;

      if (dragThrottleTimerRef.current !== null) {
        window.clearTimeout(dragThrottleTimerRef.current);
        dragThrottleTimerRef.current = null;
      }

      if (!doc || readOnly || !session || session.leaderId !== obj.id) return;

      const node = e.target;
      const dx = node.x() - session.leaderStartX;
      const dy = node.y() - session.leaderStartY;
      pendingDragPositionsRef.current.clear();

      doc.transact(() => {
        for (const [id, startPos] of session.initialPositions.entries()) {
          patchBoardObjectInDoc(
            doc,
            id,
            {
              x: Math.round(startPos.x + dx),
              y: Math.round(startPos.y + dy),
            },
            userId
          );
        }
      }, LOCAL_ORIGIN);
      stopCapturing();
    },
    [doc, readOnly, stopCapturing, userId]
  );

  const handleShapeDblClick = useCallback(
    (obj: BoardObject, e: Konva.KonvaEventObject<MouseEvent>) => {
      if (readOnly || obj.type === "connector") return;
      e.cancelBubble = true;
      setSelectedIds([obj.id]);
      setEditingId(obj.id);
    },
    [readOnly, setSelectedIds]
  );

  const handleTransformCommit = useCallback(
    (items: Array<{ id: string; x: number; y: number; w: number; h: number }>) => {
      if (!doc || readOnly) return;
      doc.transact(() => {
        for (const item of items) {
          patchBoardObjectInDoc(
            doc,
            item.id,
            { x: item.x, y: item.y, w: item.w, h: item.h },
            userId
          );
        }
      }, LOCAL_ORIGIN);
      stopCapturing();
    },
    [doc, readOnly, stopCapturing, userId]
  );

  const handleTextCommit = useCallback(
    (id: string, nextText: string) => {
      setEditingId(null);
      if (!doc || readOnly) return;
      const existing = objectsById.get(id);
      if (!existing || existing.text === nextText) return;

      doc.transact(() => {
        patchBoardObjectInDoc(doc, id, { text: nextText }, userId);
      }, LOCAL_ORIGIN);
      stopCapturing();
    },
    [doc, objectsById, readOnly, stopCapturing, userId]
  );

  const handleColorChange = useCallback(
    (color: string) => {
      if (!doc || readOnly || selectedIds.length === 0) return;
      setDefaultColor(color);
      doc.transact(() => {
        for (const id of selectedIds) {
          patchBoardObjectInDoc(doc, id, { color }, userId);
        }
      }, LOCAL_ORIGIN);
      stopCapturing();
    },
    [doc, readOnly, selectedIds, setDefaultColor, stopCapturing, userId]
  );

  const handleReorder = useCallback(
    (direction: "front" | "back") => {
      if (!doc || readOnly || selectedIds.length === 0) return;
      doc.transact(() => {
        for (const id of selectedIds) {
          const obj = objectsById.get(id);
          if (!obj) continue;
          const tier = getLayerTier(obj.type);
          const peers = objects.filter((o) => getLayerTier(o.type) === tier);
          if (direction === "front") {
            const maxZ = peers.reduce(
              (acc, peer) => Math.max(acc, peer.zIndex ?? 0),
              0
            );
            patchBoardObjectInDoc(doc, id, { zIndex: maxZ + 1 }, userId);
          } else {
            const minZ = peers.reduce(
              (acc, peer) => Math.min(acc, peer.zIndex ?? 0),
              0
            );
            patchBoardObjectInDoc(doc, id, { zIndex: minZ - 1 }, userId);
          }
        }
      }, LOCAL_ORIGIN);
      stopCapturing();
    },
    [doc, objects, objectsById, readOnly, selectedIds, stopCapturing, userId]
  );

  const handleCreateObject = (type: BoardObjectType) => {
    if (!doc || readOnly) return;

    const worldCenterX = (size.width / 2 - viewport.x) / viewport.scale;
    const worldCenterY = (size.height / 2 - viewport.y) / viewport.scale;
    const input = buildDefaultObject(
      type,
      worldCenterX,
      worldCenterY,
      defaultColor
    );

    let createdId = "";
    doc.transact(() => {
      createdId = createBoardObjectInDoc(doc, input, undefined, userId);
    }, LOCAL_ORIGIN);
    stopCapturing();
    if (createdId) {
      setSelectedIds([createdId]);
      setActiveTool("select");
    }
  };

  // Efficient infinite dot grid synced to stage transform via CSS (no Konva Line nodes)
  let gridSpacing = GRID_BASE_SPACING * viewport.scale;
  while (gridSpacing < 14) gridSpacing *= 2;
  while (gridSpacing > 84) gridSpacing /= 2;

  const dotSize = Math.max(1, Math.min(2, viewport.scale * 1.25));
  const cursorClass = isPanning
    ? "cursor-grabbing"
    : spacePressed || activeTool === "pan"
      ? "cursor-grab"
      : activeTool === "select"
        ? "cursor-default"
        : "cursor-crosshair";

  const centerX = size.width / 2;
  const centerY = size.height / 2;
  const zoomPercent = Math.round(viewport.scale * 100);

  const syncLabel =
    syncStatus === "synced"
      ? "Synced"
      : syncStatus === "connecting"
        ? "Connecting"
        : "Offline";

  const syncDotClass =
    syncLabel === "Synced"
      ? "bg-emerald-500"
      : syncLabel === "Connecting"
        ? "bg-amber-500 animate-pulse"
        : "bg-rose-500";

  const syncPillClass =
    syncLabel === "Synced"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : syncLabel === "Connecting"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : "border-rose-200 bg-rose-50 text-rose-700";

  const shapeInteractive =
    activeTool === "select" && !spacePressed && !isPanning;
  const shapesDraggable = shapeInteractive && !readOnly;

  // Compute connector preview arrow points (snapped to hovered shapes if any)
  let connectorPreviewPoints: [number, number, number, number] | null = null;
  if (connectorDraft) {
    const fromObj = connectorDraft.fromId
      ? objectsById.get(connectorDraft.fromId)
      : undefined;
    const toObj = connectorDraft.hoverToId
      ? objectsById.get(connectorDraft.hoverToId)
      : undefined;

    if (fromObj && toObj) {
      const toCenter = { x: toObj.x + toObj.w / 2, y: toObj.y + toObj.h / 2 };
      const fromCenter = {
        x: fromObj.x + fromObj.w / 2,
        y: fromObj.y + fromObj.h / 2,
      };
      const start = getBoundaryPoint(fromObj, toCenter.x, toCenter.y);
      const end = getBoundaryPoint(toObj, fromCenter.x, fromCenter.y);
      connectorPreviewPoints = [start.x, start.y, end.x, end.y];
    } else if (fromObj) {
      const start = getBoundaryPoint(
        fromObj,
        connectorDraft.currentX,
        connectorDraft.currentY
      );
      connectorPreviewPoints = [
        start.x,
        start.y,
        connectorDraft.currentX,
        connectorDraft.currentY,
      ];
    } else if (toObj) {
      const end = getBoundaryPoint(
        toObj,
        connectorDraft.startX,
        connectorDraft.startY
      );
      connectorPreviewPoints = [
        connectorDraft.startX,
        connectorDraft.startY,
        end.x,
        end.y,
      ];
    } else {
      connectorPreviewPoints = [
        connectorDraft.startX,
        connectorDraft.startY,
        connectorDraft.currentX,
        connectorDraft.currentY,
      ];
    }
  }

  const marqueeBox = marquee
    ? normalizeRect(
        marquee.startX,
        marquee.startY,
        marquee.currentX,
        marquee.currentY
      )
    : null;

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden bg-slate-50 select-none ${cursorClass}`}
      style={{
        backgroundImage: `radial-gradient(circle, #cbd5e1 ${dotSize}px, transparent ${dotSize}px)`,
        backgroundSize: `${gridSpacing}px ${gridSpacing}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      }}
      onAuxClick={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onMouseLeave={clearCursor}
    >
      {/* Top bar overlay */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-10 flex items-center justify-between p-3">
        <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-sm backdrop-blur">
          <Link
            to="/dashboard"
            title="Back to dashboard"
            className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>

          <div className="h-5 w-px bg-slate-200" />

          <h1 className="max-w-[240px] truncate text-sm font-semibold text-slate-900">
            {boardTitle}
          </h1>

          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide ${ROLE_BADGE_STYLES[role]}`}
          >
            {role}
          </span>

          {readOnly && (
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              <Lock className="h-3 w-3" />
              Read-only
            </span>
          )}

          <span
            title={authError ?? syncLabel}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${syncPillClass}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${syncDotClass}`} />
            {syncLabel}
          </span>

          {!readOnly && (
            <>
              <div className="h-5 w-px bg-slate-200" />
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  title="Undo (Ctrl+Z)"
                  disabled={!canUndo}
                  onClick={undo}
                  className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  title="Redo (Ctrl+Shift+Z / Ctrl+Y)"
                  disabled={!canRedo}
                  onClick={redo}
                  className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </div>
            </>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <PresenceBar onlineUsers={onlineUsers} />

          <button
            type="button"
            title="AI Assistant"
            onClick={() => {
              setHistoryOpen(false);
              setCommentsOpen(false);
              setAiOpen((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium shadow-sm backdrop-blur transition ${
              aiOpen
                ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                : "border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50"
            }`}
          >
            <Sparkles className="h-4 w-4" />
            AI
          </button>

          <button
            type="button"
            title="Comments"
            onClick={() => {
              setHistoryOpen(false);
              setAiOpen(false);
              setCommentsOpen((prev) => {
                const next = !prev;
                if (next) {
                  setCommentsTab(selectedIds.length === 1 ? "selected" : "all");
                }
                return next;
              });
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium shadow-sm backdrop-blur transition ${
              commentsOpen
                ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                : "border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50"
            }`}
          >
            <MessageSquare className="h-4 w-4" />
            Comments
            {totalUnresolvedCount > 0 && (
              <span className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                {totalUnresolvedCount}
              </span>
            )}
          </button>

          <NotificationsBell onSelectNotification={handleNotificationSelect} />

          <button
            type="button"
            title="Version History"
            onClick={() => {
              setCommentsOpen(false);
              setAiOpen(false);
              setHistoryOpen((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium shadow-sm backdrop-blur transition ${
              historyOpen
                ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                : "border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50"
            }`}
          >
            <Clock className="h-4 w-4" />
            History
          </button>

          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white/95 px-2 py-1.5 shadow-sm backdrop-blur">
          <button
            type="button"
            title="Zoom out"
            onClick={() =>
              zoomAroundPoint(centerX, centerY, viewport.scale / ZOOM_STEP)
            }
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <Minus className="h-4 w-4" />
          </button>

          <span className="w-12 text-center text-xs font-medium tabular-nums text-slate-700">
            {zoomPercent}%
          </span>

          <button
            type="button"
            title="Zoom in"
            onClick={() =>
              zoomAroundPoint(centerX, centerY, viewport.scale * ZOOM_STEP)
            }
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <Plus className="h-4 w-4" />
          </button>

          <div className="mx-1 h-4 w-px bg-slate-200" />

          <button
            type="button"
            title="Fit all objects"
            onClick={handleFitAll}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fit All
          </button>

          <button
            type="button"
            title="Reset view to 100%"
            onClick={resetViewport}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          </div>
        </div>
      </header>

      {/* Offline status banner */}
      {syncStatus === "offline" && !authError && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-10 flex justify-center px-3">
          <OfflineBanner />
        </div>
      )}

      {/* Toast notice */}
      {toastMessage && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-3">
          <div className="rounded-full border border-emerald-200 bg-emerald-50/95 px-4 py-1.5 text-xs font-medium text-emerald-800 shadow-md backdrop-blur">
            {toastMessage}
          </div>
        </div>
      )}

      {/* AI Assistant drawer */}
      <AiPanel
        boardId={boardId}
        role={role}
        open={aiOpen}
        requestedTab={aiTabRequest}
        objects={objects}
        selectedIds={selectedIds}
        aiActions={aiActions}
        latestSummary={latestSummary}
        externalClusterRequest={clusterRequest}
        getViewportCenter={getViewportCenter}
        onFocusBounds={handleFocusBounds}
        onUndoAiAction={undoAiAction}
        onRedoAiAction={redoAiAction}
        onClose={() => setAiOpen(false)}
        onNotify={showToast}
      />

      {/* Version history drawer */}
      <HistorySidebar
        boardId={boardId}
        role={role}
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onNotify={showToast}
      />

      {/* Comments drawer */}
      <CommentsDrawer
        boardId={boardId}
        role={role}
        currentUserId={userId}
        open={commentsOpen}
        tab={commentsTab}
        selectedObject={selectedObject}
        comments={comments}
        members={members}
        onTabChange={setCommentsTab}
        onSelectObject={jumpToObject}
        onRefresh={refreshComments}
        onClose={() => setCommentsOpen(false)}
      />

      {/* Bottom floating controls */}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-10 flex flex-col items-center gap-2">
        {!readOnly && activeTool === "connector" && (
          <div className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 shadow-sm">
            Drag from a shape or point to create a connector · Esc to cancel
          </div>
        )}

        {selectedIds.length > 0 && editingId === null && (
          <div className="pointer-events-auto flex items-center gap-2">
            {!readOnly && (
              <PropertiesBar
                selectedCount={selectedIds.length}
                activeColor={firstSelectedColor}
                showClusterButton={selectedStickyIds.length >= 2}
                onCluster={() => {
                  setHistoryOpen(false);
                  setCommentsOpen(false);
                  setAiOpen(true);
                  clusterReqSeqRef.current += 1;
                  setClusterRequest({
                    id: clusterReqSeqRef.current,
                    objectIds: [...selectedStickyIds],
                  });
                }}
                onColorChange={handleColorChange}
                onBringToFront={() => handleReorder("front")}
                onSendToBack={() => handleReorder("back")}
                onDelete={handleDeleteSelected}
              />
            )}

            {selectedIds.length === 1 && role !== "viewer" && (
              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(false);
                  setAiOpen(false);
                  setCommentsTab("selected");
                  setCommentsOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 text-xs font-medium text-slate-700 shadow-lg backdrop-blur transition hover:bg-indigo-50 hover:text-indigo-700"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Comment
              </button>
            )}
          </div>
        )}

        <CanvasToolbar
          readOnly={readOnly}
          onCreateObject={handleCreateObject}
        />
      </div>

      {/* Inline HTML textarea overlay for text editing */}
      {editingObject && !readOnly && (
        <TextEditorOverlay
          obj={editingObject}
          viewport={viewport}
          onCommit={handleTextCommit}
          onCancel={() => setEditingId(null)}
        />
      )}

      {size.width > 0 && size.height > 0 && (
        <Stage
          ref={stageRef}
          width={size.width}
          height={size.height}
          x={viewport.x}
          y={viewport.y}
          scaleX={viewport.scale}
          scaleY={viewport.scale}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
        >
          <Layer>
            {sortedVisibleObjects.map((obj) => {
              const fromObj =
                obj.type === "connector" && typeof obj.fromId === "string"
                  ? objectsById.get(obj.fromId)
                  : undefined;
              const toObj =
                obj.type === "connector" && typeof obj.toId === "string"
                  ? objectsById.get(obj.toId)
                  : undefined;
              return (
                <BoardObjectRenderer
                  key={obj.id}
                  obj={obj}
                  fromObj={fromObj}
                  toObj={toObj}
                  isSelected={selectedSet.has(obj.id)}
                  isEditing={editingId === obj.id}
                  draggable={shapesDraggable}
                  interactive={shapeInteractive}
                  showShadow={showStickyShadows}
                  onSelect={handleSelectObject}
                  onDragStart={handleShapeDragStart}
                  onDragMove={handleShapeDragMove}
                  onDragEnd={handleShapeDragEnd}
                  onDblClick={handleShapeDblClick}
                  registerGroupNode={registerGroupNode}
                  registerTransformNode={registerTransformNode}
                />
              );
            })}

            <SelectionTransformer
              selectedIds={selectedIds}
              objectsById={objectsById}
              transformNodesRef={transformNodesRef}
              enabled={
                !readOnly && activeTool === "select" && editingId === null
              }
              onTransformCommit={handleTransformCommit}
            />
          </Layer>

          {/* Non-listening overlay layer for marquee box & connector preview */}
          <Layer listening={false}>
            {marqueeBox && (
              <Rect
                x={marqueeBox.x}
                y={marqueeBox.y}
                width={marqueeBox.w}
                height={marqueeBox.h}
                fill="rgba(79, 70, 229, 0.08)"
                stroke="#4f46e5"
                strokeWidth={1 / viewport.scale}
                dash={[4 / viewport.scale, 3 / viewport.scale]}
              />
            )}

            {connectorPreviewPoints && (
              <Arrow
                points={connectorPreviewPoints}
                stroke="#4f46e5"
                fill="#4f46e5"
                strokeWidth={2}
                dash={[6, 4]}
                pointerLength={10}
                pointerWidth={8}
                lineCap="round"
                lineJoin="round"
              />
            )}
          </Layer>
        </Stage>
      )}

      {/* Comment count pill badges on visible objects */}
      <CommentBadgesOverlay
        visibleObjects={visibleObjects}
        unresolvedCountsByObjectId={unresolvedCountsByObjectId}
        viewport={viewport}
        onBadgeClick={jumpToObject}
      />

      {/* Live remote peer cursors projected from world coordinates */}
      <LiveCursorsOverlay peers={peers} viewport={viewport} />

      {/* Floating bottom-center AI action toast */}
      {aiBannerAction && (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-3">
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-indigo-200 bg-white/95 px-4 py-2 text-xs text-slate-800 shadow-lg backdrop-blur">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            <span className="max-w-[320px] truncate font-medium">
              AI finished: {aiBannerAction.label}
            </span>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => {
                undoAiAction(aiBannerAction.actionId);
                setAiBannerAction(null);
              }}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Undo AI
            </button>
            <button
              type="button"
              onClick={() => {
                setHistoryOpen(false);
                setCommentsOpen(false);
                aiTabSeqRef.current += 1;
                const tab: AiTab =
                  aiBannerAction.type === "cluster"
                    ? "cluster"
                    : aiBannerAction.type === "diagram"
                      ? "diagram"
                      : aiBannerAction.type === "summary"
                        ? "summary"
                        : "actions";
                setAiTabRequest({ id: aiTabSeqRef.current, tab });
                setAiOpen(true);
                setAiBannerAction(null);
              }}
              className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-semibold text-white transition hover:bg-indigo-700"
            >
              View
            </button>
          </div>
        </div>
      )}

      {/* Unobtrusive bottom-right performance pill */}
      <button
        type="button"
        title="Click to toggle FPS readout"
        onClick={() => setShowFps((prev) => !prev)}
        className="pointer-events-auto fixed bottom-3 right-3 z-10 rounded-full border border-slate-200 bg-white/90 px-3 py-1 text-[11px] font-medium tabular-nums text-slate-600 shadow-sm backdrop-blur transition hover:bg-white hover:text-slate-900"
      >
        Visible: {visibleObjects.length}/{objects.length} • Load:{" "}
        {loadTimeMs !== null ? `${loadTimeMs}ms` : "—"}
        {showFps && fps !== null ? ` • ${fps} FPS` : ""}
      </button>
    </div>
  );
}
