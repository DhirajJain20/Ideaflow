import { memo } from "react";
import { Arrow, Group } from "react-konva";
import { getBoundaryPoint } from "../../lib/geometry";
import type { ShapeInteractionProps } from "./types";

export const ConnectorShape = memo(function ConnectorShape({
  obj,
  fromObj,
  toObj,
  isSelected,
  draggable,
  interactive,
  onSelect,
  onDragStart,
  onDragMove,
  onDragEnd,
  registerGroupNode,
}: ShapeInteractionProps) {
  const baseStroke =
    typeof obj.color === "string" && obj.color ? obj.color : "#475569";
  const stroke = isSelected ? "#4f46e5" : baseStroke;

  if (fromObj && toObj) {
    const toCenter = { x: toObj.x + toObj.w / 2, y: toObj.y + toObj.h / 2 };
    const fromCenter = {
      x: fromObj.x + fromObj.w / 2,
      y: fromObj.y + fromObj.h / 2,
    };
    const start = getBoundaryPoint(fromObj, toCenter.x, toCenter.y);
    const end = getBoundaryPoint(toObj, fromCenter.x, fromCenter.y);

    return (
      <Arrow
        ref={(node) => registerGroupNode(obj.id, node)}
        points={[start.x, start.y, end.x, end.y]}
        stroke={stroke}
        fill={stroke}
        strokeWidth={isSelected ? 3 : 2}
        hitStrokeWidth={12}
        pointerLength={10}
        pointerWidth={8}
        lineCap="round"
        lineJoin="round"
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
        listening={interactive}
        onClick={(e) => onSelect(obj, e)}
      />
    );
  }

  return (
    <Group
      ref={(node) => registerGroupNode(obj.id, node)}
      x={obj.x}
      y={obj.y}
      draggable={draggable}
      listening={interactive}
      onClick={(e) => onSelect(obj, e)}
      onDragStart={(e) => onDragStart(obj, e)}
      onDragMove={(e) => onDragMove(obj, e)}
      onDragEnd={(e) => onDragEnd(obj, e)}
    >
      <Arrow
        points={[0, 0, obj.w, obj.h]}
        stroke={stroke}
        fill={stroke}
        strokeWidth={isSelected ? 3 : 2}
        hitStrokeWidth={12}
        pointerLength={10}
        pointerWidth={8}
        lineCap="round"
        lineJoin="round"
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
      />
    </Group>
  );
});
