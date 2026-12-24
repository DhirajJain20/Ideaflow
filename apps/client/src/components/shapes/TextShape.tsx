import { Group, Text } from "react-konva";
import type { BoardObject } from "@mirro/shared";

interface ShapeProps {
  obj: BoardObject;
}

export function TextShape({ obj }: ShapeProps) {
  const fill = typeof obj.color === "string" && obj.color ? obj.color : "#0f172a";

  return (
    <Group x={obj.x} y={obj.y} rotation={obj.rotation ?? 0}>
      <Text
        width={Math.max(40, obj.w)}
        text={obj.text || "Text"}
        fontSize={16}
        lineHeight={1.4}
        fill={fill}
        wrap="word"
      />
    </Group>
  );
}
