import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { LOCAL_ORIGIN } from "../lib/yjs";

export interface UseUndoManagerResult {
  undo: () => void;
  redo: () => void;
  stopCapturing: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

export function useUndoManager(
  objectsMap: Y.Map<Y.Map<unknown>> | null
): UseUndoManagerResult {
  const managerRef = useRef<Y.UndoManager | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  useEffect(() => {
    if (!objectsMap) {
      managerRef.current = null;
      setCanUndo(false);
      setCanRedo(false);
      return;
    }

    const undoManager = new Y.UndoManager(objectsMap, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      captureTimeout: 400,
    });
    managerRef.current = undoManager;

    const syncFlags = () => {
      setCanUndo(undoManager.undoStack.length > 0);
      setCanRedo(undoManager.redoStack.length > 0);
    };

    undoManager.on("stack-item-added", syncFlags);
    undoManager.on("stack-item-popped", syncFlags);
    undoManager.on("stack-cleared", syncFlags);
    syncFlags();

    return () => {
      undoManager.off("stack-item-added", syncFlags);
      undoManager.off("stack-item-popped", syncFlags);
      undoManager.off("stack-cleared", syncFlags);
      undoManager.destroy();
      managerRef.current = null;
      setCanUndo(false);
      setCanRedo(false);
    };
  }, [objectsMap]);

  const undo = useCallback(() => {
    managerRef.current?.undo();
  }, []);

  const redo = useCallback(() => {
    managerRef.current?.redo();
  }, []);

  const stopCapturing = useCallback(() => {
    managerRef.current?.stopCapturing();
  }, []);

  return { undo, redo, stopCapturing, canUndo, canRedo };
}
