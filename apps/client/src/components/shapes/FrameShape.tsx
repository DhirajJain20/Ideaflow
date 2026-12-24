import { Group, Rect, Text } from "react-konva";
import type { BoardObject } from "@mirro/shared";

interface ShapeProps {
  obj: BoardObject;
}

export function FrameShape({ obj }: ShapeProps) {
  const width = Math.max(0, obj.w);
  const height = Math.max(0, obj.h);
  const fill =
    typeof obj.color === "string" && obj.color
      ? obj.color
      : "rgba(241, 245, 249, 0.55)";

  return (
    <Group x={obj.x} y={obj.y} rotation={obj.rotation ?? 0}>
      <Text
        x={2}
        y={-22}
        text={obj.text || "Frame"}
        fontSize={12}
        fontStyle="bold"
        fill="#64748b"
      />
      <Rect
        width={width}
        height={height}
        fill={fill}
        stroke="#94a3b8"
        strokeWidth={1.5}
        dash={[6, 4]}
        cornerRadius={8}
      />
    </Group>
  );
}
