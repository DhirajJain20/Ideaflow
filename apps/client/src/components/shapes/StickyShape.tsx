import { Group, Rect, Text } from "react-konva";
import type { ShapeInteractionProps } from "./types";

const DEFAULT_STICKY_COLOR = "#FEF08A";
const PADDING = 12;

export function StickyShape({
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
      onClick={onSelect}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onDblClick={onDblClick}
    >
      <Rect
        width={width}
        height={height}
        fill={fill}
        cornerRadius={8}
        shadowColor="rgba(15, 23, 42, 0.14)"
        shadowBlur={10}
        shadowOffsetX={0}
        shadowOffsetY={4}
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
        />
      )}
    </Group>
  );
}
