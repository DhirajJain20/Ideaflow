import assert from "node:assert/strict";

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const CLIENT_URL = process.env.CLIENT_URL ?? "http://localhost:5173";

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

// 1. Fresh eval session
const sessionRes = await api("/api/eval/session", { method: "POST" });
assert.equal(sessionRes.status, 201, `Expected 201 from eval session, got ${sessionRes.status}`);
const { board_id, owner_token, editor_token, commenter_token, viewer_token } = sessionRes.body;

// 2. Post 3 sticky notes
const stickyIds = [];
for (let i = 1; i <= 3; i++) {
  const r = await api(`/api/boards/${board_id}/objects`, {
    method: "POST",
    token: owner_token,
    body: {
      type: "sticky",
      x: 100 + (i - 1) * 220,
      y: 140,
      w: 180,
      h: 140,
      text: `Sticky ${i}`,
      color: "#FEF08A",
    },
  });
  assert.equal(r.status, 201);
  stickyIds.push(r.body.id);
}

// Save snapshot v1
const v1Res = await api(`/api/boards/${board_id}/snapshots`, {
  method: "POST",
  token: owner_token,
  body: { label: "v1 - 3 stickies" },
});
assert.equal(v1Res.status, 201);
const v1Id = v1Res.body.snapshot.id;
assert.equal(v1Res.body.snapshot.objectCount, 3);
console.log(`SAVED_V1_OK (id=${v1Id}, objects=3)`);

// 3. Add 2 rects and edit sticky #1 text
for (let i = 1; i <= 2; i++) {
  const r = await api(`/api/boards/${board_id}/objects`, {
    method: "POST",
    token: editor_token,
    body: {
      type: "rect",
      x: 140 + (i - 1) * 260,
      y: 340,
      w: 200,
      h: 110,
      text: `Rect ${i}`,
      color: "#BFDBFE",
    },
  });
  assert.equal(r.status, 201);
}

const patchSticky1 = await api(`/api/boards/${board_id}/objects/${stickyIds[0]}`, {
  method: "PATCH",
  token: editor_token,
  body: { text: "Sticky 1 — edited in v2" },
});
assert.equal(patchSticky1.status, 200);

// Save snapshot v2
const v2Res = await api(`/api/boards/${board_id}/snapshots`, {
  method: "POST",
  token: editor_token,
  body: { label: "v2 - 5 objects" },
});
assert.equal(v2Res.status, 201);
assert.equal(v2Res.body.snapshot.objectCount, 5);
console.log(`SAVED_V2_OK (id=${v2Res.body.snapshot.id}, objects=5)`);

// Verify preview endpoint returns expected counts
const previewV2 = await api(`/api/boards/${board_id}/snapshots/${v2Res.body.snapshot.id}/preview`, {
  token: viewer_token,
});
assert.equal(previewV2.status, 200);
assert.equal(previewV2.body.objectCount, 5);
assert.equal(previewV2.body.objects.length, 5);
console.log("PREVIEW_V2_OK (5 objects)");

// 4. Verify editor, commenter, and viewer ALL receive 403 on /restore
for (const [role, token] of [
  ["editor", editor_token],
  ["commenter", commenter_token],
  ["viewer", viewer_token],
]) {
  const denied = await api(`/api/boards/${board_id}/snapshots/${v1Id}/restore`, {
    method: "POST",
    token,
  });
  assert.equal(denied.status, 403, `Expected 403 for ${role} on restore, got ${denied.status}`);
}
console.log("RESTORE_RBAC_403_OK (editor, commenter, viewer blocked)");

// 5. Restore v1 as owner
const restoreRes = await api(`/api/boards/${board_id}/snapshots/${v1Id}/restore`, {
  method: "POST",
  token: owner_token,
});
assert.equal(restoreRes.status, 200, `Expected 200 from restore, got ${restoreRes.status}`);
assert.equal(restoreRes.body.restoredFromId, v1Id);
assert.equal(restoreRes.body.objectCount, 3);
console.log("RESTORE_V1_OK");

// 6. Assert GET /api/boards/:board_id/objects now has EXACTLY 3 objects with sticky #1's original text
const objectsRes = await api(`/api/boards/${board_id}/objects`, {
  token: viewer_token,
});
assert.equal(objectsRes.status, 200);
assert.equal(objectsRes.body.objects.length, 3, `Expected 3 objects after restore, got ${objectsRes.body.objects.length}`);
const sticky1 = objectsRes.body.objects.find((o) => o.id === stickyIds[0]);
assert.ok(sticky1, "Sticky #1 should exist after restore");
assert.equal(sticky1.text, "Sticky 1", `Expected original text "Sticky 1", got "${sticky1.text}"`);
console.log("OBJECTS_AFTER_RESTORE_OK (3 objects, Sticky 1 original text restored)");

// Confirm history entries include v1, v2, "Before restore", and "Restored: v1 - 3 stickies"
const listRes = await api(`/api/boards/${board_id}/snapshots`, { token: owner_token });
assert.equal(listRes.status, 200);
const labels = listRes.body.snapshots.map((s) => s.label);
assert.ok(labels.includes("v1 - 3 stickies"));
assert.ok(labels.includes("v2 - 5 objects"));
assert.ok(labels.includes("Before restore"));
assert.ok(labels.some((l) => l && l.startsWith("Restored: v1 - 3 stickies")));
console.log(`SNAPSHOT_LABELS_OK (${JSON.stringify(labels)})`);

console.log(`\nOWNER_URL=${CLIENT_URL}/board/${board_id}?token=${owner_token}`);
console.log(`VIEWER_URL=${CLIENT_URL}/board/${board_id}?token=${viewer_token}`);
