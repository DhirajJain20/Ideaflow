import { Arrow, Group } from "react-konva";
import type { BoardObject } from "@mirro/shared";
import { resolveConnectorPoints } from "../../lib/geometry";
import type { ShapeInteractionProps } from "./types";

interface ConnectorShapeProps extends ShapeInteractionProps {
  objectsById: ReadonlyMap<string, BoardObject>;
}

export function ConnectorShape({
  obj,
  objectsById,
  isSelected,
  draggable,
  interactive,
  onSelect,
  onDragStart,
  onDragMove,
  onDragEnd,
  registerGroupNode,
}: ConnectorShapeProps) {
  const baseStroke =
    typeof obj.color === "string" && obj.color ? obj.color : "#475569";
  const stroke = isSelected ? "#4f46e5" : baseStroke;

  const isLinked =
    typeof obj.fromId === "string" &&
    typeof obj.toId === "string" &&
    objectsById.has(obj.fromId) &&
    objectsById.has(obj.toId);

  const [x1, y1, x2, y2] = resolveConnectorPoints(obj, objectsById);

  if (isLinked) {
    return (
      <Arrow
        ref={(node) => registerGroupNode(obj.id, node)}
        points={[x1, y1, x2, y2]}
        stroke={stroke}
        fill={stroke}
        strokeWidth={isSelected ? 3 : 2}
        hitStrokeWidth={12}
        pointerLength={10}
        pointerWidth={8}
        lineCap="round"
        lineJoin="round"
        listening={interactive}
        onClick={onSelect}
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
      onClick={onSelect}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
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
      />
    </Group>
  );
}
