import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler, parseBody, uuidSchema } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";

const CreateWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const CreateBoardSchema = z.object({
  title: z.string().trim().min(1).max(200),
});

export const workspacesRouter = Router();

workspacesRouter.use(requireAuth);

workspacesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const memberships = await prisma.workspaceMember.findMany({
      where: { userId: req.user.id },
      select: {
        role: true,
        workspace: {
          select: {
            id: true,
            name: true,
            ownerId: true,
            createdAt: true,
            _count: { select: { boards: true } },
          },
        },
      },
      orderBy: { workspace: { createdAt: "asc" } },
    });

    const workspaces = memberships.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      ownerId: m.workspace.ownerId,
      createdAt: m.workspace.createdAt,
      role: m.role,
      boardCount: m.workspace._count.boards,
    }));

    res.status(200).json({ workspaces });
  })
);

workspacesRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const data = parseBody(CreateWorkspaceSchema, req.body, res);
    if (!data) return;

    const userId = req.user.id;

    const workspace = await prisma.$transaction(async (tx) => {
      const ws = await tx.workspace.create({
        data: {
          name: data.name,
          ownerId: userId,
        },
        select: {
          id: true,
          name: true,
          ownerId: true,
          createdAt: true,
        },
      });

      await tx.workspaceMember.create({
        data: {
          workspaceId: ws.id,
          userId,
          role: "owner",
        },
      });

      return ws;
    });

    res.status(201).json({ workspace: { ...workspace, role: "owner" } });
  })
);

workspacesRouter.get(
  "/:workspaceId/boards",
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const workspaceId = req.params.workspaceId;
    if (!workspaceId || !uuidSchema.safeParse(workspaceId).success) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }

    const membership = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId, userId: req.user.id },
      },
      select: { role: true },
    });

    if (!membership) {
      const workspace = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true },
      });
      if (!workspace) {
        res.status(404).json({ error: "Workspace not found" });
        return;
      }
      res.status(403).json({ error: "Forbidden: not a workspace member" });
      return;
    }

    const rows = await prisma.board.findMany({
      where: { workspaceId },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        createdById: true,
        createdAt: true,
        updatedAt: true,
        members: {
          where: { userId: req.user.id },
          select: { role: true },
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    const boards = rows.map(({ members, ...board }) => ({
      ...board,
      role: members[0]?.role ?? null,
    }));

    res.status(200).json({ boards });
  })
);

workspacesRouter.post(
  "/:workspaceId/boards",
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const workspaceId = req.params.workspaceId;
    if (!workspaceId || !uuidSchema.safeParse(workspaceId).success) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }

    const data = parseBody(CreateBoardSchema, req.body, res);
    if (!data) return;

    const userId = req.user.id;

    const membership = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId, userId },
      },
      select: { role: true },
    });

    if (!membership) {
      const workspace = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true },
      });
      if (!workspace) {
        res.status(404).json({ error: "Workspace not found" });
        return;
      }
      res.status(403).json({ error: "Forbidden: not a workspace member" });
      return;
    }

    if (membership.role !== "owner" && membership.role !== "editor") {
      res.status(403).json({ error: "Forbidden: insufficient workspace role" });
      return;
    }

    const board = await prisma.$transaction(async (tx) => {
      const created = await tx.board.create({
        data: {
          workspaceId,
          title: data.title,
          createdById: userId,
        },
        select: {
          id: true,
          workspaceId: true,
          title: true,
          createdById: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await tx.boardMember.create({
        data: {
          boardId: created.id,
          userId,
          role: "owner",
        },
      });

      return created;
    });

    res.status(201).json({ board, role: "owner" });
  })
);
