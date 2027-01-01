import type { BoardObject, Role } from "@mirro/shared";
import { useAuthStore } from "../store/authStore";

const API_BASE_URL = (
  import.meta.env.VITE_API_URL ?? "http://localhost:4000"
).replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export interface User {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  role: Role;
  boardCount?: number;
}

export interface BoardSummary {
  id: string;
  workspaceId: string;
  title: string;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  role: Role | null;
}

export interface ShareLinkResponse {
  id: string;
  boardId: string;
  token: string;
  role: Exclude<Role, "owner">;
  expiresAt: string | null;
  createdAt: string;
}

export interface SnapshotSummary {
  id: string;
  label: string | null;
  createdAt: string;
  lastUpdateId: string;
  sizeBytes: number;
  objectCount: number;
  createdBy: {
    id: string;
    name: string;
  } | null;
}

export interface SnapshotsListResponse {
  snapshots: SnapshotSummary[];
  pendingUpdatesCount: number;
  compactionThreshold: number;
}

export interface SnapshotPreviewResponse {
  id: string;
  label: string | null;
  createdAt: string;
  objectCount: number;
  objects: BoardObject[];
}

export interface AiJobStatusResponse {
  jobId: string;
  status: string;
  progress: number;
  step: string;
  result: Record<string, unknown> | null;
  error: string | null;
}

export interface RestoreSnapshotResponse {
  restoredFromId: string;
  objectCount: number;
}

export interface BoardMember {
  userId: string;
  name: string;
  email: string;
  role: Role;
}

export interface CommentAuthor {
  id: string;
  name: string;
  email: string;
}

export interface CommentReply {
  id: string;
  boardId: string;
  objectId: string | null;
  parentId: string | null;
  body: string;
  resolved: boolean;
  createdAt: string;
  author: CommentAuthor;
}

export interface CommentThread extends CommentReply {
  replies: CommentReply[];
}

export interface NotificationItem {
  id: string;
  boardId: string;
  commentId: string | null;
  objectId: string | null;
  message: string;
  read: boolean;
  createdAt: string;
}

async function request<T>(
  path: string,
  options?: {
    method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    body?: unknown;
    token?: string | null;
  }
): Promise<T> {
  const headers: Record<string, string> = {};
  const token =
    options?.token !== undefined
      ? options.token
      : useAuthStore.getState().getActiveToken();

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: options?.method ?? "GET",
    headers,
    credentials: "include",
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }

  if (!res.ok) {
    const message =
      json && typeof json === "object" && "error" in json && typeof json.error === "string"
        ? json.error
        : `Request failed with status ${res.status}`;
    throw new ApiError(res.status, message, json);
  }

  return json as T;
}

export const api = {
  register(input: { email: string; name: string; password: string }) {
    return request<{
      token: string;
      user: User;
      workspace: Omit<WorkspaceSummary, "role" | "boardCount">;
    }>("/api/auth/register", { method: "POST", body: input, token: null });
  },

  login(input: { email: string; password: string }) {
    return request<{ token: string; user: User }>("/api/auth/login", {
      method: "POST",
      body: input,
      token: null,
    });
  },

  me(tokenOverride?: string) {
    return request<{ user: User }>("/api/auth/me", { token: tokenOverride });
  },

  listWorkspaces() {
    return request<{ workspaces: WorkspaceSummary[] }>("/api/workspaces");
  },

  createWorkspace(name: string) {
    return request<{ workspace: WorkspaceSummary }>("/api/workspaces", {
      method: "POST",
      body: { name },
    });
  },

  listBoards(workspaceId: string) {
    return request<{ boards: BoardSummary[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/boards`
    );
  },

  createBoard(workspaceId: string, title: string) {
    return request<{ board: Omit<BoardSummary, "role">; role: Role }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/boards`,
      { method: "POST", body: { title } }
    );
  },

  getBoard(boardId: string, tokenOverride?: string) {
    return request<{ board: Omit<BoardSummary, "role">; role: Role }>(
      `/api/boards/${encodeURIComponent(boardId)}`,
      { token: tokenOverride }
    );
  },

  createShareLink(
    boardId: string,
    role: Exclude<Role, "owner">,
    expiresAt?: string
  ) {
    return request<ShareLinkResponse>(
      `/api/boards/${encodeURIComponent(boardId)}/share-links`,
      {
        method: "POST",
        body: expiresAt ? { role, expiresAt } : { role },
      }
    );
  },

  joinShareLink(token: string) {
    return request<{ boardId: string; role: Role }>(
      `/api/share/${encodeURIComponent(token)}/join`,
      { method: "POST" }
    );
  },

  listSnapshots(boardId: string) {
    return request<SnapshotsListResponse>(
      `/api/boards/${encodeURIComponent(boardId)}/snapshots`
    );
  },

  createSnapshot(boardId: string, label?: string) {
    return request<{ snapshot: SnapshotSummary }>(
      `/api/boards/${encodeURIComponent(boardId)}/snapshots`,
      {
        method: "POST",
        body: label && label.trim() ? { label: label.trim() } : {},
      }
    );
  },

  previewSnapshot(boardId: string, snapshotId: string) {
    return request<SnapshotPreviewResponse>(
      `/api/boards/${encodeURIComponent(boardId)}/snapshots/${encodeURIComponent(snapshotId)}/preview`
    );
  },

  restoreSnapshot(boardId: string, snapshotId: string) {
    return request<RestoreSnapshotResponse>(
      `/api/boards/${encodeURIComponent(boardId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
      { method: "POST" }
    );
  },

  listBoardMembers(boardId: string) {
    return request<{ members: BoardMember[] }>(
      `/api/boards/${encodeURIComponent(boardId)}/members`
    );
  },

  listComments(boardId: string, objectId?: string) {
    const query = objectId
      ? `?objectId=${encodeURIComponent(objectId)}`
      : "";
    return request<{ comments: CommentThread[] }>(
      `/api/boards/${encodeURIComponent(boardId)}/comments${query}`
    );
  },

  createComment(
    boardId: string,
    input: { objectId?: string | null; parentId?: string | null; body: string }
  ) {
    return request<{ comment: CommentReply; mentionedUserIds: string[] }>(
      `/api/boards/${encodeURIComponent(boardId)}/comments`,
      { method: "POST", body: input }
    );
  },

  updateCommentResolved(
    boardId: string,
    commentId: string,
    resolved: boolean
  ) {
    return request<{ comment: CommentReply }>(
      `/api/boards/${encodeURIComponent(boardId)}/comments/${encodeURIComponent(commentId)}`,
      { method: "PATCH", body: { resolved } }
    );
  },

  listNotifications() {
    return request<{ notifications: NotificationItem[]; unreadCount: number }>(
      "/api/notifications"
    );
  },

  markNotificationRead(notificationId: string) {
    return request<{ notification: NotificationItem }>(
      `/api/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: "PATCH" }
    );
  },

  markAllNotificationsRead() {
    return request<{ updatedCount: number }>("/api/notifications/read-all", {
      method: "POST",
    });
  },

  createAiJob(boardId: string, input: { type: "ping" }) {
    return request<{ jobId: string; status: "queued" }>(
      `/api/boards/${encodeURIComponent(boardId)}/ai/jobs`,
      { method: "POST", body: input }
    );
  },

  createClusterJob(boardId: string, objectIds?: string[]) {
    return request<{ jobId: string; status: "queued" }>(
      `/api/boards/${encodeURIComponent(boardId)}/ai/cluster`,
      {
        method: "POST",
        body: objectIds && objectIds.length > 0 ? { objectIds } : {},
      }
    );
  },

  createDiagramJob(
    boardId: string,
    input: { prompt: string; originX?: number; originY?: number }
  ) {
    return request<{ jobId: string; status: "queued" }>(
      `/api/boards/${encodeURIComponent(boardId)}/ai/diagram`,
      { method: "POST", body: input }
    );
  },

  createSummaryJob(boardId: string, addToCanvas = true) {
    return request<{ jobId: string; status: "queued" }>(
      `/api/boards/${encodeURIComponent(boardId)}/ai/summary`,
      { method: "POST", body: { addToCanvas } }
    );
  },

  undoAiAction(boardId: string, actionId: string) {
    return request<{ actionId: string; undone: boolean; changed: boolean }>(
      `/api/boards/${encodeURIComponent(boardId)}/ai/actions/${encodeURIComponent(actionId)}/undo`,
      { method: "POST" }
    );
  },

  redoAiAction(boardId: string, actionId: string) {
    return request<{ actionId: string; undone: boolean; changed: boolean }>(
      `/api/boards/${encodeURIComponent(boardId)}/ai/actions/${encodeURIComponent(actionId)}/redo`,
      { method: "POST" }
    );
  },

  getAiJob(boardId: string, jobId: string) {
    return request<AiJobStatusResponse>(
      `/api/boards/${encodeURIComponent(boardId)}/ai/jobs/${encodeURIComponent(jobId)}`
    );
  },
};
