import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler, parseBody, uuidSchema } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";
import { requireBoardRole } from "../middleware/rbac.js";

const CreateCommentSchema = z.object({
  objectId: z.string().trim().min(1).max(120).nullable().optional(),
  parentId: z.string().uuid().nullable().optional(),
  body: z.string().trim().min(1).max(2000),
});

const UpdateCommentSchema = z.object({
  resolved: z.boolean(),
});

const AUTHOR_SELECT = {
  id: true,
  name: true,
  email: true,
} as const;

interface MemberCandidate {
  userId: string;
  name: string;
  email: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseMentionedUserIds(
  body: string,
  members: readonly MemberCandidate[],
  senderId: string
): string[] {
  const lowerBody = body.toLowerCase();
  const matched = new Set<string>();

  // Match longest names/emails first so "@Eval owner" matches before "@Eval".
  const candidates = [...members].sort(
    (a, b) => b.name.length - a.name.length
  );

  for (const member of candidates) {
    if (member.userId === senderId) continue;

    const emailToken = `@${member.email.toLowerCase()}`;
    if (lowerBody.includes(emailToken)) {
      matched.add(member.userId);
      continue;
    }

    const trimmedName = member.name.trim();
    if (!trimmedName) continue;

    const namePattern = new RegExp(
      `@${escapeRegExp(trimmedName)}(?=$|[\\s.,!?;:()\\[\\]{}"'])`,
      "i"
    );
    if (namePattern.test(body)) {
      matched.add(member.userId);
    }
  }

  return Array.from(matched);
}

function makeSnippet(body: string, maxLen = 90): string {
  const compact = body.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}

export const commentsRouter = Router();

commentsRouter.use(requireAuth);

commentsRouter.get(
  "/:boardId/comments",
  requireBoardRole(["owner", "editor", "commenter", "viewer"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.boardId;
    if (!boardId) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const objectIdQuery =
      typeof req.query.objectId === "string" && req.query.objectId.trim() !== ""
        ? req.query.objectId.trim()
        : undefined;

    const rows = await prisma.comment.findMany({
      where: {
        boardId,
        parentId: null,
        ...(objectIdQuery !== undefined ? { objectId: objectIdQuery } : {}),
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        boardId: true,
        objectId: true,
        parentId: true,
        body: true,
        resolved: true,
        createdAt: true,
        author: { select: AUTHOR_SELECT },
        replies: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            boardId: true,
            objectId: true,
            parentId: true,
            body: true,
            resolved: true,
            createdAt: true,
            author: { select: AUTHOR_SELECT },
          },
        },
      },
    });

    res.status(200).json({ comments: rows });
  })
);

commentsRouter.post(
  "/:boardId/comments",
  requireBoardRole(["owner", "editor", "commenter"]),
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

    const data = parseBody(CreateCommentSchema, req.body, res);
    if (!data) return;

    const senderId = req.user.id;

    let parent: { id: string; authorId: string; objectId: string | null } | null =
      null;
    if (data.parentId) {
      parent = await prisma.comment.findFirst({
        where: { id: data.parentId, boardId },
        select: { id: true, authorId: true, objectId: true },
      });
      if (!parent) {
        res.status(404).json({ error: "Parent comment not found on this board" });
        return;
      }
    }

    const memberRows = await prisma.boardMember.findMany({
      where: { boardId },
      select: {
        userId: true,
        user: { select: { name: true, email: true } },
      },
    });

    const senderMember = memberRows.find((m) => m.userId === senderId);
    const senderName = senderMember?.user.name ?? req.user.email;

    const mentionedUserIds = parseMentionedUserIds(
      data.body,
      memberRows.map((m) => ({
        userId: m.userId,
        name: m.user.name,
        email: m.user.email,
      })),
      senderId
    );

    const mentionSet = new Set(mentionedUserIds);
    const notifyTargets = new Map<string, string>();
    const snippet = makeSnippet(data.body);

    for (const userId of mentionedUserIds) {
      notifyTargets.set(
        userId,
        `${senderName} mentioned you: "${snippet}"`
      );
    }

    if (parent && parent.authorId !== senderId && !mentionSet.has(parent.authorId)) {
      notifyTargets.set(
        parent.authorId,
        `${senderName} replied to your comment: "${snippet}"`
      );
    }

    const resolvedObjectId =
      data.objectId !== undefined ? data.objectId : (parent?.objectId ?? null);

    const comment = await prisma.$transaction(async (tx) => {
      const created = await tx.comment.create({
        data: {
          boardId,
          objectId: resolvedObjectId,
          authorId: senderId,
          parentId: data.parentId ?? null,
          body: data.body,
        },
        select: {
          id: true,
          boardId: true,
          objectId: true,
          parentId: true,
          body: true,
          resolved: true,
          createdAt: true,
          author: { select: AUTHOR_SELECT },
        },
      });

      if (notifyTargets.size > 0) {
        await tx.notification.createMany({
          data: Array.from(notifyTargets.entries()).map(([userId, message]) => ({
            userId,
            boardId,
            commentId: created.id,
            message,
          })),
        });
      }

      return created;
    });

    res.status(201).json({ comment, mentionedUserIds });
  })
);

commentsRouter.patch(
  "/:boardId/comments/:commentId",
  requireBoardRole(["owner", "editor", "commenter"]),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const boardId = req.params.boardId;
    const commentId = req.params.commentId;

    if (!boardId || !commentId || !uuidSchema.safeParse(commentId).success) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }

    const data = parseBody(UpdateCommentSchema, req.body, res);
    if (!data) return;

    const existing = await prisma.comment.findFirst({
      where: { id: commentId, boardId },
      select: { id: true, authorId: true },
    });

    if (!existing) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }

    if (req.boardRole === "commenter" && existing.authorId !== req.user.id) {
      res.status(403).json({
        error: "Forbidden: commenters can only resolve their own comments",
      });
      return;
    }

    const comment = await prisma.comment.update({
      where: { id: existing.id },
      data: { resolved: data.resolved },
      select: {
        id: true,
        boardId: true,
        objectId: true,
        parentId: true,
        body: true,
        resolved: true,
        createdAt: true,
        author: { select: AUTHOR_SELECT },
      },
    });

    res.status(200).json({ comment });
  })
);
