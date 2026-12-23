import { z } from "zod";

export const ROLES = ["owner", "editor", "commenter", "viewer"] as const;
export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

export const BOARD_OBJECT_TYPES = [
  "sticky",
  "rect",
  "ellipse",
  "text",
  "connector",
  "frame",
] as const;
export const BoardObjectTypeSchema = z.enum(BOARD_OBJECT_TYPES);
export type BoardObjectType = z.infer<typeof BoardObjectTypeSchema>;

const BoardObjectCoreFields = {
  type: BoardObjectTypeSchema,
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite(),
  h: z.number().finite(),
  text: z.string(),
  color: z.string().optional(),
  fromId: z.string().optional(),
  toId: z.string().optional(),
  parentFrameId: z.string().nullable().optional(),
  rotation: z.number().finite().optional(),
  zIndex: z.number().finite().optional(),
  createdBy: z.string().optional(),
  updatedAt: z.union([z.string(), z.number().finite()]).optional(),
};

export const BoardObjectSchema = z
  .object({
    id: z.string().uuid(),
    ...BoardObjectCoreFields,
    text: z.string().default(""),
  })
  .passthrough();
export type BoardObject = z.infer<typeof BoardObjectSchema>;

export const CreateObjectSchema = z
  .object({
    ...BoardObjectCoreFields,
    text: z.string().default(""),
  })
  .passthrough();
export type CreateObjectInput = z.infer<typeof CreateObjectSchema>;

export const UpdateObjectSchema = z
  .object({
    ...BoardObjectCoreFields,
  })
  .partial()
  .passthrough();
export type UpdateObjectInput = z.infer<typeof UpdateObjectSchema>;

export * from "./yjs.js";
