import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const CLIENT_URL = process.env.CLIENT_URL ?? "http://localhost:5173";

async function api(route, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${API_URL}${route}`, {
    method,
    headers,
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

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

// 1. Fresh eval session
const sess = await api("/api/eval/session", { method: "POST" });
assert.equal(sess.status, 201);
const { board_id, owner_token, editor_token, viewer_token, commenter_token } =
  sess.body;

// RBAC checks
for (const [role, tok] of [
  ["viewer", viewer_token],
  ["commenter", commenter_token],
]) {
  const denied = await api(`/api/boards/${board_id}/ai/diagram`, {
    method: "POST",
    token: tok,
    body: { prompt: "draw a URL shortener" },
  });
  assert.equal(denied.status, 403, `Expected 403 for ${role}, got ${denied.status}`);
}
console.log("DIAGRAM_RBAC_403_OK (viewer=403, commenter=403)");

// 2. Request URL shortener diagram as owner
const diagRes = await api(`/api/boards/${board_id}/ai/diagram`, {
  method: "POST",
  token: owner_token,
  body: { prompt: "draw the architecture of a URL shortener" },
});
assert.equal(diagRes.status, 202, `Expected 202, got ${diagRes.status}`);
const jobId = diagRes.body.jobId;
console.log(`DIAGRAM_JOB_QUEUED_OK (jobId=${jobId})`);

// 3. Poll until completed
const seen = new Set();
let finalJob = null;
const deadline = Date.now() + 60_000;

while (Date.now() < deadline) {
  const poll = await api(`/api/boards/${board_id}/ai/jobs/${jobId}`, {
    token: owner_token,
  });
  assert.equal(poll.status, 200);
  const { status, progress, step, result, error } = poll.body;
  const key = `${progress}:${step}`;
  if (!seen.has(key)) {
    seen.add(key);
    console.log(`PROGRESS -> status=${status} percent=${progress} step="${step}"`);
  }
  if (status === "completed" || status === "failed") {
    finalJob = { status, progress, step, result, error };
    break;
  }
  await sleep(250);
}

assert.ok(finalJob, "Timed out waiting for diagram job");
assert.equal(finalJob.status, "completed", `Diagram job failed: ${finalJob.error}`);
assert.equal(finalJob.progress, 100);
console.log(
  `DIAGRAM_JOB_COMPLETED_OK (provider=${finalJob.result.provider}, model=${finalJob.result.model}, title="${finalJob.result.title}", nodes=${finalJob.result.nodeCount}, edges=${finalJob.result.edgeCount})`
);

// 4. Inspect board objects & verify connector references + non-overlapping shapes
const objectsRes = await api(`/api/boards/${board_id}/objects`, {
  token: owner_token,
});
assert.equal(objectsRes.status, 200);
const objects = objectsRes.body.objects;
const byId = new Map(objects.map((o) => [o.id, o]));

const frames = objects.filter((o) => o.type === "frame");
const shapes = objects.filter(
  (o) => o.type === "rect" || o.type === "ellipse" || o.type === "sticky"
);
const connectors = objects.filter((o) => o.type === "connector");

assert.ok(frames.length >= 1, `Expected >= 1 frame, got ${frames.length}`);
assert.ok(shapes.length >= 5, `Expected >= 5 shapes, got ${shapes.length}`);
assert.ok(
  connectors.length >= 4,
  `Expected >= 4 connectors, got ${connectors.length}`
);

for (const c of connectors) {
  assert.ok(
    typeof c.fromId === "string" && byId.has(c.fromId),
    `Connector ${c.id} has invalid fromId: ${c.fromId}`
  );
  assert.ok(
    typeof c.toId === "string" && byId.has(c.toId),
    `Connector ${c.id} has invalid toId: ${c.toId}`
  );
}

for (let i = 0; i < shapes.length; i++) {
  for (let j = i + 1; j < shapes.length; j++) {
    assert.equal(
      rectsOverlap(shapes[i], shapes[j]),
      false,
      `Shapes overlap: "${shapes[i].text}" and "${shapes[j].text}"`
    );
  }
}

console.log(
  `DIAGRAM_OBJECTS_VERIFY_OK (frames=${frames.length}, shapes=${shapes.length}, connectors=${connectors.length}, allRefsValid=true, zeroOverlap=true)`
);

console.log(`\nOwner URL: ${CLIENT_URL}/board/${board_id}?token=${owner_token}`);
console.log(`Editor URL: ${CLIENT_URL}/board/${board_id}?token=${editor_token}`);
