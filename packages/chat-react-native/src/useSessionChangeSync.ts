import { useCallback, useEffect, useMemo, useRef } from "react";

import {
  createSessionChangeReconciler,
  shouldReconcileSessionChange,
  type ChatSessionChangeEvent,
} from "@personai/agent-ui-chat-core/headless";

export interface UseSessionChangeSyncOptions {
  /** Active session id; falsy disables subscription and clears timers. */
  sessionId?: string | null;
  /**
   * Optional host subscription matching `ChatAdapter.subscribeSessionChanges`.
   * May be omitted when the product has no push channel.
   */
  subscribeSessionChanges?: (
    sessionId: string,
    onChange: (event?: ChatSessionChangeEvent) => void,
  ) => () => void;
  /**
   * Performs one non-destructive reconciliation (history + active run).
   * Called via a latest-ref wrapper so inline callbacks never re-subscribe.
   */
  onReconcile: () => Promise<void> | void;
  /** When true, incoming notifications are ignored to avoid self-echo traffic. */
  sending?: boolean;
  /**
   * Optional set of `<sessionId>:<runId>` keys already settled locally, used to
   * ignore trailing `run_finished` echo notifications.
   */
  completedRunKeys?: ReadonlySet<string>;
  /** Coalesce bursty notifications (default 80ms). */
  debounceMs?: number;
}

export interface SessionChangeSyncController {
  /** Feed an externally received change event (e.g., focus/foreground catch-up). */
  notifySessionChange: (event?: ChatSessionChangeEvent) => void;
  /** Run an immediate single-flight reconciliation pass. */
  reconcileNow: () => void;
}

/**
 * Headless React Native hook that mirrors `ChatRuntimeWindow`'s external
 * session-change reconciliation semantics using the shared `chat-core` helpers.
 *
 * The React Native package does not own transport or state: the host supplies
 * `subscribeSessionChanges` (or calls `notifySessionChange` on app foreground /
 * push events) and `onReconcile`. Concurrent triggers are debounced and
 * coalesced into a single-flight loop with at most one trailing rerun.
 */
export function useSessionChangeSync(
  options: UseSessionChangeSyncOptions,
): SessionChangeSyncController {
  const {
    sessionId,
    subscribeSessionChanges,
    onReconcile,
    sending = false,
    completedRunKeys,
    debounceMs,
  } = options;
  const sessionIdRef = useRef(sessionId ?? "");
  sessionIdRef.current = sessionId ?? "";
  const onReconcileRef = useRef(onReconcile);
  onReconcileRef.current = onReconcile;
  const sendingRef = useRef(sending);
  sendingRef.current = sending;
  const completedRunKeysRef = useRef(completedRunKeys);
  completedRunKeysRef.current = completedRunKeys;
  const reconcilerRef = useRef<ReturnType<typeof createSessionChangeReconciler> | null>(null);

  useEffect(() => {
    const activeSessionId = sessionId ?? "";
    if (!activeSessionId) {
      reconcilerRef.current?.dispose();
      reconcilerRef.current = null;
      return;
    }
    const reconciler = createSessionChangeReconciler({
      debounceMs,
      reconcile: () => {
        if (sessionIdRef.current !== activeSessionId) return;
        return onReconcileRef.current();
      },
    });
    reconcilerRef.current = reconciler;
    const unsubscribe = subscribeSessionChanges?.(activeSessionId, (event) => {
      if (
        !shouldReconcileSessionChange(activeSessionId, event, {
          sending: sendingRef.current,
          completedRunKeys: completedRunKeysRef.current,
        })
      ) {
        return;
      }
      reconciler.schedule();
    });
    return () => {
      unsubscribe?.();
      reconciler.dispose();
      if (reconcilerRef.current === reconciler) {
        reconcilerRef.current = null;
      }
    };
  }, [debounceMs, sessionId, subscribeSessionChanges]);

  const notifySessionChange = useCallback((event?: ChatSessionChangeEvent) => {
    const activeSessionId = sessionIdRef.current;
    if (!activeSessionId) return;
    if (
      !shouldReconcileSessionChange(activeSessionId, event, {
        sending: sendingRef.current,
        completedRunKeys: completedRunKeysRef.current,
      })
    ) {
      return;
    }
    reconcilerRef.current?.schedule();
  }, []);

  const reconcileNow = useCallback(() => {
    reconcilerRef.current?.reconcileNow();
  }, []);

  return useMemo<SessionChangeSyncController>(
    () => ({ notifySessionChange, reconcileNow }),
    [notifySessionChange, reconcileNow],
  );
}
