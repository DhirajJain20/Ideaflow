import type { Role } from "@mirro/shared";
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
};
