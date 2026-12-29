import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const CLIENT_URL = process.env.CLIENT_URL ?? "http://localhost:5173";

async function api(route, { method = "GET", token, headers = {}, body } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) reqHeaders["Content-Type"] = "application/json";

  const res = await fetch(`${API_URL}${route}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 1. Fresh eval session
const sess = await api("/api/eval/session", { method: "POST" });
assert.equal(sess.status, 201, `eval/session failed: ${sess.status}`);
const { board_id, owner_token, commenter_token, viewer_token } = sess.body;

// 2. RBAC checks: viewer & commenter MUST get 403
const viewerJob = await api(`/api/boards/${board_id}/ai/jobs`, {
  method: "POST",
  token: viewer_token,
  body: { type: "ping" },
});
assert.equal(viewerJob.status, 403, `Expected 403 for viewer, got ${viewerJob.status}`);

const commenterJob = await api(`/api/boards/${board_id}/ai/jobs`, {
  method: "POST",
  token: commenter_token,
  body: { type: "ping" },
});
assert.equal(
  commenterJob.status,
  403,
  `Expected 403 for commenter, got ${commenterJob.status}`
);
console.log("AI_RBAC_403_OK (viewer=403, commenter=403)");

// 3. Internal secret guard checks: missing/wrong secret MUST return 401
const noSecretApply = await api("/api/internal/ai/apply", {
  method: "POST",
  body: {
    boardId: board_id,
    actionId: crypto.randomUUID(),
    type: "ping",
    label: "Unauthorized test",
    triggeredByUserId: "test",
  },
});
assert.equal(
  noSecretApply.status,
  401,
  `Expected 401 for missing secret on /internal/ai/apply, got ${noSecretApply.status}`
);

const wrongSecretObjects = await api(`/api/boards/${board_id}/objects-internal`, {
  headers: { "X-Internal-Secret": "wrong-secret-value" },
});
assert.equal(
  wrongSecretObjects.status,
  401,
  `Expected 401 for wrong secret on objects-internal, got ${wrongSecretObjects.status}`
);
console.log("INTERNAL_SECRET_401_OK (apply=401, objects-internal=401)");

// 4. Enqueue ping job as owner & poll until completed
const enqueueRes = await api(`/api/boards/${board_id}/ai/jobs`, {
  method: "POST",
  token: owner_token,
  body: { type: "ping" },
});
assert.equal(enqueueRes.status, 202, `Expected 202, got ${enqueueRes.status}`);
assert.equal(enqueueRes.body.status, "queued");
const jobId = enqueueRes.body.jobId;
assert.ok(jobId, "Expected jobId");
console.log(`AI_JOB_QUEUED_OK (jobId=${jobId})`);

const seenSteps = new Set();
let finalStatus = null;
const deadline = Date.now() + 15_000;

while (Date.now() < deadline) {
  const pollRes = await api(`/api/boards/${board_id}/ai/jobs/${jobId}`, {
    token: owner_token,
  });
  assert.equal(pollRes.status, 200, `Poll failed: ${pollRes.status}`);
  const { status, progress, step, result, error } = pollRes.body;
  const key = `${progress}:${step}`;
  if (!seenSteps.has(key)) {
    seenSteps.add(key);
    console.log(`PROGRESS -> status=${status} percent=${progress} step="${step}"`);
  }

  if (status === "completed" || status === "failed") {
    finalStatus = { status, progress, step, result, error };
    break;
  }

  await sleep(120);
}

assert.ok(finalStatus, "Timed out waiting for AI ping job to finish");
assert.equal(finalStatus.status, "completed", `Job failed: ${finalStatus.error}`);
assert.equal(finalStatus.progress, 100, `Expected final progress=100, got ${finalStatus.progress}`);
assert.equal(finalStatus.result?.pong, true, "Expected result.pong === true");
console.log(`AI_JOB_COMPLETED_OK (result=${JSON.stringify(finalStatus.result)})`);

// 5. Cross-board isolation check: another board cannot read this jobId
const otherSess = await api("/api/eval/session", { method: "POST" });
assert.equal(otherSess.status, 201);
const crossBoard = await api(
  `/api/boards/${otherSess.body.board_id}/ai/jobs/${jobId}`,
  { token: otherSess.body.owner_token }
);
assert.equal(
  crossBoard.status,
  404,
  `Expected 404 on cross-board job lookup, got ${crossBoard.status}`
);
console.log("CROSS_BOARD_JOB_404_OK");

console.log(`\nOwner URL: ${CLIENT_URL}/board/${board_id}?token=${owner_token}`);
console.log(`Viewer URL: ${CLIENT_URL}/board/${board_id}?token=${viewer_token}`);
