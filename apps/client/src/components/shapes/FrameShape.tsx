import { memo } from "react";
import { Group, Rect, Text } from "react-konva";
import type { ShapeInteractionProps } from "./types";

export const FrameShape = memo(function FrameShape({
  obj,
  isSelected,
  isEditing,
  draggable,
  interactive,
  onSelect,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDblClick,
  registerGroupNode,
  registerTransformNode,
}: ShapeInteractionProps) {
  const width = Math.max(0, obj.w);
  const height = Math.max(0, obj.h);
  const fill =
    typeof obj.color === "string" && obj.color
      ? obj.color
      : "rgba(241, 245, 249, 0.55)";

  return (
    <Group
      ref={(node) => registerGroupNode(obj.id, node)}
      x={obj.x}
      y={obj.y}
      rotation={obj.rotation ?? 0}
      draggable={draggable}
      listening={interactive}
      onClick={(e) => onSelect(obj, e)}
      onDragStart={(e) => onDragStart(obj, e)}
      onDragMove={(e) => onDragMove(obj, e)}
      onDragEnd={(e) => onDragEnd(obj, e)}
      onDblClick={(e) => onDblClick(obj, e)}
    >
      {!isEditing && (
        <Text
          x={2}
          y={-22}
          text={obj.text || "Frame"}
          fontSize={12}
          fontStyle="bold"
          fill={isSelected ? "#4f46e5" : "#64748b"}
          perfectDrawEnabled={false}
          shadowForStrokeEnabled={false}
          listening={false}
        />
      )}
      {/* Register only the body Rect for Transformer so the title label doesn't inflate resize handles */}
      <Rect
        ref={(node) => registerTransformNode(obj.id, node)}
        attrs={{ "data-object-id": obj.id }}
        width={width}
        height={height}
        fill={fill}
        stroke={isSelected ? "#4f46e5" : "#94a3b8"}
        strokeWidth={isSelected ? 2 : 1.5}
        dash={[6, 4]}
        cornerRadius={8}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
      />
    </Group>
  );
});
