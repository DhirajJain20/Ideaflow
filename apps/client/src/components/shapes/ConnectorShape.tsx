import { memo } from "react";
import { Arrow, Group, Rect, Text } from "react-konva";
import { getBoundaryPoint } from "../../lib/geometry";
import type { ShapeInteractionProps } from "./types";

function renderEdgeLabel(label: string, midX: number, midY: number) {
  const pillW = Math.max(36, Math.min(180, label.length * 6.6 + 12));
  const pillH = 18;
  return (
    <Group x={midX - pillW / 2} y={midY - pillH / 2} listening={false}>
      <Rect
        width={pillW}
        height={pillH}
        fill="#ffffff"
        stroke="#cbd5e1"
        strokeWidth={1}
        cornerRadius={9}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
      />
      <Text
        width={pillW}
        height={pillH}
        text={label}
        fontSize={10}
        fill="#334155"
        align="center"
        verticalAlign="middle"
        ellipsis
        wrap="none"
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
      />
    </Group>
  );
}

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
  const label = obj.text?.trim() ?? "";

  if (fromObj && toObj) {
    const toCenter = { x: toObj.x + toObj.w / 2, y: toObj.y + toObj.h / 2 };
    const fromCenter = {
      x: fromObj.x + fromObj.w / 2,
      y: fromObj.y + fromObj.h / 2,
    };
    const start = getBoundaryPoint(fromObj, toCenter.x, toCenter.y);
    const end = getBoundaryPoint(toObj, fromCenter.x, fromCenter.y);
    const midX = (start.x + end.x) / 2;
    const midY = (start.y + end.y) / 2;

    return (
      <Group listening={interactive}>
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
        {label && renderEdgeLabel(label, midX, midY)}
      </Group>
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
      {label && renderEdgeLabel(label, obj.w / 2, obj.h / 2)}
    </Group>
  );
});
