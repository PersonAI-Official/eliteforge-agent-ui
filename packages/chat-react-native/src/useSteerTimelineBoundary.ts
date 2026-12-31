import { useCallback, useMemo, useRef } from "react";

import {
  acknowledgeSteerBoundary,
  appendSteerBoundaryEvent,
  confirmSteerBoundaryEvents,
  createSteerWorkSegmentEvents,
  historyEventRunId,
  rollbackSteerBoundary,
  steerBoundaryTargets,
  type ChatAguiStreamEvent,
  type SteerBoundaryTracker,
} from "@personai/agent-ui-chat-core/headless";

/** Input for creating the optimistic steer boundary on click. */
export interface BeginSteerBoundaryInput {
  /** Previous visible human USER message; the segment closes after it. */
  previousUserMessageId?: string;
  /** Optimistic USER message id inserted by the host for this steer. */
  optimisticMessageId: string;
  /** Expected active run id, using the host's product vocabulary. */
  expectedRunId: string;
  /** Session/thread id used by the CLIENT_WORK_SEGMENT_* frames. */
  threadId: string;
  /** Optimistic click timestamp, in epoch milliseconds. */
  at: number;
  /** When explicitly `false`, no timeline boundary events are created. */
  aguiEnabled?: boolean;
  /** Existing live AG-UI events, newest last. */
  currentEvents: readonly ChatAguiStreamEvent[];
}

/** Input for confirming a steer after the node returns its persisted message. */
export interface ConfirmSteerBoundaryInput {
  /** Optimistic message id used when `beginSteerBoundary` was called. */
  optimisticMessageId: string;
  /** Persisted user message id returned by the node. */
  confirmedMessageId: string;
  /** Session/thread id used to rewrite the boundary frames. */
  threadId: string;
  /** Timestamp used only when the tracked boundary has no finite `at`. */
  fallbackAt?: number;
  /** Optional previous user id used to reject stale acknowledgements. */
  previousUserMessageId?: string;
}

/** Input for removing a rejected/aborted steer boundary. */
export interface RollbackSteerBoundaryInput {
  previousUserMessageId?: string;
  optimisticMessageId: string;
}

/**
 * Stable controller returned by {@link useSteerTimelineBoundary}. All methods
 * are `useCallback`-stable; the controller holds only the current boundary
 * refs, never messages, live events, transport or session state.
 */
export interface SteerTimelineBoundaryController {
  beginSteerBoundary: (input: BeginSteerBoundaryInput) => ChatAguiStreamEvent[];
  advanceSteerBoundaryEvents: (
    current: readonly ChatAguiStreamEvent[],
    event: ChatAguiStreamEvent,
  ) => ChatAguiStreamEvent[];
  confirmSteerBoundary: (
    current: readonly ChatAguiStreamEvent[],
    input: ConfirmSteerBoundaryInput,
  ) => ChatAguiStreamEvent[];
  rollbackSteerBoundaryEvents: (
    current: readonly ChatAguiStreamEvent[],
    input: RollbackSteerBoundaryInput,
  ) => ChatAguiStreamEvent[];
  clearSteerBoundary: () => void;
}

/** Snapshot of the begin inputs, kept so a lost tracker can be rebuilt on ACK. */
interface SteerBoundaryBeginScene {
  fromMessageId: string;
  nativeRunId: string;
  runId: string;
  at: number;
}

/**
 * Headless React Native hook for the optimistic steer timeline boundary.
 *
 * The React Native package renders components but does not own a chat runtime:
 * the host owns the message list, live AG-UI events, transport and abort
 * controllers. This hook only tracks the client-created `CLIENT_WORK_SEGMENT_*`
 * boundary between the interrupted assistant attempt and the optimistic steer
 * message, mirroring the React/Vue steer boundary helpers from
 * `@personai/agent-ui-chat-core`.
 *
 * The boundary starts at the optimistic click time, follows the interrupted
 * attempt's closing frames, and freezes at the first frame of the next attempt.
 * After ACK the tracker keeps the optimistic id as `previousToMessageId`, so
 * updaters already queued by the host can still match the rewritten events.
 * Each hook instance is local to its component; there is no shared singleton.
 */
export function useSteerTimelineBoundary(): SteerTimelineBoundaryController {
  const trackerRef = useRef<SteerBoundaryTracker | null>(null);
  const beginSceneRef = useRef<SteerBoundaryBeginScene | null>(null);

  const beginSteerBoundary = useCallback(
    (input: BeginSteerBoundaryInput): ChatAguiStreamEvent[] => {
      const {
        previousUserMessageId,
        optimisticMessageId,
        expectedRunId,
        threadId,
        at,
        aguiEnabled,
        currentEvents,
      } = input;
      if (aguiEnabled === false || !previousUserMessageId) {
        // A new steer that opts out of timeline markers must not inherit a
        // previous attempt's tracker or saved scene.
        trackerRef.current = null;
        beginSceneRef.current = null;
        return [];
      }
      // Resolve the native run id the same way the React reference does: only
      // an event that belongs to the expected run can contribute it.
      const matchingRunEvent = [...currentEvents]
        .reverse()
        .find(
          (event) =>
            event.runId === expectedRunId ||
            historyEventRunId(event) === expectedRunId,
        );
      const nativeRunId = matchingRunEvent
        ? historyEventRunId(matchingRunEvent)
        : expectedRunId;
      trackerRef.current = {
        fromMessageId: previousUserMessageId,
        toMessageId: optimisticMessageId,
        previousToMessageId: null,
        nativeRunId,
        runId: expectedRunId,
        at,
        lastClosingAt: null,
        frozen: false,
      };
      beginSceneRef.current = {
        fromMessageId: previousUserMessageId,
        nativeRunId,
        runId: expectedRunId,
        at,
      };
      return createSteerWorkSegmentEvents({
        at,
        fromMessageId: previousUserMessageId,
        nativeRunId,
        runId: expectedRunId,
        threadId,
        toMessageId: optimisticMessageId,
      });
    },
    [],
  );

  const advanceSteerBoundaryEvents = useCallback(
    (
      current: readonly ChatAguiStreamEvent[],
      event: ChatAguiStreamEvent,
    ): ChatAguiStreamEvent[] => {
      const next = appendSteerBoundaryEvent(
        current,
        event,
        trackerRef.current,
      );
      trackerRef.current = next.boundary;
      return next.events;
    },
    [],
  );

  const confirmSteerBoundary = useCallback(
    (
      current: readonly ChatAguiStreamEvent[],
      input: ConfirmSteerBoundaryInput,
    ): ChatAguiStreamEvent[] => {
      const tracker = trackerRef.current;
      const scene = beginSceneRef.current;
      if (!tracker && !scene) return [...current];

      let boundary: SteerBoundaryTracker | null = null;
      if (tracker) {
        const fromMatches =
          input.previousUserMessageId === undefined ||
          tracker.fromMessageId === input.previousUserMessageId;
        if (
          fromMatches &&
          steerBoundaryTargets(tracker).includes(input.optimisticMessageId)
        ) {
          // ACK commit: the persisted id becomes the primary target while the
          // optimistic id stays as previousToMessageId for in-flight updaters.
          boundary = acknowledgeSteerBoundary(
            tracker,
            input.confirmedMessageId,
          );
        }
      }
      if (!boundary && scene) {
        const sceneMatches =
          input.previousUserMessageId === undefined ||
          scene.fromMessageId === input.previousUserMessageId;
        if (sceneMatches) {
          // The tracker was lost (for example the boundary markers were
          // replaced). Rebuild it from the saved begin inputs, as React does
          // with its local previousUser/nativeRunId/optimisticAt values.
          boundary = {
            fromMessageId: scene.fromMessageId,
            toMessageId: input.confirmedMessageId,
            previousToMessageId: input.optimisticMessageId,
            nativeRunId: scene.nativeRunId,
            runId: scene.runId,
            at: scene.at,
            lastClosingAt: null,
            frozen: false,
          };
        }
      }
      if (!boundary) return [...current];

      // Write the tracker back before rewriting events so queued advance/match
      // updaters see both ids (optimistic and persisted).
      trackerRef.current = boundary;
      return confirmSteerBoundaryEvents(
        current,
        boundary,
        input.threadId,
        input.fallbackAt ?? boundary.at,
      );
    },
    [],
  );

  const rollbackSteerBoundaryEvents = useCallback(
    (
      current: readonly ChatAguiStreamEvent[],
      input: RollbackSteerBoundaryInput,
    ): ChatAguiStreamEvent[] => {
      const next = rollbackSteerBoundary(
        current,
        trackerRef.current,
        input.previousUserMessageId,
        input.optimisticMessageId,
      );
      trackerRef.current = next.boundary;
      if (next.boundary === null) {
        // A fully cleared tracker must not be resurrected by a late ACK from
        // the rolled-back attempt.
        beginSceneRef.current = null;
      }
      return next.events;
    },
    [],
  );

  const clearSteerBoundary = useCallback(() => {
    trackerRef.current = null;
    beginSceneRef.current = null;
  }, []);

  return useMemo<SteerTimelineBoundaryController>(
    () => ({
      beginSteerBoundary,
      advanceSteerBoundaryEvents,
      confirmSteerBoundary,
      rollbackSteerBoundaryEvents,
      clearSteerBoundary,
    }),
    [
      advanceSteerBoundaryEvents,
      beginSteerBoundary,
      clearSteerBoundary,
      confirmSteerBoundary,
      rollbackSteerBoundaryEvents,
    ],
  );
}
