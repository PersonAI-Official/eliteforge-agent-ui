import type { ChatAnnotation, ChatAnnotationLabels } from "./annotationTypes";
import type { ComposerRunningSubmitMode, ComposerSubmitMode, ComposerAttachmentKind, ComposerAttachment, ComposerSuggestion, ComposerSuggestionLabels, ComposerProps } from "@personai/agent-ui-composer-core";
import type { ActionMetadata } from "@personai/agent-ui-a2ui-core";
import type { ChatA2uiState, ChatA2uiActionInput } from "./a2ui";
import type { ChatArtifacts } from "./artifacts";
import type { ChatHistoryLabels, HistoryMessageView, HistoryQuery, SessionHistory } from "./history";
export type ChatSessionStatus = "ACTIVE" | "ARCHIVED";
export type ChatSessionSource = string;
export type ChatMessageRole = "USER" | "ASSISTANT";
export type ChatMessageChannel = string;
export type ChatRunningSubmitMode = ComposerRunningSubmitMode;
export type ChatSubmitMode = ComposerSubmitMode;

export class ChatAdapterError extends Error {
  readonly code?: string;
  readonly details?: unknown;
  readonly status?: number;
  /** Host guarantee: the input was rejected before persistence or execution. */
  readonly rejectedBeforeAdmission?: boolean;

  constructor(message: string, options: { code?: string; details?: unknown; status?: number; rejectedBeforeAdmission?: boolean } = {}) {
    super(message);
    this.name = "ChatAdapterError";
    this.code = options.code;
    this.details = options.details;
    this.status = options.status;
    this.rejectedBeforeAdmission = options.rejectedBeforeAdmission;
  }
}

export type ReasoningEffort =
  | "None"
  | "Minimal"
  | "Low"
  | "Medium"
  | "High"
  | "XHigh"
  | "Max"
  | "Ultra";

export interface ChatModelSelection {
  kind: "fixed" | "route" | "auto";
  providerId?: string | null;
  modelId?: string | null;
  routeId?: string | null;
}

export interface ChatSession {
  id: number | string;
  sessionId: string;
  userId?: string | null;
  groupId?: string | null;
  groupTitle?: string | null;
  displayName?: string | null;
  metadata?: Record<string, unknown>;
  title: string;
  status: ChatSessionStatus;
  lastRunId?: string | null;
  lastRunStatus?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatSessionGroup {
  groupId?: string | null;
  groupTitle: string;
  sessions: ChatSession[];
  pendingInteractionCount?: number;
  pendingInteractionSessionIds?: string[];
}

export interface CreateChatSessionInput {
  title?: string | null;
  groupId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateChatSessionInput {
  title: string;
}

/** Host-assigned identity; independent of the message's LLM role. */
export interface MessageSender {
  kind: string;
  id?: string;
  displayName?: string;
  avatarUrl?: string;
}

export interface MessageProvenance {
  sender: MessageSender;
  source?: string;
  correlation?: unknown;
}

export interface ChatMessage {
  /** Provider-supplied phase; omitted when the provider did not identify it. */
  phase?: string | null;
  /**
   * True when a live assistant message was soft-closed by
   * `CUSTOM("framework.message.aborted", { reason: "steered" })`. The card keeps
   * its partial content and must never be reopened by late frames.
   */
  interruptedBySteer?: boolean;
  annotations?: ChatAnnotation[];
  /** Display-only response to an interaction; never sent as another chat turn. */
  interactionResponse?: { toolCallId?: string; kind?: "form" | "question" | "approval"; summaryLabel?: string; requestId: string; answeredAt?: number; rows: { label: string; value: string }[]; approval?: ChatApprovalResponse };
  provenance?: MessageProvenance;
  /** Ordered A2UI protocol envelopes; persist alongside the message. */
  a2ui?: { messages: unknown[]; surfaceIds?: string[] };
  /** Flat delivered files; the host already merged, deduped and resolved actions. */
  artifacts?: ChatArtifacts;
  history?: HistoryMessageView;
  id: number | string;
  messageId: string;
  sessionId: string;
  runId?: string | null;
  role: ChatMessageRole;
  channel: ChatMessageChannel;
  actor: string;
  content: string;
  requestedSkills?: string[];
  attachments?: ChatMessageAttachment[];
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  createdAt: string;
}

/**
 * Framework-agnostic context for a host-provided chat tool result renderer
 * (`renderToolResult` in React, `#tool-result` in Vue). Hosts use it to render
 * a rich card for a tool call, for example a capability-provided `chat.tool-card`.
 */
export interface ChatToolResultRenderContext {
  /** Runtime tool name (call name) that produced the result. */
  toolName: string;
  /**
   * Canonical tool descriptor id (`tool.descriptor.id` on hosts that expose
   * one), available from persisted history records. Live-only calls may omit
   * it, so hosts should match against both `toolName` and `toolId`.
   */
  toolId?: string;
  /** Tool call id preserved from the event or history record. */
  toolCallId?: string;
  /** Parsed tool arguments, when the host can provide them. */
  args?: unknown;
  /** Raw tool result payload; empty string when the call produced no payload. */
  result: string;
  /** True when the completed tool call ended in failure. */
  isError?: boolean;
  /**
   * Execution status when known, e.g. `"Completed"`, `"Failed"`,
   * `"Interrupted"`, `"Running"`.
   */
  status?: string;
  /** Message owning the tool call, when the renderer knows one. */
  message?: ChatMessage;
}

/**
 * Framework-agnostic context for host content rendered below a message
 * (`renderMessageAddon` in React, `#message-addon` in Vue).
 */
export interface ChatMessageAddonContext {
  message: ChatMessage;
  /** True while the assistant message is still streaming. */
  isStreaming?: boolean;
  /** True when the message is a work-rail process step rendered without its identity header. */
  processMessage?: boolean;
}

export type ChatMessageAttachmentKind = ComposerAttachmentKind;

export interface ChatMessageAttachment extends ComposerAttachment {}

export interface ChatAttachmentLabels {
  attachments: string;
  annotationPreview: string;
}

export interface ChatAttachmentUploadInput {
  file: File;
  kind?: ChatMessageAttachmentKind;
  metadata?: Record<string, unknown>;
  summary?: string;
}

export interface ChatTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ChatRunSummary {
  runId: string;
  conversationId?: string | null;
  reasoningEffort?: ReasoningEffort | null;
  status: "COMPLETED" | "AWAITING_USER_INPUT" | "STEP_LIMIT" | "TOOL_CALL_LIMIT";
  finalOutput: string;
  finalMessageIds?: string[];
  stepCount: number;
  tokenUsage?: ChatTokenUsage | null;
  metadata?: Record<string, unknown>;
}

export interface ChatSendResult {
  session: ChatSession;
  run: ChatRunSummary;
  messages: ChatMessage[];
  userInputRequest?: ChatUserInputRequest | null;
}

export type ChatUserInputAnswerKind = "Option" | "Other" | "Skipped";

/** Semantic approval data retained so transcript labels can follow the host locale. */
export interface ChatApprovalResponse {
  approved: boolean;
  tool: string;
  parameters: unknown;
}

export interface ChatUserInputOption {
  optionId: string;
  label: string;
  description?: string | null;
}

export interface ChatUserInputQuestion {
  questionId: string;
  question: string;
  options: ChatUserInputOption[];
  allowCustomAnswer?: boolean;
  allowSkip?: boolean;
}

export interface ChatUserInputAnswer {
  questionId: string;
  answerKind: ChatUserInputAnswerKind;
  optionId?: string | null;
  otherText?: string | null;
}

export interface ChatUserInputRequest {
  requestId: string;
  sessionId: string;
  runId: string;
  assistantMessageId?: string | null;
  intro: string;
  questions: ChatUserInputQuestion[];
  answers?: ChatUserInputAnswer[] | null;
  status: "Pending" | "Answered";
  requestedAt: number;
  answeredAt?: number | null;
  a2uiInteraction?: { messages: unknown[]; surfaceId: string };
  expiresAtMs?: number | null;
  nativeInteraction?: { questionnaire?: boolean; details?: Record<string, unknown>; reason: string; responseSchema: unknown; optionPayloads: Record<string, unknown> };
}

export interface ChatAguiResumeEntry {
  interruptId: string;
  status: "resolved" | "cancelled";
  payload: unknown;
}

export interface ChatUserInputAnswerInput {
  clientCapabilities?: SendChatMessageInput["clientCapabilities"];
  a2uiMetadata?: ActionMetadata;
  answers: ChatUserInputAnswer[];
  resume?: ChatAguiResumeEntry[];
}

export interface ChatUserInputLabels {
  composerWaiting?: string;
  ariaLabel: string;
  progress: (current: number, total: number) => string;
  back: string;
  next: string;
  continue: string;
  confirm?: string;
  approve?: string;
  approveAll?: string;
  rejectAll?: string;
  approvalTitle?: string;
  approvalQuestion?: (action: string) => string;
  approvalFallbackQuestion?: string;
  approvalTool?: string;
  approvalExecution?: string;
  approvalReason?: string;
  approvalDirectory?: string;
  approvalParameters?: string;
  approvalMissingDetails?: string;
  approvalScope?: string;
  approvalBatch?: string;
  approvalBatchHint?: string;
  approvalWaiting?: string;
  approvalRetry?: string;
  approvalChange?: string;
  responseSubmitted?: string;
  approved?: string;
  rejected?: string;
  reject?: string;
  continuing: string;
  otherOptionLabel: string;
  otherOptionDescription: string;
  skipOptionLabel: string;
  skipOptionDescription: string;
  otherAnswerPlaceholder: string;
  otherAnswerAriaLabel: (index: number) => string;
}

export interface ChatRunNoticeLabels {
  compactionBlock?: (block: import("./compaction").ChatCompactionBlock) => string;
  compactionNoChanges?: string;
  compactionDetailsUnavailable?: string;
  mcpUnavailable?: string;
  presentationIncomplete?: string;
  presentationIncompleteDetail?: string;
  /** Formats the trace identifier under a failed run; defaults to `Trace ID: <id>`. */
  traceId?: (traceId: string) => string;
  /** Link text for `ChatRunDiagnostic.href`; defaults to `View trace`. */
  viewTrace?: string;
  compactionRequested: string;
  compactionStarted: string;
  compactionCompleted: string;
  compactionFailed: string;
  compactionInterrupted: string;
  toolSchemaOverBudget: string;
  toolSchemaBudget: (estimatedTokens: number, limitTokens: number, toolCount: number) => string;
  toolSchemaBudgetHint: string;
}

export interface ChatToolWorkLabels {
  ariaLabel: string;
  completed: (name: string) => string;
  running: (name: string) => string;
  /** Labels a group by its number of started tool invocations, including failures. */
  group: (count: number) => string;
  /** @deprecated Group headings use group(count); this callback is no longer called. */
  groupSummary?: (summary: ToolActionSummary) => string;
  statusDone: string;
  statusRunning: string;
  parameters: string;
  result: string;
  log: string;
  noResult: string;
  waitingActivity: string;
  copyParameters: string;
  copyResult: string;
  reasoningCaptured: string;
  reasoningThinking: string;
  reasoningAria: string;
  emptyReasoning: string;
  subagentDispatched?: (name: string) => string;
  resolveName: (runtimeName: string, args: unknown) => string;
}

/** Counts visible actions in one contiguous group of tool invocations. */
export interface ToolActionSummary {
  commands: number;
  editedFiles: number;
  editOperations: number;
  reads: number;
  searches: number;
  otherActions: number;
}

export interface ChatWorkRailLabels {
  /** Fixed activity text shown after all currently available process cards. */
  working?: string;
  ariaLabel: string;
  preparing: string;
  responding: string;
  thinking: string;
  workedFor: (duration: string) => string;
  workingFor: (duration: string) => string;
  failed?: string;
  stopped?: string;
  notices?: Partial<ChatRunNoticeLabels>;
  askingQuestions?: (count: number) => string;
  askedQuestions?: (count: number) => string;
  waitingForAnswer?: string;
  skipped?: string;
  /** Accessible title for the run todo checklist. */
  todoTitle?: string;
  /** Compact progress label shown in collapsed work rails, e.g. "2/5 steps". */
  todoSteps?: (completed: number, total: number) => string;
  tool?: Partial<ChatToolWorkLabels>;
}

export interface SendChatMessageInput {
  annotations?: ChatAnnotation[];
  content: string;
  requestedSkills?: string[];
  pageContext?: {
    title: string;
    path: string;
  };
  modelSelection?: ChatModelSelection | null;
  modelId?: string | null;
  reasoningEffort?: ReasoningEffort | null;
  metadata?: Record<string, unknown>;
  a2uiMetadata?: ActionMetadata;
  attachments?: ChatMessageAttachment[];
  clientCapabilities?: {
    userInputRequests?: boolean;
    a2ui?: { version: "v0.9.1"; catalogIds: string[] };
  };
}

export interface ChatQueuedSubmission {
  id: string;
  sessionId: string;
  input: SendChatMessageInput;
}

export interface ChatSteerContext {
  expectedRunId: string;
}

export interface ChatSteerResult {
  sessionId: string;
  runId: string;
  message: ChatMessage;
}

export type ChatActiveRunState = "RUNNING" | "FINISHING";

export interface ChatActiveRun {
  runId: string;
  runtimeAdapterKey: string;
  supportsSteer: boolean;
  operationKind?: string | null;
  state: ChatActiveRunState;
}

export interface ChatRuntimeRunState {
  /** History or authoritative run status is still being resolved. */
  loading?: boolean;
  active: boolean;
  runId: string;
  sessionId: string;
  supportsSteer: boolean;
  operationKind?: string | null;
}

export interface ChatActiveRunResult {
  sessionId: string;
  activeRun: ChatActiveRun | null;
}

export interface ChatStopContext {
  expectedRunId: string;
}

export interface ChatStopResult {
  sessionId: string;
  runId: string;
}

export interface ChatAguiEvent {
  id: string;
  type: string;
  eventName: string;
  runId?: string | null;
  streamKey: string;
  occurredAt: string;
  outcome: string;
  metadata: Record<string, string>;
}

export interface ChatAguiInterrupt {
  id: string;
  reason: string;
  message?: string;
  toolCallId?: string;
  responseSchema?: unknown;
  metadata?: Record<string, unknown>;
}

export type ChatAguiRunOutcome =
  | { type: "success" }
  | { type: "interrupt"; interrupts: ChatAguiInterrupt[] };

export type ChatAguiStreamEventType =
  | "RUN_STARTED"
  | "RUN_FINISHED"
  | "RUN_ERROR"
  | "TEXT_MESSAGE_START"
  | "TEXT_MESSAGE_CONTENT"
  | "TEXT_MESSAGE_END"
  | "REASONING_START"
  | "REASONING_MESSAGE_START"
  | "REASONING_MESSAGE_CONTENT"
  | "REASONING_TEXT_CONTENT"
  | "REASONING_MESSAGE_END"
  | "REASONING_END"
  | "TOOL_CALL_START"
  | "TOOL_CALL_ARGS"
  | "TOOL_CALL_END"
  | "TOOL_CALL_RESULT"
  | "ACTIVITY_SNAPSHOT"
  | "ACTIVITY_DELTA"
  | string;

/**
 * Host trace information for a failed run. Attach it to the terminal
 * `RUN_ERROR` event; chat-core copies it onto the run-error notice.
 */
export interface ChatRunDiagnostic {
  /** Trace identifier, matched by [A-Za-z0-9][A-Za-z0-9._:-]{0,127}. */
  traceId: string;
  /** Same-origin path to the host trace viewer, e.g. `/traces?traceId=…`. */
  href?: string;
}

export interface ChatAguiStreamEvent {
  type: ChatAguiStreamEventType;
  threadId?: string;
  runId?: string;
  supportsSteer?: boolean;
  activity?: string;
  reasoningEffort?: ReasoningEffort | null;
  messageId?: string;
  role?: string;
  delta?: string | unknown[];
  content?: string;
  code?: string;
  message?: string;
  toolCallId?: string;
  toolCallName?: string;
  toolCallArgs?: unknown;
  parentMessageId?: string;
  timestamp?: number;
  outcome?: ChatAguiRunOutcome | null;
  /** Optional trace link shown with a run-error notice. Validated by chat-core. */
  diagnostic?: ChatRunDiagnostic;
  // AG-UI native results are opaque JSON; adapters validate product completion payloads.
  result?: unknown;
  [key: string]: unknown;
}

export type TranscriptAguiEvent = ChatAguiEvent | ChatAguiStreamEvent;

export interface ChatStreamHandlers {
  onAguiEvent?: (event: ChatAguiStreamEvent) => void;
  onDelta?: (delta: string) => void;
}

export interface ChatAdapterCapabilities {
  supportsAbort: boolean;
  supportsActiveRun?: boolean;
  supportsAgui: boolean;
  /** Host resolves delivered-file actions and content URLs for this client. */
  supportsArtifacts?: boolean;
  supportsProtocolReplay: boolean;
  supportsSteer?: boolean;
  supportsStop?: boolean;
  supportsStreaming: boolean;
  supportsUserInputRequests?: boolean;
}

export type ChatSessionChangeKind =
  | "metadata_changed"
  | "run_started"
  | "run_finished"
  | "history_changed"
  | "resync";

export interface ChatSessionChangeEvent {
  sessionId: string;
  kind?: ChatSessionChangeKind;
  runId?: string | null;
}

export interface ChatAdapter {
  loadA2uiState?: (sessionId: string, signal?: AbortSignal) => Promise<ChatA2uiState>;
  sendA2uiActionStream?: (session: ChatSession, input: ChatA2uiActionInput, handlers?: ChatStreamHandlers, signal?: AbortSignal) => Promise<ChatSendResult>;
  /** Execute a delivered-file action; previews go through `artifactContentUrl`. */
  artifactAction?: (
    session: ChatSession,
    input: { runId?: string | null; itemId: string; action: "open" | "reveal" | "save" },
    signal?: AbortSignal,
  ) => Promise<{ status: "completed" | "cancelled" | "failed"; message?: string }>;
  /** Resolve a delivered-file URL; `inline` opens in the browser, `attachment` downloads. */
  artifactContentUrl?: (
    session: ChatSession,
    input: { runId?: string | null; itemId: string; disposition: "inline" | "attachment" },
  ) => string;
  capabilities: ChatAdapterCapabilities;
  createSession: (input: CreateChatSessionInput) => Promise<ChatSession>;
  deleteSession: (sessionId: string, signal?: AbortSignal) => Promise<ChatSession>;
  downloadAttachment?: (
    session: ChatSession,
    attachment: ChatMessageAttachment,
    signal?: AbortSignal,
  ) => Promise<Blob>;
  getActiveRun?: (
    sessionId: string,
    signal?: AbortSignal,
  ) => Promise<ChatActiveRunResult>;
  loadAguiEvents: (sessionId: string) => Promise<ChatAguiEvent[]>;
  loadMessages: (sessionId: string) => Promise<ChatMessage[]>;
  /** Authoritative structured history. Ordinary reads skip all replay endpoints. */
  deleteTurn?: (sessionId: string, input: { rootRunId: string; expectedVersion: string }, signal?: AbortSignal) => Promise<void>;
  loadHistory?: (sessionId: string, query: HistoryQuery, signal?: AbortSignal) => Promise<SessionHistory>;
  loadUserInputRequests?: (
    sessionId: string,
    signal?: AbortSignal,
  ) => Promise<ChatUserInputRequest[]>;
  answerUserInputRequestStream?: (
    session: ChatSession,
    requestId: string,
    input: ChatUserInputAnswerInput,
    handlers?: ChatStreamHandlers,
    signal?: AbortSignal,
  ) => Promise<ChatSendResult>;
  loadProtocolEvents?: (sessionId: string) => Promise<ChatAguiStreamEvent[]>;
  steerMessage?: (
    session: ChatSession,
    input: SendChatMessageInput,
    context: ChatSteerContext,
    signal?: AbortSignal,
  ) => Promise<ChatSteerResult>;
  stopRun?: (
    session: ChatSession,
    context: ChatStopContext,
    signal?: AbortSignal,
  ) => Promise<ChatStopResult>;
  uploadAttachment?: (
    session: ChatSession,
    input: ChatAttachmentUploadInput,
    signal?: AbortSignal,
  ) => Promise<ChatMessageAttachment>;
  /**
   * Optional push notification for out-of-band session changes (background runs,
   * other clients, reconnects). Invoking `onChange` triggers a non-destructive
   * history/active-run reconciliation without remounting the window.
   */
  subscribeSessionChanges?: (
    sessionId: string,
    onChange: (event?: ChatSessionChangeEvent) => void,
  ) => () => void;
  /** Abort detaches this transport observer. Only stopRun cancels a host-owned run. */
  streamMessage: (
    session: ChatSession,
    input: SendChatMessageInput,
    handlers?: ChatStreamHandlers,
    signal?: AbortSignal,
  ) => Promise<ChatSendResult>;
}

export interface ChatFloatingState {
  collapsed: boolean;
  height: number;
  open: boolean;
  width: number;
  x: number;
  y: number;
}

export type ChatComposerLabels = Partial<Pick<ComposerProps, "sendLabel" | "stopLabel" | "queuedLabel" | "attachLabel" | "uploadingLabel" | "removeAttachmentLabel" | "reorderQueuedLabel" | "editQueuedLabel" | "removeQueuedLabel" | "steerQueuedLabel">>;

export interface ChatClientConfig {
  /** Hide sender names and avatars in chat messages and interaction receipts. */
  hideMessageIdentity?: boolean;
  composerLabels?: ChatComposerLabels;
  /** Overrides Vue runtime messages by their English default text. */
  runtimeMessages?: Record<string, string>;
  annotationLabels?: ChatAnnotationLabels;
  inputSuggestions?: ChatInputSuggestion[];
  skillSuggestionTriggers?: Array<"$" | "/">;
  inputSuggestionLabels?: ChatInputSuggestionLabels;
  turnDeletionLabels?: { action: string; confirm: string; failed: string };
  historyLabels?: ChatHistoryLabels;
  defaultSessionId?: string;
  disabledInput?: boolean;
  disabledToBottom?: boolean;
  draggable?: boolean;
  floating?: boolean;
  fullScreen?: boolean;
  fullScreenMinWidth?: number;
  inputPlaceholder?: string;
  queuedInputPlaceholder?: string;
  steeringInputPlaceholder?: string;
  /** Host language for localized tool card titles ('zh-CN' | 'en-US' | ...). */
  locale?: string;
  /** IANA time zone for formatting message and debug event timestamps ('Asia/Shanghai' | 'UTC' | ...). */
  timeZone?: string;
  runningEnterSubmitMode?: ChatRunningSubmitMode;
  maxFileSize?: number;
  maxLimitFile?: number;
  open?: boolean;
  resizable?: boolean;
  resizeHint?: string;
  showAgui?: boolean;
  /** Whether reasoning cards appear in the work rail. The host may persist this preference. */
  showReasoningCards?: boolean;
  showSessionList?: boolean;
  showNewSession?: boolean;
  storageKey?: string;
  title?: string;
  userInputLabels?: ChatUserInputLabels;
  workRailLabels?: ChatWorkRailLabels;
}

export interface ChatInputSuggestion extends ComposerSuggestion {}

export interface ChatInputSuggestionLabels extends ComposerSuggestionLabels {}

export interface ChatDebugOptions {
  debugEventTypes?: string[];
  recentTurnLimit?: number;
}
