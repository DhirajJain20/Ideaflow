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

async function waitForJob(boardId, jobId, token) {
  const seen = new Set();
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const poll = await api(`/api/boards/${boardId}/ai/jobs/${jobId}`, { token });
    assert.equal(poll.status, 200);
    const { status, progress, step, result, error } = poll.body;
    const key = `${progress}:${step}`;
    if (!seen.has(key)) {
      seen.add(key);
      console.log(`  PROGRESS -> ${status} ${progress}% "${step}"`);
    }
    if (status === "completed") return result;
    if (status === "failed") throw new Error(`Job ${jobId} failed: ${error}`);
    await sleep(250);
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

// 1. Fresh eval session
const sess = await api("/api/eval/session", { method: "POST" });
assert.equal(sess.status, 201);
const { board_id, owner_token, editor_token, viewer_token } = sess.body;

// 2. Seed 6 retro sticky notes + 1 manual KEEP_ME rectangle
const stickyIds = [];
const retroNotes = [
  { text: "CI builds take 18 minutes", x: 120, y: 120 },
  { text: "Flaky E2E checkout test", x: 360, y: 150 },
  { text: "PR reviews are super helpful", x: 160, y: 310 },
  { text: "Great sprint demo today", x: 410, y: 330 },
  { text: "Need updated API onboarding doc", x: 640, y: 140 },
  { text: "Missing staging seed script", x: 660, y: 320 },
];

for (const n of retroNotes) {
  const r = await api(`/api/boards/${board_id}/objects`, {
    method: "POST",
    token: owner_token,
    body: { type: "sticky", x: n.x, y: n.y, w: 180, h: 130, text: n.text, color: "#FEF08A" },
  });
  assert.equal(r.status, 201);
  stickyIds.push(r.body.id);
}

const keepRes = await api(`/api/boards/${board_id}/objects`, {
  method: "POST",
  token: owner_token,
  body: { type: "rect", x: 120, y: 520, w: 200, h: 90, text: "KEEP_ME", color: "#FFFFFF" },
});
assert.equal(keepRes.status, 201);
const keepId = keepRes.body.id;
console.log(`SEEDED_OK (stickies=${stickyIds.length}, keepRect=${keepId})`);

// 3. Run cluster job
console.log("Running cluster...");
const clusterStart = await api(`/api/boards/${board_id}/ai/cluster`, {
  method: "POST",
  token: owner_token,
  body: {},
});
assert.equal(clusterStart.status, 202);
const clusterResult = await waitForJob(board_id, clusterStart.body.jobId, owner_token);
assert.ok(clusterResult.themeCount >= 2);
console.log(`CLUSTER_OK (themes=${clusterResult.themeCount}, provider=${clusterResult.provider})`);

const afterClusterObjs = (await api(`/api/boards/${board_id}/objects`, { token: owner_token })).body.objects;
const countAfterCluster = afterClusterObjs.length;

// 4. Run summary job
console.log("Running summary...");
const summaryStart = await api(`/api/boards/${board_id}/ai/summary`, {
  method: "POST",
  token: owner_token,
  body: { addToCanvas: true },
});
assert.equal(summaryStart.status, 202);
const summaryResult = await waitForJob(board_id, summaryStart.body.jobId, owner_token);
const summaryActionId = summaryResult.actionId;
assert.ok(summaryActionId, "Expected summaryResult.actionId");
assert.ok(summaryResult.summary?.title, "Expected summary.title");
assert.ok(summaryResult.summary?.overview, "Expected summary.overview");
assert.ok(Array.isArray(summaryResult.summary?.actionItems), "Expected summary.actionItems");
assert.ok(summaryResult.canvasObjectCount >= 2, "Expected summary canvas objects created");
console.log(
  `SUMMARY_OK (actionId=${summaryActionId}, title="${summaryResult.summary.title}", canvasObjects=${summaryResult.canvasObjectCount}, provider=${summaryResult.provider})`
);

const afterSummaryObjs = (await api(`/api/boards/${board_id}/objects`, { token: owner_token })).body.objects;
assert.equal(afterSummaryObjs.length, countAfterCluster + summaryResult.canvasObjectCount);

// 5. Viewer RBAC checks -> MUST return 403
const viewerSummary = await api(`/api/boards/${board_id}/ai/summary`, {
  method: "POST",
  token: viewer_token,
  body: {},
});
assert.equal(viewerSummary.status, 403, `Expected 403 for viewer summary, got ${viewerSummary.status}`);

const viewerUndo = await api(`/api/boards/${board_id}/ai/actions/${summaryActionId}/undo`, {
  method: "POST",
  token: viewer_token,
});
assert.equal(viewerUndo.status, 403, `Expected 403 for viewer undo, got ${viewerUndo.status}`);

const viewerRedo = await api(`/api/boards/${board_id}/ai/actions/${summaryActionId}/redo`, {
  method: "POST",
  token: viewer_token,
});
assert.equal(viewerRedo.status, 403, `Expected 403 for viewer redo, got ${viewerRedo.status}`);
console.log("VIEWER_403_OK (summary=403, undo=403, redo=403)");

// 6. Undo summary as EDITOR (proving any editor can undo AI edits!)
const undoRes = await api(`/api/boards/${board_id}/ai/actions/${summaryActionId}/undo`, {
  method: "POST",
  token: editor_token,
});
assert.equal(undoRes.status, 200);
assert.equal(undoRes.body.undone, true);
assert.equal(undoRes.body.changed, true);

const afterUndoObjs = (await api(`/api/boards/${board_id}/objects`, { token: owner_token })).body.objects;
assert.equal(afterUndoObjs.length, countAfterCluster, "Expected summary objects removed on undo");
assert.ok(afterUndoObjs.some((o) => o.id === keepId && o.text === "KEEP_ME"), "KEEP_ME rect must remain untouched");
for (const sid of stickyIds) {
  assert.ok(afterUndoObjs.some((o) => o.id === sid), `Sticky ${sid} must remain untouched`);
}
console.log(`EDITOR_UNDO_OK (count=${afterUndoObjs.length}, KEEP_ME=intact, stickies=6)`);

// 7. Redo summary as EDITOR -> summary objects must return
const redoRes = await api(`/api/boards/${board_id}/ai/actions/${summaryActionId}/redo`, {
  method: "POST",
  token: editor_token,
});
assert.equal(redoRes.status, 200);
assert.equal(redoRes.body.undone, false);
assert.equal(redoRes.body.changed, true);

const afterRedoObjs = (await api(`/api/boards/${board_id}/objects`, { token: owner_token })).body.objects;
assert.equal(afterRedoObjs.length, afterSummaryObjs.length, "Expected summary objects restored on redo");
console.log(`EDITOR_REDO_OK (count=${afterRedoObjs.length})`);

console.log(`\nOwner URL: ${CLIENT_URL}/board/${board_id}?token=${owner_token}`);
console.log(`Editor URL: ${CLIENT_URL}/board/${board_id}?token=${editor_token}`);
console.log(`Viewer URL: ${CLIENT_URL}/board/${board_id}?token=${viewer_token}`);
