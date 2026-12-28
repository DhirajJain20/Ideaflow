import { useEffect, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import type { Role } from "@mirro/shared";
import { BoardCanvas } from "../components/BoardCanvas";
import { ApiError, api } from "../lib/api";
import { useAuthStore } from "../store/authStore";
import { useCanvasStore } from "../store/canvasStore";

interface CachedBoardMeta {
  title: string;
  role: Role;
  userId: string;
  userName: string;
}

function decodeJwtSub(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(window.atob(padded)) as { sub?: unknown };
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

function getBoardMetaCacheKey(boardId: string, userId: string): string {
  return `mirro-board-meta:${boardId}:${userId}`;
}

function writeCachedBoardMeta(boardId: string, meta: CachedBoardMeta): void {
  try {
    window.localStorage.setItem(
      getBoardMetaCacheKey(boardId, meta.userId),
      JSON.stringify(meta)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function readCachedBoardMeta(
  boardId: string,
  userId: string
): CachedBoardMeta | null {
  try {
    const raw = window.localStorage.getItem(
      getBoardMetaCacheKey(boardId, userId)
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedBoardMeta>;
    if (
      typeof parsed.title === "string" &&
      typeof parsed.role === "string" &&
      typeof parsed.userId === "string" &&
      typeof parsed.userName === "string"
    ) {
      return parsed as CachedBoardMeta;
    }
    return null;
  } catch {
    return null;
  }
}

export function BoardPage() {
  const { boardId } = useParams<{ boardId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const { getActiveToken, setSessionOverrideToken, setUser, clearAuth } =
    useAuthStore();
  const setReadOnly = useCanvasStore((s) => s.setReadOnly);
  const resetViewport = useCanvasStore((s) => s.resetViewport);

  const [boardTitle, setBoardTitle] = useState<string>("");
  const [role, setRole] = useState<Role | null>(null);
  const [activeTokenForSync, setActiveTokenForSync] = useState<string | null>(
    null
  );
  const [currentUserId, setCurrentUserId] = useState<string | undefined>(
    undefined
  );
  const [currentUserName, setCurrentUserName] = useState<string | undefined>(
    undefined
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const queryToken = searchParams.get("token");
  const focusObjectId = searchParams.get("objectId");

  useEffect(() => {
    if (!boardId) {
      setError("Board ID is missing.");
      setLoading(false);
      return;
    }

    // Store ?token=<jwt> in sessionStorage (tab-isolated) so multiple tabs
    // can impersonate different roles without colliding in localStorage.
    if (queryToken) {
      setSessionOverrideToken(queryToken);
      const next = new URLSearchParams(searchParams);
      next.delete("token");
      setSearchParams(next, { replace: true });
      return;
    }

    const activeToken = getActiveToken();
    if (!activeToken) {
      navigate("/auth", { replace: true });
      return;
    }

    const targetBoardId = boardId;
    const tokenToUse: string = activeToken;
    let cancelled = false;

    async function loadBoard() {
      setLoading(true);
      setError(null);
      resetViewport();

      try {
        const [meRes, boardRes] = await Promise.all([
          api.me(tokenToUse),
          api.getBoard(targetBoardId, tokenToUse),
        ]);
        if (cancelled) return;

        setUser(meRes.user);
        setCurrentUserId(meRes.user.id);
        setCurrentUserName(meRes.user.name);
        setActiveTokenForSync(tokenToUse);
        setBoardTitle(boardRes.board.title);
        setRole(boardRes.role);
        setReadOnly(
          boardRes.role === "viewer" || boardRes.role === "commenter"
        );

        writeCachedBoardMeta(targetBoardId, {
          title: boardRes.board.title,
          role: boardRes.role,
          userId: meRes.user.id,
          userName: meRes.user.name,
        });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError) {
          if (err.status === 401) {
            clearAuth();
            navigate("/auth", { replace: true });
            return;
          }
          setError(err.message);
          return;
        }

        // Network failure (offline refresh): fall back to server-verified cached
        // metadata matching this JWT's `sub` so cached IndexedDB objects render
        // immediately and read-only roles remain locked offline.
        const tokenSub = decodeJwtSub(tokenToUse);
        const cached = tokenSub
          ? readCachedBoardMeta(targetBoardId, tokenSub)
          : null;

        if (cached) {
          setCurrentUserId(cached.userId);
          setCurrentUserName(cached.userName);
          setActiveTokenForSync(tokenToUse);
          setBoardTitle(cached.title);
          setRole(cached.role);
          setReadOnly(cached.role === "viewer" || cached.role === "commenter");
          return;
        }

        setError("Offline — open this board while online once to cache it.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadBoard();
    return () => {
      cancelled = true;
    };
  }, [
    boardId,
    clearAuth,
    getActiveToken,
    navigate,
    queryToken,
    resetViewport,
    searchParams,
    setReadOnly,
    setSearchParams,
    setSessionOverrideToken,
    setUser,
  ]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50">
        <p className="text-sm text-slate-500">Loading board...</p>
      </div>
    );
  }

  if (error || !role) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">
            Could not open board
          </h1>
          <p className="mt-2 text-sm text-red-600">{error ?? "Access denied"}</p>
          <Link
            to="/dashboard"
            className="mt-4 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <BoardCanvas
      boardId={boardId ?? ""}
      token={activeTokenForSync}
      userId={currentUserId}
      userName={currentUserName}
      boardTitle={boardTitle}
      role={role}
      initialFocusObjectId={focusObjectId}
    />
  );
}
