<script setup lang="ts">
import { chatAnnotationAnswerMessageIds, chatAnnotationsByMessage, chatAnnotationTooltip, mountChatAnnotationSelection, mountChatAnnotationPreviews, openChatAnnotationEditor, type ChatAnnotation, defaultChatAnnotationLabels } from "@personai/agent-ui-chat-core";
import { Composer } from "@personai/agent-ui-composer-vue";
import { ArrowDown, Bot, X } from "lucide-vue-next";
import {
  waitingInputComposerLabel,
  buildTranscriptPresentation,
  buildTranscriptWorkTimeline,
  interactionMessages,
  parseArtifacts,
  parseAsyncTaskNotice,
  historyWorkGroups,
  historyCoversAguiWork,
  historyEventRunId,
  historyRunFailure,
  isAguiPresentationFailureEvent,
  defaultHistoryLabels,
  describeDebugEvent,
  type ChatAttachmentLabels,
  type ChatMessage,
  type ChatInputSuggestionLabels,
  type ChatSubmitMode,
} from "@personai/agent-ui-chat-core";
import { computed, nextTick, onMounted, onBeforeUnmount, provide, ref, useSlots, watch } from "vue";
import { cx } from "../utils";
import ChatBubble from "./ChatBubble.vue";
import HistoryWorkRail from "./HistoryWorkRail.vue";
import StructuredMessageDetails from "./StructuredMessageDetails.vue";
import WaitingRail from "./WaitingRail.vue";
import ChatUserInputGroup from "./ChatUserInputGroup.vue";
import AguiRunWorkRail from "./AguiRunWorkRail.vue";
import ChatAttachments from "./ChatAttachments.vue";
import { ChatPanelProps, type ChatMessageAddonContext, type ChatToolResultSlotProps } from "../types";
import { buildChatHistoryTurns } from "../chatHistory";
import ChatHistoryRail from "./ChatHistoryRail.vue";
import { CHAT_TOOL_RESULT_SLOT } from "../chatExtensionSlots";

const props = withDefaults(defineProps<ChatPanelProps>(), {
  annotationLabels: () => defaultChatAnnotationLabels,
  attachmentDownloader: undefined,
  attachmentLabels: (): ChatAttachmentLabels => ({
    annotationPreview: "Annotation preview",
    attachments: "Attachments",
  }),
  autoFocusComposer: false,
  composerHeader: undefined,
  createSessionLabel: "Create session",
  currentUserDisplayName: "",
  debugOptions: undefined,
  disabledInput: false,
  emptyDescription: "Create a session to start chatting.",
  emptyTitle: "No session selected",
  formatAnnotationCount: (count: number) => `${count} annotation${count === 1 ? "" : "s"}`,
  inputPlaceholder: "Enter to send, Shift+Enter for newline",
  inputSuggestions: () => [],
  inputSuggestionLabels: (): ChatInputSuggestionLabels => ({ commands: "Commands", skills: "Skills", commandsAndSkills: "Commands and skills" }),
  liveAguiAnchorMessageCodes: () => ({}),
  liveAguiEvents: () => [],
  liveAguiPendingAnchorMessageCode: "",
  liveAguiPending: false,
  locale: undefined,
  timeZone: undefined,
  onCreateSession: undefined,
  onEditMessage: undefined,
  onEditQueuedMessage: undefined,
  onRemoveQueuedMessage: undefined,
  onPasteAttachment: undefined,
  onStop: undefined,
  protocolEvents: () => [],
  queuedInputPlaceholder: "Enter to queue · Shift+Enter for newline",
  steeringInputPlaceholder: "Enter to queue · ⌘/Ctrl+Enter to steer · Shift+Enter for newline",
  queueDisabled: false,
  queuedLabel: "Queued",
  queuedMessages: () => [],
  runningSubmitModes: () => [],
  runningEnterSubmitMode: "queue",
  sendDisabled: false,
  sendLabel: "Send",
  sending: false,
  session: null,
  showAgui: true,
  showHeader: true,
  showHistoryRail: true,
  showComposer: true,
  showStop: true,
  steerDisabled: false,
  stopLabel: "Stop",
  title: "",
  userInputLabels: undefined,
  workRailLabels: undefined,
  userInputRequests: () => [],
  userInputRequest: null,
  userInputAnswerPending: false,
  userInputAnswerFailed: false,
  onAnswerUserInput: undefined,
});

const emit = defineEmits<{
  "create-session": [];
  "new-session": [];
  "draft-change": [value: string];
  "pending-annotations-change": [annotations: ChatAnnotation[]];
  "edit-message": [value: string, message?: ChatMessage];
  "edit-queued-message": [id: string, content: string];
  "remove-queued-message": [id: string];
  "steer-queued-message": [id: string];
  "reorder-queued-message": [sourceId: string, targetId: string];
  send: [mode?: ChatSubmitMode];
  stop: [];
}>();

defineSlots<{
  header?: () => any;
  sidebar?: () => any;
  composerHeader?: () => any;
  composerTop?: () => any;
  footerAddon?: (control: { disabled: boolean }) => any;
  messageActions?: (props: { message: ChatMessage }) => any;
  "message-actions"?: (props: { message: ChatMessage }) => any;
  messageAddon?: (props: ChatMessageAddonContext) => any;
  "message-addon"?: (props: ChatMessageAddonContext) => any;
  toolResult?: (props: ChatToolResultSlotProps) => any;
  "tool-result"?: (props: ChatToolResultSlotProps) => any;
}>();

const slots = useSlots();
provide(CHAT_TOOL_RESULT_SLOT, (slotProps) => {
  // Alias priority is uniform across extension slots: the camelCase name wins
  // over the kebab-case one (#toolResult > #tool-result, #messageAddon >
  // #message-addon, #messageActions > #message-actions).
  const slot = slots.toolResult ?? slots["tool-result"];
  // Without a host slot we return nothing so ToolCard keeps its collapsed
  // default body (returning defaultView would force every card to expand).
  return slot ? slot(slotProps) : [];
});

const annotationRootRef = ref<HTMLElement | null>(null);
watch(annotationRootRef, (root, _, onCleanup) => { if (root) onCleanup(mountChatAnnotationPreviews(root)); }, { flush: 'post' });
const transcriptRef = ref<HTMLElement | null>(null);
let disposeAnnotationEditor: (() => void) | undefined;
onBeforeUnmount(() => disposeAnnotationEditor?.());
watch([() => props.session?.sessionId, () => props.session?.status, () => props.disabledInput], () => disposeAnnotationEditor?.());
function editPendingAnnotation(annotation: ChatAnnotation, event: MouseEvent) {
  disposeAnnotationEditor?.();
  disposeAnnotationEditor = openChatAnnotationEditor(event.currentTarget as HTMLElement, annotation, updated => {
    changeAnnotations(annotations.value.map(item => item.id === updated.id ? updated : item));
  }, props.annotationLabels);
}
const internalAnnotations = ref<ChatAnnotation[]>([]);
const annotations = computed(() => props.pendingAnnotations ?? internalAnnotations.value);
const annotationDraft = computed(() => ({content: props.draft, annotations: annotations.value}));
const annotationMap = computed(() => chatAnnotationsByMessage(props.messages));
function changeAnnotations(next: ChatAnnotation[]) {
  if (props.pendingAnnotations === undefined) internalAnnotations.value = next;
  emit('pending-annotations-change', next);
}
function changeAnnotatedDraft(value: string) { emit('draft-change', value); }
watch(() => props.session?.sessionId, () => { internalAnnotations.value = []; });
watch([transcriptRef, () => props.session?.sessionId, () => props.session?.status, () => props.disabledInput, () => props.annotationLabels], (_, __, onCleanup) => {
  if (!transcriptRef.value || props.disabledInput || props.session?.status === 'ARCHIVED') return;
  onCleanup(mountChatAnnotationSelection(transcriptRef.value, annotation => {
    changeAnnotations([...annotations.value, annotation]);
  }, props.annotationLabels));
}, { flush: 'post' });

const showJumpButton = ref(false);
const autoStickToBottom = ref(true);
const previewImage = ref<{ alt: string; source: string } | null>(null);
function openImagePreview(source: string, alt: string) {
  previewImage.value = { alt, source };
}

function closeImagePreview() {
  previewImage.value = null;
}

watch(previewImage, (image, _, onCleanup) => {
  if (!image) return;
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") closeImagePreview();
  };
  document.addEventListener("keydown", handleKeyDown);
  onCleanup(() => document.removeEventListener("keydown", handleKeyDown));
});

const streamingAssistantMessageCode = computed(() => {
  if (props.streamingAssistantMessageCode !== undefined) {
    return props.streamingAssistantMessageCode || undefined;
  }
  if (!props.sending) return undefined;
  const latestMessage = props.messages[props.messages.length - 1];
  return latestMessage?.role === "ASSISTANT" ? latestMessage.messageId : undefined;
});
const transcriptMessages = computed(() =>
  interactionMessages(props.messages, props.userInputRequests, props.workRailLabels, props.userInputLabels).filter((message) =>
    message.messageId !== streamingAssistantMessageCode.value || message.content.trim().length > 0 || !!message.a2ui || parseArtifacts(message.artifacts) !== null,
  ),
);

const historyWork = computed(() => historyWorkGroups(transcriptMessages.value));
const historyWorkNoticeIds = computed(() => {
  const ids = new Set<string>();
  for (const group of historyWork.value.values()) {
    for (const message of group) {
      if (parseAsyncTaskNotice(message, props.locale)) ids.add(message.messageId);
    }
  }
  return ids;
});
const lastHistoryErrorByRun = computed(() => new Map(
  transcriptMessages.value
    .filter((message) => message.role === "ASSISTANT" && historyRunFailure(message.history?.run))
    .map((message) => [message.runId, message.messageId]),
));
const displayedErrorRuns = computed(() => {
  const runs = new Set<string>();
  if (props.showAgui) {
    for (const event of [...(props.protocolEvents ?? []), ...(props.liveAguiEvents ?? [])]) {
      if (event.type !== "RUN_ERROR" || isAguiPresentationFailureEvent(event)) continue;
      if (event.runId) runs.add(event.runId);
      runs.add(historyEventRunId(event));
    }
  }
  return runs;
});
function hasHiddenRunError(message: ChatMessage) {
  return workTimeline.value.managedMessageIds.has(message.messageId)
    || displayedErrorRuns.value.has(message.runId ?? "")
    || lastHistoryErrorByRun.value.get(message.runId) !== message.messageId;
}

const presentation = computed(() =>
  buildTranscriptPresentation({
    debugOptions: props.debugOptions,
    liveAguiAnchorMessageCodes: props.liveAguiAnchorMessageCodes,
    liveAguiEvents: props.liveAguiEvents,
    liveAguiPendingAnchorMessageCode: props.liveAguiPendingAnchorMessageCode,
    liveAguiPending: props.liveAguiPending,
    messages: transcriptMessages.value,
    protocolEvents: props.protocolEvents,
    sessionId: props.session?.sessionId ?? "",
  }),
);
const workTimeline = computed(() => buildTranscriptWorkTimeline(transcriptMessages.value, presentation.value, props.userInputRequests, { showReasoningCards: props.showReasoningCards }));
const annotationAnswerIds = computed(() => {
  const finalAnswerIds = new Set<string>();
  for (const runs of [...workTimeline.value.before.values(), ...workTimeline.value.after.values()]) {
    for (const run of runs) if (run.finalMessageId) finalAnswerIds.add(run.finalMessageId);
  }
  return chatAnnotationAnswerMessageIds(transcriptMessages.value, finalAnswerIds);
});
const historyTurns = computed(() => buildChatHistoryTurns(transcriptMessages.value, presentation.value));
const messagesById = computed(() => new Map(transcriptMessages.value.map(message => [message.messageId, message])));

function scrollToBottom(behavior: ScrollBehavior = "auto") {
  const element = transcriptRef.value;
  if (!element) return;
  element.scrollTo({ behavior, top: element.scrollHeight });
  autoStickToBottom.value = true;
  showJumpButton.value = false;
}

function handleScroll() {
  const element = transcriptRef.value;
  if (!element) return;
  const distanceFromBottom =
    element.scrollHeight - element.scrollTop - element.clientHeight;
  autoStickToBottom.value = distanceFromBottom <= 96;
  showJumpButton.value = distanceFromBottom > 160;
}

function workRailsForMessage(message: ChatMessage, before = false) {
  return (
    (before ? workTimeline.value.before : workTimeline.value.after).get(message.messageId) ?? []
  );
}

function debugEventsForRun(runId: string) {
  return (presentation.value.debugEventsByRunCode.get(runId) ?? []).map(
    (event) => describeDebugEvent(event, { timeZone: props.timeZone, locale: props.locale }),
  );
}

watch([() => props.messages, presentation], async () => {
  if (autoStickToBottom.value) {
    await nextTick();
    scrollToBottom("auto");
  } else {
    handleScroll();
  }
});

watch(
  () => props.session?.sessionId,
  async () => {
    autoStickToBottom.value = true;
    showJumpButton.value = false;

  },
);

onMounted(() => {
  scrollToBottom("auto");

});
</script>

<template>
  <div ref="annotationRootRef" class="ef-chat" data-theme-part="chat" data-theme-anchor="chat">
    <span
      aria-hidden="true"
      class="ef-chat__theme-effect-layer"
      data-theme-effect-layer="chat"
    />
    <Teleport v-if="previewImage" to="body">
      <div
        aria-label="Image preview"
        aria-modal="true"
        class="ef-chat__image-preview-dialog"
        role="dialog" data-theme-anchor="dialog"
        @click.self="closeImagePreview"
      >
        <div class="ef-chat__image-preview-content">
          <button
            aria-label="Close image preview"
            class="ef-chat__image-preview-close"
            title="Close image preview"
            type="button"
            @click="closeImagePreview"
          >
            <X :size="18" />
          </button>
          <img :alt="previewImage.alt" :src="previewImage.source" />
        </div>
      </div>
    </Teleport>
    <header v-if="showHeader" class="ef-chat__header">
      <div class="ef-chat__header-content">
        <slot name="header">
          <span class="ef-chat__title">{{
            title || session?.title || "Chat"
          }}</span>
          <span v-if="session" class="ef-chat__subtitle">
            {{ session.sessionId }} ·
            {{ session.displayName || "Assistant" }}
          </span>
        </slot>
      </div>
    </header>

    <template v-if="session">
      <div
        :class="
          cx(
            'ef-chat__content',
            $slots.sidebar && 'ef-chat__content--with-sidebar',
          )
        "
      >
        <ChatHistoryRail v-if="showHistoryRail && !historyLoading" :turns="historyTurns" :transcript="transcriptRef" />
        <section
          ref="transcriptRef"
          aria-label="Chat transcript"
          class="ef-chat__transcript"
          @scroll="handleScroll"
        >
          <div class="ef-chat__transcript-inner">
            <button v-if="!props.historyLoading && props.onLoadOlderHistory" type="button" :disabled="props.historyLoadingOlder" @click="props.onLoadOlderHistory">{{ props.historyLoadingOlder ? (props.historyLabels ?? defaultHistoryLabels).loading : (props.historyLabels ?? defaultHistoryLabels).loadOlder }}</button>
            <template v-if="!props.historyLoading && transcriptMessages.length">
            <section v-for="turn in historyTurns" :key="turn.id" class="ef-chat__turn" :data-chat-turn-id="turn.id">
            <template v-for="message in turn.messageCodes.map(id => messagesById.get(id)).filter((item): item is ChatMessage => !!item)" :key="message.messageId">
              <template v-if="showAgui">
                <AguiRunWorkRail v-for="run in workRailsForMessage(message, true)" :key="run.id"
                  :show-reasoning-cards="props.showReasoningCards"
                  :timeline="run" :events="run.events" :debug-events="run.includeRunMetadata === false ? [] : (run.runIds ?? [run.runId]).flatMap(debugEventsForRun)"
                  :labels="props.workRailLabels" :locale="props.locale" :history-labels="props.historyLabels" :user-input-requests="props.userInputRequests">
                  <template #message="{ message: processMessage }">
                    <StructuredMessageDetails @preview-image="openImagePreview" :message="processMessage" :labels="props.historyLabels" :work-rail-labels="props.workRailLabels" :locale="props.locale" :hide-run-error="hasHiddenRunError(processMessage)" />
                    <ChatBubble v-if="processMessage.content.trim() || processMessage.a2ui || processMessage.interactionResponse || parseArtifacts(processMessage.artifacts)" :annotation-labels="props.annotationLabels" :format-annotation-count="formatAnnotationCount" :annotations="annotationMap.get(processMessage.messageId)" :message="processMessage" process-message :show-annotation-citations="false" :show-actions="false"
                      :hide-message-identity="props.hideMessageIdentity" :current-user-display-name="currentUserDisplayName" :is-streaming="processMessage.messageId === streamingAssistantMessageCode"
                      :on-delete-turn="props.onDeleteTurn" :delete-turn-label="props.deleteTurnLabel" :on-a2-u-i-action="props.onA2UIAction" :a2ui-session="props.a2uiSession" :a2ui-disabled="props.a2uiDisabled"
                      :artifact-labels="props.artifactLabels" :artifact-states="props.artifactStates" :on-artifact-action="props.onArtifactAction" :on-artifact-preview="props.onArtifactPreview" :locale="props.locale" :time-zone="props.timeZone"
                      @edit-message="(content: string, message: ChatMessage) => emit('edit-message', content, message)" />
                  </template>
                </AguiRunWorkRail>
              </template>
              <template v-if="!showAgui || !workTimeline.processMessageIds.has(message.messageId)">
              <HistoryWorkRail v-if="!workTimeline.managedMessageIds.has(message.messageId) && historyWork.has(message.messageId)" :messages="historyWork.get(message.messageId)!" :labels="props.workRailLabels" :locale="props.locale" :history-labels="props.historyLabels" :show-reasoning-cards="props.showReasoningCards" />
              <div v-if="message.role === 'USER' && message.provenance?.sender.kind.toUpperCase() !== 'SYSTEM'" class="ef-chat__user-message-group">
              <StructuredMessageDetails @preview-image="openImagePreview" :message="message" :labels="props.historyLabels" :work-rail-labels="props.workRailLabels" :locale="props.locale" :hide-run-error="hasHiddenRunError(message)" />
              <ChatAttachments
                :attachments="message.attachments"
                :attachment-labels="attachmentLabels"
                :download-attachment="attachmentDownloader"
                :format-annotation-count="formatAnnotationCount"
                @preview-image="openImagePreview"
              />
              <ChatBubble
                v-if="(message.role === 'USER' || !message.history || message.a2ui || message.content.trim() || parseArtifacts(message.artifacts))"
                :hide-message-identity="props.hideMessageIdentity" :current-user-display-name="currentUserDisplayName"
                :is-streaming="message.messageId === streamingAssistantMessageCode"
                :show-annotation-citations="annotationAnswerIds.has(message.messageId)"
                :annotation-labels="props.annotationLabels" :format-annotation-count="formatAnnotationCount" :annotations="annotationMap.get(message.messageId)"
                :message="message"
                :on-delete-turn="props.onDeleteTurn" :delete-turn-label="props.deleteTurnLabel" :on-a2-u-i-action="props.onA2UIAction" :a2ui-session="props.a2uiSession" :a2ui-disabled="props.a2uiDisabled"
                      :artifact-labels="props.artifactLabels" :artifact-states="props.artifactStates" :on-artifact-action="props.onArtifactAction" :on-artifact-preview="props.onArtifactPreview" :locale="props.locale" :time-zone="props.timeZone"
                @edit-message="
                  (content: string, message: ChatMessage) => emit('edit-message', content, message)
                "
              >
                <template v-if="$slots.messageActions || $slots['message-actions']" #messageActions="slotProps">
                  <slot v-if="$slots.messageActions" name="messageActions" v-bind="slotProps" />
                  <slot v-else name="message-actions" v-bind="slotProps" />
                </template>
                <template v-if="$slots.messageAddon || $slots['message-addon']" #messageAddon="slotProps">
                  <slot v-if="$slots.messageAddon" name="messageAddon" v-bind="slotProps" />
                  <slot v-else name="message-addon" v-bind="slotProps" />
                </template>
              </ChatBubble>
              </div>
              <template v-else-if="workTimeline.managedMessageIds.has(message.messageId) || !historyWorkNoticeIds.has(message.messageId)">
              <StructuredMessageDetails @preview-image="openImagePreview" :message="message" :labels="props.historyLabels" :work-rail-labels="props.workRailLabels" :locale="props.locale" :hide-run-error="hasHiddenRunError(message)" />
              <ChatBubble
                v-if="(message.role === 'USER' || !message.history || message.a2ui || message.content.trim() || parseArtifacts(message.artifacts))"
                :hide-message-identity="props.hideMessageIdentity" :current-user-display-name="currentUserDisplayName"
                :is-streaming="message.messageId === streamingAssistantMessageCode"
                :show-annotation-citations="annotationAnswerIds.has(message.messageId)"
                :annotation-labels="props.annotationLabels" :format-annotation-count="formatAnnotationCount" :annotations="annotationMap.get(message.messageId)"
                :message="message"
                :on-delete-turn="props.onDeleteTurn" :delete-turn-label="props.deleteTurnLabel" :on-a2-u-i-action="props.onA2UIAction" :a2ui-session="props.a2uiSession" :a2ui-disabled="props.a2uiDisabled"
                      :artifact-labels="props.artifactLabels" :artifact-states="props.artifactStates" :on-artifact-action="props.onArtifactAction" :on-artifact-preview="props.onArtifactPreview" :locale="props.locale" :time-zone="props.timeZone"
                @edit-message="
                  (content: string, message: ChatMessage) => emit('edit-message', content, message)
                "
              >
                <template v-if="$slots.messageActions || $slots['message-actions']" #messageActions="slotProps">
                  <slot v-if="$slots.messageActions" name="messageActions" v-bind="slotProps" />
                  <slot v-else name="message-actions" v-bind="slotProps" />
                </template>
                <template v-if="$slots.messageAddon || $slots['message-addon']" #messageAddon="slotProps">
                  <slot v-if="$slots.messageAddon" name="messageAddon" v-bind="slotProps" />
                  <slot v-else name="message-addon" v-bind="slotProps" />
                </template>
              </ChatBubble>
              </template>
              </template>
              <WaitingRail
                v-if="
                  showAgui &&
                  message.messageId ===
                    presentation.waitingForModelAnchorMessageCode
                "
              />
              <template v-if="showAgui">
                <AguiRunWorkRail
                  :show-reasoning-cards="props.showReasoningCards"
                  v-for="run in workRailsForMessage(message)"
                  :key="run.id"
                  :debug-events="run.includeRunMetadata === false ? [] : (run.runIds ?? [run.runId]).flatMap(debugEventsForRun)"
                  :events="run.events"
                  :timeline="run"
                  :labels="props.workRailLabels"
                  :locale="props.locale"
                  :history-labels="props.historyLabels"
                  :message-id="message.messageId"
                  :user-input-requests="props.userInputRequests"
                >
                  <template #message="{ message: processMessage }">
                    <StructuredMessageDetails @preview-image="openImagePreview" :message="processMessage" :labels="props.historyLabels" :work-rail-labels="props.workRailLabels" :locale="props.locale" :hide-run-error="hasHiddenRunError(processMessage)" />
                    <ChatBubble v-if="processMessage.content.trim() || processMessage.a2ui || processMessage.interactionResponse || parseArtifacts(processMessage.artifacts)" :annotation-labels="props.annotationLabels" :format-annotation-count="formatAnnotationCount" :annotations="annotationMap.get(processMessage.messageId)" :message="processMessage" process-message :show-annotation-citations="false" :show-actions="false"
                      :hide-message-identity="props.hideMessageIdentity" :current-user-display-name="currentUserDisplayName" :is-streaming="processMessage.messageId === streamingAssistantMessageCode"
                      :on-delete-turn="props.onDeleteTurn" :delete-turn-label="props.deleteTurnLabel" :on-a2-u-i-action="props.onA2UIAction" :a2ui-session="props.a2uiSession" :a2ui-disabled="props.a2uiDisabled"
                      :artifact-labels="props.artifactLabels" :artifact-states="props.artifactStates" :on-artifact-action="props.onArtifactAction" :on-artifact-preview="props.onArtifactPreview" :locale="props.locale" :time-zone="props.timeZone"
                      @edit-message="(content: string, message: ChatMessage) => emit('edit-message', content, message)" />
                  </template>
                </AguiRunWorkRail>
              </template>
            </template>
            </section>
            </template>
          <div v-else class="ef-chat__transcript-empty">
            <Bot :size="40" :strokeWidth="1" class="ef-chat__transcript__bot" />
            <div v-if="props.historyLoading" role="status" aria-live="polite" class="ef-chat__history-loading">
              {{ (props.historyLabels ?? defaultHistoryLabels).loading }}
            </div>
          </div>
        <ChatUserInputGroup
              :requests="props.userInputRequests"
          v-if="props.userInputRequest?.status === 'Pending' && props.onAnswerUserInput"
          :disabled="props.userInputAnswerPending || props.session?.status === 'ARCHIVED'"
          :submit-failed="props.userInputAnswerFailed"
          :labels="props.userInputLabels"
          :request="props.userInputRequest"
          @submit="props.onAnswerUserInput"
        />
          </div>
        </section>
        <aside v-if="$slots.sidebar" class="ef-chat__sidebar">
          <slot name="sidebar" />
        </aside>
      </div>

      <footer class="ef-chat__footer">

        <button
          v-if="showJumpButton"
          aria-label="Jump to latest message"
          class="ef-chat__button ef-chat__jump"
          type="button"
          @click="scrollToBottom('smooth')"
        >
          <ArrowDown :size="16" />
        </button>
        <div v-if="annotationDraft.annotations.length" class="ef-chat__pending-annotations" :aria-label="props.annotationLabels.pendingAnnotations">
          <div v-for="(annotation, index) in annotationDraft.annotations" :key="annotation.id">
            <button type="button" class="ef-chat__pending-annotation-edit ef-chat__annotation-reference" :disabled="props.disabledInput || session?.status === 'ARCHIVED'" @click="editPendingAnnotation(annotation, $event)" :data-annotation-tooltip="chatAnnotationTooltip(annotation, props.annotationLabels)">{{ props.annotationLabels.annotation(index + 1) }}: {{ annotation.comment }}</button>
            <button type="button" :aria-label="props.annotationLabels.removeAnnotation(index + 1)" @click="changeAnnotations(annotations.filter(item => item.id !== annotation.id))">×</button>
          </div>
        </div>
        <slot v-if="showComposer" name="composerTop"><component :is="props.composerTop" /></slot>
        <Composer
          v-if="showComposer"
          :composer-key="session?.sessionId"
          :auto-focus-composer="props.autoFocusComposer"
          :composer-header="props.composerHeader"
          :disabled-input="props.disabledInput || props.userInputRequest?.status === 'Pending'"
          :disabled-input-reason="props.userInputRequest?.status === 'Pending' ? (props.userInputLabels?.composerWaiting ?? waitingInputComposerLabel(props.locale)) : undefined"
          :draft="annotationDraft.content"
          :input-placeholder="props.inputPlaceholder"
          :input-suggestions="props.inputSuggestions"
          :skill-suggestion-triggers="props.skillSuggestionTriggers"
          :input-suggestion-labels="props.inputSuggestionLabels"
          :queued-input-placeholder="props.queuedInputPlaceholder"
          :steering-input-placeholder="props.steeringInputPlaceholder"
          :on-paste-attachment="props.onPasteAttachment"
          :onEditQueuedMessage="props.onEditQueuedMessage ? (id, content) => emit('edit-queued-message', id, props.queuedMessages.find(item => item.id === id)?.input.content ?? content) : undefined"
          :onRemoveQueuedMessage="props.onRemoveQueuedMessage ? (id) => emit('remove-queued-message', id) : undefined"
          :onSteerQueuedMessage="props.onSteerQueuedMessage ? (id) => emit('steer-queued-message', id) : undefined"
          :onReorderQueuedMessage="props.onReorderQueuedMessage ? (sourceId, targetId) => emit('reorder-queued-message', sourceId, targetId) : undefined"
          :queue-disabled="props.queueDisabled"
          :queued-label="props.queuedLabel"
          :queued-messages="props.queuedMessages.map(item => ({ ...item, input: { ...item.input, content: item.input.content || (item.input.annotations ?? []).map(annotation => annotation.comment).join('; ') } }))"
          :running-submit-modes="props.runningSubmitModes"
          :running-enter-submit-mode="props.runningEnterSubmitMode"
          :send-disabled="props.sendDisabled"
          :send-label="props.sendLabel"
          :sending="props.sending"
          :show-stop="props.showStop"
          :steer-disabled="props.steerDisabled"
          :queued-steer-disabled="props.queuedSteerDisabled"
          :stop-label="props.stopLabel"
          :pending-attachments="props.pendingAttachments"
          :attachment-downloader="props.attachmentDownloader"
          :show-attachment-control="props.showAttachmentControl"
          :attachment-upload-pending="props.attachmentUploadPending"
          :on-attach-file="props.onAttachFile"
          :onRemoveAttachment="props.onRemoveAttachment"
          :attach-label="props.attachLabel"
          :uploading-label="props.uploadingLabel"
          :remove-attachment-label="props.removeAttachmentLabel"
          :reorder-queued-label="props.reorderQueuedLabel ?? (props.locale?.toLowerCase().startsWith('zh') ? '拖动排序，也可使用上下方向键调整' : 'Drag to reorder; use Up/Down keys to move')"
          :edit-queued-label="props.editQueuedLabel"
          :remove-queued-label="props.removeQueuedLabel"
          :steer-queued-label="props.steerQueuedLabel"
          @draft-change="changeAnnotatedDraft"
          @send="emit('send', $event)"
          @stop="props.onStop ? props.onStop() : emit('stop')"
        >
          <template v-if="$slots.composerHeader" #composerHeader><slot name="composerHeader" /></template>
          <template #footerAddon="control"><slot name="footerAddon" v-bind="control" /></template>
        </Composer>
      </footer>
    </template>

    <template v-else>
      <div
        :class="
          cx(
            'ef-chat__content',
            $slots.sidebar && 'ef-chat__content--with-sidebar',
          )
        "
      >
        <section class="ef-chat__transcript">
          <div class="ef-chat__empty">
            <div class="ef-chat__empty-inner">
              <div class="ef-chat__empty-title">{{ emptyTitle }}</div>
              <div class="ef-chat__empty-description">
                {{ emptyDescription }}
              </div>
              <div style="margin-top: 16px">
                <button
                  class="ef-chat__button"
                  type="button"
                  @click="emit('create-session')"
                >
                  {{ createSessionLabel }}
                </button>
              </div>
            </div>
          </div>
        <ChatUserInputGroup
              :requests="props.userInputRequests"
          v-if="props.userInputRequest?.status === 'Pending' && props.onAnswerUserInput"
          :disabled="props.userInputAnswerPending || props.session?.status === 'ARCHIVED'"
          :submit-failed="props.userInputAnswerFailed"
          :labels="props.userInputLabels"
          :request="props.userInputRequest"
          @submit="props.onAnswerUserInput"
        />
        </section>
        <aside v-if="$slots.sidebar" class="ef-chat__sidebar">
          <slot name="sidebar" />
        </aside>
      </div>
    </template>
  </div>
</template>
