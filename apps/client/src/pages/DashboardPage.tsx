import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { LayoutGrid, LogOut, Plus } from "lucide-react";
import { NotificationsBell } from "../components/NotificationsBell";
import {
  ApiError,
  api,
  type BoardSummary,
  type WorkspaceSummary,
} from "../lib/api";
import { useAuthStore } from "../store/authStore";

export function DashboardPage() {
  const navigate = useNavigate();
  const { user, getActiveToken, setUser, clearAuth } = useAuthStore();

  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(
    null
  );
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [newBoardTitle, setNewBoardTitle] = useState("");
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [loading, setLoading] = useState(true);
  const [boardsLoading, setBoardsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = getActiveToken();
    if (!token) {
      navigate("/auth", { replace: true });
      return;
    }

    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [meRes, wsRes] = await Promise.all([
          api.me(),
          api.listWorkspaces(),
        ]);
        if (cancelled) return;
        setUser(meRes.user);
        setWorkspaces(wsRes.workspaces);
        const firstId = wsRes.workspaces[0]?.id ?? null;
        setSelectedWorkspaceId(firstId);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          clearAuth();
          navigate("/auth", { replace: true });
          return;
        }
        setError(
          err instanceof ApiError ? err.message : "Failed to load workspaces."
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [clearAuth, getActiveToken, navigate, setUser]);

  useEffect(() => {
    if (!selectedWorkspaceId) {
      setBoards([]);
      return;
    }

    const wsId = selectedWorkspaceId;
    let cancelled = false;

    async function loadBoards() {
      setBoardsLoading(true);
      setError(null);
      try {
        const res = await api.listBoards(wsId);
        if (!cancelled) setBoards(res.boards);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof ApiError ? err.message : "Failed to load boards."
          );
        }
      } finally {
        if (!cancelled) setBoardsLoading(false);
      }
    }

    void loadBoards();
    return () => {
      cancelled = true;
    };
  }, [selectedWorkspaceId]);

  async function handleCreateBoard(e: FormEvent) {
    e.preventDefault();
    const title = newBoardTitle.trim();
    if (!selectedWorkspaceId || !title) return;

    setError(null);
    try {
      const res = await api.createBoard(selectedWorkspaceId, title);
      setNewBoardTitle("");
      navigate(`/board/${res.board.id}`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to create board."
      );
    }
  }

  async function handleCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    const name = newWorkspaceName.trim();
    if (!name) return;

    setError(null);
    try {
      const res = await api.createWorkspace(name);
      setWorkspaces((prev) => [...prev, { ...res.workspace, boardCount: 0 }]);
      setSelectedWorkspaceId(res.workspace.id);
      setNewWorkspaceName("");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to create workspace."
      );
    }
  }

  function handleLogout() {
    clearAuth();
    navigate("/auth", { replace: true });
  }

  const activeWorkspace = workspaces.find((w) => w.id === selectedWorkspaceId);

  return (
    <div className="min-h-full bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <LayoutGrid className="h-5 w-5 text-indigo-600" />
            <span className="text-lg font-bold tracking-tight text-slate-900">
              Mirro
            </span>
          </div>
          <div className="flex items-center gap-3">
            <NotificationsBell
              onSelectNotification={(n) => {
                const suffix = n.objectId
                  ? `?objectId=${encodeURIComponent(n.objectId)}`
                  : "";
                navigate(`/board/${n.boardId}${suffix}`);
              }}
            />
            {user && (
              <span className="text-sm text-slate-600">{user.email}</span>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-6 py-8 md:grid-cols-[260px_1fr]">
        <aside className="space-y-4">
          <div>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Workspaces
            </h2>
            {loading ? (
              <p className="text-sm text-slate-400">Loading...</p>
            ) : (
              <ul className="space-y-1">
                {workspaces.map((ws) => (
                  <li key={ws.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedWorkspaceId(ws.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                        ws.id === selectedWorkspaceId
                          ? "bg-indigo-50 text-indigo-700"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <span className="truncate">{ws.name}</span>
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] uppercase text-slate-500">
                        {ws.role}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={handleCreateWorkspace} className="space-y-2 pt-2">
            <input
              type="text"
              value={newWorkspaceName}
              onChange={(e) => setNewWorkspaceName(e.target.value)}
              placeholder="New workspace name"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" />
              New workspace
            </button>
          </form>
        </aside>

        <section>
          <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-xl font-semibold text-slate-900">
                {activeWorkspace?.name ?? "Boards"}
              </h1>
              <p className="text-sm text-slate-500">
                Select a board or create a new canvas
              </p>
            </div>

            {selectedWorkspaceId && (
              <form onSubmit={handleCreateBoard} className="flex gap-2">
                <input
                  type="text"
                  value={newBoardTitle}
                  onChange={(e) => setNewBoardTitle(e.target.value)}
                  placeholder="New board title"
                  required
                  className="w-52 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  <Plus className="h-4 w-4" />
                  Create
                </button>
              </form>
            )}
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
              {error}
            </div>
          )}

          {loading || boardsLoading ? (
            <p className="text-sm text-slate-500">Loading boards...</p>
          ) : boards.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <p className="text-sm text-slate-500">
                No boards in this workspace yet. Create one above to get started.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {boards.map((board) => (
                <Link
                  key={board.id}
                  to={`/board/${board.id}`}
                  className="group rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="truncate font-semibold text-slate-900 group-hover:text-indigo-700">
                      {board.title}
                    </h3>
                    {board.role && (
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium uppercase text-slate-600">
                        {board.role}
                      </span>
                    )}
                  </div>
                  <p className="mt-3 text-xs text-slate-400">
                    Updated {new Date(board.updatedAt).toLocaleDateString()}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
