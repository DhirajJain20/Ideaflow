import type { BoardObject, InternalAiApplyInput } from "@mirro/shared";
import { workerEnv } from "../env.js";

function requireInternalSecret(): string {
  const secret = workerEnv.INTERNAL_SERVICE_SECRET;
  if (!secret) {
    throw new Error(
      "INTERNAL_SERVICE_SECRET is missing in .env; worker cannot call internal server API."
    );
  }
  return secret;
}

export async function fetchBoardObjectsInternal(
  boardId: string
): Promise<BoardObject[]> {
  const secret = requireInternalSecret();
  const url = `${workerEnv.API_INTERNAL_URL}/api/boards/${encodeURIComponent(boardId)}/objects-internal`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      "X-Internal-Secret": secret,
    },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Failed to fetch board objects internally (${res.status}): ${body.slice(0, 200)}`
    );
  }

  const json = (await res.json()) as { objects: BoardObject[] };
  return json.objects;
}

export interface InternalAiApplyResponse {
  applied: boolean;
  actionId: string;
  createdIds: string[];
  updatedIds: string[];
}

export async function applyAiChangesInternal(
  payload: InternalAiApplyInput
): Promise<InternalAiApplyResponse> {
  const secret = requireInternalSecret();
  const url = `${workerEnv.API_INTERNAL_URL}/api/internal/ai/apply`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Internal-Secret": secret,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Failed to apply AI changes internally (${res.status}): ${body.slice(0, 300)}`
    );
  }

  return (await res.json()) as InternalAiApplyResponse;
}
