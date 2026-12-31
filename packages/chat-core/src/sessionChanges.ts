import type { SessionHistory } from "./history";
import type { ChatActiveRun, ChatSessionChangeEvent } from "./types";

export const DEFAULT_SESSION_CHANGE_DEBOUNCE_MS = 80;

export interface SessionChangeFilterContext {
  sending: boolean;
  completedRunKeys?: ReadonlySet<string>;
}

/**
 * Decide whether an incoming out-of-band session change notification should
 * trigger a non-destructive reconciliation for `sessionId`.
 */
export function shouldReconcileSessionChange(
  sessionId: string,
  event: ChatSessionChangeEvent | undefined,
  context: SessionChangeFilterContext,
): boolean {
  if (!sessionId) return false;
  if (event?.sessionId && event.sessionId !== sessionId) return false;
  if (event?.kind === "metadata_changed") return false;
  if (context.sending) return false;
  if (
    event?.kind === "run_finished"
    && event.runId
    && context.completedRunKeys?.has(`${sessionId}:${event.runId}`)
  ) {
    return false;
  }
  return true;
}

function samePendingInteractionIds(
  previous: SessionHistory,
  next: SessionHistory,
): boolean {
  if (previous.pendingInteractions.length !== next.pendingInteractions.length) {
    return false;
  }
  const previousIds = new Set(previous.pendingInteractions.map((item) => item.id));
  return next.pendingInteractions.every((item) => previousIds.has(item.id));
}

/**
 * True when an idle reconciliation returned the exact same durable history
 * snapshot with no active run and no change in pending interactions. Hosts
 * skip overwriting messages/cursor in this case so loaded older history pages
 * stay expanded across window focus or tab-visibility catch-up.
 */
export function isIdleHistoryUnchanged(
  previous: SessionHistory | null,
  next: SessionHistory,
  nextActiveRun: ChatActiveRun | null,
): boolean {
  if (!previous) return false;
  if (previous.sessionId !== next.sessionId) return false;
  if (previous.version !== next.version) return false;
  if (previous.activeRuns.length > 0 || next.activeRuns.length > 0) return false;
  if (nextActiveRun !== null) return false;
  return samePendingInteractionIds(previous, next);
}

export interface SessionChangeReconcilerOptions {
  /** Called to perform one authoritative reconciliation pass. */
  reconcile: () => Promise<void> | void;
  /** Coalesce bursty notifications (default 80ms). */
  debounceMs?: number;
}

export interface SessionChangeReconciler {
  /** Debounce and schedule a reconciliation pass. */
  schedule: () => void;
  /** Run immediately (or queue one trailing pass if already in flight). */
  reconcileNow: () => void;
  /** Cancel pending timers and ignore any subsequent completions. */
  dispose: () => void;
}

/**
 * Platform-neutral debounced single-flight reconciler shared by React, Vue,
 * and React Native hosts. Concurrent triggers coalesce into at most one
 * trailing rerun after the in-flight read completes.
 */
export function createSessionChangeReconciler(
  options: SessionChangeReconcilerOptions,
): SessionChangeReconciler {
  const debounceMs = Math.max(0, options.debounceMs ?? DEFAULT_SESSION_CHANGE_DEBOUNCE_MS);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let pending = false;
  let disposed = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const run = () => {
    if (disposed) return;
    if (inFlight) {
      pending = true;
      return;
    }
    inFlight = true;
    pending = false;
    Promise.resolve()
      .then(() => options.reconcile())
      .catch(() => {
        // Callers own error reporting; keep the reconciler usable afterwards.
      })
      .finally(() => {
        inFlight = false;
        if (!disposed && pending) {
          pending = false;
          run();
        }
      });
  };

  return {
    schedule() {
      if (disposed) return;
      clearTimer();
      if (debounceMs === 0) {
        run();
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        run();
      }, debounceMs);
    },
    reconcileNow() {
      if (disposed) return;
      clearTimer();
      run();
    },
    dispose() {
      disposed = true;
      pending = false;
      clearTimer();
    },
  };
}
