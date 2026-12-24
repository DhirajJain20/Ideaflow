import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Layer, Stage } from "react-konva";
import type Konva from "konva";
import { ArrowLeft, Lock, Minus, Plus, RotateCcw } from "lucide-react";
import {
  createBoardObjectInDoc,
  type BoardObject,
  type BoardObjectType,
  type CreateObjectInput,
  type Role,
} from "@mirro/shared";
import { useBoardSync } from "../hooks/useBoardSync";
import { LOCAL_ORIGIN } from "../lib/yjs";
import { useCanvasStore } from "../store/canvasStore";
import { CanvasToolbar } from "./CanvasToolbar";
import { BoardObjectRenderer } from "./shapes/BoardObjectRenderer";

const GRID_BASE_SPACING = 28;
const ZOOM_STEP = 1.2;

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
  boardTitle: string;
  role: Role;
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

function getLayerTier(type: BoardObjectType): number {
  if (type === "frame") return 0;
  if (type === "connector") return 1;
  return 2;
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
  boardTitle,
  role,
}: BoardCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const panStateRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
  }>({ active: false, lastX: 0, lastY: 0 });

  const [size, setSize] = useState({ width: 0, height: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const viewport = useCanvasStore((s) => s.viewport);
  const activeTool = useCanvasStore((s) => s.activeTool);
  const defaultColor = useCanvasStore((s) => s.defaultColor);
  const readOnly = useCanvasStore((s) => s.readOnly);
  const panBy = useCanvasStore((s) => s.panBy);
  const zoomAroundPoint = useCanvasStore((s) => s.zoomAroundPoint);
  const resetViewport = useCanvasStore((s) => s.resetViewport);

  const { doc, objects, status, isSynced, authError } = useBoardSync(
    boardId,
    token
  );

  const sortedObjects = useMemo(
    () => sortObjectsForRender(objects),
    [objects]
  );

  const objectsById = useMemo(() => {
    const map = new Map<string, BoardObject>();
    for (const obj of objects) {
      map.set(obj.id, obj);
    }
    return map;
  }, [objects]);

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

  // Track Spacebar hold for temporary panning
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isEditableElement(e.target)) {
        e.preventDefault();
        setSpacePressed(true);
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
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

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
    }
  };

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (!panStateRef.current.active) return;

    const dx = e.evt.clientX - panStateRef.current.lastX;
    const dy = e.evt.clientY - panStateRef.current.lastY;
    panStateRef.current.lastX = e.evt.clientX;
    panStateRef.current.lastY = e.evt.clientY;
    panBy(dx, dy);
  };

  const handleMouseUp = () => {
    if (panStateRef.current.active) {
      panStateRef.current.active = false;
      setIsPanning(false);
    }
  };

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

    doc.transact(() => {
      createBoardObjectInDoc(doc, input, undefined, userId);
    }, LOCAL_ORIGIN);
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
    authError || status === "disconnected"
      ? "Disconnected"
      : status === "connected" && isSynced
        ? "Synced"
        : "Connecting";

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
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-slate-200 bg-white/95 px-2 py-1.5 shadow-sm backdrop-blur">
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
            onClick={resetViewport}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </header>

      {/* Bottom floating toolbar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-10 flex justify-center">
        <CanvasToolbar
          readOnly={readOnly}
          onCreateObject={handleCreateObject}
        />
      </div>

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
            {sortedObjects.map((obj) => (
              <BoardObjectRenderer
                key={obj.id}
                obj={obj}
                objectsById={objectsById}
              />
            ))}
          </Layer>
        </Stage>
      )}
    </div>
  );
}
