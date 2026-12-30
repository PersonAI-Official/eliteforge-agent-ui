import { aguiEventMillis } from "./transcript";
import { createSteerWorkSegmentEvents } from "./workTimeline";
import { historyEventRunId } from "./history";
import type { ChatAguiStreamEvent } from "./types";

/**
 * Tracks a client-created steer segment boundary. The boundary starts at the
 * optimistic click time, follows the interrupted attempt's closing frames and
 * freezes at the first frame of the next attempt.
 */
export interface SteerBoundaryTracker {
  fromMessageId: string;
  toMessageId: string;
  /**
   * Optimistic id retained after ACK so a boundary update queued before the
   * replacement is applied can still find events carrying the old id.
   */
  previousToMessageId?: string | null;
  nativeRunId: string;
  runId: string;
  at: number;
  lastClosingAt: number | null;
  frozen: boolean;
}

/** Every user-message id that may label boundary events for this tracker. */
export function steerBoundaryTargets(
  boundary: Pick<SteerBoundaryTracker, "toMessageId"> & Pick<Partial<SteerBoundaryTracker>, "previousToMessageId">,
): string[] {
  const targets: string[] = [];
  for (const id of [boundary.toMessageId, boundary.previousToMessageId]) {
    if (typeof id === "string" && id && !targets.includes(id)) targets.push(id);
  }
  return targets;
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

export function matchesSteerBoundaryEvent(
  event: ChatAguiStreamEvent,
  boundary: Pick<SteerBoundaryTracker, "fromMessageId" | "toMessageId"> & Pick<Partial<SteerBoundaryTracker>, "previousToMessageId">,
) {
  return steerBoundaryTargets(boundary).some((toMessageId) => (
    isSteerBoundaryEvent(event, boundary.fromMessageId, toMessageId)
  ));
}

/**
 * ACK commit for a tracker: the persisted user id becomes the primary target,
 * while the optimistic id stays matching for updates queued before the
 * replacement is applied.
 */
export function acknowledgeSteerBoundary(
  boundary: SteerBoundaryTracker,
  confirmedToMessageId: string,
): SteerBoundaryTracker {
  return {
    ...boundary,
    previousToMessageId: boundary.toMessageId,
    toMessageId: confirmedToMessageId,
  };
}

/**
 * Replaces optimistic/confirmed boundary markers with the persisted target.
 * Reads `boundary.at` when the replacement runs, so a queued closing-frame
 * advance is not lost to the client click timestamp.
 */
export function confirmSteerBoundaryEvents(
  current: readonly ChatAguiStreamEvent[],
  boundary: SteerBoundaryTracker,
  threadId: string,
  fallbackAt: number,
): ChatAguiStreamEvent[] {
  const targets = new Set(steerBoundaryTargets(boundary));
  return [
    ...current.filter(event => !(
      (event.type === "CLIENT_WORK_SEGMENT_START" || event.type === "CLIENT_WORK_SEGMENT_END")
      && event.fromMessageId === boundary.fromMessageId
      && typeof event.toMessageId === "string"
      && targets.has(event.toMessageId)
    )),
    ...createSteerWorkSegmentEvents({
      at: Number.isFinite(boundary.at) ? boundary.at : fallbackAt,
      fromMessageId: boundary.fromMessageId,
      nativeRunId: boundary.nativeRunId,
      runId: boundary.runId,
      threadId,
      toMessageId: boundary.toMessageId,
    }),
  ];
}

/**
 * Error rollback: remove boundary markers for the optimistic attempt and drop
 * the tracker so later frames cannot advance or recreate it.
 */
export function rollbackSteerBoundary(
  current: readonly ChatAguiStreamEvent[],
  boundary: SteerBoundaryTracker | null,
  fromMessageId: string | undefined,
  optimisticToMessageId: string,
): { events: ChatAguiStreamEvent[]; boundary: SteerBoundaryTracker | null } {
  const targets = new Set([
    optimisticToMessageId,
    ...(boundary ? steerBoundaryTargets(boundary) : []),
  ]);
  const events = current.filter(event => !(
    (event.type === "CLIENT_WORK_SEGMENT_START" || event.type === "CLIENT_WORK_SEGMENT_END")
    && event.fromMessageId === fromMessageId
    && typeof event.toMessageId === "string"
    && targets.has(event.toMessageId)
  ));
  const clears = !boundary || (
    boundary.fromMessageId === fromMessageId
    && steerBoundaryTargets(boundary).some(id => targets.has(id))
  );
  return { events, boundary: clears ? null : boundary };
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
  const matchesBoundary = (item: ChatAguiStreamEvent) => matchesSteerBoundaryEvent(item, boundary);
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
    // Always rewrite from `current`: the same state update may be replayed with
    // the same previous state.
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
