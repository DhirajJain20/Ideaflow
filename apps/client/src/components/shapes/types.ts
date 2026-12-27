import type Konva from "konva";
import type { BoardObject } from "@mirro/shared";

export interface ShapeInteractionProps {
  obj: BoardObject;
  isSelected: boolean;
  isEditing: boolean;
  draggable: boolean;
  interactive: boolean;
  showShadow?: boolean;
  fromObj?: BoardObject;
  toObj?: BoardObject;
  onSelect: (obj: BoardObject, e: Konva.KonvaEventObject<MouseEvent>) => void;
  onDragStart: (obj: BoardObject, e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragMove: (obj: BoardObject, e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragEnd: (obj: BoardObject, e: Konva.KonvaEventObject<DragEvent>) => void;
  onDblClick: (obj: BoardObject, e: Konva.KonvaEventObject<MouseEvent>) => void;
  registerGroupNode: (id: string, node: Konva.Node | null) => void;
  registerTransformNode: (id: string, node: Konva.Node | null) => void;
}
