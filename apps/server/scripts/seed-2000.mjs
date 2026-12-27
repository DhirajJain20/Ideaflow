import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import * as Y from "yjs";
import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from "@hocuspocus/provider";
import WebSocket from "ws";
import { createBoardObjectInDoc, listBoardObjects } from "@mirro/shared";
import "../dist/env.js";
import { signToken } from "../dist/auth.js";
import { prisma } from "../dist/db.js";

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const CLIENT_URL = process.env.CLIENT_URL ?? "http://localhost:5173";
const WS_URL = process.env.WS_BENCH_URL ?? "ws://127.0.0.1:4001";
const TARGET_MS = 2000;
const TOTAL_EXPECTED = 2000;

const ZONES_COLS = 5;
const ZONES_ROWS = 4;
const ZONE_WIDTH = 1960;
const ZONE_HEIGHT = 1180;
const ZONE_GAP_X = 220;
const ZONE_GAP_Y = 240;

const STICKY_COLORS = [
  "#FEF08A",
  "#BBF7D0",
  "#BFDBFE",
  "#FBCFE8",
  "#FED7AA",
  "#E9D5FF",
];

function parseBoardArg() {
  const arg = process.argv.find((a) => a.startsWith("--board="));
  return arg ? arg.slice("--board=".length).trim() : null;
}

async function resolveSession() {
  const boardArg = parseBoardArg();
  if (!boardArg) {
    const res = await fetch(`${API_URL}/api/eval/session`, { method: "POST" });
    assert.equal(res.status, 201, `POST /api/eval/session failed: ${res.status}`);
    return res.json();
  }

  const board = await prisma.board.findUnique({
    where: { id: boardArg },
    select: {
      id: true,
      members: {
        select: {
          role: true,
          user: { select: { id: true, email: true } },
        },
      },
    },
  });
  assert.ok(board, `Board ${boardArg} not found`);

  const owner = board.members.find((m) => m.role === "owner")?.user;
  const viewer = board.members.find((m) => m.role === "viewer")?.user ?? owner;
  assert.ok(owner, `Board ${boardArg} has no owner member`);

  return {
    board_id: board.id,
    owner_token: signToken({ sub: owner.id, email: owner.email }),
    viewer_token: signToken({ sub: viewer.id, email: viewer.email }),
  };
}

function build2000ObjectsDoc(ownerId) {
  const doc = new Y.Doc();

  doc.transact(() => {
    let created = 0;

    for (let z = 0; z < ZONES_COLS * ZONES_ROWS; z++) {
      const zCol = z % ZONES_COLS;
      const zRow = Math.floor(z / ZONES_COLS);
      const originX = 120 + zCol * (ZONE_WIDTH + ZONE_GAP_X);
      const originY = 120 + zRow * (ZONE_HEIGHT + ZONE_GAP_Y);

      // 1 frame per zone
      createBoardObjectInDoc(
        doc,
        {
          type: "frame",
          x: originX,
          y: originY,
          w: ZONE_WIDTH,
          h: ZONE_HEIGHT,
          text: `Zone ${z + 1} · Objects ${created + 1}–${created + 100}`,
        },
        undefined,
        ownerId
      );
      created++;

      // 45 stickies (9 cols x 5 rows)
      const stickyIds = [];
      for (let i = 0; i < 45; i++) {
        const col = i % 9;
        const row = Math.floor(i / 9);
        const id = createBoardObjectInDoc(
          doc,
          {
            type: "sticky",
            x: originX + 40 + col * 210,
            y: originY + 50 + row * 145,
            w: 185,
            h: 120,
            text: `Z${z + 1} Sticky ${i + 1}`,
            color: STICKY_COLORS[(z + i) % STICKY_COLORS.length],
          },
          undefined,
          ownerId
        );
        stickyIds.push(id);
        created++;
      }

      // 20 rects (10 cols x 2 rows)
      const rectIds = [];
      for (let i = 0; i < 20; i++) {
        const col = i % 10;
        const row = Math.floor(i / 10);
        const id = createBoardObjectInDoc(
          doc,
          {
            type: "rect",
            x: originX + 40 + col * 188,
            y: originY + 790 + row * 92,
            w: 165,
            h: 72,
            text: `Z${z + 1} R${i + 1}`,
            color: "#ffffff",
          },
          undefined,
          ownerId
        );
        rectIds.push(id);
        created++;
      }

      // 10 ellipses
      const ellipseIds = [];
      for (let i = 0; i < 10; i++) {
        const id = createBoardObjectInDoc(
          doc,
          {
            type: "ellipse",
            x: originX + 40 + i * 188,
            y: originY + 990,
            w: 130,
            h: 76,
            text: `E${i + 1}`,
            color: "#e0f2fe",
          },
          undefined,
          ownerId
        );
        ellipseIds.push(id);
        created++;
      }

      // 10 text labels
      for (let i = 0; i < 10; i++) {
        createBoardObjectInDoc(
          doc,
          {
            type: "text",
            x: originX + 40 + i * 188,
            y: originY + 1095,
            w: 160,
            h: 34,
            text: `Label ${z + 1}.${i + 1}`,
            color: "#334155",
          },
          undefined,
          ownerId
        );
        created++;
      }

      // 14 connectors (10 linked + 4 standalone including negative w/h)
      for (let i = 0; i < 10; i++) {
        createBoardObjectInDoc(
          doc,
          {
            type: "connector",
            x: originX + 100,
            y: originY + 100,
            w: 120,
            h: 40,
            text: "",
            color: "#475569",
            fromId: rectIds[i],
            toId: ellipseIds[i],
          },
          undefined,
          ownerId
        );
        created++;
      }

      for (let i = 0; i < 4; i++) {
        const reverse = i % 2 === 1;
        createBoardObjectInDoc(
          doc,
          {
            type: "connector",
            x: originX + 200 + i * 420 + (reverse ? 160 : 0),
            y: originY + 180 + (reverse ? 80 : 0),
            w: reverse ? -160 : 160,
            h: reverse ? -80 : 80,
            text: "",
            color: "#6366f1",
            ...(i === 0 ? { fromId: stickyIds[0], toId: stickyIds[1] } : {}),
          },
          undefined,
          ownerId
        );
        created++;
      }
    }

    assert.equal(created, TOTAL_EXPECTED, `Expected ${TOTAL_EXPECTED} objects, built ${created}`);
  });

  return doc;
}

async function benchmarkWsSync(boardId, token) {
  const doc = new Y.Doc();
  const ws = new HocuspocusProviderWebsocket({
    url: WS_URL,
    WebSocketPolyfill: WebSocket,
  });

  const startedAt = performance.now();

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS sync timeout (10s)")), 10_000);
      new HocuspocusProvider({
        websocketProvider: ws,
        name: boardId,
        document: doc,
        token,
        broadcast: false,
        onSynced: ({ state }) => {
          if (state) {
            clearTimeout(timer);
            resolve();
          }
        },
        onAuthenticationFailed: ({ reason }) => {
          clearTimeout(timer);
          reject(new Error(`WS auth failed: ${reason}`));
        },
      });
    });

    const elapsedMs = performance.now() - startedAt;
    const objects = listBoardObjects(doc);
    assert.equal(objects.length, TOTAL_EXPECTED, `WS sync expected ${TOTAL_EXPECTED}, got ${objects.length}`);
    return { elapsedMs, count: objects.length };
  } finally {
    ws.destroy();
    doc.destroy();
  }
}

try {
  const { board_id, owner_token, viewer_token } = await resolveSession();
  const ownerMembership = await prisma.boardMember.findFirst({
    where: { boardId: board_id, role: "owner" },
    select: { userId: true },
  });

  const doc = build2000ObjectsDoc(ownerMembership?.userId);
  const encodedState = Y.encodeStateAsUpdate(doc);
  doc.destroy();

  // Write directly as a compacted BoardSnapshot so the very first load hits the snapshot
  await prisma.$transaction(async (tx) => {
    await tx.boardUpdate.deleteMany({ where: { boardId: board_id } });
    await tx.boardSnapshot.create({
      data: {
        boardId: board_id,
        label: "Seeded 2000 objects",
        state: Buffer.from(encodedState),
        lastUpdateId: 0n,
        createdById: ownerMembership?.userId ?? null,
      },
    });
  });

  console.log(
    `SEEDED_OK (board_id=${board_id}, objects=${TOTAL_EXPECTED}, snapshotBytes=${encodedState.byteLength})`
  );

  // 1. Cold REST GET /api/boards/:board_id/objects benchmark (fresh uncached board)
  const restStart = performance.now();
  const restRes = await fetch(`${API_URL}/api/boards/${board_id}/objects`, {
    headers: { Authorization: `Bearer ${owner_token}` },
  });
  assert.equal(restRes.status, 200, `GET objects failed: ${restRes.status}`);
  const restBody = await restRes.json();
  const restElapsedMs = performance.now() - restStart;
  assert.equal(
    restBody.objects.length,
    TOTAL_EXPECTED,
    `REST expected ${TOTAL_EXPECTED}, got ${restBody.objects.length}`
  );
  const restPass = restElapsedMs <= TARGET_MS;
  console.log(
    `[${restPass ? "PASS" : "FAIL"}] Cold REST GET /objects: ${restElapsedMs.toFixed(1)} ms (count=${restBody.objects.length}, target<=${TARGET_MS} ms)`
  );

  // Brief pause so Hocuspocus unloads the direct-connection doc cleanly before cold WS sync
  await new Promise((resolve) => setTimeout(resolve, 300));

  // 2. Cold WebSocket initial sync benchmark
  const wsBench = await benchmarkWsSync(board_id, viewer_token);
  const wsPass = wsBench.elapsedMs <= TARGET_MS;
  console.log(
    `[${wsPass ? "PASS" : "FAIL"}] Cold WS sync: ${wsBench.elapsedMs.toFixed(1)} ms (count=${wsBench.count}, target<=${TARGET_MS} ms)`
  );

  console.log(`\nOwner URL: ${CLIENT_URL}/board/${board_id}?token=${owner_token}`);
  console.log(`Viewer URL: ${CLIENT_URL}/board/${board_id}?token=${viewer_token}`);
  console.log(`Objects API: ${API_URL}/api/boards/${board_id}/objects`);

  if (!wsPass || !restPass) {
    process.exitCode = 1;
  }
} finally {
  await prisma.$disconnect();
}
