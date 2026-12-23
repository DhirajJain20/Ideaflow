import { create } from "zustand";

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4.0;

export type CanvasTool =
  | "select"
  | "pan"
  | "sticky"
  | "rect"
  | "ellipse"
  | "text"
  | "connector"
  | "frame";

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

interface CanvasState {
  viewport: Viewport;
  activeTool: CanvasTool;
  selectedIds: string[];
  defaultColor: string;
  readOnly: boolean;
  setViewport: (viewport: Partial<Viewport>) => void;
  panBy: (dx: number, dy: number) => void;
  zoomAroundPoint: (pointX: number, pointY: number, nextScale: number) => void;
  resetViewport: () => void;
  setActiveTool: (tool: CanvasTool) => void;
  setSelectedIds: (ids: string[]) => void;
  setDefaultColor: (color: string) => void;
  setReadOnly: (readOnly: boolean) => void;
}

const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, scale: 1 };

export const useCanvasStore = create<CanvasState>((set) => ({
  viewport: DEFAULT_VIEWPORT,
  activeTool: "select",
  selectedIds: [],
  defaultColor: "#fef08a",
  readOnly: true,

  setViewport: (partial) =>
    set((state) => ({
      viewport: {
        x: partial.x ?? state.viewport.x,
        y: partial.y ?? state.viewport.y,
        scale:
          partial.scale !== undefined
            ? clampScale(partial.scale)
            : state.viewport.scale,
      },
    })),

  panBy: (dx, dy) =>
    set((state) => ({
      viewport: {
        ...state.viewport,
        x: state.viewport.x + dx,
        y: state.viewport.y + dy,
      },
    })),

  zoomAroundPoint: (pointX, pointY, rawNextScale) =>
    set((state) => {
      const nextScale = clampScale(rawNextScale);
      const { x, y, scale } = state.viewport;
      if (nextScale === scale) return state;

      const worldX = (pointX - x) / scale;
      const worldY = (pointY - y) / scale;

      return {
        viewport: {
          x: pointX - worldX * nextScale,
          y: pointY - worldY * nextScale,
          scale: nextScale,
        },
      };
    }),

  resetViewport: () => set({ viewport: DEFAULT_VIEWPORT }),

  setActiveTool: (activeTool) => set({ activeTool }),
  setSelectedIds: (selectedIds) => set({ selectedIds }),
  setDefaultColor: (defaultColor) => set({ defaultColor }),
  setReadOnly: (readOnly) => set({ readOnly }),
}));
