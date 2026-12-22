# Mirro Specification (Source of Truth)

## Stack & Monorepo Structure
- Package manager: npm workspaces (TypeScript strict mode across all packages)
- `packages/shared`: Shared TypeScript types, Zod schemas, role enums, Yjs helpers
- `apps/client`: React + Vite + Tailwind + react-konva (placeholder on Day 1)
- `apps/server`: Node.js + Express REST API + Hocuspocus Yjs WebSocket server (same process so REST hooks share live Y.Doc via `openDirectConnection`)
- `apps/worker`: Async AI worker using BullMQ + Redis (placeholder on Day 1)
- Database: PostgreSQL via Prisma ORM
- Cache / Queue / PubSub: Redis

## Roles & Server-Side RBAC
- `owner`: Full board access (objects read/write, comments, share links, member management, history restore, AI actions)
- `editor`: Objects read/write, comments, AI actions
- `commenter`: Objects read-only (POST/PATCH -> 403, WS readOnly=true), comments allowed
- `viewer`: Objects read-only (POST/PATCH -> 403, WS readOnly=true), comments forbidden (403)
- Unauthenticated or invalid JWT -> 401
- Authenticated user without board membership -> 403

## Board Object Schema (Stored in Yjs)
- Root map in Y.Doc: `doc.getMap<Y.Map<unknown>>('objects')`
- Each object MUST be stored as its own nested `Y.Map` (NOT a serialized JSON string) so concurrent field-level edits merge without overwriting each other.
- Allowed `type` values: `"sticky" | "rect" | "ellipse" | "text" | "connector" | "frame"`
- Core fields:
  - `id`: string (UUID)
  - `type`: BoardObjectType
  - `x`: number
  - `y`: number
  - `w`: number
  - `h`: number
  - `text`: string (default `""`)
  - Optional extra fields allowed (e.g., `color`, `fromId`, `toId`, `parentFrameId`, `rotation`, `zIndex`, `createdBy`, `updatedAt`)

## Automated Test Hooks (Enabled only when `ENABLE_EVAL_HOOKS=true`)
If `ENABLE_EVAL_HOOKS !== "true"`, return 404 on `/api/eval/*`.
All `/api/boards/:board_id/objects` endpoints require `Authorization: Bearer <token>` and MUST read/write through the live Hocuspocus Y.Doc.

1. `POST /api/eval/session`
   - Creates a fresh workspace, board, and 4 users (owner, editor, commenter, viewer) with corresponding board memberships.
   - Returns:
     ```json
     {
       "board_id": "uuid",
       "owner_token": "jwt",
       "editor_token": "jwt",
       "commenter_token": "jwt",
       "viewer_token": "jwt"
     }
     ```
2. `GET /api/boards/:board_id/objects`
   - Returns:
     ```json
     { "objects": [{ "id": "...", "type": "...", "x": 0, "y": 0, "w": 100, "h": 100, "text": "..." }] }
     ```
3. `POST /api/boards/:board_id/objects`
   - Body: `{ "type": "sticky|rect|ellipse|text|connector|frame", "x": number, "y": number, "w": number, "h": number, "text"?: string }`
   - Role required: `owner` or `editor`
   - Returns: `{ "id": "uuid" }`
4. `PATCH /api/boards/:board_id/objects/:id`
   - Body: partial subset of object fields to update
   - Role required: `owner` or `editor`
   - Returns 404 if object ID does not exist; 200 with updated object JSON on success.

## Ports (Local Dev)
- Client (Vite): 5173
- REST API (Express): 4000
- Realtime Sync (Hocuspocus WS): 4001
- PostgreSQL: 5432
- Redis: 6379