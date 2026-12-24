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
  const [activeTokenForSync, setActiveTokenForSync] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const queryToken = searchParams.get("token");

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
        setActiveTokenForSync(tokenToUse);
        setBoardTitle(boardRes.board.title);
        setRole(boardRes.role);
        setReadOnly(
          boardRes.role === "viewer" || boardRes.role === "commenter"
        );
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          clearAuth();
          navigate("/auth", { replace: true });
          return;
        }
        setError(
          err instanceof ApiError ? err.message : "Failed to load board."
        );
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
      boardTitle={boardTitle}
      role={role}
    />
  );
}
