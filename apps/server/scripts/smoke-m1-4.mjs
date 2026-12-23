import assert from "node:assert/strict";
import crypto from "node:crypto";
import * as Y from "yjs";
import {
  createBoardObjectInDoc,
  getObjectsMap,
  listBoardObjects,
  patchBoardObjectInDoc,
  yMapToBoardObject,
} from "@mirro/shared";
import "../dist/env.js";
import { signToken } from "../dist/auth.js";
import { prisma } from "../dist/db.js";
import {
  createHocuspocusServer,
  handleAuthenticate,
  handleStoreDocument,
  persistDocumentDiff,
} from "../dist/sync/hocuspocus.js";

// ---------------------------------------------------------------------------
// 1. Pure Yjs helper tests (no DB required)
// ---------------------------------------------------------------------------
function testYjsHelpers() {
  const docA = new Y.Doc();
  const docB = new Y.Doc();

  const id = createBoardObjectInDoc(
    docA,
    { type: "sticky", x: 10, y: 20, w: 150, h: 100, color: "#fff59d" },
    undefined,
    "user-1"
  );

  // Nested Y.Map check
  const objectsMap = getObjectsMap(docA);
  const yObj = objectsMap.get(id);
  assert(yObj instanceof Y.Map, "Expected object to be stored as nested Y.Map");

  const obj = yMapToBoardObject(yObj);
  assert.equal(obj.id, id);
  assert.equal(obj.type, "sticky");
  assert.equal(obj.text, "");
  assert.equal(obj.createdBy, "user-1");
  assert.ok(obj.updatedAt);

  // Sync A -> B
  Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
  assert.equal(listBoardObjects(docB).length, 1);

  // Concurrent field-level edits: A moves x, B edits text
  patchBoardObjectInDoc(docA, id, { x: 42 }, "user-a");
  patchBoardObjectInDoc(docB, id, { text: "Concurrent note" }, "user-b");

  // Merge updates in both directions
  const updateA = Y.encodeStateAsUpdate(docA);
  const updateB = Y.encodeStateAsUpdate(docB);
  Y.applyUpdate(docA, updateB);
  Y.applyUpdate(docB, updateA);

  const mergedA = listBoardObjects(docA)[0];
  const mergedB = listBoardObjects(docB)[0];
  assert.equal(mergedA.x, 42);
  assert.equal(mergedA.text, "Concurrent note");
  assert.equal(mergedB.x, 42);
  assert.equal(mergedB.text, "Concurrent note");

  // Cannot overwrite id or createdBy via patch
  const patched = patchBoardObjectInDoc(docA, id, {
    id: "00000000-0000-0000-0000-000000000000",
    createdBy: "evil",
    y: 99,
  });
  assert(patched !== null);
  assert.equal(patched.id, id);
  assert.equal(patched.createdBy, "user-1");
  assert.equal(patched.y, 99);
  assert.equal(patched.text, "Concurrent note");

  // Missing object returns null
  assert.equal(
    patchBoardObjectInDoc(docA, "00000000-0000-0000-0000-000000000000", { x: 1 }),
    null
  );

  docA.destroy();
  docB.destroy();
  console.log("YJS_HELPERS_OK");
}

// ---------------------------------------------------------------------------
// 2. Hocuspocus auth, persistence, dedupe & snapshot replay tests (Postgres)
// ---------------------------------------------------------------------------
async function testHocuspocusWithDb() {
  const runId = crypto.randomBytes(6).toString("hex");
  const createdUserIds = [];
  let workspaceId = null;

  const hp = createHocuspocusServer({
    port: 0,
    debounce: 100,
    maxDebounce: 300,
    quiet: true,
  });

  try {
    // Seed workspace, board, and 4 role users + 1 outsider
    const roles = ["owner", "editor", "commenter", "viewer"];
    const usersByRole = {};
    const tokensByRole = {};

    for (const role of roles) {
      const user = await prisma.user.create({
        data: {
          email: `hp-${role}-${runId}@example.com`,
          name: `HP ${role}`,
          passwordHash: "unused-in-smoke",
        },
      });
      createdUserIds.push(user.id);
      usersByRole[role] = user;
      tokensByRole[role] = signToken({ sub: user.id, email: user.email });
    }

    const outsider = await prisma.user.create({
      data: {
        email: `hp-outsider-${runId}@example.com`,
        name: "Outsider",
        passwordHash: "unused-in-smoke",
      },
    });
    createdUserIds.push(outsider.id);
    const outsiderToken = signToken({ sub: outsider.id, email: outsider.email });

    const workspace = await prisma.workspace.create({
      data: {
        name: `HP Smoke WS ${runId}`,
        ownerId: usersByRole.owner.id,
      },
    });
    workspaceId = workspace.id;

    const board = await prisma.board.create({
      data: {
        workspaceId: workspace.id,
        title: "HP Smoke Board",
        createdById: usersByRole.owner.id,
      },
    });

    await prisma.boardMember.createMany({
      data: roles.map((role) => ({
        boardId: board.id,
        userId: usersByRole[role].id,
        role,
      })),
    });

    // 2a. Verify onAuthenticate RBAC & readOnly flags
    await assert.rejects(
      () =>
        handleAuthenticate({
          token: "",
          documentName: board.id,
          connection: {
            readOnly: false,
            requiresAuthentication: true,
            isAuthenticated: false,
          },
        }),
      /Authentication token required/
    );

    await assert.rejects(
      () =>
        handleAuthenticate({
          token: "invalid.jwt.value",
          documentName: board.id,
          connection: {
            readOnly: false,
            requiresAuthentication: true,
            isAuthenticated: false,
          },
        }),
      /Invalid authentication token/
    );

    await assert.rejects(
      () =>
        handleAuthenticate({
          token: outsiderToken,
          documentName: board.id,
          connection: {
            readOnly: false,
            requiresAuthentication: true,
            isAuthenticated: false,
          },
        }),
      /Forbidden/
    );

    for (const [role, expectedReadOnly] of [
      ["owner", false],
      ["editor", false],
      ["commenter", true],
      ["viewer", true],
    ]) {
      const connection = {
        readOnly: false,
        requiresAuthentication: true,
        isAuthenticated: false,
      };
      const ctx = await handleAuthenticate({
        token: tokensByRole[role],
        documentName: board.id,
        connection,
      });
      assert.equal(ctx.role, role);
      assert.equal(ctx.user.id, usersByRole[role].id);
      assert.equal(connection.readOnly, expectedReadOnly);
    }

    // 2b. Verify openDirectConnection + persistence + zero duplicate updates
    await hp.listen();

    const dc = await hp.openDirectConnection(board.id, { role: "owner" });
    try {
      let createdId = "";
      await dc.transact((doc) => {
        createdId = createBoardObjectInDoc(
          doc,
          { type: "rect", x: 100, y: 200, w: 300, h: 120, text: "First box" },
          undefined,
          usersByRole.owner.id
        );
      });

      const docRef = dc.document;
      assert(docRef !== null);

      // DirectConnection.transact() triggers onStoreDocument immediately in Hocuspocus v2
      const countAfterFirst = await prisma.boardUpdate.count({
        where: { boardId: board.id },
      });
      assert.equal(countAfterFirst, 1);

      // Calling persist/store again with NO changes must NOT write a duplicate row
      const wroteDuplicate = await persistDocumentDiff(board.id, docRef);
      assert.equal(wroteDuplicate, false);
      await handleStoreDocument({ documentName: board.id, document: docRef });
      const countAfterNoop = await prisma.boardUpdate.count({
        where: { boardId: board.id },
      });
      assert.equal(countAfterNoop, 1);

      // Create a snapshot at the current state
      const firstUpdateRow = await prisma.boardUpdate.findFirst({
        where: { boardId: board.id },
        orderBy: { id: "desc" },
      });
      assert(firstUpdateRow !== null);

      const snapshot = await prisma.boardSnapshot.create({
        data: {
          boardId: board.id,
          label: "Checkpoint 1",
          state: Buffer.from(Y.encodeStateAsUpdate(docRef)),
          lastUpdateId: firstUpdateRow.id,
          createdById: usersByRole.owner.id,
        },
      });
      assert.ok(snapshot.id);

      // Apply a patch AFTER the snapshot
      await dc.transact((doc) => {
        patchBoardObjectInDoc(doc, createdId, { x: 555, text: "Updated box" });
      });
      const countAfterPatch = await prisma.boardUpdate.count({
        where: { boardId: board.id },
      });
      assert.equal(countAfterPatch, 2);

      // Delete test: pure deletion MUST be persisted even though state vector doesn't advance
      let tempId = "";
      await dc.transact((doc) => {
        tempId = createBoardObjectInDoc(doc, {
          type: "ellipse",
          x: 5,
          y: 5,
          w: 50,
          h: 50,
        });
      });
      const countBeforeDelete = await prisma.boardUpdate.count({
        where: { boardId: board.id },
      });
      assert.equal(countBeforeDelete, 3);

      await dc.transact((doc) => {
        getObjectsMap(doc).delete(tempId);
      });
      const countAfterDelete = await prisma.boardUpdate.count({
        where: { boardId: board.id },
      });
      assert.equal(countAfterDelete, 4);

      await dc.disconnect();

      // 2c. Cold reload into a fresh Hocuspocus instance from Snapshot + incremental updates
      for (const doc of Array.from(hp.documents.values())) {
        await hp.unloadDocument(doc);
      }
      await hp.destroy();

      const hp2 = createHocuspocusServer({ port: 0, quiet: true });
      try {
        const dc2 = await hp2.openDirectConnection(board.id, { role: "viewer" });
        try {
          assert(dc2.document !== null);
          const reloaded = listBoardObjects(dc2.document);
          assert.equal(reloaded.length, 1);
          assert.equal(reloaded[0].id, createdId);
          assert.equal(reloaded[0].x, 555);
          assert.equal(reloaded[0].text, "Updated box");
        } finally {
          await dc2.disconnect();
        }
      } finally {
        for (const doc of Array.from(hp2.documents.values())) {
          await hp2.unloadDocument(doc);
        }
        await hp2.destroy();
      }
    } finally {
      await dc.disconnect().catch(() => undefined);
    }

    // 2d. Non-UUID document name does not hit Postgres or throw
    const wroteNonUuid = await persistDocumentDiff("non-uuid-doc", new Y.Doc());
    assert.equal(wroteNonUuid, false);

    console.log("HOCUSPOCUS_SYNC_OK");
  } finally {
    for (const doc of Array.from(hp.documents.values())) {
      await hp.unloadDocument(doc).catch(() => undefined);
    }
    await hp.destroy().catch(() => undefined);
    if (workspaceId) {
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  }
}

testYjsHelpers();
await testHocuspocusWithDb();
