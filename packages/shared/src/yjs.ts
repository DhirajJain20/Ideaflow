import * as Y from "yjs";
import {
  BoardObjectSchema,
  CreateObjectSchema,
  UpdateObjectSchema,
  type BoardObject,
  type CreateObjectInput,
  type UpdateObjectInput,
} from "./schemas.js";
import { AiActionRecordSchema, type AiActionRecord } from "./ai.js";

export const OBJECTS_MAP_NAME = "objects" as const;
export const AI_ACTIONS_MAP_NAME = "aiActions" as const;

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

/**
 * AI action history stored as `doc.getMap<Y.Map<unknown>>('aiActions')`
 * keyed by `actionId`. Scalar metadata fields live directly on the nested
 * Y.Map so toggling `undone` merges cleanly at field level, while immutable
 * `patches` and optional `summaryData` are JSON-serialized to avoid deeply
 * nested Y.Map allocations.
 */
export function getAiActionsMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(AI_ACTIONS_MAP_NAME);
}

export function yMapToAiActionRecord(yAction: Y.Map<unknown>): AiActionRecord {
  const patchesRaw = yAction.get("patchesJson");
  const summaryRaw = yAction.get("summaryDataJson");

  const patches: unknown =
    typeof patchesRaw === "string" ? JSON.parse(patchesRaw) : [];
  const summaryData: unknown =
    typeof summaryRaw === "string" ? JSON.parse(summaryRaw) : undefined;

  return AiActionRecordSchema.parse({
    actionId: yAction.get("actionId"),
    type: yAction.get("type"),
    label: yAction.get("label"),
    triggeredByUserId: yAction.get("triggeredByUserId"),
    createdAt: yAction.get("createdAt"),
    undone: Boolean(yAction.get("undone")),
    patches,
    ...(summaryData !== undefined ? { summaryData } : {}),
  });
}

export function upsertAiActionInDoc(doc: Y.Doc, record: AiActionRecord): void {
  const parsed = AiActionRecordSchema.parse(record);
  const actionsMap = getAiActionsMap(doc);

  doc.transact(() => {
    const existing = actionsMap.get(parsed.actionId);
    const yAction =
      existing instanceof Y.Map ? existing : new Y.Map<unknown>();

    yAction.set("actionId", parsed.actionId);
    yAction.set("type", parsed.type);
    yAction.set("label", parsed.label);
    yAction.set("triggeredByUserId", parsed.triggeredByUserId);
    yAction.set("createdAt", parsed.createdAt);
    yAction.set("undone", parsed.undone);
    yAction.set("patchesJson", JSON.stringify(parsed.patches));

    if (parsed.summaryData !== undefined) {
      yAction.set("summaryDataJson", JSON.stringify(parsed.summaryData));
    } else if (yAction.has("summaryDataJson")) {
      yAction.delete("summaryDataJson");
    }

    if (!(existing instanceof Y.Map)) {
      actionsMap.set(parsed.actionId, yAction);
    }
  });
}

export function listAiActions(doc: Y.Doc): AiActionRecord[] {
  const actionsMap = getAiActionsMap(doc);
  const result: AiActionRecord[] = [];
  actionsMap.forEach((value) => {
    if (value instanceof Y.Map) {
      result.push(yMapToAiActionRecord(value));
    }
  });
  return result.sort((a, b) => b.createdAt - a.createdAt);
}

function buildYMapFromSnapshot(snapshot: Record<string, unknown>): Y.Map<unknown> {
  const yObj = new Y.Map<unknown>();
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) continue;
    yObj.set(key, value);
  }
  return yObj;
}

function applySnapshotDiff(
  yObj: Y.Map<unknown>,
  target: Record<string, unknown>,
  opposite: Record<string, unknown>
): void {
  for (const [key, value] of Object.entries(target)) {
    if (key === "id" || key === "createdBy" || value === undefined) continue;
    yObj.set(key, value);
  }

  for (const key of Object.keys(opposite)) {
    if (key === "id" || key === "createdBy") continue;
    if (!(key in target) || target[key] === undefined) {
      yObj.delete(key);
    }
  }
}

export interface ToggleAiActionResult {
  action: AiActionRecord;
  changed: boolean;
}

/**
 * Atomically undo a recorded AI action by inverting its captured patches.
 * Leaves unrelated concurrent edits untouched on modified objects.
 */
export function undoAiActionInDoc(
  doc: Y.Doc,
  actionId: string
): ToggleAiActionResult | null {
  const actionsMap = getAiActionsMap(doc);
  const yAction = actionsMap.get(actionId);
  if (!(yAction instanceof Y.Map)) {
    return null;
  }

  const record = yMapToAiActionRecord(yAction);
  if (record.undone) {
    return { action: record, changed: false };
  }

  const objectsMap = getObjectsMap(doc);

  doc.transact(() => {
    for (const patch of record.patches) {
      if (patch.before === null) {
        objectsMap.delete(patch.id);
      } else if (patch.after === null) {
        objectsMap.set(patch.id, buildYMapFromSnapshot(patch.before));
      } else {
        const existing = objectsMap.get(patch.id);
        if (existing instanceof Y.Map) {
          applySnapshotDiff(existing, patch.before, patch.after);
        } else {
          objectsMap.set(patch.id, buildYMapFromSnapshot(patch.before));
        }
      }
    }

    yAction.set("undone", true);
  });

  return {
    action: { ...record, undone: true },
    changed: true,
  };
}

/**
 * Atomically redo a previously undone AI action.
 */
export function redoAiActionInDoc(
  doc: Y.Doc,
  actionId: string
): ToggleAiActionResult | null {
  const actionsMap = getAiActionsMap(doc);
  const yAction = actionsMap.get(actionId);
  if (!(yAction instanceof Y.Map)) {
    return null;
  }

  const record = yMapToAiActionRecord(yAction);
  if (!record.undone) {
    return { action: record, changed: false };
  }

  const objectsMap = getObjectsMap(doc);

  doc.transact(() => {
    for (const patch of record.patches) {
      if (patch.after === null) {
        objectsMap.delete(patch.id);
      } else if (patch.before === null) {
        objectsMap.set(patch.id, buildYMapFromSnapshot(patch.after));
      } else {
        const existing = objectsMap.get(patch.id);
        if (existing instanceof Y.Map) {
          applySnapshotDiff(existing, patch.after, patch.before);
        } else {
          objectsMap.set(patch.id, buildYMapFromSnapshot(patch.after));
        }
      }
    }

    yAction.set("undone", false);
  });

  return {
    action: { ...record, undone: false },
    changed: true,
  };
}
