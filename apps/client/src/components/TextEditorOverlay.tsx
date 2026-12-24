import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { BoardObject } from "@mirro/shared";
import type { Viewport } from "../store/canvasStore";

interface TextEditorOverlayProps {
  obj: BoardObject;
  viewport: Viewport;
  onCommit: (id: string, nextText: string) => void;
  onCancel: () => void;
}

export function TextEditorOverlay({
  obj,
  viewport,
  onCommit,
  onCancel,
}: TextEditorOverlayProps) {
  const [draft, setDraft] = useState(obj.text);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const commitAndClose = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit(obj.id, draft);
  };

  const cancelAndClose = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCancel();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancelAndClose();
      return;
    }

    if (e.key === "Enter" && (e.ctrlKey || e.metaKey || obj.type === "frame")) {
      e.preventDefault();
      e.stopPropagation();
      commitAndClose();
    }
  };

  const scale = viewport.scale;
  const isFrame = obj.type === "frame";
  const isCentered = obj.type === "rect" || obj.type === "ellipse";
  const isSticky = obj.type === "sticky";

  const left = viewport.x + obj.x * scale;
  const top = isFrame
    ? viewport.y + (obj.y - 26) * scale
    : viewport.y + obj.y * scale;
  const width = isFrame
    ? Math.max(140, Math.min(obj.w * scale, 260))
    : Math.max(40, obj.w * scale);
  const height = isFrame
    ? Math.max(24, 24 * scale)
    : Math.max(28, obj.h * scale);

  const fontSize = Math.max(
    11,
    (obj.type === "text" ? 16 : isFrame ? 12 : 14) * scale
  );
  const padding = isSticky ? 12 * scale : isFrame ? 2 * scale : 8 * scale;

  return (
    <textarea
      ref={textareaRef}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commitAndClose}
      onKeyDown={handleKeyDown}
      className="fixed z-30 resize-none rounded border-2 border-indigo-500 bg-white/95 outline-none shadow-sm"
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
        fontSize: `${fontSize}px`,
        lineHeight: isSticky ? 1.35 : 1.4,
        padding: `${padding}px`,
        textAlign: isCentered ? "center" : "left",
        fontWeight: isFrame ? 700 : 400,
        color: isFrame ? "#475569" : "#0f172a",
        backgroundColor: isSticky && typeof obj.color === "string" ? obj.color : "rgba(255,255,255,0.96)",
      }}
    />
  );
}
