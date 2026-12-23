import crypto from "node:crypto";
import { Router } from "express";
import { signToken } from "../auth.js";
import { prisma } from "../db.js";
import { asyncHandler } from "../lib/http.js";

export const evalRouter = Router();

// Per SPEC.md: return 404 on /api/eval/* unless ENABLE_EVAL_HOOKS === "true"
evalRouter.use((_req, res, next) => {
  if (process.env.ENABLE_EVAL_HOOKS !== "true") {
    res.status(404).json({ error: "Not found" });
    return;
  }
  next();
});

evalRouter.post(
  "/session",
  asyncHandler(async (_req, res) => {
    const sessionTag = crypto.randomUUID();

    const created = await prisma.$transaction(async (tx) => {
      const roles = ["owner", "editor", "commenter", "viewer"] as const;
      const users: Record<
        (typeof roles)[number],
        { id: string; email: string }
      > = {} as Record<
        (typeof roles)[number],
        { id: string; email: string }
      >;

      for (const role of roles) {
        const user = await tx.user.create({
          data: {
            email: `eval-${role}-${sessionTag}@mirro.local`,
            name: `Eval ${role}`,
            passwordHash: `eval-disabled:${crypto.randomBytes(16).toString("hex")}`,
          },
          select: { id: true, email: true },
        });
        users[role] = user;
      }

      const workspace = await tx.workspace.create({
        data: {
          name: `Eval Workspace ${sessionTag.slice(0, 8)}`,
          ownerId: users.owner.id,
        },
        select: { id: true },
      });

      await tx.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          userId: users.owner.id,
          role: "owner",
        },
      });

      const board = await tx.board.create({
        data: {
          workspaceId: workspace.id,
          title: `Eval Board ${sessionTag.slice(0, 8)}`,
          createdById: users.owner.id,
        },
        select: { id: true },
      });

      await tx.boardMember.createMany({
        data: roles.map((role) => ({
          boardId: board.id,
          userId: users[role].id,
          role,
        })),
      });

      return { board, users };
    });

    res.status(201).json({
      board_id: created.board.id,
      owner_token: signToken({
        sub: created.users.owner.id,
        email: created.users.owner.email,
      }),
      editor_token: signToken({
        sub: created.users.editor.id,
        email: created.users.editor.email,
      }),
      commenter_token: signToken({
        sub: created.users.commenter.id,
        email: created.users.commenter.email,
      }),
      viewer_token: signToken({
        sub: created.users.viewer.id,
        email: created.users.viewer.email,
      }),
    });
  })
);
