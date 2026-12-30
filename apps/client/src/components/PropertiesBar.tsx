import { ArrowDownToLine, ArrowUpToLine, Sparkles, Trash2 } from "lucide-react";

const COLOR_SWATCHES = [
  { label: "Yellow", value: "#FEF08A" },
  { label: "Green", value: "#BBF7D0" },
  { label: "Blue", value: "#BFDBFE" },
  { label: "Pink", value: "#FBCFE8" },
  { label: "Orange", value: "#FED7AA" },
  { label: "Purple", value: "#E9D5FF" },
  { label: "White", value: "#FFFFFF" },
  { label: "Slate", value: "#475569" },
] as const;

interface PropertiesBarProps {
  selectedCount: number;
  activeColor?: string;
  showClusterButton?: boolean;
  onCluster?: () => void;
  onColorChange: (color: string) => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onDelete: () => void;
}

export function PropertiesBar({
  selectedCount,
  activeColor,
  showClusterButton = false,
  onCluster,
  onColorChange,
  onBringToFront,
  onSendToBack,
  onDelete,
}: PropertiesBarProps) {
  return (
    <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 px-2.5 py-1.5 shadow-lg backdrop-blur">
      <span className="px-1 text-xs font-medium text-slate-500">
        {selectedCount} selected
      </span>

      <div className="h-5 w-px bg-slate-200" />

      <div className="flex items-center gap-1">
        {COLOR_SWATCHES.map((swatch) => {
          const isActive =
            activeColor?.toLowerCase() === swatch.value.toLowerCase();
          return (
            <button
              key={swatch.value}
              type="button"
              title={swatch.label}
              onClick={() => onColorChange(swatch.value)}
              className={`h-5 w-5 rounded-full border transition hover:scale-110 ${
                isActive
                  ? "border-indigo-600 ring-2 ring-indigo-200"
                  : "border-slate-300"
              }`}
              style={{ backgroundColor: swatch.value }}
            />
          );
        })}
      </div>

      <div className="h-5 w-px bg-slate-200" />

      <button
        type="button"
        title="Bring to front"
        onClick={onBringToFront}
        className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
      >
        <ArrowUpToLine className="h-4 w-4" />
      </button>

      <button
        type="button"
        title="Send to back"
        onClick={onSendToBack}
        className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
      >
        <ArrowDownToLine className="h-4 w-4" />
      </button>

      <div className="h-5 w-px bg-slate-200" />

      <button
        type="button"
        title="Delete (Delete / Backspace)"
        onClick={onDelete}
        className="rounded-lg p-1.5 text-rose-600 transition hover:bg-rose-50 hover:text-rose-700"
      >
        <Trash2 className="h-4 w-4" />
      </button>

      {showClusterButton && onCluster && (
        <>
          <div className="h-5 w-px bg-slate-200" />
          <button
            type="button"
            title="Cluster selected sticky notes with AI"
            onClick={onCluster}
            className="inline-flex items-center gap-1 rounded-xl bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Cluster
          </button>
        </>
      )}
    </div>
  );
}
