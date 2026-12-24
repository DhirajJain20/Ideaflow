import { Group, Rect, Text } from "react-konva";
import type { ShapeInteractionProps } from "./types";

export function TextShape({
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
    typeof obj.color === "string" && obj.color ? obj.color : "#0f172a";
  const width = Math.max(40, obj.w);
  const height = Math.max(28, obj.h);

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
      {/* Hitbox ensures easy click/drag/resize even on sparse text */}
      <Rect
        width={width}
        height={height}
        fill="transparent"
        stroke={isSelected ? "rgba(79, 70, 229, 0.5)" : undefined}
        strokeWidth={isSelected ? 1 : 0}
        dash={isSelected ? [4, 3] : undefined}
        cornerRadius={4}
      />
      {!isEditing && (
        <Text
          width={width}
          height={height}
          text={obj.text || "Text"}
          fontSize={16}
          lineHeight={1.4}
          fill={fill}
          wrap="word"
        />
      )}
    </Group>
  );
}
