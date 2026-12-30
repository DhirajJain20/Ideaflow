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

// Verify RBAC
for (const [role, tok] of [
  ["viewer", viewer_token],
  ["commenter", commenter_token],
]) {
  const denied = await api(`/api/boards/${board_id}/ai/cluster`, {
    method: "POST",
    token: tok,
    body: {},
  });
  assert.equal(denied.status, 403, `Expected 403 for ${role}, got ${denied.status}`);
}
console.log("CLUSTER_RBAC_403_OK (viewer=403, commenter=403)");

// 2. Post 8 messy retro sticky notes across 3 topics
const messyNotes = [
  { text: "CI slow builds", x: 180, y: 120 },
  { text: "flaky tests", x: 620, y: 310 },
  { text: "great code reviews", x: 240, y: 460 },
  { text: "fast PR approvals", x: 820, y: 140 },
  { text: "need better onboarding docs", x: 430, y: 90 },
  { text: "confusing API guide", x: 110, y: 330 },
  { text: "missing staging env", x: 710, y: 490 },
  { text: "awesome team demo", x: 490, y: 270 },
];

const stickyIds = [];
for (const note of messyNotes) {
  const res = await api(`/api/boards/${board_id}/objects`, {
    method: "POST",
    token: owner_token,
    body: {
      type: "sticky",
      x: note.x,
      y: note.y,
      w: 180,
      h: 130,
      text: note.text,
      color: "#FEF08A",
    },
  });
  assert.equal(res.status, 201);
  stickyIds.push(res.body.id);
}
console.log(`SEEDED_STICKIES_OK (count=${stickyIds.length})`);

// 3. Trigger clustering job as owner
const clusterRes = await api(`/api/boards/${board_id}/ai/cluster`, {
  method: "POST",
  token: owner_token,
  body: {},
});
assert.equal(clusterRes.status, 202, `Expected 202, got ${clusterRes.status}`);
const jobId = clusterRes.body.jobId;
console.log(`CLUSTER_JOB_QUEUED_OK (jobId=${jobId})`);

// 4. Poll until completed
const seen = new Set();
let finalJob = null;
const deadline = Date.now() + 45_000;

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

assert.ok(finalJob, "Timed out waiting for cluster job");
assert.equal(finalJob.status, "completed", `Cluster job failed: ${finalJob.error}`);
assert.equal(finalJob.progress, 100);
console.log(
  `CLUSTER_JOB_COMPLETED_OK (provider=${finalJob.result.provider}, model=${finalJob.result.model}, themes=${finalJob.result.themeCount})`
);
console.log(
  "THEMES:",
  finalJob.result.themes
    .map((t) => `"${t.label}" (${t.stickyIds.length})`)
    .join(", ")
);

// 5. Verify board objects in live Y.Doc
const objectsRes = await api(`/api/boards/${board_id}/objects`, {
  token: owner_token,
});
assert.equal(objectsRes.status, 200);
const objects = objectsRes.body.objects;

const stickies = objects.filter((o) => o.type === "sticky");
const frames = objects.filter((o) => o.type === "frame");

assert.equal(stickies.length, 8, `Expected 8 stickies preserved, got ${stickies.length}`);
for (const origId of stickyIds) {
  assert.ok(
    stickies.some((s) => s.id === origId),
    `Missing original sticky ${origId}`
  );
}
assert.ok(frames.length >= 2, `Expected >= 2 frames, got ${frames.length}`);
for (const f of frames) {
  assert.ok(f.text && f.text.trim().length > 0, `Frame ${f.id} has empty label`);
}

// Check every sticky sits inside its assigned frame & zero pairwise overlap
const frameById = new Map(frames.map((f) => [f.id, f]));
for (const s of stickies) {
  assert.ok(
    s.parentFrameId && frameById.has(s.parentFrameId),
    `Sticky "${s.text}" missing valid parentFrameId`
  );
  const f = frameById.get(s.parentFrameId);
  assert.ok(
    s.x >= f.x &&
      s.y >= f.y &&
      s.x + s.w <= f.x + f.w &&
      s.y + s.h <= f.y + f.h,
    `Sticky "${s.text}" (${s.x},${s.y},${s.w}x${s.h}) outside frame "${f.text}" (${f.x},${f.y},${f.w}x${f.h})`
  );
}

for (let i = 0; i < stickies.length; i++) {
  for (let j = i + 1; j < stickies.length; j++) {
    assert.equal(
      rectsOverlap(stickies[i], stickies[j]),
      false,
      `Stickies overlap: "${stickies[i].text}" and "${stickies[j].text}"`
    );
  }
}

console.log(
  `GEOMETRY_VERIFY_OK (stickies=${stickies.length}, frames=${frames.length}, zeroLost=true, zeroOverlap=true)`
);

console.log(`\nOwner URL: ${CLIENT_URL}/board/${board_id}?token=${owner_token}`);
console.log(`Editor URL: ${CLIENT_URL}/board/${board_id}?token=${editor_token}`);
