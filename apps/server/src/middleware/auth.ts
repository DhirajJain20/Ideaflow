import type { NextFunction, Request, Response } from "express";
import { verifyToken } from "../auth.js";
import { prisma } from "../db.js";
import { asyncHandler } from "../lib/http.js";

const BEARER_REGEX = /^Bearer\s+(\S+)$/i;

export const requireAuth = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const match = BEARER_REGEX.exec(authHeader);
    const token = match?.[1];
    if (!token) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true },
    });

    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    req.user = user;
    next();
  }
);
