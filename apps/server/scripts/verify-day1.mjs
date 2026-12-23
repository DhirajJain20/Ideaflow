import assert from "node:assert/strict";
import "../dist/env.js";
import { prisma } from "../dist/db.js";

const baseUrl = process.env.API_URL ?? "http://localhost:4000";

async function api(path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${baseUrl}${path}`, {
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

let boardId = null;
let workspaceId = null;
let memberUserIds = [];

try {
  // 1. POST /api/eval/session returns all 5 required keys
  const session = await api("/api/eval/session", { method: "POST" });
  assert.equal(session.status, 201, `Expected 201 from eval session, got ${session.status}`);

  for (const key of [
    "board_id",
    "owner_token",
    "editor_token",
    "commenter_token",
    "viewer_token",
  ]) {
    assert.equal(typeof session.body[key], "string", `Missing key: ${key}`);
    assert.ok(session.body[key].length > 0, `Empty key: ${key}`);
  }

  boardId = session.body.board_id;
  const { owner_token, editor_token, commenter_token, viewer_token } = session.body;

  // Record IDs for cleanup
  const boardRow = await prisma.board.findUnique({
    where: { id: boardId },
    select: {
      workspaceId: true,
      members: { select: { userId: true } },
    },
  });
  assert.ok(boardRow, "Created eval board should exist in Postgres");
  workspaceId = boardRow.workspaceId;
  memberUserIds = boardRow.members.map((m) => m.userId);

  // 2. Unauthenticated GET returns 401
  const unauthGet = await api(`/api/boards/${boardId}/objects`);
  assert.equal(unauthGet.status, 401);

  // 3. viewer and commenter can GET (200), but POST/PATCH return 403
  assert.equal(
    (await api(`/api/boards/${boardId}/objects`, { token: viewer_token })).status,
    200
  );
  assert.equal(
    (await api(`/api/boards/${boardId}/objects`, { token: commenter_token })).status,
    200
  );

  for (const [role, token] of [
    ["viewer", viewer_token],
    ["commenter", commenter_token],
  ]) {
    const postRes = await api(`/api/boards/${boardId}/objects`, {
      method: "POST",
      token,
      body: { type: "sticky", x: 0, y: 0, w: 100, h: 100, text: `denied-${role}` },
    });
    assert.equal(postRes.status, 403, `${role} POST should return 403`);

    const patchRes = await api(
      `/api/boards/${boardId}/objects/00000000-0000-0000-0000-000000000000`,
      {
        method: "PATCH",
        token,
        body: { x: 10 },
      }
    );
    assert.equal(patchRes.status, 403, `${role} PATCH should return 403`);
  }

  // 4. owner and editor can POST all 6 object types
  const objectTypes = ["sticky", "rect", "ellipse", "text", "connector", "frame"];
  const createdIds = [];

  for (let i = 0; i < objectTypes.length; i++) {
    const type = objectTypes[i];
    const token = i % 2 === 0 ? owner_token : editor_token;
    const res = await api(`/api/boards/${boardId}/objects`, {
      method: "POST",
      token,
      body: {
        type,
        x: i * 10,
        y: i * 20,
        w: 120,
        h: 80,
        text: `initial-${type}`,
        color: "#ffee58",
      },
    });
    assert.equal(res.status, 201, `POST ${type} should return 201`);
    assert.equal(typeof res.body.id, "string");
    createdIds.push(res.body.id);
  }

  // 5. PATCH updates only specified fields while preserving others; unknown ID -> 404
  const targetId = createdIds[0];
  const patchRes = await api(`/api/boards/${boardId}/objects/${targetId}`, {
    method: "PATCH",
    token: editor_token,
    body: { x: 777, color: "#90caf9" },
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.id, targetId);
  assert.equal(patchRes.body.type, "sticky");
  assert.equal(patchRes.body.x, 777);
  assert.equal(patchRes.body.y, 0);
  assert.equal(patchRes.body.w, 120);
  assert.equal(patchRes.body.h, 80);
  assert.equal(patchRes.body.text, "initial-sticky");
  assert.equal(patchRes.body.color, "#90caf9");

  const missingPatch = await api(
    `/api/boards/${boardId}/objects/00000000-0000-0000-0000-000000000000`,
    {
      method: "PATCH",
      token: owner_token,
      body: { x: 1 },
    }
  );
  assert.equal(missingPatch.status, 404);

  // 6. 20 concurrent POST requests all appear in GET with zero lost objects
  const concurrentCount = 20;
  const concurrentResponses = await Promise.all(
    Array.from({ length: concurrentCount }, (_, i) =>
      api(`/api/boards/${boardId}/objects`, {
        method: "POST",
        token: i % 2 === 0 ? owner_token : editor_token,
        body: {
          type: "sticky",
          x: 100 + i,
          y: 200 + i,
          w: 100,
          h: 60,
          text: `concurrent-${i}`,
        },
      })
    )
  );

  for (const r of concurrentResponses) {
    assert.equal(r.status, 201, `Concurrent POST failed with ${r.status}`);
    createdIds.push(r.body.id);
  }

  const allRes = await api(`/api/boards/${boardId}/objects`, {
    token: viewer_token,
  });
  assert.equal(allRes.status, 200);
  const fetchedIds = new Set(allRes.body.objects.map((o) => o.id));
  assert.equal(allRes.body.objects.length, objectTypes.length + concurrentCount);

  for (const id of createdIds) {
    assert.ok(fetchedIds.has(id), `Missing object ${id} after concurrent POSTs`);
  }

  // 7. BoardUpdate rows exist in Postgres
  const updateCount = await prisma.boardUpdate.count({
    where: { boardId },
  });
  assert.ok(
    updateCount > 0,
    `Expected BoardUpdate rows in Postgres for ${boardId}, got ${updateCount}`
  );

  console.log(
    `DAY1_VERIFY_OK (objects=${allRes.body.objects.length}, boardUpdates=${updateCount})`
  );
} finally {
  if (workspaceId) {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
  }
  if (memberUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: memberUserIds } } });
  }
  await prisma.$disconnect();
}
