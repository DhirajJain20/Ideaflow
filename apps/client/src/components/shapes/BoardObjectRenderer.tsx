import { memo } from "react";
import { ConnectorShape } from "./ConnectorShape";
import { EllipseShape } from "./EllipseShape";
import { FrameShape } from "./FrameShape";
import { RectShape } from "./RectShape";
import { StickyShape } from "./StickyShape";
import { TextShape } from "./TextShape";
import type { ShapeInteractionProps } from "./types";

export const BoardObjectRenderer = memo(function BoardObjectRenderer(
  props: ShapeInteractionProps
) {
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
});
