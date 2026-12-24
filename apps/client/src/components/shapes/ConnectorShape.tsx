import { Arrow } from "react-konva";
import type { BoardObject } from "@mirro/shared";

interface ConnectorShapeProps {
  obj: BoardObject;
  objectsById: ReadonlyMap<string, BoardObject>;
}

function getBoundaryPoint(
  obj: BoardObject,
  targetX: number,
  targetY: number
): { x: number; y: number } {
  const cx = obj.x + obj.w / 2;
  const cy = obj.y + obj.h / 2;
  const dx = targetX - cx;
  const dy = targetY - cy;

  if (dx === 0 && dy === 0) {
    return { x: cx, y: cy };
  }

  const rx = Math.max(1, Math.abs(obj.w) / 2);
  const ry = Math.max(1, Math.abs(obj.h) / 2);

  if (obj.type === "ellipse") {
    const scale = 1 / Math.sqrt((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry));
    return { x: cx + dx * scale, y: cy + dy * scale };
  }

  const scale = 1 / Math.max(Math.abs(dx) / rx, Math.abs(dy) / ry);
  return { x: cx + dx * scale, y: cy + dy * scale };
}

export function ConnectorShape({ obj, objectsById }: ConnectorShapeProps) {
  const stroke = typeof obj.color === "string" && obj.color ? obj.color : "#475569";

  const fromObj =
    typeof obj.fromId === "string" ? objectsById.get(obj.fromId) : undefined;
  const toObj =
    typeof obj.toId === "string" ? objectsById.get(obj.toId) : undefined;

  let points: [number, number, number, number];

  if (fromObj && toObj) {
    const toCenter = { x: toObj.x + toObj.w / 2, y: toObj.y + toObj.h / 2 };
    const fromCenter = {
      x: fromObj.x + fromObj.w / 2,
      y: fromObj.y + fromObj.h / 2,
    };
    const start = getBoundaryPoint(fromObj, toCenter.x, toCenter.y);
    const end = getBoundaryPoint(toObj, fromCenter.x, fromCenter.y);
    points = [start.x, start.y, end.x, end.y];
  } else {
    // Fallback for standalone / eval POST connectors without fromId/toId
    points = [obj.x, obj.y, obj.x + obj.w, obj.y + obj.h];
  }

  return (
    <Arrow
      points={points}
      stroke={stroke}
      fill={stroke}
      strokeWidth={2}
      pointerLength={10}
      pointerWidth={8}
      lineCap="round"
      lineJoin="round"
    />
  );
}
