import assert from "node:assert/strict";

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const CLIENT_URL = process.env.CLIENT_URL ?? "http://localhost:5173";
const TOTAL_NOTES = 55;

async function api(path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${API_URL}${path}`, {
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

// 1. Create fresh eval session
const sessionRes = await api("/api/eval/session", { method: "POST" });
assert.equal(sessionRes.status, 201, `Expected 201 from eval session, got ${sessionRes.status}`);
const { board_id, owner_token, editor_token } = sessionRes.body;
assert.ok(board_id && owner_token && editor_token);

// 2. Post 55 sticky notes sequentially so each produces an incremental BoardUpdate
//    and deterministically crosses COMPACTION_THRESHOLD=50.
const createdIds = [];
for (let i = 0; i < TOTAL_NOTES; i++) {
  const col = i % 11;
  const row = Math.floor(i / 11);
  const res = await api(`/api/boards/${board_id}/objects`, {
    method: "POST",
    token: i % 2 === 0 ? owner_token : editor_token,
    body: {
      type: "sticky",
      x: 80 + col * 150,
      y: 80 + row * 120,
      w: 130,
      h: 95,
      text: `Note ${i + 1}`,
      color: i % 2 === 0 ? "#FEF08A" : "#BFDBFE",
    },
  });
  assert.equal(res.status, 201, `POST note ${i + 1} failed with ${res.status}`);
  createdIds.push(res.body.id);
}
console.log(`POSTED_NOTES=${createdIds.length}`);

// 3. Wait ~2 seconds for background compaction
await new Promise((resolve) => setTimeout(resolve, 2000));

// 4. Inspect snapshots endpoint
const snapRes = await api(`/api/boards/${board_id}/snapshots`, {
  token: owner_token,
});
assert.equal(snapRes.status, 200, `GET snapshots failed with ${snapRes.status}`);
const { snapshots, pendingUpdatesCount, compactionThreshold } = snapRes.body;

assert.ok(Array.isArray(snapshots), "snapshots should be an array");
assert.ok(
  snapshots.length >= 1,
  `Expected at least 1 snapshot after ${TOTAL_NOTES} updates (threshold=${compactionThreshold}), got ${snapshots.length}`
);
assert.ok(
  pendingUpdatesCount < compactionThreshold,
  `Expected pendingUpdatesCount < ${compactionThreshold}, got ${pendingUpdatesCount}`
);

// Verify serialization: no raw binary state buffer, lastUpdateId is a string
for (const snap of snapshots) {
  assert.equal("state" in snap, false, "Snapshot list must not include raw binary state");
  assert.equal(typeof snap.lastUpdateId, "string", "lastUpdateId must be serialized as string");
  assert.ok(snap.sizeBytes > 0, "sizeBytes should be > 0");
  assert.ok(snap.objectCount > 0, "objectCount should be > 0");
}

console.log(
  `COMPACTION_OK (snapshots=${snapshots.length}, latestObjectCount=${snapshots[0].objectCount}, latestSizeBytes=${snapshots[0].sizeBytes}, latestLastUpdateId=${snapshots[0].lastUpdateId}, pendingUpdatesCount=${pendingUpdatesCount}, threshold=${compactionThreshold})`
);

// 5. Verify GET /api/boards/:board_id/objects returns all 55 objects cleanly
const objectsRes = await api(`/api/boards/${board_id}/objects`, {
  token: owner_token,
});
assert.equal(objectsRes.status, 200, `GET objects failed with ${objectsRes.status}`);
assert.equal(
  objectsRes.body.objects.length,
  TOTAL_NOTES,
  `Expected ${TOTAL_NOTES} objects after compaction, got ${objectsRes.body.objects.length}`
);
const fetchedIds = new Set(objectsRes.body.objects.map((o) => o.id));
for (const id of createdIds) {
  assert.ok(fetchedIds.has(id), `Missing object ${id} after compaction`);
}
console.log(`OBJECTS_VERIFIED_OK (count=${objectsRes.body.objects.length})`);

console.log(`\nBOARD_URL=${CLIENT_URL}/board/${board_id}?token=${owner_token}`);
console.log(`SNAPSHOTS_URL=${API_URL}/api/boards/${board_id}/snapshots`);
