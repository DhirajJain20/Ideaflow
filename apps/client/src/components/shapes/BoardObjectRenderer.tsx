import type { BoardObject } from "@mirro/shared";
import { ConnectorShape } from "./ConnectorShape";
import { EllipseShape } from "./EllipseShape";
import { FrameShape } from "./FrameShape";
import { RectShape } from "./RectShape";
import { StickyShape } from "./StickyShape";
import { TextShape } from "./TextShape";

interface BoardObjectRendererProps {
  obj: BoardObject;
  objectsById: ReadonlyMap<string, BoardObject>;
}

export function BoardObjectRenderer({
  obj,
  objectsById,
}: BoardObjectRendererProps) {
  switch (obj.type) {
    case "frame":
      return <FrameShape obj={obj} />;
    case "connector":
      return <ConnectorShape obj={obj} objectsById={objectsById} />;
    case "sticky":
      return <StickyShape obj={obj} />;
    case "rect":
      return <RectShape obj={obj} />;
    case "ellipse":
      return <EllipseShape obj={obj} />;
    case "text":
      return <TextShape obj={obj} />;
  }
}
