import type { BoardObject } from "@mirro/shared";
import { ConnectorShape } from "./ConnectorShape";
import { EllipseShape } from "./EllipseShape";
import { FrameShape } from "./FrameShape";
import { RectShape } from "./RectShape";
import { StickyShape } from "./StickyShape";
import { TextShape } from "./TextShape";
import type { ShapeInteractionProps } from "./types";

interface BoardObjectRendererProps extends ShapeInteractionProps {
  objectsById: ReadonlyMap<string, BoardObject>;
}

export function BoardObjectRenderer(props: BoardObjectRendererProps) {
  switch (props.obj.type) {
    case "frame":
      return <FrameShape {...props} />;
    case "connector":
      return <ConnectorShape {...props} />;
    case "sticky":
      return <StickyShape {...props} />;
    case "rect":
      return <RectShape {...props} />;
    case "ellipse":
      return <EllipseShape {...props} />;
    case "text":
      return <TextShape {...props} />;
  }
}
