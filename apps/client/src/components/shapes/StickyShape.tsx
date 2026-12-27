import { memo } from "react";
import { Group, Rect, Text } from "react-konva";
import type { ShapeInteractionProps } from "./types";

const DEFAULT_STICKY_COLOR = "#FEF08A";
const PADDING = 12;

export const StickyShape = memo(function StickyShape({
  obj,
  isSelected,
  isEditing,
  draggable,
  interactive,
  showShadow = true,
  onSelect,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDblClick,
  registerGroupNode,
  registerTransformNode,
}: ShapeInteractionProps) {
  const fill =
    typeof obj.color === "string" && obj.color
      ? obj.color
      : DEFAULT_STICKY_COLOR;
  const width = Math.max(0, obj.w);
  const height = Math.max(0, obj.h);

  return (
    <Group
      ref={(node) => {
        registerGroupNode(obj.id, node);
        registerTransformNode(obj.id, node);
      }}
      x={obj.x}
      y={obj.y}
      rotation={obj.rotation ?? 0}
      draggable={draggable}
      listening={interactive}
      attrs={{ "data-object-id": obj.id }}
      onClick={(e) => onSelect(obj, e)}
      onDragStart={(e) => onDragStart(obj, e)}
      onDragMove={(e) => onDragMove(obj, e)}
      onDragEnd={(e) => onDragEnd(obj, e)}
      onDblClick={(e) => onDblClick(obj, e)}
    >
      <Rect
        width={width}
        height={height}
        fill={fill}
        cornerRadius={8}
        shadowEnabled={showShadow}
        shadowColor="rgba(15, 23, 42, 0.14)"
        shadowBlur={10}
        shadowOffsetX={0}
        shadowOffsetY={4}
        shadowForStrokeEnabled={false}
        perfectDrawEnabled={false}
        stroke={isSelected ? "#4f46e5" : "rgba(15, 23, 42, 0.06)"}
        strokeWidth={isSelected ? 2 : 1}
      />
      {!isEditing && (
        <Text
          x={PADDING}
          y={PADDING}
          width={Math.max(0, width - PADDING * 2)}
          height={Math.max(0, height - PADDING * 2)}
          text={obj.text}
          fontSize={14}
          lineHeight={1.35}
          fill="#1e293b"
          wrap="word"
          ellipsis
          perfectDrawEnabled={false}
          shadowForStrokeEnabled={false}
          listening={false}
        />
      )}
    </Group>
  );
});
