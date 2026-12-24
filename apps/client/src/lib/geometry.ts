import type { BoardObject, BoardObjectType } from "@mirro/shared";

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getLayerTier(type: BoardObjectType): number {
  if (type === "frame") return 0;
  if (type === "connector") return 1;
  return 2;
}

export function getBoundaryPoint(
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

export function resolveConnectorPoints(
  obj: BoardObject,
  objectsById: ReadonlyMap<string, BoardObject>
): [number, number, number, number] {
  const fromObj =
    typeof obj.fromId === "string" ? objectsById.get(obj.fromId) : undefined;
  const toObj =
    typeof obj.toId === "string" ? objectsById.get(obj.toId) : undefined;

  if (fromObj && toObj) {
    const toCenter = { x: toObj.x + toObj.w / 2, y: toObj.y + toObj.h / 2 };
    const fromCenter = {
      x: fromObj.x + fromObj.w / 2,
      y: fromObj.y + fromObj.h / 2,
    };
    const start = getBoundaryPoint(fromObj, toCenter.x, toCenter.y);
    const end = getBoundaryPoint(toObj, fromCenter.x, fromCenter.y);
    return [start.x, start.y, end.x, end.y];
  }

  return [obj.x, obj.y, obj.x + obj.w, obj.y + obj.h];
}

export function normalizeRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): RectBox {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

export function rectsIntersect(a: RectBox, b: RectBox): boolean {
  return (
    a.x <= b.x + b.w &&
    a.x + a.w >= b.x &&
    a.y <= b.y + b.h &&
    a.y + a.h >= b.y
  );
}

export function getObjectBoundingBox(
  obj: BoardObject,
  objectsById: ReadonlyMap<string, BoardObject>
): RectBox {
  if (obj.type === "connector") {
    const [x1, y1, x2, y2] = resolveConnectorPoints(obj, objectsById);
    return normalizeRect(x1, y1, x2, y2);
  }
  return {
    x: Math.min(obj.x, obj.x + obj.w),
    y: Math.min(obj.y, obj.y + obj.h),
    w: Math.abs(obj.w),
    h: Math.abs(obj.h),
  };
}

export function hitTestConnectableObject(
  objects: readonly BoardObject[],
  worldX: number,
  worldY: number,
  excludeId?: string
): BoardObject | null {
  // Check top-most shapes first (non-frame shapes before frames)
  const candidates = [...objects]
    .filter((o) => o.type !== "connector" && o.id !== excludeId)
    .sort((a, b) => {
      const tierDiff = getLayerTier(b.type) - getLayerTier(a.type);
      if (tierDiff !== 0) return tierDiff;
      return (b.zIndex ?? 0) - (a.zIndex ?? 0);
    });

  for (const obj of candidates) {
    const box = {
      x: Math.min(obj.x, obj.x + obj.w),
      y: Math.min(obj.y, obj.y + obj.h),
      w: Math.abs(obj.w),
      h: Math.abs(obj.h),
    };
    if (
      worldX >= box.x &&
      worldX <= box.x + box.w &&
      worldY >= box.y &&
      worldY <= box.y + box.h
    ) {
      return obj;
    }
  }

  return null;
}
