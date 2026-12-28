import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, uuidSchema } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

notificationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const userId = req.user.id;

    const [rows, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          boardId: true,
          commentId: true,
          message: true,
          read: true,
          createdAt: true,
          comment: {
            select: {
              objectId: true,
            },
          },
        },
      }),
      prisma.notification.count({
        where: { userId, read: false },
      }),
    ]);

    const notifications = rows.map((row) => ({
      id: row.id,
      boardId: row.boardId,
      commentId: row.commentId,
      objectId: row.comment?.objectId ?? null,
      message: row.message,
      read: row.read,
      createdAt: row.createdAt.toISOString(),
    }));

    res.status(200).json({ notifications, unreadCount });
  })
);

notificationsRouter.patch(
  "/:id/read",
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const id = req.params.id;
    if (!id || !uuidSchema.safeParse(id).success) {
      res.status(404).json({ error: "Notification not found" });
      return;
    }

    const existing = await prisma.notification.findFirst({
      where: { id, userId: req.user.id },
      select: { id: true },
    });

    if (!existing) {
      res.status(404).json({ error: "Notification not found" });
      return;
    }

    const updated = await prisma.notification.update({
      where: { id: existing.id },
      data: { read: true },
      select: {
        id: true,
        boardId: true,
        commentId: true,
        message: true,
        read: true,
        createdAt: true,
        comment: { select: { objectId: true } },
      },
    });

    res.status(200).json({
      notification: {
        id: updated.id,
        boardId: updated.boardId,
        commentId: updated.commentId,
        objectId: updated.comment?.objectId ?? null,
        message: updated.message,
        read: updated.read,
        createdAt: updated.createdAt.toISOString(),
      },
    });
  })
);

notificationsRouter.post(
  "/read-all",
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const result = await prisma.notification.updateMany({
      where: { userId: req.user.id, read: false },
      data: { read: true },
    });

    res.status(200).json({ updatedCount: result.count });
  })
);
