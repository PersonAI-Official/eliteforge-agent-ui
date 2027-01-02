import { newerBatchRevision, parseToolBatchSnapshot, TOOL_BATCH_ACTIVITY_TYPE } from "./toolBatch";
import {
  deriveReasoningPreview,
  formatTime,
  type FormatTimeOptions,
  reasoningLastSentence,
  truncateLabel,
} from "./display";
import { CONTEXT_COMPACTION_STEP, historyEventRunId, historyRunFailure, type SessionHistory } from "./history";
import { isChatCancellationError } from "./errorPresentation";
import { metadataRecordWith } from "./eventMetadata";
import { parseChatRunDiagnostic } from "./runDiagnostic";
import { parseCompactionBlocks, type ChatCompactionBlock } from "./compaction";
import { extractCommandText, isValidToolIdentifier, parseToolPayload, presentToolCall, unwrapGatewayToolCall } from "./toolPresentation";
import type {
  ChatAguiStreamEvent,
  ChatDebugOptions,
  ChatMessage,
  ChatRunDiagnostic,
  ReasoningEffort,
  TranscriptAguiEvent,
} from "./types";

export type ChatCompactionStatus = "requested" | "started" | "completed" | "failed" | "interrupted";

export interface ToolSchemaBudgetNotice {
  estimatedTokens: number;
  limitTokens: number;
  toolCount: number;
}

export type AguiRunNotice =
  | { kind: "compaction"; status: ChatCompactionStatus; code: string; blocks?: ChatCompactionBlock[] }
  | { kind: "integrationWarning"; id: string; code: string; message: string }
  | { kind: "runStopped"; code: string; message: string }
  | { kind: "runError"; code: string; message: string; diagnostic?: ChatRunDiagnostic; toolSchemaBudget?: ToolSchemaBudgetNotice };

const compactionEventStatuses = new Map<string, ChatCompactionStatus>([
  ["agent.memory.context.compaction_requested", "requested"],
  ["agent.memory.compaction.started", "started"],
  ["agent.memory.compaction.completed", "completed"],
  ["agent.memory.compaction.failed", "failed"],
]);

function toolSchemaBudget(message: string): ToolSchemaBudgetNotice | undefined {
  const match = /estimatedTokens=(\d+),\s*limitTokens=(\d+),\s*toolCount=(\d+)/i.exec(message);
  if (!match) return undefined;
  const [estimatedTokens, limitTokens, toolCount] = match.slice(1).map(Number);
  if (![estimatedTokens, limitTokens, toolCount].every(Number.isSafeInteger)) return undefined;
  return { estimatedTokens, limitTokens, toolCount };
}

export function isAguiPresentationFailureEvent(event: TranscriptAguiEvent): boolean {
  if (!aguiEventType(event).toUpperCase().includes("RUN_ERROR")) return false;
  return ("code" in event && typeof event.code === "string" && event.code.startsWith("AGUI_"))
    || ("code" in event && event.code === "CHAT_STREAM_COMPLETION_UNAVAILABLE" && "productCompletionError" in event && event.productCompletionError !== null && typeof event.productCompletionError === "object");
}
export function isAguiCancellationEvent(event: TranscriptAguiEvent): boolean {
  return aguiEventType(event).toUpperCase() === "RUN_ERROR" && isChatCancellationError(
    "message" in event && typeof event.message === "string" ? event.message : "",
    "code" in event && typeof event.code === "string" ? event.code : "",
  );
}
export function isAguiExecutionTerminalEvent(event: TranscriptAguiEvent): boolean {
  const type=aguiEventType(event).toUpperCase();
  return type.includes("RUN_FINISHED") || (type.includes("RUN_ERROR") && !isAguiPresentationFailureEvent(event));
}

/** Admission has completed once the current request reports execution activity.
 * Text is not required: a run can spend minutes reasoning or executing tools.
 */
export function isAguiRequestProgressEvent(event: TranscriptAguiEvent): boolean {
  const type = aguiEventType(event).toUpperCase();
  return ["RUN_STARTED", "RUN_FINISHED", "RUN_ERROR", "STEP_STARTED", "STEP_FINISHED", "ACTIVITY_SNAPSHOT"].includes(type)
    || type.startsWith("TEXT_MESSAGE_") || type.startsWith("REASONING_") || type.startsWith("TOOL_CALL_");
}

// Lifecycle notices and presentation health are independent; replay retains their details.
export function buildAguiRunNotices(events: TranscriptAguiEvent[]): AguiRunNotice[] {
  const cancelledRuns = new Set(events.filter(isAguiCancellationEvent).flatMap(event => [aguiEventRunId(event), historyEventRunId(event)]));
  let compaction: Extract<AguiRunNotice, { kind: "compaction" }> | undefined;
  let error: Extract<AguiRunNotice, { kind: "runError" }> | undefined;
  let stopped: Extract<AguiRunNotice, { kind: "runStopped" }> | undefined;
  let terminal = false;
  let presentationIncomplete = false;
  const warnings = new Map<string, Extract<AguiRunNotice, {kind: "integrationWarning"}>>();
  for (const event of events) {
    const type = aguiEventType(event).toUpperCase();
    const metadata = "metadata" in event && event.metadata && typeof event.metadata === "object"
      ? event.metadata as Record<string, unknown> : {};
    presentationIncomplete ||= (metadata.replayIncomplete === true || metadata.replayIncomplete === "true")
      || ("presentationIncomplete" in event && event.presentationIncomplete === true)
      || (type === "CUSTOM" && "name" in event && typeof event.name === "string" && event.name.endsWith(".presentation.incomplete"));

    if (type === "CUSTOM" && "name" in event && typeof event.name === "string") {
      if (event.name.endsWith(".mcp.runtime.warning")) {
        const value = "value" in event && event.value && typeof event.value === "object" ? event.value as Record<string, unknown> : {};
        const id = protocolEventId(metadata) ?? `${"runId" in event ? event.runId : ""}:mcp:${value.serverCode ?? ""}`;
        const message = [value.serverName, value.message].filter((part): part is string => typeof part === "string" && part.length > 0).join(": ");
        warnings.set(id,{kind:"integrationWarning",id,code:"MCP_RUNTIME_UNAVAILABLE",message});
      }
      const status = compactionEventStatuses.get(event.name);
      const value = "value" in event && event.value && typeof event.value === "object"
        ? event.value as Record<string, unknown> : {};
      if (status) {
        const startsNewCycle = (status === "requested" || status === "started")
          && (compaction?.status === "completed" || compaction?.status === "failed");
        const clearStaleBlocks = startsNewCycle || status === "failed";
        compaction = {
          ...(clearStaleBlocks ? {} : compaction),
          kind: "compaction",
          status,
          code: typeof value.errorCode === "string" ? value.errorCode : "",
        };
      }
      if (compaction && (status || event.name === "agent.memory.compaction.details")) {
        const blocks = parseCompactionBlocks(value.blocks);
        if (blocks) {
          const merged = new Map((compaction.blocks ?? []).map(block => [block.id, block]));
          for (const block of blocks) {
            const previous = merged.get(block.id);
            const beforeTokens = previous && (block.kind !== "compressed" || block.afterTokens < previous.beforeTokens)
              ? previous.beforeTokens
              : block.beforeTokens;
            merged.set(block.id, { ...block, beforeTokens });
          }
          compaction.blocks = [...merged.values()];
        }
      }
    }
    if (type === "RUN_STARTED") {
      // A resumed execution supersedes prior run outcomes in the same rail.
      error = undefined;
      stopped = undefined;
      terminal = false;
    }
    const presentationFailure = isAguiPresentationFailureEvent(event);
    presentationIncomplete ||= presentationFailure;
    if (isAguiExecutionTerminalEvent(event)) terminal = true;
    if (type === "RUN_FINISHED") {
      error = undefined;
      stopped = undefined;
    }
    if (type === "RUN_ERROR" && !presentationFailure) {
      const code = "code" in event && typeof event.code === "string" ? event.code : "";
      const message = "message" in event && typeof event.message === "string" ? event.message : "";
      // History may project the same cancelled run as a generic failure.
      if (code === "HISTORY_RUN_ERROR" && cancelledRuns.has(historyEventRunId(event))) continue;
      if (isAguiCancellationEvent(event)) {
        stopped = { kind: "runStopped", code, message };
      } else {
        const diagnostic = parseChatRunDiagnostic("diagnostic" in event ? event.diagnostic : undefined);
        error = {
          kind: "runError",
          code,
          message,
          ...(diagnostic ? { diagnostic } : {}),
          ...(code.toLowerCase() === "tool_schema_over_budget" ? { toolSchemaBudget: toolSchemaBudget(message) } : {}),
        };
      }
    }
  }
  if (terminal && compaction && (compaction.status === "requested" || compaction.status === "started")) {
    compaction = { ...compaction, status: "interrupted" };
  }
  const presentationNotice: AguiRunNotice = { kind: "runError", code: "AGENT_AGUI_REPLAY_INCOMPLETE", message: "" };
  return [...(compaction ? [compaction] : []), ...warnings.values(), ...(error ? [error] : stopped ? [stopped] : []), ...(presentationIncomplete ? [presentationNotice] : [])];
}

/** Build notices for a work rail, scoping run outcomes to the latest segment after a resume. */
export function buildWorkRailRunNotices(
  events: TranscriptAguiEvent[],
  options?: {
    messages?: ChatMessage[];
    latestEvents?: TranscriptAguiEvent[];
    latestMessages?: ChatMessage[];
  },
): AguiRunNotice[] {
  const hasScopedLatest = options?.latestEvents !== undefined || options?.latestMessages !== undefined;
  const baseNotices = buildAguiRunNotices(events);
  const notices = hasScopedLatest
    ? [
        ...baseNotices.filter(
          (notice) => notice.kind !== "runError" && notice.kind !== "runStopped",
        ),
        ...buildAguiRunNotices(options?.latestEvents ?? []).filter(
          (notice) =>
            (notice.kind === "runError" || notice.kind === "runStopped") &&
            notice.code !== "AGENT_AGUI_REPLAY_INCOMPLETE",
        ),
        ...baseNotices.filter(
          (notice) => notice.kind === "runError" && notice.code === "AGENT_AGUI_REPLAY_INCOMPLETE",
        ),
      ]
    : baseNotices;
  const outcomeEvents = options?.latestEvents ?? events;
  const outcomeMessages = options?.latestMessages ?? options?.messages;
  const failedMessage = outcomeMessages?.find(
    (message) =>
      historyRunFailure(message.history?.run) &&
      !outcomeEvents.some(
        (event) => isAguiCancellationEvent(event) && historyEventRunId(event) === message.runId,
      ),
  );
  const error = failedMessage?.history?.run?.error;
  const latestLifecycle = [...outcomeEvents].reverse().find((event) => {
    const type = aguiEventType(event).toUpperCase();
    return type === "RUN_STARTED" || isAguiExecutionTerminalEvent(event);
  });
  const supersededByEvent = (() => {
    if (!latestLifecycle) return false;
    if (aguiEventType(latestLifecycle).toUpperCase() === "RUN_FINISHED") return true;
    if (isAguiExecutionTerminalEvent(latestLifecycle)) return false;
    const failedRunId = failedMessage?.history?.run?.id ?? failedMessage?.runId;
    const latestRunId = historyEventRunId(latestLifecycle);
    if (failedRunId && latestRunId && latestRunId !== failedRunId) return true;
    const startedAt = aguiEventMillis(latestLifecycle);
    const finishedAt = failedMessage?.history?.run?.finishedAtMs;
    return startedAt != null && finishedAt != null && startedAt > finishedAt;
  })();
  if (
    error &&
    !supersededByEvent &&
    !notices.some((notice) => notice.kind === "runError" && notice.code !== "AGENT_AGUI_REPLAY_INCOMPLETE")
  ) {
    notices.push({ kind: "runError", code: "HISTORY_RUN_ERROR", message: error });
  }
  return notices;
}

export interface ReasoningWorkCard {
  content: string;
  ended: boolean;
  endMillis: number | null;
  firstMillis: number;
  id: string;
  runId: string;
  summary: string;
  toolCards: ToolWorkCard[];
}

export interface ToolWorkCard {
  batchRevision?: string;
  args: unknown;
  ended: boolean;
  firstMillis: number;
  id: string;
  logs: string[];
  parentReasoningId: string | null;
  result: string;
  runId: string;
  stepId?: string;
  started: boolean;
  subagentName?: string;
  toolCallId: string;
  toolName: string;
  /** Canonical tool descriptor id, when the transport or history exposes one. */
  toolId?: string;
  /** True when the call was explicitly flagged as an error by the transport or history. */
  isError?: boolean;
  /** Raw execution status, e.g. `"Completed"`, `"Failed"`, `"Interrupted"`, `"Running"`. */
  status?: string;
}

export interface ToolGroupWorkCard {
  /** Tools from the latest reasoning phase; independent of reasoning visibility. */
  isCurrentPhase?: boolean;
  firstMillis: number;
  id: string;
  runId: string;
  toolCards: ToolWorkCard[];
}

export type AguiUserWorkCard =
  | { kind: "reasoning"; value: ReasoningWorkCard }
  | { kind: "toolGroup"; value: ToolGroupWorkCard }
  | { kind: "tool"; value: ToolWorkCard };

export interface AguiWorkRun {
  events: TranscriptAguiEvent[];
  firstMillis: number;
  runId: string;
}

export interface TranscriptPresentation {
  debugEventsByRunCode: Map<string, TranscriptAguiEvent[]>;
  waitingForModelAnchorMessageCode: string;
  workRailsByMessageCode: Map<string, AguiWorkRun[]>;
}

export const chatScrollBottomThreshold = 96;
export const chatScrollJumpButtonThreshold = 160;
export const liveAguiStartToleranceMs = 5_000;

/** A new submission can receive replay noise before its own run starts. Use the
 * same timestamp tolerance as pending-turn replay, and never claim another
 * session's events as the current run. Answer continuations use their own anchor. */
export function belongsToNewChatTurn(event: ChatAguiStreamEvent, sessionId: string, createdAt: string) {
  const thread = aguiEventThreadId(event);
  if (thread && thread !== sessionId) return false;
  const timestamp = aguiEventMillis(event);
  const submitted = Date.parse(createdAt);
  return timestamp === null || !Number.isFinite(submitted) || timestamp >= submitted - liveAguiStartToleranceMs;
}

export const activeChatReplayPendingTurnMaxAgeMs = 30 * 60_000;

export function aguiEventType(event: TranscriptAguiEvent) {
  if (typeof event.type === "string") return event.type;
  if ("eventName" in event && typeof event.eventName === "string") return event.eventName;
  return "";
}

export function aguiEventTime(event: TranscriptAguiEvent) {
  if ("occurredAt" in event && typeof event.occurredAt === "string") return event.occurredAt;
  if ("timestamp" in event && typeof event.timestamp === "number") return new Date(event.timestamp).toISOString();
  return new Date().toISOString();
}

export function aguiEventRunId(event: TranscriptAguiEvent) {
  if ("runId" in event && typeof event.runId === "string") return event.runId;
  if ("runId" in event && typeof event.runId === "string") return event.runId;
  return "stream";
}

export function aguiEventThreadId(event: TranscriptAguiEvent) {
  return "threadId" in event && typeof event.threadId === "string" ? event.threadId : "";
}

export function aguiEventSummary(event: TranscriptAguiEvent) {
  if ("delta" in event && typeof event.delta === "string" && event.delta.trim()) return event.delta;
  if ("content" in event && typeof event.content === "string" && event.content.trim()) return event.content;
  if ("message" in event && typeof event.message === "string" && event.message.trim()) return event.message;
  if ("toolCallName" in event && typeof event.toolCallName === "string") return event.toolCallName;
  if ("metadata" in event && event.metadata && typeof event.metadata === "object") {
    const metadata = event.metadata as Record<string, string>;
    return metadata.summary ?? metadata.skillName ?? ("outcome" in event && typeof event.outcome === "string" ? event.outcome : "event received");
  }
  return "event received";
}

export function aguiEventMillis(event: TranscriptAguiEvent) {
  if ("timestamp" in event && typeof event.timestamp === "number") return event.timestamp;
  const parsed = Date.parse(aguiEventTime(event));
  return Number.isNaN(parsed) ? null : parsed;
}

const reasoningEffortValues = new Set<ReasoningEffort>([
  "None",
  "Minimal",
  "Low",
  "Medium",
  "High",
  "XHigh",
  "Max",
  "Ultra",
]);

export function aguiReasoningEffort(events: TranscriptAguiEvent[]) {
  for (const event of events) {
    const directValue = "reasoningEffort" in event ? event.reasoningEffort : undefined;
    if (typeof directValue === "string" && reasoningEffortValues.has(directValue as ReasoningEffort)) {
      return directValue as ReasoningEffort;
    }
    if ("metadata" in event && event.metadata && typeof event.metadata === "object") {
      const metadataValue = (event.metadata as Record<string, unknown>).reasoningEffort;
      if (typeof metadataValue === "string" && reasoningEffortValues.has(metadataValue as ReasoningEffort)) {
        return metadataValue as ReasoningEffort;
      }
    }
  }
  return null;
}

export function aguiEventToolCallId(event: TranscriptAguiEvent) {
  return "toolCallId" in event && typeof event.toolCallId === "string" ? event.toolCallId : "";
}

export function aguiEventToolName(event: TranscriptAguiEvent) {
  return explicitAguiEventToolName(event) ?? "tool";
}

function explicitAguiEventToolName(event: TranscriptAguiEvent) {
  if ("toolCallName" in event && typeof event.toolCallName === "string" && event.toolCallName.trim()) {
    return event.toolCallName;
  }
  return null;
}

function updateToolCardName(card: ToolWorkCard, event: TranscriptAguiEvent) {
  const toolName = explicitAguiEventToolName(event);
  if (toolName) card.toolName = toolName;
}

/**
 * Copies optional tool identity/status metadata a transport may attach to a
 * tool lifecycle event. Hosts that only send call names leave these undefined
 * and fall back to `toolName`.
 */
function updateToolCardMeta(card: ToolWorkCard, event: TranscriptAguiEvent) {
  const record = event as unknown as Record<string, unknown>;
  const metadata = "metadata" in event && event.metadata && typeof event.metadata === "object"
    ? event.metadata as Record<string, unknown>
    : {};
  for (const key of ["toolId", "status"] as const) {
    const direct = record[key];
    const nested = metadata[key];
    const value = typeof direct === "string" ? direct : typeof nested === "string" ? nested : undefined;
    if (value && value.trim()) card[key] = value;
  }
  const flagged = record.isError ?? metadata.isError;
  if (typeof flagged === "boolean") card.isError = flagged;
  else if (flagged === "true") card.isError = true;
  else if (flagged === "false") card.isError = false;
}

export function aguiEventToolArgs(event: TranscriptAguiEvent) {
  return "toolCallArgs" in event ? event.toolCallArgs : undefined;
}

/** A host can provide a transport identity in any metadata namespace. */
function protocolEventId(metadata: Record<string, unknown>): string | null {
  const candidates = [metadata.protocol, ...Object.values(metadata)];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === "object" && "eventId" in candidate
        && typeof candidate.eventId === "string" && candidate.eventId) return candidate.eventId;
  }
  return null;
}

export function aguiEventStableKey(event: TranscriptAguiEvent): string | null {
  const metadata = "metadata" in event && event.metadata && typeof event.metadata === "object"
    ? event.metadata as Record<string, unknown> : {};
  const eventId = protocolEventId(metadata);
  if (eventId) {
    return JSON.stringify(["protocol", aguiEventThreadId(event), eventId]);
  }
  if ("id" in event && typeof event.id === "string" && event.id) {
    return JSON.stringify(["canonical", aguiEventThreadId(event), event.id]);
  }
  // Identical content can be two valid frames. Legacy frames without transport
  // identity are retained; only the very same in-memory object may be reused.
  return null;
}

export function mergeTranscriptAguiEvents<T extends TranscriptAguiEvent>(...sources: T[][]) {
  const seen = new Set<string>();
  const unkeyed = new WeakSet<object>();
  const merged: T[] = [];
  sources.flat().forEach((event) => {
    const key = aguiEventStableKey(event);
    if (key !== null) {
      if (seen.has(key)) return;
      seen.add(key);
    } else {
      if (unkeyed.has(event)) return;
      unkeyed.add(event);
    }
    merged.push(event);
  });
  const inputOrder = new Map(merged.map((event, index) => [event, index]));
  merged.sort((left, right) => (aguiEventMillis(left) ?? 0) - (aguiEventMillis(right) ?? 0));
  // Wall clocks are display data. An execution's source sequence is stronger
  // ordering evidence, especially when live frames overlap replay. Reorder only
  // its own slots so unrelated executions and unsequenced client markers keep
  // their positions. A resumed execution can restart its sequence at one.
  const executions = new Map<string, Array<{ index: number; event: T; sequence: number }>>();
  merged.forEach((event, index) => {
    const metadata = "metadata" in event ? event.metadata : undefined;
    const execution = metadataRecordWith(metadata, (record) => typeof record.executionId === "string" && typeof record.sourceSequence === "number");
    if (!execution || typeof execution.executionId !== "string" || !execution.executionId
      || typeof execution.sourceSequence !== "number" || !Number.isSafeInteger(execution.sourceSequence)) return;
    const key = JSON.stringify([aguiEventThreadId(event), execution.executionId]);
    const entries = executions.get(key) ?? [];
    entries.push({ index, event, sequence: execution.sourceSequence });
    executions.set(key, entries);
  });
  for (const entries of executions.values()) {
    const ordered = [...entries].sort((left, right) => left.sequence - right.sequence
      || inputOrder.get(left.event)! - inputOrder.get(right.event)!);
    entries.forEach((entry, index) => { merged[entry.index] = ordered[index]!.event; });
  }
  return merged;
}

function latestChatMessage(messages: ChatMessage[]) {
  return messages.length ? messages[messages.length - 1] : null;
}

function messageCreatedMillis(message: ChatMessage) {
  const parsed = Date.parse(message.createdAt);
  return Number.isNaN(parsed) ? null : parsed;
}

export function isRecentPendingUserTurn(messages: ChatMessage[], now = Date.now()) {
  const latestMessage = latestChatMessage(messages);
  if (!latestMessage || latestMessage.role !== "USER") return false;
  const createdMillis = messageCreatedMillis(latestMessage);
  if (createdMillis === null) return true;
  return now - createdMillis <= activeChatReplayPendingTurnMaxAgeMs;
}

function replayRunCodesForPendingUserTurn(
  events: TranscriptAguiEvent[],
  sessionId: string,
  messages: ChatMessage[],
) {
  const runCodes = new Set<string>();
  const latestMessage = latestChatMessage(messages);
  if (!latestMessage || latestMessage.role !== "USER") return runCodes;
  const latestUserMillis = messageCreatedMillis(latestMessage);
  const firstEventMillisByRun = new Map<string, number>();

  events.forEach((event) => {
    const threadId = aguiEventThreadId(event);
    if (threadId && threadId !== sessionId) return;
    const runId = aguiEventRunId(event);
    if (!runId || runId === "stream") return;
    const eventMillis = aguiEventMillis(event);
    if (eventMillis === null) return;
    const currentFirstMillis = firstEventMillisByRun.get(runId);
    if (currentFirstMillis === undefined || eventMillis < currentFirstMillis) {
      firstEventMillisByRun.set(runId, eventMillis);
    }
  });

  firstEventMillisByRun.forEach((firstEventMillis, runId) => {
    if (latestUserMillis === null || firstEventMillis >= latestUserMillis - liveAguiStartToleranceMs) {
      runCodes.add(runId);
    }
  });
  return runCodes;
}

export function openAguiProtocolRunCodes(events: TranscriptAguiEvent[], sessionId: string) {
  const terminalByRun = new Map<string, boolean>();
  events.forEach((event) => {
    const threadId = aguiEventThreadId(event);
    if (threadId && threadId !== sessionId) return;
    const runId = aguiEventRunId(event);
    if (!runId || runId === "stream") return;
    const type = aguiEventType(event).toUpperCase();
    if (type === "CUSTOM" && "name" in event && typeof event.name === "string" && event.name.endsWith(".presentation.incomplete")) return;
    if (!terminalByRun.has(runId)) terminalByRun.set(runId, false);
    if (isAguiExecutionTerminalEvent(event)) {
      terminalByRun.set(runId, true);
    }
  });
  return new Set(
    Array.from(terminalByRun.entries())
      .filter(([, terminal]) => !terminal)
      .map(([runId]) => runId),
  );
}

function knownTranscriptRunCodes(
  messages: ChatMessage[],
  liveAnchorMessageCodes: Record<string, string>,
  replayRunCodes: Set<string>,
) {
  const runCodes = new Set<string>();
  messages.forEach((message) => {
    if (message.runId) runCodes.add(message.runId);
  });
  Object.keys(liveAnchorMessageCodes).forEach((runId) => {
    if (runId && runId !== "stream") runCodes.add(runId);
  });
  replayRunCodes.forEach((runId) => runCodes.add(runId));
  return runCodes;
}

export function filterTranscriptAguiEventsForSession(
  events: TranscriptAguiEvent[],
  sessionId: string,
  messages: ChatMessage[],
  liveAnchorMessageCodes: Record<string, string>,
) {
  const runCodes = knownTranscriptRunCodes(
    messages,
    liveAnchorMessageCodes,
    replayRunCodesForPendingUserTurn(events, sessionId, messages),
  );
  if (!sessionId || !runCodes.size) return [];
  return events.filter((event) => {
    const threadId = aguiEventThreadId(event);
    if (threadId && threadId !== sessionId) return false;
    return runCodes.has(aguiEventRunId(event)) || runCodes.has(historyEventRunId(event));
  });
}

function stringifyPreview(value: unknown) {
  if (value == null || value === "") return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function formatJsonBlockValue(value: unknown) {
  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return stringifyPreview(value);
}

export function appendReasoningDelta(content: string, delta: string) {
  if (!content) return delta;
  if (!delta) return content;
  if (/\s$/.test(content) || /^[\s.,;:!?)]/.test(delta)) return `${content}${delta}`;
  return `${content} ${delta}`;
}

/**
 * Localized, human-readable action title for a tool call (e.g.
 * "执行命令 cargo test" / "Run command cargo test"). Never returns a raw id.
 */
export function toolSummaryLabel(toolName: string, args: unknown, locale?: string) {
  return presentToolCall(toolName, args, { locale }).title;
}

function commandArgumentPreview(value: string, shellScript = false) {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return "''";
  if (shellScript || /^[A-Za-z0-9_@%+=:,./-]+$/.test(normalized)) return normalized;
  if (!normalized.includes("'")) return `'${normalized}'`;
  return JSON.stringify(normalized);
}

/**
 * Builds a compact, human-readable command line for command tools. This is a
 * display preview only; it must never be executed or used to reconstruct args.
 */
export function toolCommandLinePreview(rawToolName: string, rawArgs: unknown, maxLength = 180) {
  const { toolName, args } = unwrapGatewayToolCall(rawToolName, rawArgs);
  const normalized = toolName.trim().toLowerCase().replace(/[.-]/g, "_");
  if (!/^(?:command_exec|command_execution|bash_exec|system_command_exec)$/.test(normalized)) return "";
  const rootPayload = parseToolPayload(args);
  if (!rootPayload) return "";
  const targetPayload = Array.isArray(rootPayload.items) && rootPayload.items.length === 1 && Object.keys(rootPayload).length === 1
    ? parseToolPayload(rootPayload.items[0])
    : rootPayload;
  const extracted = extractCommandText(targetPayload);
  if (!extracted) return "";
  const firstLine = extracted
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#")) ?? extracted;
  return truncateLabel(firstLine.replace(/\s+/g, " ").trim(), maxLength);
}

/**
 * Normalizes a tool id or a host-supplied label so the two can be compared for
 * identity: case, surrounding whitespace and `_`/`-`/space separators are all
 * ignored, so `Tool_Search`, `tool search` and `tool_search` collapse together.
 */
export function normalizeToolNameIdentity(value: string | undefined | null): string {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[\s_-]+/g, "") : "";
}

/**
 * True when a host-supplied display name carries no information because it is
 * the raw tool id echoed back (or the gateway envelope id, compared through the
 * unwrapped inner tool name) — callers must fall back to the presenter title.
 * An empty/blank host name is treated the same way.
 */
export function isRawToolNameOverride(
  rawToolName: string,
  hostName: string | undefined,
  rawArgs?: unknown,
): boolean {
  if (typeof hostName !== "string" || !hostName.trim()) return true;
  const host = normalizeToolNameIdentity(hostName);
  if (!host) return true;
  const trimmed = typeof rawToolName === "string" ? rawToolName.trim() : "";
  if (!trimmed) return false;
  const { toolName } = unwrapGatewayToolCall(trimmed, rawArgs);
  return host === normalizeToolNameIdentity(toolName) || host === normalizeToolNameIdentity(trimmed);
}

/**
 * Compact summary for a tool row inside a grouped run. A host-supplied display
 * name still wins, but only when it is actually readable: a name that merely
 * echoes the raw tool id is ignored in favor of the presenter title. The
 * argument subject is always parsed by the presenter.
 */
export function toolCompactLabel(rawToolName: string, rawArgs: unknown, displayName?: string, locale?: string) {
  const presentation = presentToolCall(rawToolName, rawArgs, { locale });
  const hostName = displayName?.trim();
  const label = hostName && !isRawToolNameOverride(rawToolName, hostName, rawArgs)
    ? hostName
    : presentation.title;
  const { toolName: unwrappedName } = unwrapGatewayToolCall(typeof rawToolName === "string" ? rawToolName : "", rawArgs);
  if (unwrappedName.trim().toLowerCase() === "tool_execute" || !isValidToolIdentifier(unwrappedName)) {
    return label;
  }
  const subject = presentation.subject;
  if (!subject || label.includes(subject)) return label;
  return `${label} ${subject}`;
}

/**
 * Localized, human-readable tool title. Never returns a raw tool id: a host
 * display name that only echoes the tool id is ignored.
 */
export function toolDisplayName(
  toolName: string,
  args: unknown = undefined,
  displayName?: string,
  locale?: string,
) {
  const hostName = displayName?.trim();
  if (hostName && !isRawToolNameOverride(toolName, hostName, args)) return hostName;
  return presentToolCall(toolName, args, { locale }).title;
}

function subagentNameFromArgs(value: unknown): string {
  const payload = parseToolPayload(value);
  if (payload) {
    for (const key of ["agentName", "agent_name", "subagentName", "subagent_name", "agentType", "agent_type", "agent", "subagent", "name", "target"]) {
      const candidate = payload[key];
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    }
  }
  if (typeof value === "string") {
    const raw = value.trim();
    if (!raw) return "";
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "string" && parsed.trim()) return parsed.trim();
    } catch {
      if (!/[{}\[\]]/.test(raw)) return raw;
    }
  }
  return "";
}

function subagentNameFromEvent(event: TranscriptAguiEvent): string {
  const name = subagentNameFromArgs(event);
  if (name) return name;
  return "subagentName" in event && typeof event.subagentName === "string" ? event.subagentName.trim() : "";
}

function activityLines(event: TranscriptAguiEvent) {
  const delta = "delta" in event ? event.delta : undefined;
  if (typeof delta === "string") return delta.trim() ? [delta] : [];
  if (!Array.isArray(delta)) return [];

  return delta
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        const value = (item as { value?: unknown }).value;
        return typeof value === "string" ? value : stringifyPreview(value);
      }
      return stringifyPreview(item);
    })
    .filter(Boolean);
}

function reasoningCardKey(event: TranscriptAguiEvent) {
  return `${aguiEventRunId(event)}:reasoning`;
}

function createReasoningCard(
  cards: Map<string, ReasoningWorkCard>,
  activeCardIdsByRun: Map<string, string>,
  latestCardIdsByRun: Map<string, string>,
  sequenceByRun: Map<string, number>,
  event: TranscriptAguiEvent,
) {
  const runId = aguiEventRunId(event);
  const sequence = (sequenceByRun.get(runId) ?? 0) + 1;
  sequenceByRun.set(runId, sequence);
  const key = `${reasoningCardKey(event)}:${sequence}`;
  const card = {
    content: "",
    ended: false,
    endMillis: null,
    firstMillis: aguiEventMillis(event) ?? Date.now(),
    id: key,
    runId,
    summary: "",
    toolCards: [],
  };
  cards.set(key, card);
  activeCardIdsByRun.set(runId, key);
  latestCardIdsByRun.set(runId, key);
  return card;
}

function activeReasoningCard(
  cards: Map<string, ReasoningWorkCard>,
  activeCardIdsByRun: Map<string, string>,
  event: TranscriptAguiEvent,
) {
  const activeCardId = activeCardIdsByRun.get(aguiEventRunId(event));
  if (!activeCardId) return null;
  return cards.get(activeCardId) ?? null;
}

function ensureReasoningCard(
  cards: Map<string, ReasoningWorkCard>,
  activeCardIdsByRun: Map<string, string>,
  latestCardIdsByRun: Map<string, string>,
  sequenceByRun: Map<string, number>,
  event: TranscriptAguiEvent,
  options?: { forceNew?: boolean },
) {
  if (!options?.forceNew) {
    const existing = activeReasoningCard(cards, activeCardIdsByRun, event);
    if (existing) return existing;
  }
  return createReasoningCard(cards, activeCardIdsByRun, latestCardIdsByRun, sequenceByRun, event);
}

function endReasoningCard(
  cards: Map<string, ReasoningWorkCard>,
  activeCardIdsByRun: Map<string, string>,
  latestCardIdsByRun: Map<string, string>,
  sequenceByRun: Map<string, number>,
  event: TranscriptAguiEvent,
) {
  const card = ensureReasoningCard(cards, activeCardIdsByRun, latestCardIdsByRun, sequenceByRun, event);
  card.ended = true;
  card.endMillis = aguiEventMillis(event) ?? card.endMillis;
  if (aguiEventType(event).toUpperCase() === "REASONING_END") {
    activeCardIdsByRun.delete(aguiEventRunId(event));
  }
  return card;
}

function ensureToolCard(
  cards: Map<string, ToolWorkCard>,
  reasoningCards: Map<string, ReasoningWorkCard>,
  latestReasoningCardIdsByRun: Map<string, string>,
  event: TranscriptAguiEvent,
) {
  const toolCallId = aguiEventToolCallId(event);
  if (!toolCallId) return null;
  // Approval resumes have a new transport execution ID but retain the logical
  // run and parent invocation. Update the original card across that boundary.
  const key = `${historyEventRunId(event)}:${toolCallId}`;
  const existing = cards.get(key);
  if (existing) return existing;
  const toolName = aguiEventToolName(event);
  const parentReasoningId = latestReasoningCardIdsByRun.get(aguiEventRunId(event)) ?? null;
  const card: ToolWorkCard = {
    args: aguiEventToolArgs(event),
    ended: false,
    firstMillis: aguiEventMillis(event) ?? Date.now(),
    id: key,
    logs: [],
    parentReasoningId,
    result: "",
    runId: aguiEventRunId(event),
    started: false,
    toolCallId,
    toolName,
  };
  cards.set(key, card);
  if (parentReasoningId) {
    const reasoningCard = reasoningCards.get(parentReasoningId);
    if (reasoningCard) reasoningCard.toolCards.push(card);
  }
  return card;
}

export function buildAguiUserWorkCards(events: TranscriptAguiEvent[]): AguiUserWorkCard[] {
  const reasoningCards = new Map<string, ReasoningWorkCard>();
  const activeReasoningCardIdsByRun = new Map<string, string>();
  const latestReasoningCardIdsByRun = new Map<string, string>();
  const reasoningSequenceByRun = new Map<string, number>();
  const toolCards = new Map<string, ToolWorkCard>();
  const pendingSubagentNamesByRun = new Map<string, string[]>();
  const queuedSubagentToolIds = new Set<string>();

  events.forEach((event) => {
    const type = aguiEventType(event).toUpperCase();

    if (type === "REASONING_START") {
      ensureReasoningCard(reasoningCards, activeReasoningCardIdsByRun, latestReasoningCardIdsByRun, reasoningSequenceByRun, event, { forceNew: true });
      return;
    }
    if (type === "REASONING_MESSAGE_START") {
      const activeCard = activeReasoningCard(
        reasoningCards,
        activeReasoningCardIdsByRun,
        event,
      );
      ensureReasoningCard(
        reasoningCards,
        activeReasoningCardIdsByRun,
        latestReasoningCardIdsByRun,
        reasoningSequenceByRun,
        event,
        { forceNew: Boolean(activeCard?.ended || activeCard?.content.trim()) },
      );
      return;
    }
    if (type === "REASONING_MESSAGE_CONTENT") {
      const card = ensureReasoningCard(reasoningCards, activeReasoningCardIdsByRun, latestReasoningCardIdsByRun, reasoningSequenceByRun, event);
      const delta = "delta" in event && typeof event.delta === "string" ? event.delta : "";
      card.summary = appendReasoningDelta(card.summary, delta);
      return;
    }
    if (type === "REASONING_TEXT_CONTENT") {
      const card = ensureReasoningCard(reasoningCards, activeReasoningCardIdsByRun, latestReasoningCardIdsByRun, reasoningSequenceByRun, event);
      const delta = "delta" in event && typeof event.delta === "string" ? event.delta : "";
      card.content = appendReasoningDelta(card.content, delta);
      return;
    }
    if (type === "REASONING_END" || type === "REASONING_MESSAGE_END") {
      endReasoningCard(reasoningCards, activeReasoningCardIdsByRun, latestReasoningCardIdsByRun, reasoningSequenceByRun, event);
      return;
    }

    if (["SUBAGENT_STARTED", "SUBAGENT_FINISHED", "SUBAGENT_ERROR"].includes(type)
      && "subagentRunId" in event && typeof event.subagentRunId === "string") {
      // Presentation only: preserve the native source event and reuse existing
      // delegated-work cards without emitting a second tool protocol lifecycle.
      const card = ensureToolCard(toolCards, reasoningCards, latestReasoningCardIdsByRun, {
        ...event, toolCallId: "subagent:" + event.subagentRunId,
        toolCallName: "toolName" in event && typeof event.toolName === "string" ? event.toolName : "Agent",
      });
      if (!card) return;
      if (type === "SUBAGENT_STARTED") {
        const pendingNames = pendingSubagentNamesByRun.get(aguiEventRunId(event)) ?? [];
        const eventName = subagentNameFromEvent(event);
        const matchingNameIndex = eventName ? pendingNames.indexOf(eventName) : -1;
        card.subagentName = eventName || pendingNames.shift() || "";
        if (matchingNameIndex >= 0) pendingNames.splice(matchingNameIndex, 1);
      }
      card.started ||= type === "SUBAGENT_STARTED";
      card.ended ||= type !== "SUBAGENT_STARTED";
      if ("description" in event && typeof event.description === "string" && !/^delegated child agent\.?$/i.test(event.description.trim())) card.result = event.description;
      if ("message" in event && typeof event.message === "string" && !/^delegated child agent\.?$/i.test(event.message.trim())) card.result = event.message;
      return;
    }

    if (type === "TOOL_CALL_START" || type === "TOOL_CALL_ARGS") {
      const card = ensureToolCard(toolCards, reasoningCards, latestReasoningCardIdsByRun, event);
      if (!card) return;
      card.started = card.started || type === "TOOL_CALL_START";
      updateToolCardName(card, event);
      updateToolCardMeta(card, event);
      const args = aguiEventToolArgs(event);
      if (args !== undefined) card.args = args;
      const argumentDelta = "delta" in event && typeof event.delta === "string"
        ? event.delta
        : null;
      if (type === "TOOL_CALL_ARGS" && argumentDelta !== null) {
        const previous = typeof card.args === "string"
          ? card.args
          : card.args == null
            ? ""
            : JSON.stringify(card.args);
        const combined = `${previous}${argumentDelta}`;
        try {
          card.args = JSON.parse(combined);
        } catch {
          card.args = combined;
        }
      }
      const queuedToolKey = `${card.runId}:${card.toolCallId}`;
      if (card.toolName.toLowerCase() === "agent_spawn" && !queuedSubagentToolIds.has(queuedToolKey)) {
        const subagentName = subagentNameFromArgs(card.args);
        if (subagentName) {
          const pendingNames = pendingSubagentNamesByRun.get(card.runId) ?? [];
          pendingNames.push(subagentName);
          pendingSubagentNamesByRun.set(card.runId, pendingNames);
          queuedSubagentToolIds.add(queuedToolKey);
        }
      }
      return;
    }
    if (type === "ACTIVITY_SNAPSHOT" && "activityType" in event && typeof event.activityType === "string" && (event.activityType === TOOL_BATCH_ACTIVITY_TYPE || event.activityType.endsWith(".tool.batch"))) {
      const snapshot = parseToolBatchSnapshot("content" in event ? event.content : null);
      if (!snapshot) return;
      const card = ensureToolCard(toolCards, reasoningCards, latestReasoningCardIdsByRun, {
        ...event, toolCallId:snapshot.toolCallId, toolCallName:snapshot.toolName,
      });
      // A replayed/late pause cannot overwrite a final result. Snapshots also
      // reconstruct the card when reconnect starts after its original START.
      if (card && !card.ended && (!card.batchRevision || newerBatchRevision(snapshot.revision, card.batchRevision))) {
        card.batchRevision = snapshot.revision;
        card.started = true;
        card.args = snapshot.arguments;
        card.result = JSON.stringify(snapshot.output);
      }
      return;
    }
    if (type === "ACTIVITY_SNAPSHOT" && "activityType" in event && typeof event.activityType === "string" && event.activityType.endsWith(".tool.progress")) {
      const content = "content" in event && event.content && typeof event.content === "object" ? event.content as Record<string, unknown> : {};
      if (typeof content.toolCallId !== "string" || typeof content.line !== "string") return;
      const card = ensureToolCard(toolCards, reasoningCards, latestReasoningCardIdsByRun, {
        ...event, toolCallId: content.toolCallId,
        toolCallName: typeof content.toolName === "string" ? content.toolName : "tool",
      });
      if (card) card.logs.push(content.line);
      return;
    }
    if (type === "ACTIVITY_DELTA") {
      const card = ensureToolCard(toolCards, reasoningCards, latestReasoningCardIdsByRun, event);
      if (!card) return;
      card.logs.push(...activityLines(event));
      return;
    }
    if (type === "TOOL_CALL_RESULT") {
      const card = ensureToolCard(toolCards, reasoningCards, latestReasoningCardIdsByRun, event);
      if (!card) return;
      updateToolCardName(card, event);
      updateToolCardMeta(card, event);
      const result = "content" in event && typeof event.content === "string" ? event.content : "";
      card.result = result || aguiEventSummary(event);
      card.ended = true;
      return;
    }
    if (type === "TOOL_CALL_END") {
      const card = ensureToolCard(toolCards, reasoningCards, latestReasoningCardIdsByRun, event);
      // A protocol with execution metadata closes the argument stream before
      // execution; other transports can use END as their terminal marker.
      const native = "metadata" in event && event.metadata && typeof event.metadata === "object"
        && (Boolean("execution" in event.metadata && event.metadata.execution && typeof event.metadata.execution === "object")
          || Boolean(metadataRecordWith(event.metadata, (item) => item !== event.metadata && (typeof item.runId === "string" || typeof item.executionId === "string"))));
      if (card) updateToolCardMeta(card, event);
      if (card && !native) card.ended = true;
    }
  });

  const toolGroupCards = new Map<string, ToolGroupWorkCard>();
  Array.from(toolCards.values())
    .filter((value) => value.started)
    .forEach((toolCard) => {
      const groupKey = `${toolCard.runId}:tool-group:${toolCard.parentReasoningId ?? "unassigned"}`;
      const existing = toolGroupCards.get(groupKey);
      if (existing) {
        existing.toolCards.push(toolCard);
        existing.firstMillis = Math.min(existing.firstMillis, toolCard.firstMillis);
        return;
      }
      toolGroupCards.set(groupKey, {
        isCurrentPhase: (latestReasoningCardIdsByRun.get(toolCard.runId) ?? null) === toolCard.parentReasoningId,
        firstMillis: toolCard.firstMillis,
        id: groupKey,
        runId: toolCard.runId,
        toolCards: [toolCard],
      });
    });

  return [
    ...Array.from(reasoningCards.values())
      .filter((value) => value.content.trim() || value.summary.trim() || value.toolCards.length > 0 || !value.ended)
      .map((value) => ({ kind: "reasoning" as const, value })),
    ...Array.from(toolGroupCards.values())
      .map((value) => ({
        kind: "toolGroup",
        value,
      } as AguiUserWorkCard)),
  ].sort((left, right) => left.value.firstMillis - right.value.firstMillis);
}

function aguiRunsWithWorkDetails(events: TranscriptAguiEvent[], limit: number) {
  const runs = new Map<string, AguiWorkRun>();
  events.forEach((event) => {
    const runId = aguiEventRunId(event);
    if (!runId) return;
    const logicalRunId = historyEventRunId(event) || runId;
    const firstMillis = aguiEventMillis(event) ?? Date.now();
    const existing = runs.get(logicalRunId);
    if (existing) {
      existing.events.push(event);
      existing.firstMillis = Math.min(existing.firstMillis, firstMillis);
      return;
    }
    runs.set(logicalRunId, {
      events: [event],
      firstMillis,
      runId,
    });
  });

  return Array.from(runs.values())
    .filter((run) => (
      buildAguiUserWorkCards(run.events).length > 0
      || run.events.some(event => aguiEventType(event).toUpperCase().startsWith("TEXT_MESSAGE_"))
      || buildAguiRunNotices(run.events).length > 0
      || !run.events.some((event) => {
        return isAguiExecutionTerminalEvent(event);
      })
    ))
    .sort((left, right) => left.firstMillis - right.firstMillis)
    .slice(-limit);
}

function userMessageCodeBeforeIndex(messages: ChatMessage[], startIndex: number) {
  for (let index = startIndex; index >= 0; index -= 1) {
    if (messages[index].role === "USER") return messages[index].messageId;
  }
  return "";
}

function anchorMessageCodeForAguiRun(
  messages: ChatMessage[],
  runId: string,
  liveAnchorMessageCodes: Record<string, string>,
  events: TranscriptAguiEvent[] = [],
) {
  const liveAnchorMessageCode = liveAnchorMessageCodes[runId] ?? "";
  if (liveAnchorMessageCode && messages.some((message) => message.messageId === liveAnchorMessageCode)) {
    return liveAnchorMessageCode;
  }
  const nativeIds = new Set(events.map(historyEventRunId).filter(Boolean));
  nativeIds.add(runId);
  // A failed run may have no assistant message. Its user message still owns
  // the failure; never attach that historical error to the latest question.
  const user = messages.find(message => message.role === "USER"
    && (nativeIds.has(message.runId ?? "") || nativeIds.has(message.history?.run?.id ?? "")));
  if (user) return user.messageId;
  const textIds = new Set(events.flatMap(event => "messageId" in event ? [event.messageId] : []));
  const assistantIndex = messages.findIndex((message) => (
    message.role === "ASSISTANT" && (message.runId === runId || nativeIds.has(message.runId ?? "") || textIds.has(message.messageId))
  ));
  if (assistantIndex === 0) return messages[0].messageId;
  if (assistantIndex > 0) {
    const previousMessage = messages[assistantIndex - 1];
    if (previousMessage.role === "ASSISTANT") return previousMessage.messageId;
    return userMessageCodeBeforeIndex(messages, assistantIndex - 1);
  }
  const started = events.map(aguiEventMillis).filter((value): value is number => value !== null);
  const firstMillis = started.length ? Math.min(...started) : null;
  if (firstMillis !== null) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      // Timestamp matching is only for legacy messages without run identity.
      if (message.role === "USER" && !message.runId && !message.history?.run
        && Date.parse(message.createdAt) <= firstMillis) return message.messageId;
    }
  }
  return "";
}

export function aguiWorkRailsByMessageCode(
  messages: ChatMessage[],
  events: TranscriptAguiEvent[],
  liveAnchorMessageCodes: Record<string, string>,
  recentWorkRunLimit: number,
) {
  const rails = new Map<string, AguiWorkRun[]>();
  aguiRunsWithWorkDetails(events, recentWorkRunLimit).forEach((run) => {
    const messageId = anchorMessageCodeForAguiRun(messages, run.runId, liveAnchorMessageCodes, run.events);
    if (!messageId) return;
    const current = rails.get(messageId) ?? [];
    current.push(run);
    rails.set(messageId, current);
  });
  return rails;
}

export function buildTranscriptPresentation(args: {
  debugOptions?: ChatDebugOptions;
  liveAguiAnchorMessageCodes?: Record<string, string>;
  liveAguiEvents?: ChatAguiStreamEvent[];
  liveAguiPendingAnchorMessageCode?: string;
  liveAguiPending?: boolean;
  messages: ChatMessage[];
  protocolEvents?: ChatAguiStreamEvent[];
  sessionId: string;
}) {
  const liveEvents = args.liveAguiEvents ?? [];
  const protocolEvents = args.protocolEvents ?? [];
  const mergedEvents = mergeTranscriptAguiEvents(protocolEvents, liveEvents);
  const liveAnchorMessageCodes = replayNoticeAnchorMessageCodes(mergedEvents, args.sessionId, args.messages);
  Object.entries(args.liveAguiAnchorMessageCodes ?? {}).forEach(([runId, messageId]) => {
    if (args.messages.some((message) => message.messageId === messageId)) {
      liveAnchorMessageCodes[runId] = messageId;
    }
  });
  const recentTurnLimit = args.debugOptions?.recentTurnLimit ?? 5;
  const debugEventTypes = args.debugOptions?.debugEventTypes ?? [];
  const transcriptAguiEvents = args.liveAguiPending && !protocolEvents.length && !liveEvents.length
    ? []
    : filterTranscriptAguiEventsForSession(
      mergedEvents,
      args.sessionId,
      args.messages,
      liveAnchorMessageCodes,
    );
  const waitingForModelAnchorMessageCode = (() => {
    if (!args.liveAguiPending || !args.sessionId) return "";
    // Only the current transport's events can acknowledge a pending request.
    // Replayed RUN_STARTED frames may belong to a previous execution, including
    // the interrupted execution that this request is about to resume.
    if (filterTranscriptAguiEventsForSession(liveEvents, args.sessionId, args.messages, liveAnchorMessageCodes)
      .some(isAguiRequestProgressEvent)) return "";
    const pendingAnchor = args.liveAguiPendingAnchorMessageCode ?? "";
    if (pendingAnchor && args.messages.some((message) => message.messageId === pendingAnchor)) {
      return pendingAnchor;
    }
    for (let index = args.messages.length - 1; index >= 0; index -= 1) {
      const message = args.messages[index];
      if (message.sessionId === args.sessionId && message.role === "USER") {
        return message.messageId;
      }
    }
    return "";
  })();
  const workRailsByMessageCode = aguiWorkRailsByMessageCode(
    args.messages,
    transcriptAguiEvents,
    liveAnchorMessageCodes,
    recentTurnLimit,
  );
  const debugEventsByRunCode = new Map<string, TranscriptAguiEvent[]>();
  if (debugEventTypes.length) {
    transcriptAguiEvents.forEach((event) => {
      const type = aguiEventType(event).toUpperCase();
      if (!debugEventTypes.includes(type)) return;
      const runId = aguiEventRunId(event);
      const current = debugEventsByRunCode.get(runId) ?? [];
      current.push(event);
      debugEventsByRunCode.set(runId, current);
    });
  }
  return {
    debugEventsByRunCode,
    waitingForModelAnchorMessageCode,
    workRailsByMessageCode,
  } satisfies TranscriptPresentation;
}

function replayNoticeAnchorMessageCodes(
  events: TranscriptAguiEvent[],
  sessionId: string,
  messages: ChatMessage[],
) {
  const anchors: Record<string, string> = {};
  const runs = new Map<string, TranscriptAguiEvent[]>();
  events.forEach((event) => {
    // Unknown replay runs need an explicit session match, not only a timestamp.
    if (!sessionId || aguiEventThreadId(event) !== sessionId) return;
    const runId = aguiEventRunId(event);
    if (!runId || runId === "stream") return;
    const runEvents = runs.get(runId) ?? [];
    runEvents.push(event);
    runs.set(runId, runEvents);
  });
  runs.forEach((runEvents, runId) => {
    if (!buildAguiRunNotices(runEvents).length) return;
    const startedAt = aguiEventMillis(runEvents[0]);
    if (startedAt === null) return;
    // A failed run may have no assistant message and user messages have no runId.
    // Restore its original turn (including answer continuations), not the latest user turn.
    const anchor = [...messages].reverse().find((message) => (
      message.sessionId === sessionId
      && (messageCreatedMillis(message) ?? Infinity) <= startedAt
    ));
    if (anchor) anchors[runId] = anchor.messageId;
  });
  return anchors;
}

export function buildMockStreamingEvents(
  sessionId: string,
  runId: string,
  assistantMessageId: string,
  assistantContent: string,
) {
  const startedAt = Date.now();
  const reasoningContent = "Reviewing session context and preparing a response.";
  const toolCallId = `${runId}-tool-1`;
  const chunks = assistantContent.match(/.{1,18}/g) ?? [assistantContent];
  const events: ChatAguiStreamEvent[] = [
    { type: "RUN_STARTED", threadId: sessionId, runId: runId, timestamp: startedAt },
    { type: "REASONING_START", threadId: sessionId, runId: runId, messageId: `${runId}-reasoning`, timestamp: startedAt + 1 },
    { type: "REASONING_MESSAGE_START", threadId: sessionId, runId: runId, messageId: `${runId}-reasoning`, timestamp: startedAt + 2 },
    { type: "REASONING_MESSAGE_CONTENT", threadId: sessionId, runId: runId, messageId: `${runId}-reasoning`, delta: reasoningContent, timestamp: startedAt + 3 },
    { type: "REASONING_MESSAGE_END", threadId: sessionId, runId: runId, messageId: `${runId}-reasoning`, timestamp: startedAt + 4 },
    { type: "REASONING_END", threadId: sessionId, runId: runId, messageId: `${runId}-reasoning`, timestamp: startedAt + 5 },
    { type: "TOOL_CALL_START", threadId: sessionId, runId: runId, toolCallId, toolCallName: "context.inspect", toolCallArgs: {}, timestamp: startedAt + 6 },
    { type: "TOOL_CALL_RESULT", threadId: sessionId, runId: runId, toolCallId, toolCallName: "context.inspect", content: "Context loaded.", timestamp: startedAt + 7 },
    { type: "TOOL_CALL_END", threadId: sessionId, runId: runId, toolCallId, timestamp: startedAt + 8 },
    { type: "TEXT_MESSAGE_START", threadId: sessionId, runId: runId, messageId: assistantMessageId, role: "assistant", timestamp: startedAt + 9 },
    ...chunks.map((delta, index) => ({
      type: "TEXT_MESSAGE_CONTENT" as const,
      threadId: sessionId,
      runId: runId,
      messageId: assistantMessageId,
      delta,
      timestamp: startedAt + 10 + index,
    })),
    { type: "TEXT_MESSAGE_END", threadId: sessionId, runId: runId, messageId: assistantMessageId, timestamp: startedAt + 11 + chunks.length },
  ];
  return events;
}

export function summarizeReasoning(card: ReasoningWorkCard) {
  return deriveReasoningPreview(card.summary);
}

export function describeDebugEvent(
  event: TranscriptAguiEvent,
  options?: string | FormatTimeOptions,
) {
  return `${aguiEventType(event)} · ${formatTime(aguiEventTime(event), options)} · ${aguiEventSummary(event)}`;
}

/** Replay and live streams share the same maintenance lock lifecycle. */
export function contextCompactionInProgress(events: ChatAguiStreamEvent[], runId: string): boolean {
  if (!runId) return false;
  return buildAguiRunNotices(events.filter(event => event.runId === runId))
    .some(notice => notice.kind === "compaction" && (notice.status === "started" || notice.status === "requested"));
}

/** Restore maintenance notices and failed run outcomes from history. */
export function historyCompactionEvents(history: SessionHistory): ChatAguiStreamEvent[] {
  const steps = history.records.steps.filter(step => step.name === CONTEXT_COMPACTION_STEP || step.name.endsWith(".context.compaction"));
  const output: ChatAguiStreamEvent[] = [];
  const runs = new Map(history.runs.map(run => [run.id, run]));
  const started = new Set<string>();
  const lastStepTime = new Map<string, number>();
  for (const step of steps) {
    const run = runs.get(step.runId);
    const base = { runId: step.runId, threadId: history.sessionId };
    if (!started.has(step.runId)) {
      output.push({ ...base, id: `history-run:${step.runId}:started`, type: "RUN_STARTED", timestamp: run?.startedAtMs ?? step.startedAtMs });
      started.add(step.runId);
    }
    output.push({ ...base, id: `history-compaction:${step.id}:started`, type: "CUSTOM", name: "agent.memory.compaction.started", value: {}, timestamp: step.startedAtMs });
    if (step.status !== "Running") output.push({ ...base, id: `history-compaction:${step.id}:finished`, type: "CUSTOM", name: step.status === "Completed" ? "agent.memory.compaction.completed" : "agent.memory.compaction.failed", value: step.compaction ?? {}, timestamp: step.finishedAtMs ?? step.startedAtMs });
    lastStepTime.set(step.runId, Math.max(lastStepTime.get(step.runId) ?? 0, step.finishedAtMs ?? step.startedAtMs));
  }
  for (const run of history.runs) {
    if (!started.has(run.id) && run.status !== "Failed") continue;
    const base = { runId: run.id, threadId: history.sessionId };
    if (!started.has(run.id)) output.push({ ...base, id: `history-run:${run.id}:started`, type: "RUN_STARTED", timestamp: run.startedAtMs });
    const timestamp = run.finishedAtMs ?? lastStepTime.get(run.id) ?? run.startedAtMs;
    if (run.status === "Failed") {
      output.push({ ...base, id: `history-run:${run.id}:finished`, type: "RUN_ERROR", code: "HISTORY_RUN_ERROR", message: run.error ?? "", timestamp });
    } else if (!["Running", "Waiting"].includes(run.status)) {
      output.push({ ...base, id: `history-run:${run.id}:finished`, type: "RUN_FINISHED", timestamp });
    }
  }
  return mergeTranscriptAguiEvents([], output) as ChatAguiStreamEvent[];
}
