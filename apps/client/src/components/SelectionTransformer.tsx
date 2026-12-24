import { useEffect, useRef } from "react";
import { Transformer } from "react-konva";
import type Konva from "konva";
import type { BoardObject } from "@mirro/shared";

const MIN_SIZE = 20;

interface TransformCommitItem {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SelectionTransformerProps {
  selectedIds: readonly string[];
  objectsById: ReadonlyMap<string, BoardObject>;
  transformNodesRef: React.MutableRefObject<Map<string, Konva.Node>>;
  enabled: boolean;
  onTransformCommit: (items: TransformCommitItem[]) => void;
}

export function SelectionTransformer({
  selectedIds,
  objectsById,
  transformNodesRef,
  enabled,
  onTransformCommit,
}: SelectionTransformerProps) {
  const transformerRef = useRef<Konva.Transformer | null>(null);

  useEffect(() => {
    const tr = transformerRef.current;
    if (!tr) return;

    if (!enabled) {
      tr.nodes([]);
      tr.getLayer()?.batchDraw();
      return;
    }

    const nodes: Konva.Node[] = [];
    for (const id of selectedIds) {
      const obj = objectsById.get(id);
      if (!obj || obj.type === "connector") continue;
      const node = transformNodesRef.current.get(id);
      if (node) nodes.push(node);
    }

    tr.nodes(nodes);
    tr.getLayer()?.batchDraw();
  }, [enabled, objectsById, selectedIds, transformNodesRef]);

  if (!enabled) {
    return null;
  }

  const handleTransformEnd = () => {
    const tr = transformerRef.current;
    if (!tr) return;

    const updates: TransformCommitItem[] = [];

    for (const node of tr.nodes()) {
      const id = node.getAttr("data-object-id") as string | undefined;
      if (!id) continue;
      const obj = objectsById.get(id);
      if (!obj || obj.type === "connector") continue;

      const scaleX = node.scaleX();
      const scaleY = node.scaleY();
      const nextW = Math.max(MIN_SIZE, Math.round(obj.w * scaleX));
      const nextH = Math.max(MIN_SIZE, Math.round(obj.h * scaleY));

      if (obj.type === "frame") {
        // Frame attaches Transformer to its inner body Rect (at local 0,0)
        const nextX = Math.round(obj.x + node.x());
        const nextY = Math.round(obj.y + node.y());
        node.position({ x: 0, y: 0 });
        node.scale({ x: 1, y: 1 });
        updates.push({ id, x: nextX, y: nextY, w: nextW, h: nextH });
      } else {
        // All other shapes (including ellipse) keep outer Group at exact top-left (x, y)
        const nextX = Math.round(node.x());
        const nextY = Math.round(node.y());
        node.scale({ x: 1, y: 1 });
        updates.push({ id, x: nextX, y: nextY, w: nextW, h: nextH });
      }
    }

    if (updates.length > 0) {
      onTransformCommit(updates);
    }
  };

  return (
    <Transformer
      ref={transformerRef}
      rotateEnabled={false}
      ignoreStroke
      borderStroke="#4f46e5"
      borderStrokeWidth={1.5}
      anchorStroke="#4f46e5"
      anchorFill="#ffffff"
      anchorSize={8}
      anchorCornerRadius={2}
      boundBoxFunc={(oldBox, newBox) => {
        if (Math.abs(newBox.width) < MIN_SIZE || Math.abs(newBox.height) < MIN_SIZE) {
          return oldBox;
        }
        return newBox;
      }}
      onTransformEnd={handleTransformEnd}
    />
  );
}
