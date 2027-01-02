<script setup lang="ts">
import { contextCompactionInProgress, historyCompactionEvents } from "@personai/agent-ui-chat-core";
import type { ChatAnnotation } from "@personai/agent-ui-chat-core";
import {
  resolveComposerLabels,
  resolveRuntimeMessage,
  acknowledgeSteerBoundary,
  aguiEventMillis,
  appendSteerBoundaryEvent,
  AssistantReplyQueue,
  AssistantMessageStream,
  confirmSteerBoundaryEvents,
  createSteerWorkSegmentEvents,
  requestedSkillsFromDraft,
  applyMessageProvenance,
  ChatA2uiSession,
  AGENT_CATALOG_ID,
  extractA2uiSurfaceTitle,
  type ChatA2uiActionHandler,
  historyMessages,
  historyEventRunId,
  historyUserInputRequests,
  messageSenderIsHuman,
  parseArtifacts,
  nativeUserInputBatchAnswer,
  pendingApprovalRequests,
  activeNativeUserInputRequests,
  type SessionHistory,
  type HistoryCursor,
  type ChatAdapter,
  defaultAssistantReplySpeed,
  buildTranscriptPresentation,
  belongsToNewChatTurn,
  isAguiRequestProgressEvent,
  createMockChatAdapter,
  enqueueChatSubmission,
  ChatAdapterError,
  mergeChatMessagesChronologically,
  mergeSteeredAsyncNoticeMessage,
  mergeTranscriptAguiEvents,
  projectSteeredAsyncNoticeMessage,
  normalizeChatSession,
  removeQueuedChatSubmission,
  reorderQueuedChatSubmission,
  rollbackSteerBoundary,
  steerBoundaryTargets,
  takeNextQueuedChatSubmission,
  type ChatActiveRun,
  type ChatAguiEvent,
  type ChatAguiStreamEvent,
  type ChatArtifactAction,
  type ChatArtifactItem,
  type ChatFloatingState,
  type ChatMessage,
  type ChatMessageAttachment,
  type ChatQueuedSubmission,
  type ChatRunningSubmitMode,
  type ChatSession,
  type ChatSubmitMode,
  type ChatUserInputAnswer,
  type ChatUserInputRequest,
  type SendChatMessageInput,
  type SteerBoundaryTracker,
  isRecentPendingUserTurn,
  isSteerQueueFallbackCode,
  openAguiProtocolRunCodes,
  createSessionChangeReconciler,
  isIdleHistoryUnchanged,
  shouldReconcileSessionChange,
} from "@personai/agent-ui-chat-core";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  useSlots,
  watch,
} from "vue";
import { defaultErrorReporter, normalizeOptionalValue } from "../utils";
import {
  resolveSuccessfulActiveRunSnapshot,
  retainActiveRunOnStatusFailure,
  type RuntimeActiveRunTrackingState,
} from "../runtimeActiveRun";
import {
  ownsRuntimeStreamObserver,
  resolveRuntimeStreamSettlement,
  type RuntimeStreamAbortReason,
} from "../runtimeStreamObserver";
import ChatPanel from "./ChatPanel.vue";
import ChatWindow from "./ChatWindow.vue";
import { ChatRuntimeWindowProps, type ChatRuntimeSubmitter } from "../types";

const props = withDefaults(defineProps<ChatRuntimeWindowProps>(), {
  adapter: undefined,
  attachmentLabels: undefined,
  autoFocusComposer: false,
  composerHeader: undefined,
  currentUserDisplayName: "",
  draft: undefined,
  debugOptions: undefined,
  emptyDescription: undefined,
  emptyTitle: undefined,
  floatingSubtitle: "AI assistant",
  floatingTitle: "Assistant",
  formatAnnotationCount: undefined,
  footerAddon: undefined,
  initialSession: null,
  onCreateSession: undefined,
  onDraftChange: undefined,
  onError: defaultErrorReporter,
  onInfo: undefined,
  onPendingAttachmentsChange: undefined,
  onRunStateChange: undefined,
  onSessionChange: undefined,
  pendingAttachments: undefined,
  createSendInput: undefined,
  showAttachmentControl: true,
  showHeader: undefined,
  a2uiResultPlacement: "inline",
  onA2uiResultChange: undefined,
  onA2uiResultReady: undefined,
  onWindowStateChange: undefined,
  windowState: undefined,
});

const emit = defineEmits<{
  error: [message: string, title?: string];
  info: [message: string, title?: string];
  "session-change": [session: ChatSession | null];
  "window-state-change": [state: ChatFloatingState];
}>();

const forwardedSlotNames: string[] = Object.keys(useSlots()).filter(
  (name) => name !== "footerAddon" && name !== "composerTop",
);

function runtimeText(message: string): string {
  return resolveRuntimeMessage(message, props.locale ?? props.config.locale, props.config.runtimeMessages);
}

const activeAdapter = computed(() => props.adapter ?? createMockChatAdapter());
const normalizedInitialSession = computed(() =>
  props.initialSession ? normalizeChatSession(props.initialSession) : null,
);
const session = ref<ChatSession | null>(normalizedInitialSession.value);
const messages = ref<ChatMessage[]>([]);
const artifactStates = ref<Record<string, "pending" | "failed">>({});
const a2uiSession = shallowRef(new ChatA2uiSession(session.value?.sessionId ?? ""));
const a2uiEpoch = ref(0);
let announcedA2uiResult: { sessionId: string; revision: number } = { sessionId: "", revision: -1 };
function announceA2uiResult(runtime = a2uiSession.value) {
  if (!runtime.sessionId) return;
  const latest = runtime.latestResultSurface();
  if (!latest) return;
  if (announcedA2uiResult.sessionId !== runtime.sessionId) {
    announcedA2uiResult = { sessionId: runtime.sessionId, revision: -1 };
  }
  if (latest.revision > announcedA2uiResult.revision) {
    announcedA2uiResult = { sessionId: runtime.sessionId, revision: latest.revision };
    props.onA2uiResultReady?.(latest.surfaceId, latest.revision);
  }
}
function syncA2uiBaseline(runtime: ChatA2uiSession) {
  const latestRevision = runtime.latestResultSurface()?.revision ?? -1;
  if (announcedA2uiResult.sessionId !== runtime.sessionId) {
    announcedA2uiResult = { sessionId: runtime.sessionId, revision: latestRevision };
  } else if (!sending.value && latestRevision > announcedA2uiResult.revision) {
    announcedA2uiResult = { sessionId: runtime.sessionId, revision: latestRevision };
  }
}
watch(() => session.value?.sessionId, (id, _, cleanup) => {
  artifactStates.value = {};
  const runtime = new ChatA2uiSession(id ?? "");
  a2uiSession.value = runtime;
  announcedA2uiResult = { sessionId: id ?? "", revision: -1 };
  cleanup(runtime.client.subscribe(() => a2uiEpoch.value++));
  if (id && activeAdapter.value.loadA2uiState) {
    void activeAdapter.value.loadA2uiState(id)
      .then(s => { runtime.hydrate(s); syncA2uiBaseline(runtime); })
      .catch(e => props.onError?.(String(e), runtimeText("A2UI state failed")));
  }
}, {immediate: true, flush: "sync"});
async function reloadA2ui() {
  const runtime = a2uiSession.value;
  if (runtime.sessionId && activeAdapter.value.loadA2uiState) {
    runtime.hydrate(await activeAdapter.value.loadA2uiState(runtime.sessionId));
    syncA2uiBaseline(runtime);
  }
}
function receiveA2ui(event: ChatAguiStreamEvent) {
  try {
    if (!a2uiSession.value.applyEvent(event)) void reloadA2ui().catch(e => props.onError?.(String(e), runtimeText("A2UI recovery failed")));
    else if (event.type === "CUSTOM" && event.name === "agent.a2ui" && (!event.threadId || event.threadId === a2uiSession.value.sessionId)) a2uiEpoch.value++;
  } catch(e) { props.onError?.(String(e), runtimeText("A2UI presentation failed")); void reloadA2ui().catch(() => {}); }
}
const presentedMessages = computed(() => {
  void a2uiEpoch.value;
  return applyMessageProvenance(
    mergeChatMessagesChronologically(
      messages.value,
      a2uiSession.value.messages({ excludeResult: props.a2uiResultPlacement === "external" }),
    ).filter((message) => message.sessionId === session.value?.sessionId),
    [...protocolEvents.value, ...liveAguiEvents.value],
  );
});
const streamingAssistantMessageCode = ref<string | null>(null);
const agentReplySpeed = computed(
  () => props.agentReplySpeed ?? defaultAssistantReplySpeed,
);
const assistantReplyQueue = new AssistantReplyQueue(
  (messageCode, text) => {
    messages.value = messages.value.map((message) =>
      message.messageId === messageCode
        ? { ...message, content: `${message.content}${text}` }
        : message,
    );
  },
  () => agentReplySpeed.value,
);
watch(
  () => props.agentReplyEffect,
  (effect) => {
    if (effect === "off" || effect === undefined) assistantReplyQueue.flush();
  },
);
function receiveAssistantMessage(stream: AssistantMessageStream, event: ChatAguiStreamEvent, fallbackId?: string) {
  const update = stream.receive(event);
  if (!update) return;
  const { message, delta, ended } = update;
  if (ended) assistantReplyQueue.flush(message.messageId);
  if (fallbackId) messages.value = messages.value.filter(item => item.messageId !== fallbackId);
  if (ended && !message.content.trim()) messages.value = messages.value.filter(item => item.messageId !== message.messageId);
  else if (!messages.value.some(item => item.messageId === message.messageId)) messages.value.push({ ...message, content: "" });
  else messages.value = messages.value.map(item => item.messageId === message.messageId
    ? { ...item, phase: message.phase, ...(message.interruptedBySteer ? { interruptedBySteer: true } : {}) }
    : item);
  streamingAssistantMessageCode.value = stream.activeMessageId;
  if (delta) {
    liveAguiPending.value = false;
    assistantReplyQueue.enqueue(message.messageId, delta, props.agentReplyEffect ?? "off");
  }
}

function preserveSteerInterrupted(previous: readonly ChatMessage[], next: readonly ChatMessage[]) {
  const interrupted = new Set(previous.filter(message => message.interruptedBySteer).map(message => message.messageId));
  if (!interrupted.size) return [...next];
  return next.map(message => (
    interrupted.has(message.messageId) && !message.interruptedBySteer
      ? { ...message, interruptedBySteer: true }
      : message
  ));
}

function withSteerBoundaryAdvance(
  current: ChatAguiStreamEvent[],
  event: ChatAguiStreamEvent,
) {
  const next = appendSteerBoundaryEvent(current, event, steerBoundary);
  steerBoundary = next.boundary;
  return next.events;
}

onBeforeUnmount(() => assistantReplyQueue.dispose());
const userInputRequest = ref<ChatUserInputRequest | null>(null);
const userInputRequests = ref<ChatUserInputRequest[]>([]);
const acceptedUserInputRequests = ref<ChatUserInputRequest[]>([]);
const presentedUserInputRequests = computed(() => [...new Map(
  [...userInputRequests.value, ...acceptedUserInputRequests.value]
    .filter(request => request.sessionId === session.value?.sessionId)
    .map(request => [request.requestId, request]),
).values()]);
watch(() => session.value?.sessionId, () => { acceptedUserInputRequests.value = []; });
const userInputAnswerPending = ref(false);
const failedUserInput = ref<{ sessionId: string; requestId: string } | null>(null);
const aguiEvents = ref<ChatAguiEvent[]>([]);
const protocolEvents = ref<ChatAguiStreamEvent[]>([]);
const liveAguiEvents = ref<ChatAguiStreamEvent[]>([]);
const liveAguiAnchorMessageCodes = ref<Record<string, string>>({});
const internalDraft = ref("");
const draftSkills = ref<string[]>([]);
const internalPendingAttachments = ref<ChatMessageAttachment[]>([]);
// In controlled mode the parent owns `props.draft` and may update it after an
// async render. Keep a local echo of the last value written through the setter
// so consecutive synchronous `insertDraft` calls compose instead of reading a
// stale prop. The echo is dropped as soon as the parent publishes a new draft,
// or once a rejected write-back leaves `props.draft` unchanged.
const controlledDraftEcho = ref<string | null>(null);
watch(() => props.draft, () => { controlledDraftEcho.value = null; }, { flush: "sync" });
const draft = computed({
  get: () => controlledDraftEcho.value ?? props.draft ?? internalDraft.value,
  set: (value: string) => {
    draftSkills.value = requestedSkillsFromDraft(value, props.config.inputSuggestions ?? [], draftSkills.value);
    if (props.draft === undefined) internalDraft.value = value;
    else {
      controlledDraftEcho.value = value;
      // A controlled parent may reject the write-back and leave `props.draft`
      // unchanged, which never wakes the watcher above. Re-check after the
      // parent's update has flushed and drop the echo when the prop did not
      // adopt it, so the controlled value stays authoritative.
      void nextTick(() => {
        if (controlledDraftEcho.value === value && props.draft !== value) {
          controlledDraftEcho.value = null;
        }
      });
    }
    props.onDraftChange?.(value);
  },
});

function insertDraft(text: string, mode: "append" | "replace" = "append") {
  if (mode === "replace") {
    draft.value = text;
    return;
  }
  const current = draft.value;
  if (!current) {
    if (text) draft.value = text;
    return;
  }
  if (!text) return;
  const separator = /\s$/.test(current) || /^\s/.test(text) ? "" : "\n";
  draft.value = `${current}${separator}${text}`;
}

defineExpose<ChatRuntimeSubmitter>({ insertDraft });
const pendingAttachments = computed({
  get: () => props.pendingAttachments ?? internalPendingAttachments.value,
  set: (value: ChatMessageAttachment[]) => {
    if (props.pendingAttachments === undefined) internalPendingAttachments.value = value;
    props.onPendingAttachmentsChange?.(value);
  },
});
const internalPendingAnnotations = ref<ChatAnnotation[]>([]);
const pendingAnnotations = computed({
  get: () => props.pendingAnnotations ?? internalPendingAnnotations.value,
  set: (value: ChatAnnotation[]) => {
    if (props.pendingAnnotations === undefined) internalPendingAnnotations.value = value;
    props.onPendingAnnotationsChange?.(value);
  },
});
const attachmentUploadPending = ref(false);
const attachmentUploadQueue: File[] = [];
const attachmentUploadRunning = ref(false);
const sending = ref(false);
const steering = ref(false);
const loading = ref(false);
const deletingTurn = ref(false);
let historyMutationEpoch = 0;
const historySnapshot = shallowRef<SessionHistory | null>(null);
watch([historySnapshot, protocolEvents, liveAguiEvents], () => {
  const events = mergeTranscriptAguiEvents(protocolEvents.value, liveAguiEvents.value) as ChatAguiStreamEvent[];
  const active = (requests: ChatUserInputRequest[]) => activeNativeUserInputRequests(
    requests, events, session.value?.sessionId ?? "", historySnapshot.value);
  userInputRequests.value = active(userInputRequests.value);
  if (userInputRequest.value && !active([userInputRequest.value]).length) {
    userInputRequest.value = userInputRequests.value.find(request => request.status === "Pending") ?? null;
  }
}, {deep:true});
const historyCursor = ref<HistoryCursor | null>(null);
const historyLoadingOlder = ref(false);
const liveAguiPending = ref(false);
const liveAguiPendingAnchorMessageCode = ref("");
const activeRunCode = ref("");
const activeRunSupportsSteer = ref<boolean | null>(null);
const remoteActiveRun = ref<ChatActiveRun | null>(null);
const pendingProtocolTerminalRun = ref<ChatActiveRun | null>(null);
const activeRunStatusPending = ref(false);
const stopping = ref(false);
const queuedSubmissions = ref<ChatQueuedSubmission[]>([]);
const activeSessionCodeRef = ref("");
const activeObserverRef = shallowRef<{
  abortReason: RuntimeStreamAbortReason;
  controller: AbortController;
  sessionId: string;
} | null>(null);
const steerAbortRef = ref<AbortController | null>(null);
const stopAbortRef = ref<AbortController | null>(null);
const autoDrainEpochRef = ref(0);
const queuedSubmissionSequenceRef = ref(0);
const optimisticMessageSequenceRef = ref(0);
const queueGenerationRef = ref(0);
// Shared with the optimistic steer boundary markers; plain state is enough
// here because Vue updates the live event list synchronously.
let steerBoundary: SteerBoundaryTracker | null = null;
const terminalHandledRunCodesRef = new Set<string>();

const aguiEnabled = computed(
  () =>
    props.config.showAgui !== false &&
    activeAdapter.value.capabilities.supportsAgui,
);
const protocolReplayEnabled = computed(
  () =>
    aguiEnabled.value &&
    activeAdapter.value.capabilities.supportsProtocolReplay &&
    Boolean(activeAdapter.value.loadProtocolEvents) && !activeAdapter.value.loadHistory,
);
const effectiveActiveRunCode = computed(
  () =>
    activeRunCode.value ||
    remoteActiveRun.value?.runId ||
    pendingProtocolTerminalRun.value?.runId ||
    "",
);
const runActive = computed(
  () =>
    sending.value ||
    Boolean(remoteActiveRun.value) ||
    Boolean(pendingProtocolTerminalRun.value) ||
    activeRunStatusPending.value,
);
const localCompactionSession = ref("");
const operationKind = computed(() => runActive.value ? remoteActiveRun.value?.operationKind ?? (localCompactionSession.value === session.value?.sessionId || contextCompactionInProgress(protocolEvents.value, effectiveActiveRunCode.value) ? "ContextCompaction" : undefined) : undefined);
const compacting = computed(() => operationKind.value === "ContextCompaction");
watch(runActive, active => { if (!active) localCompactionSession.value = ""; });
const effectiveRunState = computed(() => {
  if (
    pendingProtocolTerminalRun.value?.runId === effectiveActiveRunCode.value
  ) {
    return "FINISHING";
  }
  return remoteActiveRun.value?.runId === effectiveActiveRunCode.value
    ? remoteActiveRun.value.state
    : "RUNNING";
});
const effectiveSupportsSteer = computed(() => {
  if (
    pendingProtocolTerminalRun.value?.runId === effectiveActiveRunCode.value
  ) {
    return false;
  }
  return remoteActiveRun.value?.runId === effectiveActiveRunCode.value
    ? remoteActiveRun.value.supportsSteer
    : activeRunSupportsSteer.value;
});
const canSteer = computed(() =>
  Boolean(
    !compacting.value && activeAdapter.value.capabilities.supportsSteer &&
      activeAdapter.value.steerMessage &&
      effectiveActiveRunCode.value &&
      effectiveRunState.value === "RUNNING" &&
      effectiveSupportsSteer.value !== false,
  ),
);
const runningSubmitModes = computed<ChatRunningSubmitMode[]>(() =>
  canSteer.value ? ["steer", "queue"] : ["queue"],
);
const visibleQueuedSubmissions = computed(() =>
  queuedSubmissions.value.filter(
    (submission) => submission.sessionId === session.value?.sessionId,
  ),
);
const canStop = computed(() =>
  Boolean(
    !compacting.value && session.value &&
      !stopping.value &&
      ((effectiveActiveRunCode.value &&
        effectiveRunState.value === "RUNNING" &&
        activeAdapter.value.capabilities.supportsStop &&
        activeAdapter.value.stopRun) ||
        (sending.value &&
          activeAdapter.value.capabilities.supportsAbort &&
          !(
            activeAdapter.value.capabilities.supportsStop &&
            activeAdapter.value.stopRun
          ))),
  ),
);

watch(
  [runActive, effectiveActiveRunCode, canSteer, () => session.value?.sessionId ?? "", loading, activeRunStatusPending, operationKind],
  ([active, runId, supportsSteer, sessionId, historyLoading, statusPending]) => {
    props.onRunStateChange?.({
      loading: historyLoading || statusPending,
      active,
      runId,
      sessionId,
      supportsSteer,
      operationKind: operationKind.value,
    });
  },
  { immediate: true },
);

function isRunAlreadyActiveError(error: unknown) {
  return (
    (error instanceof ChatAdapterError &&
      error.code === "RUN_ALREADY_ACTIVE") ||
    (typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "RUN_ALREADY_ACTIVE")
  );
}

function detachRunObserver(reason: "detach" | "stop") {
  const observer = activeObserverRef.value;
  if (observer) {
    observer.abortReason = reason;
    observer.controller.abort();
    if (activeObserverRef.value === observer) {
      activeObserverRef.value = null;
      sending.value = false;
      liveAguiPending.value = false;
      activeRunCode.value = "";
      activeRunSupportsSteer.value = null;
    }
  }
  detachSteerObserver();
}

function detachSteerObserver() {
  const controller = steerAbortRef.value;
  if (controller) {
    steerAbortRef.value = null;
    controller.abort();
  }
  steering.value = false;
}

async function loadActiveRunSnapshot(
  sessionId: string,
  signal?: AbortSignal,
) {
  const adapter = activeAdapter.value;
  if (adapter.loadHistory && (!adapter.capabilities.supportsActiveRun || !adapter.getActiveRun)) {
    return historyActiveRun(await adapter.loadHistory(sessionId, { limit: 20, cursor: null }, signal));
  }
  if (!adapter.capabilities.supportsActiveRun || !adapter.getActiveRun) {
    throw new Error("Active-run status is not supported by this adapter");
  }
  const result = await adapter.getActiveRun(sessionId, signal);
  return result.activeRun;
}

type ActiveRunQueryResult =
  | { activeRun: ChatActiveRun | null; kind: "success" }
  | { kind: "failure" }
  | { kind: "unsupported" };

async function queryActiveRunSnapshot(
  sessionId: string,
  signal?: AbortSignal,
): Promise<ActiveRunQueryResult> {
  const adapter = activeAdapter.value;
  if (!adapter.capabilities.supportsActiveRun || !adapter.getActiveRun) {
    return { kind: "unsupported" };
  }
  try {
    return {
      activeRun: await loadActiveRunSnapshot(sessionId, signal),
      kind: "success",
    };
  } catch {
    return { kind: "failure" };
  }
}

function replaceQueuedSubmissions(next: ChatQueuedSubmission[]) {
  queuedSubmissions.value = next;
}

function createSendInput(
  activeSession: ChatSession,
  content: string,
  attachments: ChatMessageAttachment[] = [],
): SendChatMessageInput | null {
  if (props.createSendInput) {
    const input = props.createSendInput(activeSession, content, attachments);
    return input ? { ...input, annotations: pendingAnnotations.value, requestedSkills: requestedSkillsFromDraft(content, props.config.inputSuggestions ?? [], draftSkills.value) } : null;
  }
  const input: SendChatMessageInput = {
    clientCapabilities: { userInputRequests: true },
    content,
    annotations: pendingAnnotations.value,
    requestedSkills: requestedSkillsFromDraft(content, props.config.inputSuggestions ?? [], draftSkills.value),
  };
  if (attachments.length) input.attachments = attachments;
  return input;
}

function enqueueSubmission(
  activeSession: ChatSession,
  input: SendChatMessageInput,
  position: "front" | "back" = "back",
) {
  queuedSubmissionSequenceRef.value += 1;
  const submission: ChatQueuedSubmission = {
    id: `QUEUED-${Date.now()}-${queuedSubmissionSequenceRef.value}`,
    input,
    sessionId: activeSession.sessionId,
  };
  replaceQueuedSubmissions(
    position === "front"
      ? [submission, ...queuedSubmissions.value]
      : enqueueChatSubmission(queuedSubmissions.value, submission),
  );
  return submission;
}

function takeNextQueuedSubmission(sessionId: string) {
  const result = takeNextQueuedChatSubmission(
    queuedSubmissions.value,
    sessionId,
  );
  replaceQueuedSubmissions(result.remaining);
  return result.submission;
}

function drainNextQueuedSubmission(sessionId: string) {
  const currentSession = session.value;
  if (
    !currentSession ||
    currentSession.sessionId !== sessionId ||
    sending.value ||
    remoteActiveRun.value ||
    pendingProtocolTerminalRun.value ||
    activeRunStatusPending.value
  ) {
    return;
  }
  const nextSubmission = takeNextQueuedSubmission(sessionId);
  if (nextSubmission) {
    void runMessage(currentSession, nextSubmission.input, nextSubmission);
  }
}

function currentActiveRunTrackingState(): RuntimeActiveRunTrackingState {
  return {
    activeRun: remoteActiveRun.value,
    pendingProtocolTerminalRun: pendingProtocolTerminalRun.value,
    statusPending: activeRunStatusPending.value,
  };
}

function applyActiveRunTrackingState(state: RuntimeActiveRunTrackingState) {
  remoteActiveRun.value = state.activeRun;
  pendingProtocolTerminalRun.value = state.pendingProtocolTerminalRun;
  activeRunStatusPending.value = state.statusPending;
}

function markActiveRunStatusPending(sessionId: string) {
  if (activeSessionCodeRef.value !== sessionId) return;
  applyActiveRunTrackingState(
    retainActiveRunOnStatusFailure(currentActiveRunTrackingState()),
  );
}

function acceptActiveRunSnapshot(
  nextActiveRun: ChatActiveRun | null,
  sessionId: string,
  protocolSnapshot: ChatAguiStreamEvent[] = protocolEvents.value,
  drainNow = true,
) {
  if (activeSessionCodeRef.value !== sessionId) return false;
  const resolution = resolveSuccessfulActiveRunSnapshot({
    nextActiveRun,
    protocolEvents: protocolSnapshot,
    protocolReplayEnabled: protocolReplayEnabled.value,
    sessionId,
    state: currentActiveRunTrackingState(),
    suppressedRunCodes: terminalHandledRunCodesRef,
  });
  applyActiveRunTrackingState(resolution.state);
  if (resolution.consumedSuppressedRunCode) {
    terminalHandledRunCodesRef.delete(resolution.consumedSuppressedRunCode);
  }
  if (resolution.shouldDrainQueue && drainNow && !sending.value) {
    drainNextQueuedSubmission(sessionId);
  }
  return resolution.shouldDrainQueue;
}

function releasePendingProtocolTerminal(
  sessionId: string,
  protocolSnapshot: ChatAguiStreamEvent[],
) {
  if (!pendingProtocolTerminalRun.value) return false;
  return acceptActiveRunSnapshot(null, sessionId, protocolSnapshot, true);
}

async function refreshActiveRun(
  sessionId: string,
  signal?: AbortSignal,
  drainNow = true,
) {
  const next = await loadActiveRunSnapshot(sessionId, signal);
  acceptActiveRunSnapshot(next, sessionId, protocolEvents.value, drainNow);
  return next;
}

function prependQueuedSubmission(submission: ChatQueuedSubmission) {
  replaceQueuedSubmissions([
    submission,
    ...removeQueuedChatSubmission(queuedSubmissions.value, submission.id),
  ]);
}

function restoreSourceSubmission(
  sourceSubmission: ChatQueuedSubmission | undefined,
  queueGeneration: number,
) {
  if (!sourceSubmission || queueGeneration !== queueGenerationRef.value) {
    return;
  }
  prependQueuedSubmission(sourceSubmission);
}

watch(
  normalizedInitialSession,
  (nextSession) => {
    activeSessionCodeRef.value = nextSession?.sessionId ?? "";
    session.value = nextSession;
  },
  { immediate: true },
);

watch(
  session,
  (nextSession, previousSession) => {
    if (
      previousSession?.sessionId &&
      previousSession.sessionId !== nextSession?.sessionId
    ) {
      queueGenerationRef.value += 1;
      detachRunObserver("detach");
      stopAbortRef.value?.abort();
      stopping.value = false;
      terminalHandledRunCodesRef.clear();
      remoteActiveRun.value = null;
      pendingProtocolTerminalRun.value = null;
      activeRunStatusPending.value = false;
      activeRunCode.value = "";
      activeRunSupportsSteer.value = null;
      steerBoundary = null;
      pendingAttachments.value = [];
  pendingAnnotations.value = [];
    }
    activeSessionCodeRef.value = nextSession?.sessionId ?? "";
    props.onSessionChange?.(nextSession);
    emit("session-change", nextSession);
  },
  { immediate: true },
);

watch(
  () => session.value?.sessionId,
  async (nextSessionCode, _, onCleanup) => {
    let active = true;
    const abortController = new AbortController();
    onCleanup(() => {
      active = false;
      abortController.abort();
    });

    if (!nextSessionCode) {
      messages.value = [];
      aguiEvents.value = [];
      protocolEvents.value = [];
      steerBoundary = null;
      userInputRequest.value = null;
      userInputRequests.value = [];
      remoteActiveRun.value = null;
      pendingProtocolTerminalRun.value = null;
      activeRunStatusPending.value = false;
      return;
    }

    loading.value = true;
    messages.value = []; historySnapshot.value = null; historyCursor.value = null;
    const [dataResult, queriedActiveRunResult] = await Promise.all([
      readPresentation(nextSessionCode, abortController.signal).then(
        ([nextMessages, nextAguiEvents, nextProtocolEvents, nextUserInputRequests, nextHistory]) => ({
          nextHistory,
          kind: "success" as const,
          nextAguiEvents,
          nextMessages,
          nextProtocolEvents,
          nextUserInputRequests,
        }),
        (error: unknown) => ({ error, kind: "failure" as const }),
      ),
      queryActiveRunSnapshot(nextSessionCode, abortController.signal),
    ]);
    const activeRunResult = queriedActiveRunResult.kind !== "success" && dataResult.kind === "success" && dataResult.nextHistory
      ? { kind: "success" as const, activeRun: historyActiveRun(dataResult.nextHistory) }
      : queriedActiveRunResult;
    if (!active || abortController.signal.aborted) return;
    if (dataResult.kind === "success") {
      if (!sending.value) { messages.value = preserveSteerInterrupted(messages.value, dataResult.nextMessages); acceptHistory(dataResult.nextHistory); }
      aguiEvents.value = dataResult.nextAguiEvents;
      protocolEvents.value = dataResult.nextProtocolEvents;
      userInputRequests.value = dataResult.nextUserInputRequests;
      userInputRequest.value = dataResult.nextUserInputRequests.find(
        (request) => request.status === "Pending",
      ) ?? null;
    } else {
      const message =
        dataResult.error instanceof Error
          ? dataResult.error.message
          : runtimeText("Chat data could not be loaded");
      props.onError?.(message, runtimeText("Chat load failed"));
      emit("error", message, runtimeText("Chat load failed"));
    }
    if (activeRunResult.kind === "success") {
      acceptActiveRunSnapshot(
        activeRunResult.activeRun,
        nextSessionCode,
        dataResult.kind === "success"
          ? dataResult.nextProtocolEvents
          : protocolEvents.value,
        false,
      );
    } else if (activeRunResult.kind === "failure") {
      markActiveRunStatusPending(nextSessionCode);
    }
    loading.value = false;
  },
  { immediate: true },
);

async function readPresentation(sessionId: string, signal?: AbortSignal, adapter: ChatAdapter = activeAdapter.value) {
  if (adapter.loadHistory) {
    const page = await adapter.loadHistory(sessionId, { limit: 20, cursor: null }, signal);
    const notices = historyCompactionEvents(page);
    return [historyMessages(page, props.config.userInputLabels), [] as ChatAguiEvent[], notices, historyUserInputRequests(page, props.config.userInputLabels), page] as const;
  }
  const parts = await Promise.all([
    adapter.loadMessages(sessionId),
    aguiEnabled.value ? adapter.loadAguiEvents(sessionId) : Promise.resolve([]),
    protocolReplayEnabled.value && adapter.loadProtocolEvents ? adapter.loadProtocolEvents(sessionId) : Promise.resolve([]),
    adapter.capabilities.supportsUserInputRequests && adapter.loadUserInputRequests ? adapter.loadUserInputRequests(sessionId, signal) : Promise.resolve([]),
  ]);
  return [...parts, null] as const;
}
async function loadOlderHistory() {
  const sessionId = session.value?.sessionId;
  const readEpoch = historyMutationEpoch;
  if (deletingTurn.value || !sessionId || !historyCursor.value || !activeAdapter.value.loadHistory || historyLoadingOlder.value) return;
  historyLoadingOlder.value = true;
  try {
    const page = await activeAdapter.value.loadHistory(sessionId, { limit: 20, cursor: historyCursor.value });
    if (activeSessionCodeRef.value !== sessionId || readEpoch !== historyMutationEpoch) return;
    messages.value = preserveSteerInterrupted(messages.value, mergeChatMessagesChronologically(
      preserveSteerInterrupted(messages.value, historyMessages(page, props.config.userInputLabels)),
      messages.value,
    ));
    protocolEvents.value = mergeTranscriptAguiEvents(historyCompactionEvents(page), protocolEvents.value) as ChatAguiStreamEvent[];
    historyCursor.value = page.nextCursor;
  } catch (error) {
    if ((error as { status?: number })?.status === 409 && activeSessionCodeRef.value === sessionId && readEpoch === historyMutationEpoch) {
      try {
        const page = await activeAdapter.value.loadHistory(sessionId, { limit: 20, cursor: null });
        if (activeSessionCodeRef.value === sessionId && readEpoch === historyMutationEpoch) { messages.value = preserveSteerInterrupted(messages.value, historyMessages(page, props.config.userInputLabels)); protocolEvents.value = historyCompactionEvents(page); acceptHistory(page); }
      } catch (reloadError) { reportError(reloadError instanceof Error ? reloadError.message : runtimeText("Chat data could not be loaded"), runtimeText("Chat load failed")); }
    } else reportError(error instanceof Error ? error.message : runtimeText("Chat data could not be loaded"), runtimeText("Chat load failed"));
  }
  finally { if (activeSessionCodeRef.value === sessionId) historyLoadingOlder.value = false; }
}
function acceptHistory(page: SessionHistory | null) {
  if (!page) return;
  historySnapshot.value = page; historyCursor.value = page.nextCursor;
  userInputRequests.value = historyUserInputRequests(page, props.config.userInputLabels);
  userInputRequest.value = userInputRequests.value.find((r) => r.status === "Pending") ?? null;
  const committed = new Set(page.runs.filter((r) => ["Completed", "Failed", "Interrupted", "Waiting"].includes(r.status)).map((r) => r.id));
  liveAguiEvents.value = liveAguiEvents.value.filter((e) => !committed.has(historyEventRunId(e)));
}
function historyActiveRun(page: SessionHistory): ChatActiveRun | null {
  const run = page.activeRuns.find((r) => r.status === "Running" && r.parentRunId === null);
  return run ? { runId: run.id, runtimeAdapterKey: "native", supportsSteer: activeAdapter.value.capabilities.supportsSteer ?? false, state: "RUNNING" } : null;
}

const shouldPollData = computed(() =>
  Boolean(
    session.value?.sessionId &&
      (isRecentPendingUserTurn(messages.value) ||
        Boolean(userInputRequest.value) ||
        (protocolReplayEnabled.value &&
          openAguiProtocolRunCodes(
            protocolEvents.value,
            session.value.sessionId,
          ).size > 0)),
  ),
);
const shouldPollRuntime = computed(() =>
  Boolean(
    session.value?.sessionId &&
      (runActive.value ||
        shouldPollData.value ||
        activeRunStatusPending.value ||
        pendingProtocolTerminalRun.value),
  ),
);

async function reconcileSessionState(sessionId: string) {
  if (deletingTurn.value || activeSessionCodeRef.value !== sessionId) return;
  const readEpoch = historyMutationEpoch;
  const [dataResult, queriedActiveRunResult] = await Promise.all([
    readPresentation(sessionId, undefined).then(
      ([nextMessages, nextAguiEvents, nextProtocolEvents, nextUserInputRequests, nextHistory]) => ({
        nextHistory,
        kind: "success" as const,
        nextAguiEvents,
        nextMessages,
        nextProtocolEvents,
        nextUserInputRequests,
      }),
      () => ({ kind: "failure" as const }),
    ),
    queryActiveRunSnapshot(sessionId),
  ]);
  const activeRunResult = dataResult.kind === "success" && dataResult.nextHistory
    ? { kind: "success" as const, activeRun: historyActiveRun(dataResult.nextHistory) }
    : queriedActiveRunResult;
  if (activeSessionCodeRef.value !== sessionId || readEpoch !== historyMutationEpoch) return;
  let protocolSnapshot = protocolEvents.value;
  if (dataResult.kind === "success") {
    const previousHistory = historySnapshot.value;
    const nextHistory = dataResult.nextHistory;
    const resolvedActiveRun = activeRunResult.kind === "success" ? activeRunResult.activeRun : null;
    const idleUnchanged = Boolean(
      nextHistory && isIdleHistoryUnchanged(previousHistory, nextHistory, resolvedActiveRun),
    );
    if (!idleUnchanged && !sending.value) {
      messages.value = preserveSteerInterrupted(messages.value, dataResult.nextMessages);
      acceptHistory(nextHistory);
      if (nextHistory && previousHistory && nextHistory.version !== previousHistory.version) {
        void reloadA2ui().catch(() => {});
      }
    }
    aguiEvents.value = dataResult.nextAguiEvents;
    protocolEvents.value = dataResult.nextProtocolEvents;
    if (!idleUnchanged) {
      userInputRequests.value = dataResult.nextUserInputRequests;
      userInputRequest.value = dataResult.nextUserInputRequests.find(
        (request) => request.status === "Pending",
      ) ?? null;
    }
    protocolSnapshot = dataResult.nextProtocolEvents;
  }
  if (activeRunResult.kind === "success") {
    acceptActiveRunSnapshot(
      activeRunResult.activeRun,
      sessionId,
      protocolSnapshot,
    );
  } else if (activeRunResult.kind === "failure") {
    markActiveRunStatusPending(sessionId);
    releasePendingProtocolTerminal(sessionId, protocolSnapshot);
  } else {
    releasePendingProtocolTerminal(sessionId, protocolSnapshot);
  }
}

watch(
  [() => session.value?.sessionId, shouldPollRuntime],
  (_, __, onCleanup) => {
    const sessionId = session.value?.sessionId;
    if (!sessionId || !shouldPollRuntime.value) return;
    const reconciler = createSessionChangeReconciler({
      debounceMs: 0,
      reconcile: () => reconcileSessionState(sessionId),
    });
    const intervalId = window.setInterval(() => {
      reconciler.reconcileNow();
    }, 1000);

    onCleanup(() => {
      window.clearInterval(intervalId);
      reconciler.dispose();
    });
  },
  { immediate: true },
);

watch(
  [() => session.value?.sessionId, () => activeAdapter.value],
  ([sessionId, adapter], _, onCleanup) => {
    const subscribe = adapter.subscribeSessionChanges;
    if (!sessionId || !subscribe) return;
    const reconciler = createSessionChangeReconciler({
      reconcile: () => reconcileSessionState(sessionId),
    });
    const unsubscribe = subscribe(sessionId, (event) => {
      if (
        event?.kind === "run_finished"
        && event.runId
        && terminalHandledRunCodesRef.has(event.runId)
      ) {
        return;
      }
      if (!shouldReconcileSessionChange(sessionId, event, { sending: sending.value })) {
        return;
      }
      reconciler.schedule();
    });
    onCleanup(() => {
      unsubscribe();
      reconciler.dispose();
    });
  },
  { immediate: true },
);

const sendDisabled = computed(() => {
  if (deletingTurn.value || compacting.value || loading.value || props.config.disabledInput || userInputRequest.value) return true;
  if (!draft.value.trim() && !pendingAttachments.value.length && !pendingAnnotations.value.length) return true;
  return false;
});
const queueDisabled = computed(
  () =>
    loading.value ||
    deletingTurn.value || compacting.value || Boolean(props.config.disabledInput) ||
    Boolean(userInputRequest.value) ||
    (!draft.value.trim() && !pendingAttachments.value.length && !pendingAnnotations.value.length) ||
    !session.value,
);
const steerDisabled = computed(
  () => queueDisabled.value || steering.value || !canSteer.value,
);

function reportError(message: string, title?: string) {
  props.onError?.(message, title);
  emit("error", message, title);
}

function reportInfo(message: string, title?: string) {
  props.onInfo?.(message, title);
  emit("info", message, title);
}

async function ensureSession() {
  if (session.value) return session.value;
  const created = await activeAdapter.value.createSession({
    title: normalizeOptionalValue(props.config.title) ?? props.floatingTitle,
  });
  activeSessionCodeRef.value = created.sessionId;
  session.value = created;
  messages.value = [];
  aguiEvents.value = [];
  protocolEvents.value = [];
  return created;
}

async function drainAttachmentUploadQueue() {
  if (attachmentUploadRunning.value) return;
  const adapter = activeAdapter.value;
  if (!adapter.uploadAttachment) {
    attachmentUploadQueue.length = 0;
    return;
  }
  attachmentUploadRunning.value = true;
  attachmentUploadPending.value = true;
  let targetSession: ChatSession;
  try {
    targetSession = await ensureSession();
  } catch (error) {
    attachmentUploadQueue.length = 0;
    attachmentUploadRunning.value = false;
    attachmentUploadPending.value = false;
    reportError(
      error instanceof Error ? error.message : runtimeText("Chat attachment upload failed"),
      runtimeText("Attachment upload failed"),
    );
    return;
  }
  try {
    while (attachmentUploadQueue.length) {
      if (activeSessionCodeRef.value !== targetSession.sessionId) {
        attachmentUploadQueue.length = 0;
        break;
      }
      const file = attachmentUploadQueue[0];
      try {
        const attachment = await adapter.uploadAttachment(targetSession, {
          file,
          kind: file.type.startsWith("image/") ? "image" : "file",
          summary: file.name,
        });
        if (activeSessionCodeRef.value === targetSession.sessionId) {
          pendingAttachments.value = [...pendingAttachments.value, attachment];
        }
      } catch (error) {
        reportError(
          error instanceof Error ? error.message : runtimeText("Chat attachment upload failed"),
          runtimeText("Attachment upload failed"),
        );
      } finally {
        attachmentUploadQueue.shift();
      }
    }
  } finally {
    attachmentUploadRunning.value = false;
    attachmentUploadPending.value = false;
  }
}

function queueAttachmentUploads(files: File[]) {
  if (!files.length || !activeAdapter.value.uploadAttachment) return;
  attachmentUploadQueue.push(...files);
  void drainAttachmentUploadQueue();
}

function handleAttachmentUpload(file: File) {
  queueAttachmentUploads([file]);
}

async function runMessage(
  activeSession: ChatSession,
  sendInput: SendChatMessageInput,
  sourceSubmission?: ChatQueuedSubmission,
) {
  const queueGeneration = queueGenerationRef.value;
  const autoDrainEpoch = autoDrainEpochRef.value;
  if (
    sending.value ||
    remoteActiveRun.value ||
    pendingProtocolTerminalRun.value ||
    activeRunStatusPending.value
  ) {
    restoreSourceSubmission(sourceSubmission, queueGeneration);
    return false;
  }
  sendInput = {...sendInput, clientCapabilities: {...sendInput.clientCapabilities, a2ui: {version: "v0.9.1", catalogIds: [AGENT_CATALOG_ID]}}, a2uiMetadata: a2uiSession.value.metadata(sendInput.metadata?.agentId as string | undefined ?? "main-agent")};
  localCompactionSession.value = sendInput.content.trim().toLowerCase() === "/compact" ? activeSession.sessionId : "";
  const content = sendInput.content.trim();
  if (!content && !sendInput.attachments?.length && !sendInput.annotations?.length) {
    restoreSourceSubmission(sourceSubmission, queueGeneration);
    return false;
  }
  const adapter = activeAdapter.value;
  const isAguiEnabled = aguiEnabled.value;
  const abortController = new AbortController();
  const observer = {
    abortReason: "none" as RuntimeStreamAbortReason,
    controller: abortController,
    sessionId: activeSession.sessionId,
  };
  activeObserverRef.value = observer;
  activeRunCode.value = "";
  activeRunSupportsSteer.value = null;
  optimisticMessageSequenceRef.value += 1;
  const optimisticKey = `${Date.now()}-${optimisticMessageSequenceRef.value}`;
  const optimisticCreatedAt = new Date().toISOString();
  const optimisticUserCode = `LOCAL-${optimisticKey}-USER`;
  const optimisticAssistantCode = `LOCAL-${optimisticKey}-ASSISTANT`;
  const textStream = new AssistantMessageStream(activeSession);
  const flushTurnText = () => {
    for (const id of [optimisticAssistantCode, ...textStream.messageIds]) assistantReplyQueue.flush(id);
  };
  streamingAssistantMessageCode.value = optimisticAssistantCode;
  sending.value = true;
  liveAguiPending.value = isAguiEnabled;
  messages.value = [
    ...messages.value,
    {
      actor: props.currentSender?.displayName ?? props.currentUserDisplayName ?? "User",
      provenance: { sender: props.currentSender ?? { kind: "user", displayName: props.currentUserDisplayName || "User" } },
      channel: "conversation",
      annotations: sendInput.annotations ?? [],
      content,
      createdAt: optimisticCreatedAt,
      id: -Date.now() - optimisticMessageSequenceRef.value,
      messageId: optimisticUserCode,
      role: "USER",
      runId: null,
      sessionId: activeSession.sessionId,
    },
    {
      actor: activeSession.displayName ?? "Assistant",
      channel: "conversation",
      content: "",
      createdAt: optimisticCreatedAt,
      id: -Date.now() - optimisticMessageSequenceRef.value - 1,
      messageId: optimisticAssistantCode,
      role: "ASSISTANT",
      runId: null,
      sessionId: activeSession.sessionId,
    },
  ];

  let completed = false;
  let completedRunCode = "";
  let completedSession: ChatSession | null = null;
  let streamSucceeded = false;
  // Once a request crosses the transport boundary, automatic retry is unsafe:
  // the backend may already have persisted its USER message. The sole safe
  // restore path is RUN_ALREADY_ACTIVE, which rejects before admission.
  let shouldRestoreSourceSubmission = false;
  let drainConflictQueue = false;
  try {
    const result = await adapter.streamMessage(
      activeSession,
      sendInput,
      {
        onAguiEvent: (event) => {
          if (!belongsToNewChatTurn(event, activeSession.sessionId, optimisticCreatedAt)) return;
          if (
            !ownsRuntimeStreamObserver(
              activeObserverRef.value,
              observer,
              activeSessionCodeRef.value,
            )
          ) {
            return;
          }
          if (isAguiRequestProgressEvent(event)) {
            liveAguiPending.value = false;
            liveAguiPendingAnchorMessageCode.value = "";
          }
          receiveA2ui(event);
          const runId = String(event.runId ?? event.runId ?? "");
          if (typeof event.supportsSteer === "boolean") {
            activeRunSupportsSteer.value = event.supportsSteer;
          }
          if (runId && !activeRunCode.value) activeRunCode.value = runId;
          receiveAssistantMessage(textStream, event, optimisticAssistantCode);
          const steeredNotice = projectSteeredAsyncNoticeMessage(event, activeSession.sessionId, props.locale ?? props.config.locale);
          if (steeredNotice) {
            messages.value = mergeSteeredAsyncNoticeMessage(messages.value, steeredNotice);
          }
          if (!isAguiEnabled) return;
          liveAguiEvents.value = withSteerBoundaryAdvance(liveAguiEvents.value, event);
          if (!runId) return;
          liveAguiAnchorMessageCodes.value = liveAguiAnchorMessageCodes.value[
            runId
          ]
            ? liveAguiAnchorMessageCodes.value
            : {
                ...liveAguiAnchorMessageCodes.value,
                [runId]: optimisticUserCode,
              };
        },
        onDelta: (delta) => {
          if (
            !ownsRuntimeStreamObserver(
              activeObserverRef.value,
              observer,
              activeSessionCodeRef.value,
            )
          ) {
            return;
          }
          if (textStream.identified) return;
          liveAguiPending.value = false;
          assistantReplyQueue.enqueue(
            optimisticAssistantCode,
            delta,
            props.agentReplyEffect ?? "off",
          );
        },
      },
      abortController.signal,
    );
    const settlement = resolveRuntimeStreamSettlement({
      activeObserver: activeObserverRef.value,
      activeSessionCode: activeSessionCodeRef.value,
      observer,
    });
    userInputRequest.value =
      result.userInputRequest?.status === "Pending"
        ? result.userInputRequest
        : null;
    if (result.userInputRequest) {
      userInputRequests.value = [
        ...userInputRequests.value.filter(
          (request) => request.requestId !== result.userInputRequest?.requestId,
        ),
        result.userInputRequest,
      ];
    }
    streamSucceeded = settlement.streamSucceeded;
    shouldRestoreSourceSubmission = settlement.restoreSourceSubmission;

    if (
      settlement.canCommit &&
      result.session.sessionId === activeSession.sessionId
    ) {
      flushTurnText();
      const [nextMessages, nextAguiEvents, nextProtocolEvents, nextRequests, nextHistory] =
        await readPresentation(result.session.sessionId, undefined, adapter).catch(() => [null, null, null, [], null] as const);

      if (
        ownsRuntimeStreamObserver(
          activeObserverRef.value,
          observer,
          activeSessionCodeRef.value,
        )
      ) {
        acceptHistory(nextHistory);
        if (nextHistory) {
          userInputRequests.value = [...nextRequests];
          userInputRequest.value = nextRequests.find((r) => r.status === "Pending") ?? null;
        }
        completedRunCode = result.run.runId;
        terminalHandledRunCodesRef.add(result.run.runId);
        if (
          (remoteActiveRun.value as unknown as ChatActiveRun)?.runId ===
          result.run.runId
        ) {
          remoteActiveRun.value = null;
        }
        pendingProtocolTerminalRun.value = null;
        activeRunStatusPending.value = false;
        session.value = result.session;
        if (nextMessages) {
          messages.value = preserveSteerInterrupted(messages.value, nextMessages);
        } else {
          messages.value = textStream.settle(
            messages.value,
            result.messages,
            [optimisticUserCode, optimisticAssistantCode],
            result.run,
          );
        }
        if (isAguiEnabled) {
          if (nextAguiEvents) aguiEvents.value = nextAguiEvents;
          if (nextProtocolEvents) protocolEvents.value = nextProtocolEvents;
        }
        // A failed/unsupported replay read must not erase the observed process.
        // acceptHistory prunes only executions covered by a durable snapshot.
        if (nextProtocolEvents?.some(event => event.runId === result.run.runId && ["RUN_FINISHED", "RUN_ERROR"].includes(event.type))) {
          liveAguiEvents.value = liveAguiEvents.value.filter(event => event.runId !== result.run.runId);
        }
        completedSession = result.session;
        announceA2uiResult(a2uiSession.value);
        completed = autoDrainEpochRef.value === autoDrainEpoch;
      }
    }
  } catch (error) {
    flushTurnText();
    const settlement = resolveRuntimeStreamSettlement({
      activeObserver: activeObserverRef.value,
      activeSessionCode: activeSessionCodeRef.value,
      observer,
    });
    const stillViewingSession =
      activeSessionCodeRef.value === activeSession.sessionId;
    if (!settlement.canCommit) {
      streamSucceeded = settlement.streamSucceeded;
      shouldRestoreSourceSubmission = settlement.restoreSourceSubmission;
      if (observer.abortReason === "stop" && stillViewingSession) {
        messages.value = messages.value.filter(
          (message) =>
            message.messageId !== optimisticAssistantCode ||
            Boolean(message.content.trim()),
        );
      }
    } else if (isRunAlreadyActiveError(error)) {
      messages.value = messages.value.filter(
        (message) =>
          message.messageId !== optimisticUserCode &&
          message.messageId !== optimisticAssistantCode,
      );
      if (sourceSubmission) {
        restoreSourceSubmission(sourceSubmission, queueGeneration);
      } else if (queueGeneration === queueGenerationRef.value) {
        enqueueSubmission(activeSession, sendInput, "front");
      }
      shouldRestoreSourceSubmission = false;
      markActiveRunStatusPending(activeSession.sessionId);
      try {
        const nextActiveRun = await loadActiveRunSnapshot(
          activeSession.sessionId,
        );
        drainConflictQueue = acceptActiveRunSnapshot(
          nextActiveRun,
          activeSession.sessionId,
          protocolEvents.value,
          false,
        );
      } catch {
        // Keep the queued message until authoritative status can be refreshed.
      }
      if (activeSessionCodeRef.value === activeSession.sessionId) {
        reportInfo(
          runtimeText("The active run changed before send; the message was kept in the queue"),
          runtimeText("Message queued"),
        );
      }
    } else {
      messages.value = messages.value.filter(
        (message) =>
          message.messageId !== optimisticAssistantCode ||
          Boolean(message.content.trim()),
      );
    }
    if (settlement.canCommit && error instanceof ChatAdapterError && error.rejectedBeforeAdmission) {
      shouldRestoreSourceSubmission = Boolean(sourceSubmission);
      messages.value = messages.value.filter(message => message.messageId !== optimisticUserCode && message.messageId !== optimisticAssistantCode);
      if (!sourceSubmission && !draft.value) {
        draftSkills.value = sendInput.requestedSkills ?? [];
        draft.value = content;
        pendingAttachments.value = [...(sendInput.attachments ?? []), ...pendingAttachments.value];
        pendingAnnotations.value = [...(sendInput.annotations ?? []), ...pendingAnnotations.value];
      }
    }
    if (settlement.canCommit && !isRunAlreadyActiveError(error)) {
      announceA2uiResult(a2uiSession.value);
      const message =
        error instanceof Error ? error.message : runtimeText("Chat send failed");
      reportError(message, runtimeText("Chat send failed"));
    }
  } finally {
    flushTurnText();
    messages.value = messages.value.filter(message => !textStream.messageIds.includes(message.messageId) || Boolean(message.content.trim()) || Boolean(message.a2ui) || parseArtifacts(message.artifacts) !== null);
    if (streamingAssistantMessageCode.value === optimisticAssistantCode || textStream.messageIds.includes(streamingAssistantMessageCode.value ?? "")) {
      streamingAssistantMessageCode.value = null;
    }
    if (activeObserverRef.value === observer) {
      sending.value = false;
      liveAguiPending.value = false;
      activeObserverRef.value = null;
      activeRunCode.value = "";
      activeRunSupportsSteer.value = null;
    }
  }

  if (!streamSucceeded && shouldRestoreSourceSubmission) {
    restoreSourceSubmission(sourceSubmission, queueGeneration);
  }

  if (
    drainConflictQueue &&
    activeSessionCodeRef.value === activeSession.sessionId
  ) {
    drainNextQueuedSubmission(activeSession.sessionId);
  }

  if (
    completed &&
    completedSession &&
    activeSessionCodeRef.value === activeSession.sessionId
  ) {
    if (
      (remoteActiveRun.value as unknown as ChatActiveRun)?.runId ===
      completedRunCode
    ) {
      remoteActiveRun.value = null;
    }
    const nextSubmission = takeNextQueuedSubmission(activeSession.sessionId);
    if (nextSubmission) {
      void runMessage(completedSession, nextSubmission.input, nextSubmission);
    }
  }
  return completed;
}

async function handleSend() {
  if (sendDisabled.value || userInputRequest.value || userInputAnswerPending.value) return;
  const activeSession = await ensureSession();
  if (!activeSession) return;
  const content = draft.value.trim();
  const attachments = pendingAttachments.value;
  if (!content && !attachments.length && !pendingAnnotations.value.length) return;
  const sendInput = createSendInput(activeSession, content, attachments);
  if (!sendInput) return;
  draft.value = "";
  pendingAttachments.value = [];
  pendingAnnotations.value = [];
  if (runActive.value) {
    enqueueSubmission(activeSession, sendInput);
    return;
  }
  await runMessage(activeSession, sendInput);
}

async function handleQueue() {
  if (queueDisabled.value || userInputRequest.value || userInputAnswerPending.value) return;
  const activeSession = await ensureSession();
  if (!activeSession) return;
  const content = draft.value.trim();
  const attachments = pendingAttachments.value;
  if (!content && !attachments.length && !pendingAnnotations.value.length) return;
  const sendInput = createSendInput(activeSession, content, attachments);
  if (!sendInput) return;
  draft.value = "";
  pendingAttachments.value = [];
  pendingAnnotations.value = [];
  if (runActive.value) {
    enqueueSubmission(activeSession, sendInput);
    return;
  }
  await runMessage(activeSession, sendInput);
}

async function handleSteer(queuedId?: string) {
  if (steering.value || (!queuedId && steerDisabled.value) || !canSteer.value || userInputRequest.value || userInputAnswerPending.value) return;
  const activeSession = session.value;
  if (!activeSession) return;
  const queuedIndex = queuedId ? queuedSubmissions.value.findIndex(item => item.id === queuedId && item.sessionId === activeSession.sessionId) : -1;
  if (queuedId && queuedIndex < 0) return;
  const queuedSubmission = queuedIndex >= 0 ? queuedSubmissions.value[queuedIndex] : null;
  const content = queuedSubmission?.input.content ?? draft.value.trim();
  const attachments = pendingAttachments.value;
  if (!queuedSubmission && !content && !attachments.length && !pendingAnnotations.value.length) return;
  const sendInput = queuedSubmission?.input ?? createSendInput(activeSession, content, attachments);
  if (!sendInput) return;
  const expectedRunId = effectiveActiveRunCode.value;
  const adapter = activeAdapter.value;
  const queueGeneration = queueGenerationRef.value;
  if (queuedSubmission) replaceQueuedSubmissions(removeQueuedChatSubmission(queuedSubmissions.value, queuedSubmission.id));
  else {
    draft.value = "";
    pendingAttachments.value = [];
    pendingAnnotations.value = [];
  }
  if (
    !runActive.value ||
    !expectedRunId ||
    !adapter.capabilities.supportsSteer ||
    !adapter.steerMessage
  ) {
    if (queuedSubmission) {
      const next = [...queuedSubmissions.value];
      next.splice(Math.min(queuedIndex, next.length), 0, queuedSubmission);
      replaceQueuedSubmissions(next);
    } else enqueueSubmission(activeSession, sendInput);
    return;
  }

  const previousUser = [...messages.value].reverse().find((message) =>
    message.role === "USER" && messageSenderIsHuman(message));
  optimisticMessageSequenceRef.value += 1;
  const latestMessageAt = messages.value.reduce((latest, message) => {
    const parsed = Date.parse(message.createdAt);
    return Number.isFinite(parsed) ? Math.max(latest, parsed) : latest;
  }, 0);
  const optimisticAt = Math.max(
    Date.now(),
    latestMessageAt + 1,
    ...liveAguiEvents.value.map(aguiEventMillis).filter((value): value is number => value !== null).map((value) => value + 1),
  );
  const optimisticMessageId = `LOCAL-${Date.now()}-${optimisticMessageSequenceRef.value}-STEER`;
  const optimisticMessage: ChatMessage = {
    actor: props.currentSender?.displayName ?? props.currentUserDisplayName ?? "User",
    provenance: { sender: props.currentSender ?? { kind: "user", displayName: props.currentUserDisplayName || "User" } },
    channel: "conversation",
    content,
    annotations: sendInput.annotations ?? [],
    attachments: sendInput.attachments ?? [],
    requestedSkills: sendInput.requestedSkills ?? [],
    createdAt: new Date(optimisticAt).toISOString(),
    id: -Date.now() - optimisticMessageSequenceRef.value,
    messageId: optimisticMessageId,
    role: "USER",
    runId: expectedRunId,
    sessionId: activeSession.sessionId,
  };
  const matchingRunEvent = [...liveAguiEvents.value].reverse().find((event) =>
    event.runId === expectedRunId || historyEventRunId(event) === expectedRunId);
  const nativeRunId = matchingRunEvent ? historyEventRunId(matchingRunEvent) : expectedRunId;
  const optimisticBoundaryEvents = aguiEnabled.value && previousUser
    ? createSteerWorkSegmentEvents({
        at: optimisticAt,
        fromMessageId: previousUser.messageId,
        nativeRunId,
        runId: expectedRunId,
        threadId: activeSession.sessionId,
        toMessageId: optimisticMessageId,
      })
    : [];
  messages.value = mergeChatMessagesChronologically(messages.value, [optimisticMessage]);
  if (optimisticBoundaryEvents.length) {
    steerBoundary = {
      fromMessageId: previousUser!.messageId,
      toMessageId: optimisticMessageId,
      previousToMessageId: null,
      nativeRunId,
      runId: expectedRunId,
      at: optimisticAt,
      lastClosingAt: null,
      frozen: false,
    };
    liveAguiEvents.value = [...liveAguiEvents.value, ...optimisticBoundaryEvents];
  }
  const removeOptimisticSteer = () => {
    if (activeSessionCodeRef.value !== activeSession.sessionId) return;
    const boundary = steerBoundary;
    steerBoundary = rollbackSteerBoundary(
      [],
      boundary,
      previousUser?.messageId,
      optimisticMessageId,
    ).boundary;
    messages.value = messages.value.filter((message) => message.messageId !== optimisticMessageId);
    if (optimisticBoundaryEvents.length) {
      liveAguiEvents.value = rollbackSteerBoundary(
        liveAguiEvents.value,
        boundary,
        previousUser?.messageId,
        optimisticMessageId,
      ).events;
    }
  };

  const abortController = new AbortController();
  steerAbortRef.value = abortController;
  steering.value = true;
  try {
    const result = await adapter.steerMessage(
      activeSession,
      sendInput,
      { expectedRunId: expectedRunId },
      abortController.signal,
    );
    if (activeSessionCodeRef.value === result.sessionId) {
      // Commit the accepted steer before honoring a detached observer: a late
      // ACK must still replace the optimistic message and persist the boundary.
      messages.value = mergeChatMessagesChronologically(
        messages.value.filter((message) => message.messageId !== optimisticMessageId),
        [result.message],
      );
      if (optimisticBoundaryEvents.length && previousUser) {
        const currentBoundary = steerBoundary;
        const boundary = currentBoundary
          && currentBoundary.fromMessageId === previousUser.messageId
          && steerBoundaryTargets(currentBoundary).includes(optimisticMessageId)
          ? acknowledgeSteerBoundary(currentBoundary, result.message.messageId)
          : {
              fromMessageId: previousUser.messageId,
              toMessageId: result.message.messageId,
              previousToMessageId: optimisticMessageId,
              nativeRunId,
              runId: expectedRunId,
              at: optimisticAt,
              lastClosingAt: null,
              frozen: false,
            };
        // Write the acknowledged tracker before rewriting the live markers.
        steerBoundary = boundary;
        liveAguiEvents.value = confirmSteerBoundaryEvents(
          liveAguiEvents.value,
          boundary,
          activeSession.sessionId,
          optimisticAt,
        );
      }
    }
    if (steerAbortRef.value !== abortController) {
      // A resolved ACK means the backend accepted and persisted the steer.
      // Ignore a stale observer result without sending the same input again.
      return;
    }
  } catch (error) {
    removeOptimisticSteer();
    const observerDetached = steerAbortRef.value !== abortController;
    const queueIsCurrent = queueGeneration === queueGenerationRef.value;
    const safeQueueFallback =
      error instanceof ChatAdapterError &&
      isSteerQueueFallbackCode(error.code);
    if (safeQueueFallback && queueIsCurrent) {
      if (queuedSubmission) {
        const next = [...queuedSubmissions.value];
        next.splice(Math.min(queuedIndex, next.length), 0, queuedSubmission);
        replaceQueuedSubmissions(next);
      } else enqueueSubmission(activeSession, sendInput, "front");
      try {
        await refreshActiveRun(activeSession.sessionId, undefined, true);
      } catch {
        markActiveRunStatusPending(activeSession.sessionId);
        // Keep the queued fallback until the next authoritative refresh.
      }
    }
    const stopped = error instanceof Error && error.name === "AbortError";
    if (safeQueueFallback) {
      if (queueIsCurrent) {
        reportInfo(
          runtimeText("The active run rejected steer; the message was queued"),
          runtimeText("Message queued"),
        );
      }
    } else if (observerDetached || stopped) {
      if (queueIsCurrent) {
        reportInfo(
          runtimeText("Steer delivery was not confirmed and was not retried"),
          runtimeText("Steer not retried"),
        );
      }
    } else {
      if (queuedSubmission && error instanceof ChatAdapterError && error.rejectedBeforeAdmission && queueIsCurrent) {
        const next = [...queuedSubmissions.value];
        next.splice(Math.min(queuedIndex, next.length), 0, queuedSubmission);
        replaceQueuedSubmissions(next);
      }
      if (!queuedSubmission && error instanceof ChatAdapterError && error.rejectedBeforeAdmission &&
          activeSessionCodeRef.value === activeSession.sessionId && !draft.value) {
        draftSkills.value = sendInput.requestedSkills ?? [];
        draft.value = content;
        pendingAttachments.value = attachments;
        pendingAnnotations.value = sendInput.annotations ?? [];
      }
      const message =
        error instanceof Error ? error.message : runtimeText("Chat steer failed");
      reportError(message, runtimeText("Chat steer failed"));
    }
  } finally {
    if (steerAbortRef.value === abortController) {
      steerAbortRef.value = null;
      steering.value = false;
    }
  }
}

async function handleSubmit(mode: ChatSubmitMode = "send") {
  if (mode === "queue") {
    await handleQueue();
    return;
  }
  if (mode === "steer") {
    await handleSteer();
    return;
  }
  await handleSend();
}

const handleA2uiAction: ChatA2uiActionHandler = (message, metadata, context) => {
  if (!context) {props.onA2UIAction?.(message,metadata);return;}
  const current = session.value; const adapter = activeAdapter.value;
  if (!current || !context || !adapter.sendA2uiActionStream || runActive.value || userInputRequest.value || current.status === "ARCHIVED") return;
  const controller = new AbortController(); const observer = {controller, sessionId: current.sessionId, abortReason: "none" as RuntimeStreamAbortReason};
  activeObserverRef.value = observer; sending.value = true;
  const input = a2uiSession.value.prepareAction(message,metadata,context.surface);
  const textStream = new AssistantMessageStream(current);
  void adapter.sendA2uiActionStream(current, input, {
    onAguiEvent: event => { if (session.value?.sessionId !== current.sessionId || activeObserverRef.value !== observer) return; receiveA2ui(event); receiveAssistantMessage(textStream, event); if(event.runId) activeRunCode.value = event.runId; liveAguiEvents.value = withSteerBoundaryAdvance(liveAguiEvents.value, event); }
  }, controller.signal).then(async result => {
    if (session.value?.sessionId !== current.sessionId || activeObserverRef.value !== observer) return;
    a2uiSession.value.completeAction(input.actionId);
    assistantReplyQueue.flush();
    messages.value = textStream.settle(messages.value, result.messages, [], result.run); session.value = result.session;
    userInputRequest.value = result.userInputRequest?.status === "Pending" ? result.userInputRequest : null;
    announceA2uiResult(a2uiSession.value);
    props.onA2UIAction?.(message, metadata, context);
    const [nextMessages, nextAudits, nextProtocol, nextRequests, nextHistory] = await readPresentation(current.sessionId); if (session.value?.sessionId !== current.sessionId || activeObserverRef.value !== observer) return; messages.value = preserveSteerInterrupted(messages.value, nextMessages); aguiEvents.value=nextAudits; protocolEvents.value=nextProtocol; userInputRequests.value=nextRequests; userInputRequest.value=nextRequests.find(r=>r.status === "Pending") ?? null; acceptHistory(nextHistory); await reloadA2ui();
  }).catch(e => props.onError?.(String(e), runtimeText("A2UI action failed"))).finally(() => { if(activeObserverRef.value === observer) {assistantReplyQueue.flush(); streamingAssistantMessageCode.value = null; activeObserverRef.value = null; sending.value = false; activeRunCode.value = "";} });
};
const a2uiResultBusy = computed(() => runActive.value || Boolean(userInputRequest.value) || session.value?.status === "ARCHIVED");
watch(
  [a2uiSession, a2uiEpoch, a2uiResultBusy, () => props.onA2uiResultChange],
  ([runtime, , busy, notify]) => {
    if (!notify) return;
    if (!runtime.sessionId) {
      notify(null);
      return;
    }
    const surface = runtime.latestResultSurface();
    notify({
      session: runtime,
      surface,
      title: extractA2uiSurfaceTitle(surface),
      dispatchAction: handleA2uiAction,
      busy,
    });
  },
  { immediate: true },
);
onBeforeUnmount(() => { props.onA2uiResultChange?.(null); });
async function handleArtifactAction(message: ChatMessage, item: ChatArtifactItem, action: ChatArtifactAction) {
  if (action === "preview") return;
  const current = session.value;
  const adapter = activeAdapter.value;
  if (!current || !adapter.artifactAction) return;
  const itemId = item.id;
  artifactStates.value = { ...artifactStates.value, [itemId]: "pending" };
  try {
    const result = await adapter.artifactAction(current, {
      runId: message.runId ?? current.lastRunId ?? null,
      itemId,
      action,
    });
    if (session.value?.sessionId !== current.sessionId) return;
    if (result.status === "failed") {
      artifactStates.value = { ...artifactStates.value, [itemId]: "failed" };
      props.onError?.(result.message ?? "Artifact action failed", runtimeText("Artifact action failed"));
      return;
    }
    const next = { ...artifactStates.value };
    delete next[itemId];
    artifactStates.value = next;
    if (result.status === "completed") {
      try { props.onArtifactAction?.(message, item, action); } catch { /* host callback owns its errors */ }
    }
  } catch (error) {
    if (session.value?.sessionId !== current.sessionId) return;
    artifactStates.value = { ...artifactStates.value, [itemId]: "failed" };
    props.onError?.(String(error), runtimeText("Artifact action failed"));
  }
}

function handleArtifactPreview(message: ChatMessage, item: ChatArtifactItem) {
  if (props.onArtifactPreview) {
    props.onArtifactPreview(message, item);
    return;
  }
  const current = session.value;
  const adapter = activeAdapter.value;
  if (!current || !adapter.artifactContentUrl) return;
  try {
    const url = adapter.artifactContentUrl(current, {
      runId: message.runId ?? current.lastRunId ?? null,
      itemId: item.id,
      disposition: "inline",
    });
    if (!url || typeof window === "undefined") return;
    window.open(url, "_blank", "noopener,noreferrer");
  } catch (error) {
    props.onError?.(String(error), runtimeText("Artifact preview failed"));
  }
}

async function handleAnswerUserInput(answers: ChatUserInputAnswer[]) {
  if (compacting.value) return;
  const activeSession = session.value;
  const request = userInputRequest.value;
  const textStream = activeSession ? new AssistantMessageStream(activeSession) : null;
  const adapter = activeAdapter.value;
  if (
    !activeSession ||
    !request ||
    userInputAnswerPending.value ||
    !adapter.answerUserInputRequestStream
  ) {
    return;
  }
  const submittedRequests = pendingApprovalRequests(request, userInputRequests.value);
  failedUserInput.value = null;
  const submittedIds = new Set(submittedRequests.map(item => item.requestId));
  const itemAnswers = (item: ChatUserInputRequest) => submittedRequests.length === 1 ? answers : answers.filter(answer => answer.questionId === item.requestId);
  const continuationAnchorMessageCode = [...messages.value]
    .reverse()
    .find((message) => message.role === "ASSISTANT")?.messageId ?? messages.value.at(-1)?.messageId ?? "";
  let answerAccepted = false;
  const markAnswered = () => {
    answerAccepted = true;
    if (activeSessionCodeRef.value !== activeSession.sessionId) return;
    acceptedUserInputRequests.value = [...acceptedUserInputRequests.value.filter(item => !submittedIds.has(item.requestId)), ...submittedRequests.map(item => ({ ...item, answers:itemAnswers(item), answeredAt:Date.now(), assistantMessageId:item.assistantMessageId ?? continuationAnchorMessageCode, status:"Answered" as const }))];
  };
  userInputAnswerPending.value = true;
  sending.value = true;
  liveAguiPending.value = aguiEnabled.value;
  liveAguiPendingAnchorMessageCode.value = continuationAnchorMessageCode;
  protocolEvents.value = mergeTranscriptAguiEvents(protocolEvents.value, liveAguiEvents.value) as ChatAguiStreamEvent[];
  liveAguiEvents.value = [];
  steerBoundary = null;
  liveAguiAnchorMessageCodes.value = {};
  try {
    const result = await adapter.answerUserInputRequestStream(
      activeSession,
      request.requestId,
      {...nativeUserInputBatchAnswer(submittedRequests, answers), ...(adapter.loadA2uiState ? {clientCapabilities: {userInputRequests:true,a2ui:{version:"v0.9.1" as const,catalogIds:[AGENT_CATALOG_ID]}}, a2uiMetadata:a2uiSession.value.metadata(activeSession.metadata?.agentId as string | undefined ?? "main-agent")} : {})},
      {
        onAguiEvent: (event) => {
          if (activeSessionCodeRef.value !== activeSession.sessionId) return;
          if (isAguiRequestProgressEvent(event)) {
            liveAguiPending.value = false;
            liveAguiPendingAnchorMessageCode.value = "";
          }
          if (event.type === "RUN_STARTED") {
            markAnswered();
            userInputAnswerPending.value = false;
            if (userInputRequest.value?.requestId === request.requestId) userInputRequest.value = null;
            userInputRequests.value = userInputRequests.value.map(item => submittedIds.has(item.requestId)
              ? { ...item, answers:itemAnswers(item), answeredAt: item.answeredAt ?? Date.now(), assistantMessageId: item.assistantMessageId ?? continuationAnchorMessageCode, status: "Answered" as const } : item);
            if (event.runId) activeRunCode.value = event.runId;
          }
          receiveA2ui(event);
          if (textStream) receiveAssistantMessage(textStream, event);
          const steeredNotice = projectSteeredAsyncNoticeMessage(event, activeSession.sessionId, props.locale ?? props.config.locale);
          if (steeredNotice) {
            messages.value = mergeSteeredAsyncNoticeMessage(messages.value, steeredNotice);
          }
          if (!aguiEnabled.value) return;
          liveAguiEvents.value = withSteerBoundaryAdvance(liveAguiEvents.value, event);
          const runId = String(event.runId ?? event.runId ?? "");
          if (runId && continuationAnchorMessageCode && !liveAguiAnchorMessageCodes.value[runId]) {
            liveAguiAnchorMessageCodes.value = {
              ...liveAguiAnchorMessageCodes.value,
              [runId]: `interaction:${request.requestId}`,
            };
          }
        },
      },
    );
    if (activeSessionCodeRef.value !== activeSession.sessionId) return;
    markAnswered();
    const [nextMessages, durableAudits, durableProtocol, durableRequests, durableHistory] = await readPresentation(activeSession.sessionId, undefined, adapter).catch(() => [null, [], [], [], null] as const);
    assistantReplyQueue.flush();
    acceptHistory(durableHistory);
    messages.value = nextMessages
      ? preserveSteerInterrupted(messages.value, nextMessages)
      : textStream!.settle(messages.value, result.messages, [], result.run);
    const nextUserInputRequests = !adapter.loadHistory && adapter.loadUserInputRequests
      ? await adapter.loadUserInputRequests(activeSession.sessionId).catch(() => null)
      : null;
    if (nextUserInputRequests) {
      userInputRequests.value = nextUserInputRequests;
      userInputRequest.value = nextUserInputRequests.find(
        (item) => item.status === "Pending",
      ) ?? null;
    } else {
      userInputRequest.value =
        result.userInputRequest?.status === "Pending"
          ? result.userInputRequest
          : null;
      userInputRequests.value = userInputRequests.value.map((item) => (
        submittedIds.has(item.requestId)
          ? { ...item, answers: itemAnswers(item), answeredAt: item.answeredAt ?? Date.now(), assistantMessageId: item.assistantMessageId ?? continuationAnchorMessageCode, status: "Answered" as const }
          : item
      ));
    }
    session.value = result.session;
    if (aguiEnabled.value) {
      aguiEvents.value = [...durableAudits];
      protocolEvents.value = [...durableProtocol];
    }
    if (durableHistory) {
      userInputRequests.value = durableRequests;
      userInputRequest.value = durableRequests.find((r) => r.status === "Pending") ?? null;
    }
    if (durableProtocol.some(event => event.runId === result.run.runId && ["RUN_FINISHED", "RUN_ERROR"].includes(event.type))) {
      liveAguiEvents.value = liveAguiEvents.value.filter(event => event.runId !== result.run.runId);
    }
    liveAguiPending.value = false;
    liveAguiPendingAnchorMessageCode.value = "";
    announceA2uiResult(a2uiSession.value);
    await refreshActiveRun(activeSession.sessionId, undefined, false).catch(() => undefined);
  } catch (error) {
    if (activeSessionCodeRef.value !== activeSession.sessionId) return;
    if (!answerAccepted) failedUserInput.value = { sessionId: activeSession.sessionId, requestId: request.requestId };
    reportError(
      error instanceof Error ? error.message : runtimeText("Chat answer failed"),
      answerAccepted ? runtimeText("Chat continuation failed") : runtimeText("Chat answer failed"),
    );
  } finally {
    if (activeSessionCodeRef.value !== activeSession.sessionId) return;
    activeRunCode.value = "";
    userInputAnswerPending.value = false;
    assistantReplyQueue.flush(); streamingAssistantMessageCode.value = null;
    sending.value = false;
    liveAguiPending.value = false;
    liveAguiPendingAnchorMessageCode.value = "";
  }
}

function handleEditQueuedMessage(id: string, content: string) {
  const input = queuedSubmissions.value.find(item => item.id === id)?.input;
  draftSkills.value = input?.requestedSkills ?? [];
  pendingAttachments.value = input?.attachments ?? [];
  pendingAnnotations.value = input?.annotations ?? [];
  replaceQueuedSubmissions(
    removeQueuedChatSubmission(queuedSubmissions.value, id),
  );
  draft.value = content;
}

function handleRemoveQueuedMessage(id: string) {
  replaceQueuedSubmissions(
    removeQueuedChatSubmission(queuedSubmissions.value, id),
  );
}

function handleReorderQueuedMessage(sourceId: string, targetId: string) {
  replaceQueuedSubmissions(reorderQueuedChatSubmission(queuedSubmissions.value, sourceId, targetId));
}

async function handleStop() {
  if (compacting.value) return;
  if (stopping.value) return;
  const activeSession = session.value;
  if (!activeSession) return;

  const adapter = activeAdapter.value;
  let expectedRunId = effectiveActiveRunCode.value;
  if (
    !expectedRunId &&
    adapter.capabilities.supportsStop &&
    adapter.stopRun
  ) {
    try {
      expectedRunId =
        (await refreshActiveRun(activeSession.sessionId, undefined, false))
          ?.runId ?? "";
    } catch {
      markActiveRunStatusPending(activeSession.sessionId);
      // Fall back only when this adapter explicitly supports local abort.
    }
  }
  if (expectedRunId && adapter.capabilities.supportsStop && adapter.stopRun) {
    const abortController = new AbortController();
    stopAbortRef.value = abortController;
    stopping.value = true;
    autoDrainEpochRef.value += 1;
    terminalHandledRunCodesRef.add(expectedRunId);
    try {
      await adapter.stopRun(
        activeSession,
        { expectedRunId: expectedRunId },
        abortController.signal,
      );
      if (activeSessionCodeRef.value !== activeSession.sessionId) return;
      remoteActiveRun.value = {
        runId: expectedRunId,
        runtimeAdapterKey: remoteActiveRun.value?.runtimeAdapterKey ?? "",
        state: "FINISHING",
        supportsSteer: false,
      };
      pendingProtocolTerminalRun.value = null;
      activeRunStatusPending.value = false;
      detachRunObserver("stop");
      reportInfo(runtimeText("Current response has been stopped"), runtimeText("Chat stopped"));
    } catch (error) {
      terminalHandledRunCodesRef.delete(expectedRunId);
      if (abortController.signal.aborted) return;
      const message =
        error instanceof Error ? error.message : runtimeText("Chat stop failed");
      reportError(message, runtimeText("Chat stop failed"));
      try {
        await refreshActiveRun(activeSession.sessionId, undefined, true);
      } catch {
        markActiveRunStatusPending(activeSession.sessionId);
        // Keep the queue paused until the next successful status refresh.
      }
    } finally {
      if (stopAbortRef.value === abortController) {
        stopAbortRef.value = null;
        stopping.value = false;
      }
    }
    return;
  }

  if (
    sending.value &&
    adapter.capabilities.supportsAbort &&
    !(adapter.capabilities.supportsStop && adapter.stopRun)
  ) {
    autoDrainEpochRef.value += 1;
    if (expectedRunId) terminalHandledRunCodesRef.add(expectedRunId);
    detachRunObserver("stop");
    reportInfo(runtimeText("Current response has been stopped"), runtimeText("Chat stopped"));
  }
}

function handleNewSession() {
  if (props.config.showNewSession === false) return;
  queueGenerationRef.value += 1;
  detachRunObserver("detach");
  stopAbortRef.value?.abort();
  session.value = null;
  messages.value = [];
    userInputRequest.value = null;
    userInputRequests.value = [];
  aguiEvents.value = [];
  protocolEvents.value = [];
  liveAguiEvents.value = [];
  steerBoundary = null;
  liveAguiAnchorMessageCodes.value = {};
  liveAguiPendingAnchorMessageCode.value = "";
  pendingAttachments.value = [];
  pendingAnnotations.value = [];
  activeSessionCodeRef.value = "";
  activeRunCode.value = "";
  activeRunSupportsSteer.value = null;
  remoteActiveRun.value = null;
  pendingProtocolTerminalRun.value = null;
  activeRunStatusPending.value = false;
  stopping.value = false;
  replaceQueuedSubmissions([]);
}

onBeforeUnmount(() => {
  queueGenerationRef.value += 1;
  detachRunObserver("detach");
  stopAbortRef.value?.abort();
});

const presentationDebugEvents = computed(
  () =>
    buildTranscriptPresentation({
      debugOptions: props.debugOptions,
      liveAguiAnchorMessageCodes: liveAguiAnchorMessageCodes.value,
      liveAguiEvents: liveAguiEvents.value,
      liveAguiPendingAnchorMessageCode: liveAguiPendingAnchorMessageCode.value,
      liveAguiPending: liveAguiPending.value,
      messages: presentedMessages.value,
      protocolEvents: protocolEvents.value,
      sessionId: session.value?.sessionId ?? "",
    }).debugEventsByRunCode,
);

const resolvedDebugOptions = computed(() => ({
  ...props.debugOptions,
  debugEventTypes: props.debugOptions?.debugEventTypes?.length
    ? Array.from(
        new Set([
          ...props.debugOptions.debugEventTypes,
          ...Array.from(presentationDebugEvents.value.keys()).flatMap(
            (runId) =>
              mergeTranscriptAguiEvents(
                protocolEvents.value,
                liveAguiEvents.value,
              )
                .filter(
                  (event) => (event.runId ?? event.runId ?? "") === runId,
                )
                .map((event) => String(event.type).toUpperCase()),
          ),
        ]),
      )
    : props.debugOptions?.debugEventTypes,
}));

const attachmentDownloader = computed<
  ((attachment: ChatMessageAttachment) => Promise<Blob>) | undefined
>(() => {
  const activeSession = session.value;
  const downloadAttachment = activeAdapter.value.downloadAttachment;
  if (!activeSession || !downloadAttachment) return undefined;
  return (attachment) => downloadAttachment(activeSession, attachment);
});

function handleDraftChange(value: string) {
  draft.value = value;
}

async function handleDeleteTurn(message: ChatMessage) {
  const sessionId = session.value?.sessionId;
  const rootRunId = message.history?.run?.rootRunId;
  const expectedVersion = historySnapshot.value?.version;
  const adapter = activeAdapter.value;
  if (!sessionId || !rootRunId || !expectedVersion || !adapter.deleteTurn || !adapter.loadHistory
    || !historySnapshot.value?.canDeleteTurns || deletingTurn.value || sending.value || remoteActiveRun.value || compacting.value || historySnapshot.value?.activeRuns.length) return;
  deletingTurn.value = true;
  ++historyMutationEpoch;
  try {
    const confirmed = props.confirmDeleteTurn ? await props.confirmDeleteTurn(message)
      : window.confirm(props.config.turnDeletionLabels?.confirm ?? runtimeText("Delete this user message and its agent replies? They will no longer appear in the conversation or be sent to the model. Rebuilding context may reduce cache hits and increase latency and cost."));
    if (!confirmed || activeSessionCodeRef.value !== sessionId) return;
    await adapter.deleteTurn(sessionId, { rootRunId, expectedVersion });
    if (activeSessionCodeRef.value !== sessionId) return;
    const removedIds = new Set(messages.value.filter(m => m.history?.run?.rootRunId === rootRunId).map(m => m.messageId));
    messages.value = messages.value.filter(m => m.history?.run?.rootRunId !== rootRunId);
    pendingAnnotations.value = pendingAnnotations.value.filter(a => !removedIds.has(a.messageId));
    liveAguiEvents.value = []; liveAguiAnchorMessageCodes.value = {}; protocolEvents.value = []; aguiEvents.value = [];
    steerBoundary = null;
    acceptedUserInputRequests.value = []; userInputRequests.value = []; userInputRequest.value = null;
    historySnapshot.value = null; historyCursor.value = null;
    const page = await adapter.loadHistory(sessionId, { limit: 20, cursor: null });
    if (activeSessionCodeRef.value !== sessionId) return;
    messages.value = preserveSteerInterrupted(messages.value, historyMessages(page, props.config.userInputLabels)); acceptHistory(page);
    protocolEvents.value = historyCompactionEvents(page);
    await reloadA2ui();
  } catch (error) {
    if (activeSessionCodeRef.value === sessionId) {
      reportError(error instanceof Error ? error.message : String(error), runtimeText("Chat delete failed"));
      try {
        const page = await adapter.loadHistory(sessionId, { limit: 20, cursor: null });
        if (activeSessionCodeRef.value === sessionId) { messages.value = preserveSteerInterrupted(messages.value, historyMessages(page, props.config.userInputLabels)); acceptHistory(page); }
      } catch { /* Original mutation/read failure is already reported. */ }
    }
  } finally { ++historyMutationEpoch; deletingTurn.value = false; }
}

function handleEditMessage(content: string, message?: ChatMessage) {
  draftSkills.value = message?.requestedSkills ?? [];
  pendingAnnotations.value = message?.annotations ?? [];
  draft.value = content;
}

function handleCreateSession() {
  if (props.onCreateSession) {
    props.onCreateSession();
    return;
  }
  void ensureSession();
}

function handleRuntimeSend(mode?: ChatSubmitMode) {
  void handleSubmit(mode);
}

const composerLabels = computed(() => resolveComposerLabels(props.locale ?? props.config.locale, props.config.composerLabels));

const panelCommonProps = computed(() => ({
  onA2UIAction: handleA2uiAction,
  a2uiSession: a2uiSession.value,
  a2uiDisabled: runActive.value || session.value?.status === "ARCHIVED",
  artifactLabels: props.artifactLabels,
  artifactStates: { ...props.artifactStates, ...artifactStates.value },
  onArtifactAction: activeAdapter.value.artifactAction ? handleArtifactAction : undefined,
  onArtifactPreview: activeAdapter.value.artifactContentUrl || props.onArtifactPreview ? handleArtifactPreview : undefined,
  historyLoading: loading.value,
  historyLoadingOlder: historyLoadingOlder.value,
  historyLabels: props.config.historyLabels,
  onLoadOlderHistory: historyCursor.value ? () => { void loadOlderHistory(); } : undefined,
  attachmentDownloader: attachmentDownloader.value,
  attachmentLabels: props.attachmentLabels,
  autoFocusComposer: props.autoFocusComposer,
  composerHeader: props.composerHeader,
  pendingAttachments: pendingAttachments.value,
  pendingAnnotations: pendingAnnotations.value,
  onPendingAnnotationsChange: (value: ChatAnnotation[]) => { pendingAnnotations.value = value; },
  onRemoveAttachment: (id: string) => { pendingAttachments.value = pendingAttachments.value.filter(item => item.id !== id); },
  onAttachFile: handleAttachmentUpload,
  showAttachmentControl: props.showAttachmentControl && Boolean(activeAdapter.value.uploadAttachment),
  attachmentUploadPending: attachmentUploadPending.value,
  ...composerLabels.value,
  createSessionLabel: props.createSessionLabel ?? ((props.locale ?? props.config.locale ?? "").toLowerCase().startsWith("zh") ? "开始对话" : "Start chat"),
  hideMessageIdentity: props.config.hideMessageIdentity,
  currentUserDisplayName: props.currentUserDisplayName,
  debugOptions: resolvedDebugOptions.value,
  disabledInput: deletingTurn.value || compacting.value || Boolean(props.config.disabledInput) || Boolean(userInputRequest.value),
  draft: draft.value,
  emptyDescription: props.emptyDescription ?? runtimeText("Create a session to start chatting."),
  emptyTitle: props.emptyTitle,
  formatAnnotationCount: props.formatAnnotationCount,
  annotationLabels: props.config.annotationLabels,
  inputPlaceholder: props.config.inputPlaceholder,
  inputSuggestions: props.config.inputSuggestions,
  skillSuggestionTriggers: props.config.skillSuggestionTriggers,
  inputSuggestionLabels: props.config.inputSuggestionLabels,
  queuedInputPlaceholder: props.config.queuedInputPlaceholder,
  steeringInputPlaceholder: props.config.steeringInputPlaceholder,
  liveAguiAnchorMessageCodes: liveAguiAnchorMessageCodes.value,
  liveAguiEvents: liveAguiEvents.value,
  liveAguiPendingAnchorMessageCode: liveAguiPendingAnchorMessageCode.value,
  liveAguiPending: liveAguiPending.value,
  messages: presentedMessages.value,
  streamingAssistantMessageCode: streamingAssistantMessageCode.value,
  onCreateSession: props.onCreateSession ?? (() => {
    void ensureSession();
  }),
  onNewSession: handleNewSession,
  onDraftChange: handleDraftChange,
  onPasteAttachment: props.onPasteAttachment ?? handleAttachmentUpload,
  onEditMessage: deletingTurn.value || compacting.value ? undefined : handleEditMessage,
  deleteTurnLabel: props.config.turnDeletionLabels?.action,
  onDeleteTurn: activeAdapter.value.deleteTurn && historySnapshot.value?.canDeleteTurns && !loading.value && !sending.value && !remoteActiveRun.value && !deletingTurn.value && !compacting.value && !historySnapshot.value.activeRuns.length ? (message: ChatMessage) => { void handleDeleteTurn(message); } : undefined,
  onEditQueuedMessage: handleEditQueuedMessage,
  onRemoveQueuedMessage: handleRemoveQueuedMessage,
  onSteerQueuedMessage: (id: string) => { void handleSteer(id); },
  onReorderQueuedMessage: handleReorderQueuedMessage,
  onAnswerUserInput: (answers: ChatUserInputAnswer[]) => {
    void handleAnswerUserInput(answers);
  },
  onSend: (mode?: ChatSubmitMode) => {
    void handleSubmit(mode);
  },
  onStop: () => {
    void handleStop();
  },
  protocolEvents: protocolEvents.value,
  queueDisabled: queueDisabled.value,
  queuedMessages: visibleQueuedSubmissions.value,
  runningSubmitModes: runningSubmitModes.value,
  runningEnterSubmitMode: props.config.runningEnterSubmitMode,
  sendDisabled: sendDisabled.value || Boolean(userInputRequest.value),
      sending: runActive.value,
      session: session.value,
  showAgui: aguiEnabled.value,
  showReasoningCards: props.config.showReasoningCards,
  showHeader: props.showHeader ?? props.config.floating !== false,
  showHistoryRail: props.showHistoryRail,
  showStop: canStop.value,
  steerDisabled: steerDisabled.value || Boolean(userInputRequest.value),
  queuedSteerDisabled: steering.value || !canSteer.value || Boolean(userInputRequest.value) || userInputAnswerPending.value,
  title: props.config.title || props.floatingTitle,
  userInputLabels: props.config.userInputLabels,
  userInputRequests: presentedUserInputRequests.value,
  locale: props.locale ?? props.config.locale,
  timeZone: props.timeZone ?? props.config.timeZone,
  workRailLabels: props.config.workRailLabels,
  userInputAnswerPending: userInputAnswerPending.value,
  userInputAnswerFailed: Boolean(failedUserInput.value && failedUserInput.value.sessionId === session.value?.sessionId && failedUserInput.value.requestId === userInputRequest.value?.requestId),
  userInputRequest: userInputRequest.value,
}));

function handleWindowStateChange(state: ChatFloatingState) {
  props.onWindowStateChange?.(state);
  emit("window-state-change", state);
}
</script>

<template>
  <ChatWindow
    v-if="config.floating !== false"
    v-bind="panelCommonProps"
    :show-new-session="config.showNewSession"
    :state="windowState"
    :storage-key="config.storageKey || 'agent-ui.chat.runtime.window'"
    :title="floatingTitle"
    :title-subtitle="floatingSubtitle"
    @state-change="handleWindowStateChange"
  >
    <template v-if="$slots.composerTop || props.composerTop" #composerTop>
      <fieldset v-if="compacting" disabled style="display: contents"><slot name="composerTop"><component :is="props.composerTop" /></slot></fieldset>
      <slot v-else name="composerTop"><component :is="props.composerTop" /></slot>
    </template>
    <template #footerAddon="control"><fieldset :disabled="compacting" style="display: contents"><slot name="footerAddon" v-bind="control" /></fieldset></template>
    <template v-for="name in forwardedSlotNames" #[name]="slotProps">
      <slot :name="name" v-bind="slotProps || {}" />
    </template>
  </ChatWindow>
  <ChatPanel
    v-else
    v-bind="panelCommonProps"
    :show-header="props.showHeader ?? true"
  >
    <template v-if="$slots.composerTop || props.composerTop" #composerTop>
      <fieldset v-if="compacting" disabled style="display: contents"><slot name="composerTop"><component :is="props.composerTop" /></slot></fieldset>
      <slot v-else name="composerTop"><component :is="props.composerTop" /></slot>
    </template>
    <template #footerAddon="control"><fieldset :disabled="compacting" style="display: contents"><slot name="footerAddon" v-bind="control" /></fieldset></template>
    <template v-for="name in forwardedSlotNames" #[name]="slotProps">
      <slot :name="name" v-bind="slotProps || {}" />
    </template>
  </ChatPanel>
</template>
