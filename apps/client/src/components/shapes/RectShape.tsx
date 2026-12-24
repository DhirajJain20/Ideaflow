import { Group, Rect, Text } from "react-konva";
import type { BoardObject } from "@mirro/shared";

interface ShapeProps {
  obj: BoardObject;
}

export function RectShape({ obj }: ShapeProps) {
  const fill = typeof obj.color === "string" && obj.color ? obj.color : "#ffffff";
  const width = Math.max(0, obj.w);
  const height = Math.max(0, obj.h);

  return (
    <Group x={obj.x} y={obj.y} rotation={obj.rotation ?? 0}>
      <Rect
        width={width}
        height={height}
        fill={fill}
        stroke="#64748b"
        strokeWidth={1.5}
        cornerRadius={6}
      />
      {obj.text && (
        <Text
          x={8}
          y={8}
          width={Math.max(0, width - 16)}
          height={Math.max(0, height - 16)}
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
