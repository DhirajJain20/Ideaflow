import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { hashPassword, signToken, verifyPassword } from "../auth.js";
import { prisma } from "../db.js";
import { asyncHandler, parseBody } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";

const EmailSchema = z
  .string()
  .trim()
  .email()
  .transform((value) => value.toLowerCase());

const RegisterSchema = z.object({
  email: EmailSchema,
  name: z.string().trim().min(1).max(120),
  password: z.string().min(8).max(128),
});

const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(128),
});

const USER_PUBLIC_SELECT = {
  id: true,
  email: true,
  name: true,
  createdAt: true,
} as const;

export const authRouter = Router();

authRouter.post(
  "/register",
  asyncHandler(async (req, res) => {
    const data = parseBody(RegisterSchema, req.body, res);
    if (!data) return;

    const existing = await prisma.user.findUnique({
      where: { email: data.email },
      select: { id: true },
    });
    if (existing) {
      res.status(409).json({ error: "Email already registered" });
      return;
    }

    const passwordHash = await hashPassword(data.password);

    try {
      const result = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: data.email,
            name: data.name,
            passwordHash,
          },
          select: USER_PUBLIC_SELECT,
        });

        const workspace = await tx.workspace.create({
          data: {
            name: `${user.name}'s Workspace`,
            ownerId: user.id,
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
            workspaceId: workspace.id,
            userId: user.id,
            role: "owner",
          },
        });

        return { user, workspace };
      });

      const token = signToken({ sub: result.user.id, email: result.user.email });

      res.status(201).json({
        token,
        user: result.user,
        workspace: result.workspace,
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        res.status(409).json({ error: "Email already registered" });
        return;
      }
      throw err;
    }
  })
);

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const data = parseBody(LoginSchema, req.body, res);
    if (!data) return;

    const user = await prisma.user.findUnique({
      where: { email: data.email },
      select: {
        ...USER_PUBLIC_SELECT,
        passwordHash: true,
      },
    });

    if (!user || !(await verifyPassword(data.password, user.passwordHash))) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const token = signToken({ sub: user.id, email: user.email });
    const { passwordHash: _passwordHash, ...publicUser } = user;

    res.status(200).json({
      token,
      user: publicUser,
    });
  })
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: USER_PUBLIC_SELECT,
    });

    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    res.status(200).json({ user });
  })
);
