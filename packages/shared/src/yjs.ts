import * as Y from "yjs";
import {
  BoardObjectSchema,
  CreateObjectSchema,
  UpdateObjectSchema,
  type BoardObject,
  type CreateObjectInput,
  type UpdateObjectInput,
} from "./index.js";

export const OBJECTS_MAP_NAME = "objects" as const;

export function getObjectsMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(OBJECTS_MAP_NAME);
}

export function yMapToBoardObject(yObj: Y.Map<unknown>): BoardObject {
  const raw: Record<string, unknown> = {};
  yObj.forEach((value, key) => {
    raw[key] = value;
  });
  return BoardObjectSchema.parse(raw);
}

export function listBoardObjects(doc: Y.Doc): BoardObject[] {
  const objectsMap = getObjectsMap(doc);
  const result: BoardObject[] = [];
  objectsMap.forEach((value) => {
    if (value instanceof Y.Map) {
      result.push(yMapToBoardObject(value));
    }
  });
  return result;
}

export function createBoardObjectInDoc(
  doc: Y.Doc,
  input: CreateObjectInput,
  id?: string,
  userId?: string
): string {
  const parsed = CreateObjectSchema.parse(input);
  const objectId = id ?? globalThis.crypto.randomUUID();
  const objectsMap = getObjectsMap(doc);

  doc.transact(() => {
    const yObj = new Y.Map<unknown>();
    yObj.set("id", objectId);

    for (const [key, value] of Object.entries(parsed)) {
      if (key === "id" || value === undefined) continue;
      yObj.set(key, value);
    }

    yObj.set("text", parsed.text ?? "");
    yObj.set("updatedAt", parsed.updatedAt ?? new Date().toISOString());

    if (userId !== undefined && parsed.createdBy === undefined) {
      yObj.set("createdBy", userId);
    }

    objectsMap.set(objectId, yObj);
  });

  return objectId;
}

export function patchBoardObjectInDoc(
  doc: Y.Doc,
  id: string,
  patch: UpdateObjectInput,
  userId?: string
): BoardObject | null {
  const objectsMap = getObjectsMap(doc);
  const yObj = objectsMap.get(id);

  if (!(yObj instanceof Y.Map)) {
    return null;
  }

  const parsed = UpdateObjectSchema.parse(patch);

  doc.transact(() => {
    for (const [key, value] of Object.entries(parsed)) {
      if (key === "id" || key === "createdBy" || value === undefined) continue;
      yObj.set(key, value);
    }

    yObj.set("updatedAt", parsed.updatedAt ?? new Date().toISOString());

    if (userId !== undefined) {
      yObj.set("updatedBy", userId);
    }
  });

  return yMapToBoardObject(yObj);
}
