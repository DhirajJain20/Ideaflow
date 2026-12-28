import { useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  CheckCircle2,
  Circle,
  MessageSquare,
  Reply,
  Send,
  X,
} from "lucide-react";
import type { BoardObject, Role } from "@mirro/shared";
import {
  ApiError,
  api,
  type BoardMember,
  type CommentThread,
} from "../lib/api";

export type CommentsTab = "selected" | "all";

interface CommentsDrawerProps {
  boardId: string;
  role: Role;
  currentUserId?: string;
  open: boolean;
  tab: CommentsTab;
  selectedObject: BoardObject | null;
  comments: readonly CommentThread[];
  members: readonly BoardMember[];
  onTabChange: (tab: CommentsTab) => void;
  onSelectObject: (objectId: string) => void;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatRelative(iso: string): string {
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function renderBodyWithMentions(
  body: string,
  members: readonly BoardMember[]
): ReactNode {
  const tokens: string[] = [];
  const sorted = [...members].sort((a, b) => b.name.length - a.name.length);
  for (const m of sorted) {
    if (m.email) tokens.push(`@${escapeRegExp(m.email)}`);
    if (m.name.trim()) tokens.push(`@${escapeRegExp(m.name.trim())}`);
  }
  if (tokens.length === 0) return body;

  const pattern = new RegExp(`(${tokens.join("|")})`, "gi");
  const parts = body.split(pattern);

  return parts.map((part, idx) => {
    if (part.startsWith("@") && pattern.test(part)) {
      pattern.lastIndex = 0;
      return (
        <span
          key={idx}
          className="rounded bg-indigo-50 px-1 py-0.5 font-medium text-indigo-700"
        >
          {part}
        </span>
      );
    }
    pattern.lastIndex = 0;
    return part;
  });
}

interface MentionComposerProps {
  value: string;
  placeholder: string;
  members: readonly BoardMember[];
  disabled: boolean;
  submitting: boolean;
  submitLabel: string;
  onChange: (value: string) => void;
  onSubmit: (e: FormEvent) => void;
}

function MentionComposer({
  value,
  placeholder,
  members,
  disabled,
  submitting,
  submitLabel,
  onChange,
  onSubmit,
}: MentionComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number>(0);

  const handleInputChange = (nextValue: string, caret: number) => {
    onChange(nextValue);
    const beforeCaret = nextValue.slice(0, caret);
    const match = beforeCaret.match(/(?:^|\s)@([^\n@]*)$/);
    if (match) {
      const query = match[1] ?? "";
      setMentionQuery(query);
      setMentionStart(caret - query.length - 1);
    } else {
      setMentionQuery(null);
    }
  };

  const filteredMembers = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.trim().toLowerCase();
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
    );
  }, [members, mentionQuery]);

  const handlePickMember = (member: BoardMember) => {
    const el = textareaRef.current;
    const caret = el?.selectionStart ?? value.length;
    const prefix = value.slice(0, mentionStart);
    const suffix = value.slice(caret);
    const inserted = `@${member.name} `;
    const nextValue = `${prefix}${inserted}${suffix}`;
    onChange(nextValue);
    setMentionQuery(null);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        const nextPos = prefix.length + inserted.length;
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  return (
    <form onSubmit={onSubmit} className="relative space-y-2">
      {mentionQuery !== null && filteredMembers.length > 0 && !disabled && (
        <div className="absolute bottom-full left-0 right-0 z-40 mb-1 max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          {filteredMembers.map((member) => (
            <button
              key={member.userId}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handlePickMember(member);
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-indigo-50"
            >
              <span className="truncate font-medium text-slate-900">
                @{member.name}
              </span>
              <span className="ml-2 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase text-slate-500">
                {member.role}
              </span>
            </button>
          ))}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={2}
        value={value}
        disabled={disabled || submitting}
        onChange={(e) =>
          handleInputChange(e.target.value, e.target.selectionStart)
        }
        onKeyDown={(e) => {
          if (e.key === "Escape" && mentionQuery !== null) {
            e.preventDefault();
            setMentionQuery(null);
          } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            if (value.trim() && !disabled && !submitting) {
              onSubmit(e as unknown as FormEvent);
            }
          }
        }}
        placeholder={placeholder}
        className="w-full resize-none rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100 disabled:text-slate-400"
      />

      <div className="flex items-center justify-between">
        <span className="text-[10px] text-slate-400">
          {disabled ? "" : "Type @ to mention · Ctrl+Enter to post"}
        </span>
        <button
          type="submit"
          disabled={disabled || submitting || !value.trim()}
          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-medium text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-3 w-3" />
          {submitting ? "Posting..." : submitLabel}
        </button>
      </div>
    </form>
  );
}

export function CommentsDrawer({
  boardId,
  role,
  currentUserId,
  open,
  tab,
  selectedObject,
  comments,
  members,
  onTabChange,
  onSelectObject,
  onRefresh,
  onClose,
}: CommentsDrawerProps) {
  const [showResolved, setShowResolved] = useState(false);
  const [newBody, setNewBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [replySubmitting, setReplySubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isViewer = role === "viewer";

  const visibleThreads = useMemo(() => {
    return comments.filter((thread) => {
      if (!showResolved && thread.resolved) return false;
      if (tab === "selected") {
        if (!selectedObject) return false;
        return thread.objectId === selectedObject.id;
      }
      return true;
    });
  }, [comments, selectedObject, showResolved, tab]);

  const handlePostThread = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newBody.trim();
    if (isViewer || !trimmed || submitting) return;

    setSubmitting(true);
    setError(null);
    try {
      await api.createComment(boardId, {
        objectId: tab === "selected" ? (selectedObject?.id ?? null) : null,
        body: trimmed,
      });
      setNewBody("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to post comment.");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostReply = async (e: FormEvent, parentId: string) => {
    e.preventDefault();
    const trimmed = replyBody.trim();
    if (isViewer || !trimmed || replySubmitting) return;

    setReplySubmitting(true);
    setError(null);
    try {
      await api.createComment(boardId, {
        parentId,
        body: trimmed,
      });
      setReplyBody("");
      setReplyingToId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to post reply.");
    } finally {
      setReplySubmitting(false);
    }
  };

  const handleToggleResolved = async (thread: CommentThread) => {
    setError(null);
    try {
      await api.updateCommentResolved(boardId, thread.id, !thread.resolved);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to update comment."
      );
    }
  };

  if (!open) return null;

  return (
    <aside className="pointer-events-auto fixed bottom-3 right-3 top-16 z-30 flex w-80 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">Comments</h2>
        </div>
        <button
          type="button"
          title="Close comments"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tabs & filter */}
      <div className="border-b border-slate-200 px-3 py-2 space-y-2">
        <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onTabChange("selected")}
            className={`rounded-md py-1 font-medium transition ${
              tab === "selected"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Selected Object
          </button>
          <button
            type="button"
            onClick={() => onTabChange("all")}
            className={`rounded-md py-1 font-medium transition ${
              tab === "all"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            All Threads
          </button>
        </div>

        <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(e) => setShowResolved(e.target.checked)}
            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          Show resolved
        </label>
      </div>

      {error && (
        <div className="mx-3 mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Thread list */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {tab === "selected" && !selectedObject ? (
          <p className="py-8 text-center text-xs text-slate-400">
            Click an object on the canvas to view or start its comment thread.
          </p>
        ) : visibleThreads.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-400">
            No {showResolved ? "" : "open "}comments here yet.
          </p>
        ) : (
          visibleThreads.map((thread) => {
            const canToggleResolve =
              role === "owner" ||
              role === "editor" ||
              (role === "commenter" && thread.author.id === currentUserId);

            return (
              <div
                key={thread.id}
                className={`rounded-xl border p-3 space-y-2 ${
                  thread.resolved
                    ? "border-slate-200 bg-slate-50/70 opacity-75"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="truncate text-xs font-semibold text-slate-900">
                      {thread.author.name}
                    </span>
                    <span className="ml-1.5 text-[10px] text-slate-400">
                      {formatRelative(thread.createdAt)}
                    </span>
                  </div>

                  {canToggleResolve && (
                    <button
                      type="button"
                      title={thread.resolved ? "Reopen thread" : "Resolve thread"}
                      onClick={() => void handleToggleResolved(thread)}
                      className="rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-emerald-600"
                    >
                      {thread.resolved ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Circle className="h-4 w-4" />
                      )}
                    </button>
                  )}
                </div>

                {tab === "all" && thread.objectId && (
                  <button
                    type="button"
                    onClick={() => onSelectObject(thread.objectId!)}
                    className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 hover:bg-indigo-50"
                  >
                    Jump to object
                  </button>
                )}

                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-700">
                  {renderBodyWithMentions(thread.body, members)}
                </p>

                {/* Replies */}
                {thread.replies.length > 0 && (
                  <div className="space-y-2 border-l-2 border-slate-200 pl-2.5 pt-1">
                    {thread.replies.map((reply) => (
                      <div key={reply.id} className="space-y-0.5">
                        <div className="text-[11px]">
                          <span className="font-semibold text-slate-800">
                            {reply.author.name}
                          </span>
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            {formatRelative(reply.createdAt)}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap break-words text-xs text-slate-600">
                          {renderBodyWithMentions(reply.body, members)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {!isViewer && (
                  <div className="pt-1">
                    {replyingToId === thread.id ? (
                      <div className="space-y-1.5">
                        <MentionComposer
                          value={replyBody}
                          placeholder="Write a reply..."
                          members={members}
                          disabled={false}
                          submitting={replySubmitting}
                          submitLabel="Reply"
                          onChange={setReplyBody}
                          onSubmit={(e) => void handlePostReply(e, thread.id)}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setReplyingToId(null);
                            setReplyBody("");
                          }}
                          className="text-[10px] text-slate-400 hover:text-slate-600"
                        >
                          Cancel reply
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingToId(thread.id);
                          setReplyBody("");
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-indigo-600"
                      >
                        <Reply className="h-3 w-3" />
                        Reply
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* New thread composer */}
      <div className="border-t border-slate-200 bg-slate-50/70 p-3">
        {isViewer ? (
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-center text-xs text-slate-500">
            Viewers cannot post comments
          </div>
        ) : tab === "selected" && !selectedObject ? (
          <p className="text-center text-[11px] text-slate-400">
            Select an object to add a comment
          </p>
        ) : (
          <MentionComposer
            value={newBody}
            placeholder={
              tab === "selected" && selectedObject
                ? `Comment on this ${selectedObject.type}...`
                : "Add a board comment..."
            }
            members={members}
            disabled={false}
            submitting={submitting}
            submitLabel="Post"
            onChange={setNewBody}
            onSubmit={(e) => void handlePostThread(e)}
          />
        )}
      </div>
    </aside>
  );
}
