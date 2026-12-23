import assert from "node:assert/strict";
import crypto from "node:crypto";
import { app } from "../dist/app.js";
import { prisma } from "../dist/db.js";
import { getUserBoardRole } from "../dist/middleware/rbac.js";

const runId = crypto.randomBytes(6).toString("hex");
const ownerEmail = `smoke-owner-${runId}@example.com`;
const guestEmail = `smoke-guest-${runId}@example.com`;
const password = "StrongPassword123!";

const createdUserIds = [];
const createdWorkspaceIds = [];

async function api(baseUrl, path, { method = "GET", token, body } = {}) {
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

const server = await new Promise((resolve) => {
  const s = app.listen(0, () => resolve(s));
});

const address = server.address();
assert(address && typeof address === "object");
const baseUrl = `http://127.0.0.1:${address.port}`;

try {
  // 1. Health
  const health = await api(baseUrl, "/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.status, "ok");

  // 2. Unauthenticated /api/auth/me -> 401
  assert.equal((await api(baseUrl, "/api/auth/me")).status, 401);
  assert.equal(
    (await api(baseUrl, "/api/auth/me", { token: "bad.jwt.token" })).status,
    401
  );

  // 3. Register owner + duplicate check
  const regOwner = await api(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: ownerEmail.toUpperCase(), name: "Owner User", password },
  });
  assert.equal(regOwner.status, 201);
  assert.equal(regOwner.body.user.email, ownerEmail);
  assert.ok(regOwner.body.token);
  assert.ok(regOwner.body.workspace.id);
  createdUserIds.push(regOwner.body.user.id);
  createdWorkspaceIds.push(regOwner.body.workspace.id);

  const dupReg = await api(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: ownerEmail, name: "Dup", password },
  });
  assert.equal(dupReg.status, 409);

  // 4. Register guest
  const regGuest = await api(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: guestEmail, name: "Guest User", password },
  });
  assert.equal(regGuest.status, 201);
  createdUserIds.push(regGuest.body.user.id);
  createdWorkspaceIds.push(regGuest.body.workspace.id);

  const ownerToken = regOwner.body.token;
  const guestToken = regGuest.body.token;

  // 5. Login success & failure
  const badLogin = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: ownerEmail, password: "wrong-password" },
  });
  assert.equal(badLogin.status, 401);

  const okLogin = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: ownerEmail, password },
  });
  assert.equal(okLogin.status, 200);
  assert.ok(okLogin.body.token);

  // 6. /api/auth/me
  const me = await api(baseUrl, "/api/auth/me", { token: ownerToken });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.id, regOwner.body.user.id);

  // 7. Workspaces list & create
  const wsList = await api(baseUrl, "/api/workspaces", { token: ownerToken });
  assert.equal(wsList.status, 200);
  assert.equal(wsList.body.workspaces.length, 1);

  const wsCreate = await api(baseUrl, "/api/workspaces", {
    method: "POST",
    token: ownerToken,
    body: { name: "Team Workspace" },
  });
  assert.equal(wsCreate.status, 201);
  const workspaceId = wsCreate.body.workspace.id;
  createdWorkspaceIds.push(workspaceId);

  // 8. Boards create & list
  const boardCreate = await api(
    baseUrl,
    `/api/workspaces/${workspaceId}/boards`,
    {
      method: "POST",
      token: ownerToken,
      body: { title: "Roadmap Board" },
    }
  );
  assert.equal(boardCreate.status, 201);
  assert.equal(boardCreate.body.role, "owner");
  const boardId = boardCreate.body.board.id;

  const boardsList = await api(
    baseUrl,
    `/api/workspaces/${workspaceId}/boards`,
    { token: ownerToken }
  );
  assert.equal(boardsList.status, 200);
  assert.equal(boardsList.body.boards.length, 1);
  assert.equal(boardsList.body.boards[0].role, "owner");

  // Reusable RBAC helper check
  assert.equal(await getUserBoardRole(regOwner.body.user.id, boardId), "owner");
  assert.equal(await getUserBoardRole(regGuest.body.user.id, boardId), null);
  assert.equal(await getUserBoardRole(regOwner.body.user.id, "bad-uuid"), null);

  // 9. Board access: 200 owner, 403 non-member, 404 unknown/invalid UUID
  const getBoardOwner = await api(baseUrl, `/api/boards/${boardId}`, {
    token: ownerToken,
  });
  assert.equal(getBoardOwner.status, 200);
  assert.equal(getBoardOwner.body.role, "owner");

  assert.equal(
    (await api(baseUrl, `/api/boards/${boardId}`, { token: guestToken })).status,
    403
  );
  assert.equal(
    (
      await api(baseUrl, "/api/boards/00000000-0000-0000-0000-000000000000", {
        token: ownerToken,
      })
    ).status,
    404
  );
  assert.equal(
    (await api(baseUrl, "/api/boards/not-a-uuid", { token: ownerToken })).status,
    404
  );

  // 10. Share links: reject owner role, reject non-owner, create viewer & editor
  assert.equal(
    (
      await api(baseUrl, `/api/boards/${boardId}/share-links`, {
        method: "POST",
        token: ownerToken,
        body: { role: "owner" },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await api(baseUrl, `/api/boards/${boardId}/share-links`, {
        method: "POST",
        token: guestToken,
        body: { role: "viewer" },
      })
    ).status,
    403
  );

  const viewerLink = await api(baseUrl, `/api/boards/${boardId}/share-links`, {
    method: "POST",
    token: ownerToken,
    body: { role: "viewer" },
  });
  assert.equal(viewerLink.status, 201);
  assert.equal(viewerLink.body.role, "viewer");

  const editorLink = await api(baseUrl, `/api/boards/${boardId}/share-links`, {
    method: "POST",
    token: ownerToken,
    body: { role: "editor" },
  });
  assert.equal(editorLink.status, 201);

  // 11. Share join: invalid token -> 404, join viewer -> upgrade editor -> no downgrade
  assert.equal(
    (
      await api(baseUrl, "/api/share/nonexistent-token/join", {
        method: "POST",
        token: guestToken,
      })
    ).status,
    404
  );

  const joinViewer = await api(
    baseUrl,
    `/api/share/${viewerLink.body.token}/join`,
    { method: "POST", token: guestToken }
  );
  assert.equal(joinViewer.status, 200);
  assert.equal(joinViewer.body.role, "viewer");

  const upgradeEditor = await api(
    baseUrl,
    `/api/share/${editorLink.body.token}/join`,
    { method: "POST", token: guestToken }
  );
  assert.equal(upgradeEditor.status, 200);
  assert.equal(upgradeEditor.body.role, "editor");

  // Re-joining with lower viewer link MUST NOT downgrade editor
  const noDowngrade = await api(
    baseUrl,
    `/api/share/${viewerLink.body.token}/join`,
    { method: "POST", token: guestToken }
  );
  assert.equal(noDowngrade.status, 200);
  assert.equal(noDowngrade.body.role, "editor");

  // Expired link -> 410
  await prisma.shareLink.update({
    where: { id: viewerLink.body.id },
    data: { expiresAt: new Date(Date.now() - 60_000) },
  });
  const expiredJoin = await api(
    baseUrl,
    `/api/share/${viewerLink.body.token}/join`,
    { method: "POST", token: guestToken }
  );
  assert.equal(expiredJoin.status, 410);

  // 12. Member role update: non-owner -> 403, owner updates guest -> 200, last-owner demotion -> 400
  assert.equal(
    (
      await api(
        baseUrl,
        `/api/boards/${boardId}/members/${regGuest.body.user.id}`,
        { method: "PATCH", token: guestToken, body: { role: "commenter" } }
      )
    ).status,
    403
  );

  const patchGuest = await api(
    baseUrl,
    `/api/boards/${boardId}/members/${regGuest.body.user.id}`,
    { method: "PATCH", token: ownerToken, body: { role: "commenter" } }
  );
  assert.equal(patchGuest.status, 200);
  assert.equal(patchGuest.body.member.role, "commenter");

  const demoteLastOwner = await api(
    baseUrl,
    `/api/boards/${boardId}/members/${regOwner.body.user.id}`,
    { method: "PATCH", token: ownerToken, body: { role: "editor" } }
  );
  assert.equal(demoteLastOwner.status, 400);

  console.log("SMOKE_M1_3_OK");
} finally {
  server.close();
  // Clean up synthetic test records (workspaces cascade to boards/members/links)
  if (createdWorkspaceIds.length > 0) {
    await prisma.workspace.deleteMany({
      where: { id: { in: createdWorkspaceIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await prisma.$disconnect();
}
