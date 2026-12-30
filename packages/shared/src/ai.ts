import { z } from "zod";
import { CreateObjectSchema, UpdateObjectSchema } from "./schemas.js";

export const AI_JOB_TYPES = ["ping", "cluster", "diagram", "summary"] as const;
export const AiJobTypeSchema = z.enum(AI_JOB_TYPES);
export type AiJobType = z.infer<typeof AiJobTypeSchema>;

export const AiJobProgressSchema = z.object({
  percent: z.number().min(0).max(100),
  step: z.string(),
});
export type AiJobProgress = z.infer<typeof AiJobProgressSchema>;

export const AiActionPatchSchema = z.object({
  id: z.string().uuid(),
  before: z.record(z.unknown()).nullable(),
  after: z.record(z.unknown()).nullable(),
});
export type AiActionPatch = z.infer<typeof AiActionPatchSchema>;

export const AiSummaryDataSchema = z.object({
  overview: z.string(),
  themes: z.array(z.string()),
  actionItems: z.array(z.string()),
});
export type AiSummaryData = z.infer<typeof AiSummaryDataSchema>;

export const AiActionRecordSchema = z.object({
  actionId: z.string().uuid(),
  type: z.string(),
  label: z.string(),
  triggeredByUserId: z.string(),
  createdAt: z.number().finite(),
  undone: z.boolean(),
  patches: z.array(AiActionPatchSchema),
  summaryData: AiSummaryDataSchema.optional(),
});
export type AiActionRecord = z.infer<typeof AiActionRecordSchema>;

export const CreateAiJobSchema = z.object({
  type: z.literal("ping"),
  payload: z.record(z.unknown()).optional(),
});
export type CreateAiJobInput = z.infer<typeof CreateAiJobSchema>;

export const ClusterRequestSchema = z.object({
  objectIds: z.array(z.string().uuid()).optional(),
});
export type ClusterRequestInput = z.infer<typeof ClusterRequestSchema>;

export const ClusterThemeSchema = z.object({
  label: z.string().min(1).max(80),
  color: z.string().min(1).max(32),
  stickyIds: z.array(z.string()),
});
export type ClusterTheme = z.infer<typeof ClusterThemeSchema>;

export const ClusterResultSchema = z.object({
  themes: z.array(ClusterThemeSchema).min(1),
});
export type ClusterResult = z.infer<typeof ClusterResultSchema>;

export const InternalAiCreateItemSchema = z.object({
  id: z.string().uuid().optional(),
  object: CreateObjectSchema,
});

export const InternalAiUpdateItemSchema = z.object({
  id: z.string().uuid(),
  patch: UpdateObjectSchema,
});

export const InternalAiApplySchema = z.object({
  boardId: z.string().uuid(),
  actionId: z.string().uuid(),
  type: AiJobTypeSchema,
  label: z.string().min(1).max(200),
  triggeredByUserId: z.string().min(1),
  creates: z.array(InternalAiCreateItemSchema).optional(),
  updates: z.array(InternalAiUpdateItemSchema).optional(),
  summaryData: AiSummaryDataSchema.optional(),
});
export type InternalAiApplyInput = z.infer<typeof InternalAiApplySchema>;

export interface AiJobData {
  boardId: string;
  userId: string;
  type: AiJobType;
  payload?: Record<string, unknown>;
}
