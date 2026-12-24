import { Ellipse, Group, Text } from "react-konva";
import type { BoardObject } from "@mirro/shared";

interface ShapeProps {
  obj: BoardObject;
}

export function EllipseShape({ obj }: ShapeProps) {
  const fill = typeof obj.color === "string" && obj.color ? obj.color : "#e0f2fe";
  const width = Math.max(0, obj.w);
  const height = Math.max(0, obj.h);
  const radiusX = width / 2;
  const radiusY = height / 2;

  return (
    <Group x={obj.x} y={obj.y} rotation={obj.rotation ?? 0}>
      {/* Centered inside top-left (x, y, w, h) bounding box to match REST schema */}
      <Ellipse
        x={radiusX}
        y={radiusY}
        radiusX={radiusX}
        radiusY={radiusY}
        fill={fill}
        stroke="#0284c7"
        strokeWidth={1.5}
      />
      {obj.text && (
        <Text
          x={width * 0.12}
          y={height * 0.12}
          width={width * 0.76}
          height={height * 0.76}
          text={obj.text}
          fontSize={14}
          fill="#0f172a"
          align="center"
          verticalAlign="middle"
          wrap="word"
          ellipsis
        />
      )}
    </Group>
  );
}
