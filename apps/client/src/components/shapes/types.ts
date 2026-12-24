import type Konva from "konva";
import type { BoardObject } from "@mirro/shared";

export interface ShapeInteractionProps {
  obj: BoardObject;
  isSelected: boolean;
  isEditing: boolean;
  draggable: boolean;
  interactive: boolean;
  onSelect: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  onDragStart: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDblClick: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  registerGroupNode: (id: string, node: Konva.Node | null) => void;
  registerTransformNode: (id: string, node: Konva.Node | null) => void;
}
