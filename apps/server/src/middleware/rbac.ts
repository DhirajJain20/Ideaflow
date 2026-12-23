import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Role } from "@mirro/shared";
import { prisma } from "../db.js";
import { asyncHandler, uuidSchema } from "../lib/http.js";

/**
 * Reusable helper returning a user's role on a board, or null if either ID
 * is not a valid UUID or the user is not a member of the board.
 * Designed to be reused directly by Hocuspocus in Milestone 1.4.
 */
export async function getUserBoardRole(
  userId: string,
  boardId: string
): Promise<Role | null> {
  if (
    !uuidSchema.safeParse(userId).success ||
    !uuidSchema.safeParse(boardId).success
  ) {
    return null;
  }

  const membership = await prisma.boardMember.findUnique({
    where: {
      boardId_userId: {
        boardId,
        userId,
      },
    },
    select: { role: true },
  });

  return membership?.role ?? null;
}

export function requireBoardRole(allowedRoles: readonly Role[]): RequestHandler {
  return asyncHandler(
    async (req: Request, res: Response, next: NextFunction) => {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const boardId = req.params.boardId ?? req.params.board_id;
      if (!boardId || !uuidSchema.safeParse(boardId).success) {
        res.status(404).json({ error: "Board not found" });
        return;
      }

      const role = await getUserBoardRole(req.user.id, boardId);

      if (role === null) {
        const board = await prisma.board.findUnique({
          where: { id: boardId },
          select: { id: true },
        });
        if (!board) {
          res.status(404).json({ error: "Board not found" });
          return;
        }
        res.status(403).json({ error: "Forbidden: not a board member" });
        return;
      }

      if (!allowedRoles.includes(role)) {
        res.status(403).json({ error: "Forbidden: insufficient board role" });
        return;
      }

      req.boardRole = role;
      next();
    }
  );
}
