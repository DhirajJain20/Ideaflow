import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as Y from "yjs";
import {
  getAiActionsMap,
  listAiActions,
  redoAiActionInDoc,
  undoAiActionInDoc,
  type AiActionRecord,
  type BoardSummary,
} from "@mirro/shared";
import { LOCAL_ORIGIN } from "../lib/yjs";

export interface UseAiActionsResult {
  actions: AiActionRecord[];
  latestSummary: BoardSummary | null;
  undoAiAction: (actionId: string) => boolean;
  redoAiAction: (actionId: string) => boolean;
}

export function useAiActions(doc: Y.Doc | null): UseAiActionsResult {
  const [actions, setActions] = useState<AiActionRecord[]>([]);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!doc) {
      setActions([]);
      return;
    }

    const actionsMap = getAiActionsMap(doc);

    const flush = () => {
      rafRef.current = null;
      try {
        setActions(listAiActions(doc));
      } catch {
        // Ignore malformed transient action records during partial sync
      }
    };

    const scheduleFlush = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(flush);
    };

    flush();
    actionsMap.observeDeep(scheduleFlush);

    return () => {
      actionsMap.unobserveDeep(scheduleFlush);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [doc]);

  const latestSummary = useMemo<BoardSummary | null>(() => {
    for (const action of actions) {
      if (action.type === "summary" && action.summaryData) {
        return action.summaryData;
      }
    }
    return null;
  }, [actions]);

  const undoAiAction = useCallback(
    (actionId: string): boolean => {
      if (!doc) return false;
      let changed = false;
      doc.transact(() => {
        const res = undoAiActionInDoc(doc, actionId);
        changed = Boolean(res?.changed);
      }, LOCAL_ORIGIN);
      return changed;
    },
    [doc]
  );

  const redoAiAction = useCallback(
    (actionId: string): boolean => {
      if (!doc) return false;
      let changed = false;
      doc.transact(() => {
        const res = redoAiActionInDoc(doc, actionId);
        changed = Boolean(res?.changed);
      }, LOCAL_ORIGIN);
      return changed;
    },
    [doc]
  );

  return { actions, latestSummary, undoAiAction, redoAiAction };
}
