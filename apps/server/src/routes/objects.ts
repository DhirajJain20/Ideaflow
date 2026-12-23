import { Router } from "express";
import {
  CreateObjectSchema,
  UpdateObjectSchema,
  createBoardObjectInDoc,
  listBoardObjects,
  patchBoardObjectInDoc,
  type BoardObject,
} from "@mirro/shared";
import { asyncHandler, parseBody } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";
import { requireBoardRole } from "../middleware/rbac.js";
import { withBoardConnection } from "../sync/hocuspocus.js";

export const objectsRouter = Router();

objectsRouter.use(requireAuth);

objectsRouter.get(
  "/:board_id/objects",
  requireBoardRole(["owner", "editor", "commenter", "viewer"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.board_id;
    if (!boardId) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const objects = await withBoardConnection(
      boardId,
      { user: req.user, role: req.boardRole },
      async (connection) => {
        if (!connection.document) {
          throw new Error(`Document unavailable for board ${boardId}`);
        }
        return listBoardObjects(connection.document);
      }
    );

    res.status(200).json({ objects });
  })
);

objectsRouter.post(
  "/:board_id/objects",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.board_id;
    if (!boardId) {
      res.status(404).json({ error: "Board not found" });
      return;
    }

    const data = parseBody(CreateObjectSchema, req.body, res);
    if (!data) return;

    let createdId = "";

    await withBoardConnection(
      boardId,
      { user: req.user, role: req.boardRole },
      async (connection) => {
        await connection.transact((doc) => {
          createdId = createBoardObjectInDoc(doc, data, undefined, req.user?.id);
        });
      }
    );

    res.status(201).json({ id: createdId });
  })
);

objectsRouter.patch(
  "/:board_id/objects/:id",
  requireBoardRole(["owner", "editor"]),
  asyncHandler(async (req, res) => {
    const boardId = req.params.board_id;
    const objectId = req.params.id;
    if (!boardId || !objectId) {
      res.status(404).json({ error: "Object not found" });
      return;
    }

    const data = parseBody(UpdateObjectSchema, req.body, res);
    if (!data) return;

    let updated: BoardObject | null = null;

    await withBoardConnection(
      boardId,
      { user: req.user, role: req.boardRole },
      async (connection) => {
        await connection.transact((doc) => {
          updated = patchBoardObjectInDoc(doc, objectId, data, req.user?.id);
        });
      }
    );

    if (!updated) {
      res.status(404).json({ error: "Object not found" });
      return;
    }

    res.status(200).json(updated);
  })
);
