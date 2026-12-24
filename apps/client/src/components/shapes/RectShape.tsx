import { Group, Rect, Text } from "react-konva";
import type { ShapeInteractionProps } from "./types";

export function RectShape({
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
    typeof obj.color === "string" && obj.color ? obj.color : "#ffffff";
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
        stroke={isSelected ? "#4f46e5" : "#64748b"}
        strokeWidth={isSelected ? 2 : 1.5}
        cornerRadius={6}
      />
      {!isEditing && obj.text && (
        <Text
          x={8}
          y={8}
          width={Math.max(0, width - 16)}
          height={Math.max(0, height - 16)}
          text={obj.text}
          fontSize={14}
          fill="#0f172a"
          align="center"
          verticalAlign="middle"
          wrap="word"
          ellipsis
        />
      )}
    </Group>
  );
}
