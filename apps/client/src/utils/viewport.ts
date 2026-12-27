import type { BoardObject } from "@mirro/shared";
import type { Viewport } from "../store/canvasStore";

export interface WorldBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function getVisibleWorldBounds(
  viewport: Viewport,
  size: { width: number; height: number },
  paddingPx = 250
): WorldBounds {
  const safeScale = viewport.scale > 0 ? viewport.scale : 1;
  const padWorld = paddingPx / safeScale;

  return {
    minX: -viewport.x / safeScale - padWorld,
    maxX: (size.width - viewport.x) / safeScale + padWorld,
    minY: -viewport.y / safeScale - padWorld,
    maxY: (size.height - viewport.y) / safeScale + padWorld,
  };
}

export function isObjectVisible(obj: BoardObject, bounds: WorldBounds): boolean {
  const minX = Math.min(obj.x, obj.x + obj.w);
  const maxX = Math.max(obj.x, obj.x + obj.w);
  let minY = Math.min(obj.y, obj.y + obj.h);
  const maxY = Math.max(obj.y, obj.y + obj.h);

  // Include headroom for frame title label drawn above top-left corner
  if (obj.type === "frame") {
    minY -= 26;
  }

  return (
    maxX >= bounds.minX &&
    minX <= bounds.maxX &&
    maxY >= bounds.minY &&
    minY <= bounds.maxY
  );
}

export function filterVisibleObjects(
  objects: readonly BoardObject[],
  bounds: WorldBounds,
  selectedIds: readonly string[],
  objectsById?: ReadonlyMap<string, BoardObject>
): BoardObject[] {
  const selectedSet =
    selectedIds.length > 0 ? new Set(selectedIds) : null;
  const visibleNonConnectorIds = new Set<string>();
  const connectors: BoardObject[] = [];
  const result: BoardObject[] = [];

  for (const obj of objects) {
    if (obj.type === "connector") {
      connectors.push(obj);
      continue;
    }
    const isSelected = selectedSet?.has(obj.id) ?? false;
    if (isSelected || isObjectVisible(obj, bounds)) {
      visibleNonConnectorIds.add(obj.id);
      result.push(obj);
    }
  }

  for (const conn of connectors) {
    const isSelected = selectedSet?.has(conn.id) ?? false;
    if (isSelected) {
      result.push(conn);
      continue;
    }

    const fromId = typeof conn.fromId === "string" ? conn.fromId : undefined;
    const toId = typeof conn.toId === "string" ? conn.toId : undefined;

    if (
      (fromId && visibleNonConnectorIds.has(fromId)) ||
      (toId && visibleNonConnectorIds.has(toId))
    ) {
      result.push(conn);
      continue;
    }

    // Fallback to connector's own normalized AABB (or resolved endpoint box if linked)
    if (fromId && toId && objectsById) {
      const fromObj = objectsById.get(fromId);
      const toObj = objectsById.get(toId);
      if (fromObj && toObj) {
        const fx = fromObj.x + fromObj.w / 2;
        const fy = fromObj.y + fromObj.h / 2;
        const tx = toObj.x + toObj.w / 2;
        const ty = toObj.y + toObj.h / 2;
        const lineBox = {
          minX: Math.min(fx, tx),
          maxX: Math.max(fx, tx),
          minY: Math.min(fy, ty),
          maxY: Math.max(fy, ty),
        };
        if (
          lineBox.maxX >= bounds.minX &&
          lineBox.minX <= bounds.maxX &&
          lineBox.maxY >= bounds.minY &&
          lineBox.minY <= bounds.maxY
        ) {
          result.push(conn);
        }
        continue;
      }
    }

    if (isObjectVisible(conn, bounds)) {
      result.push(conn);
    }
  }

  return result;
}
