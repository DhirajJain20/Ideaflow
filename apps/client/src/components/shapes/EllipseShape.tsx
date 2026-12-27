import { memo } from "react";
import { Ellipse, Group, Text } from "react-konva";
import type { ShapeInteractionProps } from "./types";

export const EllipseShape = memo(function EllipseShape({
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
    typeof obj.color === "string" && obj.color ? obj.color : "#e0f2fe";
  const width = Math.max(0, obj.w);
  const height = Math.max(0, obj.h);
  const radiusX = width / 2;
  const radiusY = height / 2;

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
      {/* Centered inside top-left (x, y, w, h) Group to match REST schema with zero drift */}
      <Ellipse
        x={radiusX}
        y={radiusY}
        radiusX={radiusX}
        radiusY={radiusY}
        fill={fill}
        stroke={isSelected ? "#4f46e5" : "#0284c7"}
        strokeWidth={isSelected ? 2 : 1.5}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
      />
      {!isEditing && obj.text && (
        <Text
          x={width * 0.12}
          y={height * 0.12}
          width={width * 0.76}
          height={height * 0.76}
          text={obj.text}
          fontSize={14}
          fill="#0f172a"
          align="center"
          verticalAlign="middle"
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
