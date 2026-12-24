import type { ComponentType } from "react";
import {
  ArrowRight,
  Circle,
  Frame,
  Hand,
  MousePointer2,
  Square,
  StickyNote,
  Type,
} from "lucide-react";
import type { BoardObjectType } from "@mirro/shared";
import { useCanvasStore } from "../store/canvasStore";

interface CanvasToolbarProps {
  readOnly: boolean;
  onCreateObject: (type: BoardObjectType) => void;
}

const CREATE_ITEMS: Array<{
  type: Exclude<BoardObjectType, "connector">;
  label: string;
  Icon: ComponentType<{ className?: string }>;
}> = [
  { type: "sticky", label: "Sticky note", Icon: StickyNote },
  { type: "rect", label: "Rectangle", Icon: Square },
  { type: "ellipse", label: "Ellipse", Icon: Circle },
  { type: "text", label: "Text", Icon: Type },
  { type: "frame", label: "Frame", Icon: Frame },
];

export function CanvasToolbar({
  readOnly,
  onCreateObject,
}: CanvasToolbarProps) {
  const activeTool = useCanvasStore((s) => s.activeTool);
  const setActiveTool = useCanvasStore((s) => s.setActiveTool);

  return (
    <div className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/95 p-1.5 shadow-lg backdrop-blur">
      <button
        type="button"
        title="Select"
        onClick={() => setActiveTool("select")}
        className={`rounded-xl p-2 transition ${
          activeTool === "select"
            ? "bg-indigo-50 text-indigo-700"
            : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <MousePointer2 className="h-4 w-4" />
      </button>

      <button
        type="button"
        title="Pan (or hold Space)"
        onClick={() => setActiveTool("pan")}
        className={`rounded-xl p-2 transition ${
          activeTool === "pan"
            ? "bg-indigo-50 text-indigo-700"
            : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <Hand className="h-4 w-4" />
      </button>

      {!readOnly && (
        <>
          <div className="mx-1 h-5 w-px bg-slate-200" />

          {CREATE_ITEMS.map(({ type, label, Icon }) => (
            <button
              key={type}
              type="button"
              title={`Add ${label}`}
              onClick={() => onCreateObject(type)}
              className="rounded-xl p-2 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}

          <button
            type="button"
            title="Connector (drag between shapes or points)"
            onClick={() => setActiveTool("connector")}
            className={`rounded-xl p-2 transition ${
              activeTool === "connector"
                ? "bg-indigo-50 text-indigo-700"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <ArrowRight className="h-4 w-4" />
          </button>
        </>
      )}
    </div>
  );
}
