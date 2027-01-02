<script setup lang="ts">
import InteractionReceipt from "./InteractionReceipt.vue";
import { chatAnnotationTooltip, defaultChatAnnotationLabels, parseArtifacts, parseAsyncTaskNotice, type ChatAnnotationLabels, type ChatAnnotation, type ChatArtifactAction, type ChatArtifactItem, type ChatArtifactLabels } from "@personai/agent-ui-chat-core";
import ChatA2UI from "./ChatA2UI.vue";
import ChatArtifacts from "./ChatArtifacts.vue";
import type { ChatA2uiActionHandler as ActionHandler, ChatA2uiSession } from "@personai/agent-ui-chat-core";
import { Bot, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, CircleX, Pencil, Terminal, Trash2, UserRound } from "lucide-vue-next";
import { Comment, Fragment, Text, computed, h, nextTick, onBeforeUnmount, onMounted, ref, useSlots, watch, type VNode } from "vue";
import { USER_MESSAGE_COLLAPSED_MAX_HEIGHT, formatTime, messageActorName, messageSenderIsHuman, messageSenderAvatar } from "@personai/agent-ui-chat-core";
import type { ChatMessage, ChatMessageAddonContext } from "@personai/agent-ui-chat-core";
import { cx } from "../utils";
import MarkdownBlock from "./MarkdownBlock.vue";
import CopyValueButton from "./CopyValueButton.vue";

const props = withDefaults(defineProps<{
  currentUserDisplayName?: string;
  hideMessageIdentity?: boolean;
  emptyAssistantMessage?: string;
  isStreaming?: boolean;
  processMessage?: boolean;
  /** List user comments not cited inline, only at the end of the turn's final answer. */
  showAnnotationCitations?: boolean;
  /** Render the copy/time row; work-rail steps opt out so they reserve no space. */
  showActions?: boolean;
  message: ChatMessage;
  annotations?: ChatAnnotation[];
  annotationLabels?: ChatAnnotationLabels;
  formatAnnotationCount?: (count: number) => string;
  onA2UIAction?: ActionHandler;
  a2uiSession?: ChatA2uiSession;
  a2uiDisabled?: boolean;
  artifactLabels?: Partial<ChatArtifactLabels>;
  artifactStates?: Record<string, "pending" | "failed">;
  onArtifactAction?: (message: ChatMessage, item: ChatArtifactItem, action: ChatArtifactAction) => void | Promise<void>;
  onArtifactPreview?: (message: ChatMessage, item: ChatArtifactItem) => void;
  locale?: string;
  timeZone?: string;
  onDeleteTurn?: (message: ChatMessage) => void;
  deleteTurnLabel?: string;
}>(), { showActions: true, processMessage: false, showAnnotationCitations: true });

const emit = defineEmits<{
  editMessage: [content: string, message: ChatMessage];
}>();

defineSlots<{
  messageActions?: (props: { message: ChatMessage }) => any;
  messageAddon?: (props: ChatMessageAddonContext) => any;
}>();

const isSystemNotice = computed(() => props.message.provenance?.sender.kind.toUpperCase() === "SYSTEM");
const isUser = computed(() => props.message.role === "USER" && !isSystemNotice.value);
const plainProcessMessage = computed(() => props.processMessage && !isUser.value);
const showHeader = computed(() => !props.hideMessageIdentity && (!props.processMessage || (isUser.value && !messageSenderIsHuman(props.message))));
const missingCitations = computed(() =>
  isUser.value || !props.showAnnotationCitations
    ? []
    : (props.annotations ?? []).filter((annotation) => !props.message.content.includes(`#chat-annotation-${annotation.id}`)),
);
const actorName = computed(() =>
  messageActorName(props.message, props.currentUserDisplayName)
);
const artifacts = computed(() => parseArtifacts(props.message.artifacts));
const asyncNotice = computed(() => parseAsyncTaskNotice(props.message, props.locale));
const asyncNoticeExpanded = ref(false);
const userMessageRef = ref<HTMLElement | null>(null);
const userMessageOverflow = ref(false);
const userMessageExpanded = ref(false);
const isCollapsibleUserMessage = computed(() => isUser.value && !props.message.interactionResponse);
const canToggleUserMessage = computed(() => isCollapsibleUserMessage.value && userMessageOverflow.value);
const slots = useSlots();

let userMessageResizeObserver: ResizeObserver | null = null;

function measureUserMessageOverflow() {
  const element = userMessageRef.value;
  if (!element || !isCollapsibleUserMessage.value) {
    userMessageOverflow.value = false;
    return;
  }
  const verticalBorder = element.offsetHeight - element.clientHeight;
  const naturalHeight = element.scrollHeight + verticalBorder;
  const overflows = naturalHeight > USER_MESSAGE_COLLAPSED_MAX_HEIGHT + 1;
  userMessageOverflow.value = overflows;
  if (!overflows) userMessageExpanded.value = false;
}

function observeUserMessage(element: HTMLElement | null) {
  userMessageResizeObserver?.disconnect();
  userMessageResizeObserver = null;
  if (!element || !isCollapsibleUserMessage.value || typeof ResizeObserver === "undefined") return;
  userMessageResizeObserver = new ResizeObserver(measureUserMessageOverflow);
  userMessageResizeObserver.observe(element);
}

onMounted(() => {
  measureUserMessageOverflow();
  observeUserMessage(userMessageRef.value);
});

watch(
  [userMessageRef, isCollapsibleUserMessage, () => props.message.content, () => props.message.a2ui, () => props.message.artifacts],
  ([element]) => {
    observeUserMessage(element);
    void nextTick(measureUserMessageOverflow);
  },
  { flush: "post" },
);

onBeforeUnmount(() => {
  userMessageResizeObserver?.disconnect();
  userMessageResizeObserver = null;
});

function handleUserMessageClick(event: MouseEvent) {
  if (!canToggleUserMessage.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, a, input, textarea, select, [role='button']")) return;
  if (window.getSelection()?.toString()) return;
  userMessageExpanded.value = !userMessageExpanded.value;
}

function hasRenderableVNodes(nodes: VNode[] | undefined): nodes is VNode[] {
  if (!nodes?.length) return false;
  return nodes.some((node) => {
    if (!node) return false;
    if (node.type === Comment) return false;
    if (node.type === Fragment && Array.isArray(node.children)) return hasRenderableVNodes(node.children as VNode[]);
    if (node.type === Text && !String(node.children ?? "").trim()) return false;
    return true;
  });
}

/**
 * Renders the addon slot only when it produced visible content, avoiding an
 * empty `.ef-chat__message-addon` container (and its 8px gap) for every
 * message when the host has nothing to add.
 */
const MessageAddonHost = () => {
  const slot = slots.messageAddon;
  if (!slot) return null;
  const nodes = slot({
    message: props.message,
    isStreaming: props.isStreaming,
    processMessage: props.processMessage,
  });
  if (!hasRenderableVNodes(nodes)) return null;
  return h("div", {
    class: "ef-chat__message-addon",
    "data-message-id": props.message.messageId,
  }, nodes);
};

function handleArtifactAction(item: ChatArtifactItem, action: ChatArtifactAction) {
  return props.onArtifactAction?.(props.message, item, action);
}

function handleArtifactPreview(item: ChatArtifactItem) {
  props.onArtifactPreview?.(props.message, item);
}
</script>

<template>
  <div
    v-if="asyncNotice"
    class="ef-chat__tool-row ef-chat__tool-row--standalone"
    :data-message-id="props.message.messageId"
    :data-async-notice-kind="asyncNotice.kind"
    :data-async-notice-id="asyncNotice.taskId"
    :data-command-completion-task-id="asyncNotice.kind === 'command_completion' ? asyncNotice.taskId : undefined"
  >
    <button
      class="ef-chat__tool-toggle"
      type="button"
      :aria-expanded="asyncNoticeExpanded"
      @click="asyncNoticeExpanded = !asyncNoticeExpanded"
    >
      <span class="ef-chat__tool-toggle-main">
        <span
          :class="
            cx(
              'ef-chat__tool-badge ef-chat__tool-badge--standalone',
              asyncNotice.outcome === 'failed' && 'ef-chat__tool-badge--failed',
              asyncNotice.outcome === 'completed' && 'ef-chat__tool-badge--done',
            )
          "
        >
          <CircleX v-if="asyncNotice.outcome === 'failed'" :size="14" />
          <CheckCircle2 v-else-if="asyncNotice.outcome === 'completed'" :size="14" />
          <CircleAlert v-else-if="asyncNotice.outcome === 'waiting'" :size="14" />
          <Terminal v-else :size="14" />
        </span>
        <span class="ef-chat__tool-toggle-text">
          <span class="ef-chat__tool-title-row">
            <span class="ef-chat__tool-title">{{ asyncNotice.title }}</span>
          </span>
        </span>
      </span>
      <span class="ef-chat__tool-chevron">
        <ChevronDown v-if="asyncNoticeExpanded" :size="14" />
        <ChevronRight v-else :size="14" />
      </span>
    </button>
    <div v-if="asyncNoticeExpanded" class="ef-chat__tool-body ef-chat__tool-body--standalone">
      <div class="ef-chat__tool-sections">
        <div class="ef-chat__tool-operations">
          <section class="ef-chat__tool-operation">
            <dl class="ef-chat__tool-operation-fields">
              <div v-for="(field, fieldIndex) in asyncNotice.fields" :key="fieldIndex">
                <dt>{{ field.label }}</dt>
                <dd>
                  <div v-if="field.code" class="ef-chat__tool-operation-code">
                    <pre>{{ field.value }}</pre>
                    <CopyValueButton :ariaLabel="field.copyLabel" :title="field.copyLabel" :value="field.value" />
                  </div>
                  <p v-else>{{ field.value }}</p>
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  </div>
  <InteractionReceipt v-else-if="isUser && message.interactionResponse" :message="message" :actor-name="actorName" :hide-message-identity="hideMessageIdentity" :locale="props.locale" :time-zone="props.timeZone" />
  <div v-else :class="cx('ef-chat__message-entry', isUser && 'ef-chat__message-entry--user', plainProcessMessage && 'ef-chat__message-entry--process')">
  <article
    ref="userMessageRef"
    :class="cx('ef-chat__message', isUser && 'ef-chat__message--user', canToggleUserMessage && (userMessageExpanded ? 'ef-chat__message--expanded' : 'ef-chat__message--collapsed'), isSystemNotice && 'ef-chat__message--system', plainProcessMessage && 'ef-chat__message--process')"
    :data-message-id="props.message.messageId"
    data-theme-anchor="chat-message" :data-theme-part="isSystemNotice ? 'chat-message-system' : isUser ? 'chat-message-user' : 'chat-message-assistant'"
    :data-streaming="isStreaming ? 'true' : undefined"
    :data-steer-interrupted="!isUser && !isSystemNotice && message.interruptedBySteer ? 'true' : undefined"
    @click="handleUserMessageClick"
  >
    <div v-if="showHeader" class="ef-chat__message-header">
      <div class="ef-chat__message-actor">
        <img v-if="messageSenderAvatar(message)" :src="messageSenderAvatar(message)" alt="" width="16" height="16" />
        <UserRound v-else-if="messageSenderIsHuman(message)" :size="16" />
        <Bot v-else :size="16" />
        <span :data-interaction-response-sender="message.interactionResponse ? message.provenance?.sender.kind : undefined">{{ actorName }}</span>
      </div>
    </div>
    <div v-if="isUser && (message.annotations ?? []).length" class="ef-chat__text-annotations">
      <span class="ef-chat__annotation-reference ef-chat__inspection-count" tabindex="0" role="note" :data-annotation-tooltip="(message.annotations ?? []).map(item => chatAnnotationTooltip(item, annotationLabels)).join('\n\n')">{{ formatAnnotationCount?.((message.annotations ?? []).length) ?? `${(message.annotations ?? []).length} annotations` }}</span>
    </div>
    <div v-if="isUser" :data-chat-annotation-source="message.interactionResponse ? undefined : 'true'" class="ef-chat__message-body" :data-history-interaction-id="message.interactionResponse?.requestId">
      <dl v-if="message.interactionResponse" class="ef-chat__interaction-summary"><div v-for="(row, index) in message.interactionResponse.rows" :key="index"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div></dl>
      <template v-else>{{ props.message.content }}</template>
    </div>
    <MarkdownBlock
      v-else
      :content="props.message.content"
      :annotations="annotations"
      :annotation-labels="annotationLabels ?? defaultChatAnnotationLabels"
      data-chat-annotation-source="true"
      :streaming="isStreaming"
      :empty-message="message.a2ui || artifacts ? '' : props.emptyAssistantMessage"
    />
    <div v-if="!isUser && !isSystemNotice && message.interruptedBySteer" class="ef-chat__steer-note" role="status">
      {{ locale?.toLowerCase().startsWith('zh') ? '已根据插话转向' : 'Redirected by your steering message' }}
    </div>
    <div v-if="missingCitations.length" class="ef-chat__reply-annotations">
      <span
        v-for="annotation in missingCitations"
        :key="annotation.id"
        role="button"
        :data-annotation-source-id="annotation.messageId"
        tabindex="0"
        class="ef-chat__annotation-reference"
        :data-annotation-tooltip="chatAnnotationTooltip(annotation, annotationLabels)"
      >{{ (annotationLabels ?? defaultChatAnnotationLabels).annotation((annotations ?? []).indexOf(annotation) + 1) }}</span>
    </div>
    <ChatA2UI v-if="message.a2ui" :message="message" :on-action="onA2UIAction" :runtime="a2uiSession" :disabled="a2uiDisabled" />
    <ChatArtifacts
      v-if="artifacts"
      :artifacts="artifacts"
      :labels="artifactLabels"
      :locale="locale"
      :on-action="props.onArtifactAction ? handleArtifactAction : undefined"
      :on-preview="props.onArtifactPreview ? handleArtifactPreview : undefined"
      :states="artifactStates"
    />
  </article>
      <div v-if="props.showActions" class="ef-chat__message-actions ef-chat__message-actions--outside">
        <CopyValueButton
          ariaLabel="Copy raw markdown"
          title="Copy raw markdown"
          :value="props.message.content"
        />
        <slot name="messageActions" :message="props.message" />
        <button
          v-if="isUser && !message.interactionResponse"
          aria-label="Edit message"
          class="ef-chat__icon-button"
          type="button"
          @click="emit('editMessage', props.message.content, props.message)"
        >
          <Pencil :size="14" />
        </button>
        <button v-if="isUser && !message.interactionResponse && message.history?.run && onDeleteTurn" class="ef-chat__icon-button" type="button"
          :aria-label="deleteTurnLabel ?? 'Delete turn'" :title="deleteTurnLabel ?? 'Delete turn'" @click="onDeleteTurn(message)">
          <Trash2 :size="14" aria-hidden="true" />
        </button>
        <span v-if="!message.interactionResponse || message.interactionResponse.answeredAt != null" class="ef-chat__message-time">{{ formatTime(props.message.createdAt, { timeZone: props.timeZone, locale: props.locale }) }}</span>
      </div>
      <MessageAddonHost />
  </div>
</template>
