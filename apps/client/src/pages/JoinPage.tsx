import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, api } from "../lib/api";
import { useAuthStore } from "../store/authStore";

export function JoinPage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const getActiveToken = useAuthStore((s) => s.getActiveToken);
  const clearAuth = useAuthStore((s) => s.clearAuth);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError("Invalid share link.");
      return;
    }

    const authToken = getActiveToken();
    if (!authToken) {
      navigate(`/auth?next=${encodeURIComponent(`/join/${token}`)}`, {
        replace: true,
      });
      return;
    }

    const shareToken = token;
    let cancelled = false;

    async function join() {
      try {
        const res = await api.joinShareLink(shareToken);
        if (!cancelled) {
          navigate(`/board/${res.boardId}`, { replace: true });
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          clearAuth();
          navigate(`/auth?next=${encodeURIComponent(`/join/${shareToken}`)}`, {
            replace: true,
          });
          return;
        }
        setError(
          err instanceof ApiError
            ? err.message
            : "Could not join board with this share link."
        );
      }
    }

    void join();
    return () => {
      cancelled = true;
    };
  }, [clearAuth, getActiveToken, navigate, token]);

  if (error) {
    return (
      <div className="flex min-h-full items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">
            Unable to join board
          </h1>
          <p className="mt-2 text-sm text-red-600">{error}</p>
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
    <div className="flex min-h-full items-center justify-center bg-slate-50 p-4">
      <p className="text-sm text-slate-600">Joining board...</p>
    </div>
  );
}
