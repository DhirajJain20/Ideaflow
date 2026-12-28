import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { RoleSchema } from "@mirro/shared";
import { ROLE_RANK } from "../auth.js";
import { prisma } from "../db.js";
import { asyncHandler, parseBody, uuidSchema } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";
import { requireBoardRole } from "../middleware/rbac.js";

const ShareLinkRoleSchema = z.enum(["editor", "commenter", "viewer"]);

const CreateShareLinkSchema = z.object({
  role: ShareLinkRoleSchema,
  expiresAt: z
    .string()
    .datetime()
    .optional()
    .refine(
      (value) => value === undefined || new Date(value).getTime() > Date.now(),
      { message: "expiresAt must be in the future" }
    ),
});

const UpdateMemberRoleSchema = z.object({
  role: RoleSchema,
});

export const boardsRouter = Router();
export const shareRouter = Router();

boardsRouter.use(requireAuth);
shareRouter.use(requireAuth);

boardsRouter.get(
  "/:boardId",
  requireBoardRole(["owner", "editor", "commenter", "viewer"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const board = await prisma.board.findUnique({
      where: { id: boardId },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        createdById: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!board) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    res.status(200).json({ board, role: req.boardRole });
  })
);

boardsRouter.get(
  "/:boardId/members",
  requireBoardRole(["owner", "editor", "commenter", "viewer"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const rows = await prisma.boardMember.findMany({
      where: { boardId },
      select: {
        userId: true,
        role: true,
        user: {
          select: {
            name: true,
            email: true,
          },
        },
      },
      orderBy: [{ role: "asc" }, { user: { name: "asc" } }],
    });

    const members = rows.map((row) => ({
      userId: row.userId,
      name: row.user.name,
      email: row.user.email,
      role: row.role,
    }));

    res.status(200).json({ members });
  })
);

boardsRouter.post(
  "/:boardId/share-links",
  requireBoardRole(["owner"]),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const boardId = req.params.boardId;
    if (!boardId) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const data = parseBody(CreateShareLinkSchema, req.body, res);
    if (!data) return;

    const token = crypto.randomBytes(24).toString("base64url");

    const shareLink = await prisma.shareLink.create({
      data: {
        boardId,
        token,
        role: data.role,
        expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
        createdById: req.user.id,
      },
      select: {
        id: true,
        boardId: true,
        token: true,
        role: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    res.status(201).json(shareLink);
  })
);

boardsRouter.patch(
  "/:boardId/members/:userId",
  requireBoardRole(["owner"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    const targetUserId = req.params.userId;

    if (!boardId || !targetUserId || !uuidSchema.safeParse(targetUserId).success) {
      res.status(404).json({ error: "Board member not found" });
      return;
    }

    const data = parseBody(UpdateMemberRoleSchema, req.body, res);
    if (!data) return;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.boardMember.findUnique({
        where: {
          boardId_userId: { boardId, userId: targetUserId },
        },
        select: { id: true, role: true },
      });

      if (!existing) {
        return { kind: "not_found" as const };
      }

      if (existing.role === "owner" && data.role !== "owner") {
        const ownerCount = await tx.boardMember.count({
          where: { boardId, role: "owner" },
        });
        if (ownerCount <= 1) {
          return { kind: "last_owner" as const };
        }
      }

      const member = await tx.boardMember.update({
        where: { id: existing.id },
        data: { role: data.role },
        select: {
          id: true,
          boardId: true,
          userId: true,
          role: true,
        },
      });

      return { kind: "updated" as const, member };
    });

    if (result.kind === "not_found") {
      res.status(404).json({ error: "Board member not found" });
      return;
    }
    if (result.kind === "last_owner") {
      res
        .status(400)
        .json({ error: "Cannot demote the last owner of a board" });
      return;
    }

    res.status(200).json({ member: result.member });
  })
);

shareRouter.post(
  "/:token/join",
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const token = req.params.token;
    if (!token) {
      res.status(404).json({ error: "Share link not found" });
      return;
    }

    const shareLink = await prisma.shareLink.findUnique({
      where: { token },
      select: {
        boardId: true,
        role: true,
        expiresAt: true,
      },
    });

    if (!shareLink) {
      res.status(404).json({ error: "Share link not found" });
      return;
    }

    if (shareLink.expiresAt && shareLink.expiresAt.getTime() <= Date.now()) {
      res.status(410).json({ error: "Share link has expired" });
      return;
    }

    const userId = req.user.id;

    const member = await prisma.$transaction(async (tx) => {
      const existing = await tx.boardMember.findUnique({
        where: {
          boardId_userId: { boardId: shareLink.boardId, userId },
        },
        select: { role: true },
      });

      const preserveExisting =
        existing !== null && ROLE_RANK[existing.role] >= ROLE_RANK[shareLink.role];

      return tx.boardMember.upsert({
        where: {
          boardId_userId: { boardId: shareLink.boardId, userId },
        },
        create: {
          boardId: shareLink.boardId,
          userId,
          role: shareLink.role,
        },
        update: preserveExisting ? {} : { role: shareLink.role },
        select: {
          boardId: true,
          role: true,
        },
      });
    });

    res.status(200).json({
      boardId: member.boardId,
      role: member.role,
    });
  })
);
