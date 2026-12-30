import { aguiEventMillis, historyEventRunId } from "@personai/agent-ui-chat-core";
import type { ChatAguiStreamEvent } from "@personai/agent-ui-chat-core";

/**
 * Tracks a client-created steer segment boundary. The boundary starts at the
 * optimistic click time, follows the interrupted attempt's closing frames and
 * freezes at the first frame of the next attempt.
 */
export interface SteerBoundaryTracker {
  fromMessageId: string;
  toMessageId: string;
  nativeRunId: string;
  runId: string;
  at: number;
  lastClosingAt: number | null;
  frozen: boolean;
}

export function isSteerBoundaryEvent(
  event: ChatAguiStreamEvent,
  fromMessageId: string | undefined,
  toMessageId: string,
) {
  return (event.type === "CLIENT_WORK_SEGMENT_START" || event.type === "CLIENT_WORK_SEGMENT_END")
    && event.fromMessageId === fromMessageId
    && event.toMessageId === toMessageId;
}

/**
 * Appends a run frame to the live event list and, while the interrupted
 * attempt is closing, moves its segment boundary after the latest closing
 * frame. This keeps a fast `TEXT_MESSAGE_END` (and the old step's finish
 * frames) inside the old segment instead of the next attempt's segment.
 */
export function appendSteerBoundaryEvent(
  current: readonly ChatAguiStreamEvent[],
  event: ChatAguiStreamEvent,
  boundary: SteerBoundaryTracker | null,
): { events: ChatAguiStreamEvent[]; boundary: SteerBoundaryTracker | null } {
  if (!boundary) return { events: [...current, event], boundary };
  const matchesBoundary = (item: ChatAguiStreamEvent) => isSteerBoundaryEvent(
    item,
    boundary.fromMessageId,
    boundary.toMessageId,
  );
  if (!current.some(matchesBoundary)) return { events: [...current, event], boundary: null };
  const eventRunId = historyEventRunId(event);
  if (!((boundary.nativeRunId && eventRunId === boundary.nativeRunId)
    || (boundary.runId && (event.runId === boundary.runId || eventRunId === boundary.runId)))) {
    return { events: [...current, event], boundary };
  }
  const type = String(event.type ?? "").toUpperCase();
  const eventAt = aguiEventMillis(event);
  if (type === "STEP_STARTED" || type === "TEXT_MESSAGE_START" || type === "REASONING_START" || type === "RUN_STARTED") {
    if (!boundary.frozen) {
      boundary.frozen = true;
      // Server and browser clocks can differ; keep the boundary before the new
      // attempt unless closing frames share the exact same millisecond.
      if (eventAt !== null && boundary.at > eventAt) {
        boundary.at = boundary.lastClosingAt !== null && boundary.lastClosingAt >= eventAt
          ? boundary.lastClosingAt + 0.5
          : eventAt - 0.5;
      }
    }
    // Always rewrite from `current`: React may invoke an updater twice in
    // development StrictMode with the same previous state.
    return {
      events: [
        ...current.map(item => (matchesBoundary(item) ? { ...item, timestamp: boundary.at } : item)),
        event,
      ],
      boundary,
    };
  }
  if (boundary.frozen || eventAt === null) return { events: [...current, event], boundary };
  boundary.lastClosingAt = boundary.lastClosingAt === null
    ? eventAt
    : Math.max(boundary.lastClosingAt, eventAt);
  const nextAt = Math.max(boundary.at, eventAt + 0.5);
  boundary.at = nextAt;
  return {
    events: [
      ...current.map(item => (matchesBoundary(item) ? { ...item, timestamp: nextAt } : item)),
      event,
    ],
    boundary,
  };
}
