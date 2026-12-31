<script setup lang="ts">
import { Bot, ChevronDown, ChevronRight, CircleAlert, CircleX } from "lucide-vue-next";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  aguiWorkElapsedMilliseconds,
  aguiReasoningEffort,
  buildAguiUserWorkCards,
  currentAguiTerminalEvent,
  isAguiPresentationFailureEvent,
  isAguiRunTerminal,
  type ChatMessage,
  type ToolWorkCard,
  type TranscriptAguiEvent,
  type ChatWorkRailLabels,
  type ChatUserInputRequest,
  type TranscriptWorkRun,
  type WorkTimelineItem,
  type ChatHistoryLabels,
  defaultHistoryLabels,
  workTimelineElapsedMilliseconds,
  WorkElapsedClock,
  aguiEventRunId,
  extractWorkTodosFromAguiCards,
  extractWorkTodosFromTimelineItems,
} from "@personai/agent-ui-chat-core";
import ReasoningCard from "./ReasoningCard.vue";
import ToolGroupCard from "./ToolGroupCard.vue";
import ToolCard from "./ToolCard.vue";
import AguiRunNotices from "./AguiRunNotices.vue";
import WorkTodoCard from "./WorkTodoCard.vue";
import WorkTodoSummaryButton from "./WorkTodoSummaryButton.vue";

const props = withDefaults(defineProps<{
  historyCovered?: boolean;
  debugEvents?: string[];
  events?: TranscriptAguiEvent[];
  labels?: ChatWorkRailLabels;
  locale?: string;
  messageId?: string;
  userInputRequests?: ChatUserInputRequest[];
  timeline?: TranscriptWorkRun;
  historyLabels?: ChatHistoryLabels;
  showReasoningCards?: boolean;
}>(), {
  debugEvents: () => [],
  events: () => [],
  labels: undefined,
  messageId: "",
  userInputRequests: () => [],
});

const defaultLabels: ChatWorkRailLabels = {
  ariaLabel: "Agent work",
  preparing: "Preparing request…",
  responding: "Drafting response…",
  thinking: "Thinking…",
  workedFor: (duration) => `Work completed ${duration}`,
  workingFor: (duration) => `Working for ${duration}`,
  askingQuestions: (count) => `Asking ${count} questions`,
  askedQuestions: (count) => `Asked ${count} questions`,
  waitingForAnswer: "Waiting for your answer",
  skipped: "Skipped",
};

function formatAguiDuration(milliseconds: number) {
  if (milliseconds < 1000) return "<1s";
  const totalSeconds = Math.max(1, Math.round(milliseconds / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) return seconds ? `${totalMinutes}m ${seconds}s` : `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

const userCards = computed(() => buildAguiUserWorkCards(props.events));
const matchingUserInputRequests = computed(() => {
  const runCodes = new Set(props.events.map((event) => {
    if ("runId" in event && typeof event.runId === "string") return event.runId;
    return "";
  }));
  return props.userInputRequests.filter((request) => (
    runCodes.has(request.runId) || Boolean(props.messageId && request.assistantMessageId === props.messageId)
  ));
});
const pendingUserInputRequest = computed(() => matchingUserInputRequests.value.find(
  (request) => request.status === "Pending",
));
const visibleUserCards = computed(() => userCards.value.filter(card => props.showReasoningCards !== false || card.kind !== "reasoning"));
const visibleTimelineItems = computed(() => props.timeline?.items.filter(item => props.showReasoningCards !== false || item.kind !== "reasoning") ?? []);
// History tool cards record their owning step message id in `stepId`; resolve
// it so the host tool-result slot receives `message`.
const timelineMessagesById = computed(() => new Map((props.timeline?.messages ?? []).map(message => [message.messageId, message])));
function messageForTool(card: ToolWorkCard): ChatMessage | undefined {
  return card.stepId ? timelineMessagesById.value.get(card.stepId) : undefined;
}
const todoSummary = computed(() => props.timeline
  ? extractWorkTodosFromTimelineItems(props.timeline.items)
  : extractWorkTodosFromAguiCards(userCards.value));
const reasoningEffort = computed(() => aguiReasoningEffort(props.events));
const terminalEvent = computed(() => props.timeline?.completed ?? (props.historyCovered || isAguiRunTerminal(props.events) && !pendingUserInputRequest.value));
const expanded = ref(!terminalEvent.value);
const todoExpanded = ref(false);
const hasDetails = computed(() => (props.timeline ? visibleTimelineItems.value.length > 0 : visibleUserCards.value.length > 0) || props.debugEvents.length > 0);
const elapsed = ref(0);
const labels = computed(() => props.labels ?? defaultLabels);
const waiting = computed(() => props.timeline?.waitingAtMs !== undefined || Boolean(pendingUserInputRequest.value));
const presentationClosedWithoutOutcome = computed(
  () => !currentAguiTerminalEvent(props.events) && props.events.some(isAguiPresentationFailureEvent),
);
const duration = computed(() => formatAguiDuration(elapsed.value));
const summary = computed(() => terminalEvent.value ? labels.value.workedFor(duration.value) : waiting.value ? `${labels.value.waitingForAnswer ?? "Waiting for your answer"} · ${duration.value}` : labels.value.workingFor(duration.value));
const historyStatusNotice = computed(() => {
  if (props.timeline?.events.length) return null;
  const latestMessages = props.timeline?.segments?.at(-1)?.messages ?? props.timeline?.messages ?? [];
  const runs = latestMessages.flatMap(message => message.history?.run ? [message.history.run] : []);
  const history = props.historyLabels ?? defaultHistoryLabels;
  if (runs.some(run => run.status === "Failed")) return { failed: true, label: history.statuses.Failed };
  if (runs.some(run => run.status === "Interrupted")) return { failed: false, label: history.statuses.Interrupted };
  return null;
});
function historyGroupStatusLabels(item: WorkTimelineItem) {
  if (item.kind !== "toolGroup" || !item.historyStatuses) return undefined;
  const history = props.historyLabels ?? defaultHistoryLabels;
  return Object.fromEntries(Object.entries(item.historyStatuses).map(([id, status]) => [id, history.statuses[status]]));
}
function historyGroupFailedStatuses(item: WorkTimelineItem) {
  if (item.kind !== "toolGroup" || !item.historyStatuses) return undefined;
  return Object.fromEntries(Object.entries(item.historyStatuses).map(([id, status]) => [id, status === "Failed"]));
}
let timer: ReturnType<typeof setInterval> | undefined;
let clock: WorkElapsedClock | undefined;
let clockId: string | undefined;
const workIdentity = computed(() => props.timeline?.id ?? (props.messageId || aguiEventRunId(props.events[0] ?? {})));
watch([workIdentity, terminalEvent, waiting], ([identity, completed, isWaiting]) => {
  if (timer) clearInterval(timer);
  if (!clock || clockId !== identity) {
    clockId = identity;
    clock = new WorkElapsedClock(props.timeline ? workTimelineElapsedMilliseconds(props.timeline)
      : aguiWorkElapsedMilliseconds(props.events, Date.now(), pendingUserInputRequest.value?.requestedAt || undefined));
  }
  clock.setRunning(!completed && !isWaiting);
  elapsed.value = clock.elapsed();
  if (completed || isWaiting) return;
  timer = setInterval(() => { elapsed.value = clock!.elapsed(); }, 1_000);
}, { immediate: true });
watch(terminalEvent, completed => {
  expanded.value = !completed;
  if (completed) todoExpanded.value = false;
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <section
    v-if="props.timeline || ((!props.historyCovered || props.debugEvents.length) && (props.events.length || userCards.length || props.debugEvents.length))"
    :aria-label="labels.ariaLabel"
    class="ef-chat__rail"
  >
    <div class="ef-chat__rail-header">
      <button
        v-if="hasDetails"
        :aria-expanded="expanded"
        class="ef-chat__rail-summary"
        type="button"
        @click="expanded = !expanded"
      >
        <span class="ef-chat__rail-summary-label">
          {{ summary }}
          <span v-if="reasoningEffort"> · {{ reasoningEffort }}</span>
        </span>
        <ChevronDown v-if="expanded" :size="14" />
        <ChevronRight v-else :size="14" />
      </button>
      <div v-else class="ef-chat__rail-summary ef-chat__rail-summary--static">{{ summary }}</div>
      <WorkTodoSummaryButton
        v-if="terminalEvent && todoSummary"
        :summary="todoSummary"
        :expanded="todoExpanded"
        :labels="labels"
        :locale="props.locale"
        @toggle="todoExpanded = !todoExpanded"
      />
    </div>
    <WorkTodoCard
      v-if="terminalEvent && todoSummary && todoExpanded"
      :summary="todoSummary"
      :labels="labels"
      :locale="props.locale"
    />
    <AguiRunNotices :events="props.events" :messages="props.timeline?.messages" :latest-events="props.timeline?.segments?.at(-1)?.events" :latest-messages="props.timeline?.segments?.at(-1)?.messages" :labels="labels" />
    <div v-if="historyStatusNotice" class="ef-chat__run-notice" :class="{ 'ef-chat__run-notice--error': historyStatusNotice.failed }" :role="historyStatusNotice.failed ? 'alert' : 'status'">
      <CircleAlert v-if="historyStatusNotice.failed" :size="16" aria-hidden="true" />
      <CircleX v-else :size="16" aria-hidden="true" />
      <div class="ef-chat__run-notice-content"><div class="ef-chat__run-notice-title">{{ historyStatusNotice.label }}</div></div>
    </div>
    <div
      v-if="expanded && hasDetails"
      class="ef-chat__rail-stack"
      :style="{ marginTop: '8px' }"
    >
      <section v-if="props.timeline && visibleTimelineItems.length" aria-label="Agent work rail" class="ef-chat__rail" style="max-width: none; padding-left: 0">
        <div class="ef-chat__rail-card-list">
          <div v-for="item in visibleTimelineItems" :key="item.id" :data-work-item="item.kind" :data-work-item-id="item.id">
            <slot v-if="item.kind === 'message'" name="message" :message="item.message" />
            <ReasoningCard v-else-if="item.kind === 'reasoning'" :card="item.value" :labels="labels" />
            <ToolGroupCard v-else-if="item.kind === 'toolGroup'" :card="item.value" :auto-expanded="!terminalEvent && item.value.isCurrentPhase === true" :labels="labels" :locale="props.locale" :message-for-tool="messageForTool" :status-labels="historyGroupStatusLabels(item)" :failed-statuses="historyGroupFailedStatuses(item)" />
            <ToolCard v-else :card="item.value" :labels="labels" :locale="props.locale" :message="messageForTool(item.value)" compact :status-label="item.historyStatus ? (props.historyLabels ?? defaultHistoryLabels).statuses[item.historyStatus] : undefined" :status-failed="item.historyStatus === 'Failed'" />
          </div>
        </div>
      </section>
      <section
        v-else-if="!props.timeline && visibleUserCards.length"
        aria-label="Agent work rail"
        class="ef-chat__rail"
        style="max-width: none; padding-left: 0"
      >
        <div class="ef-chat__rail-card-list">
          <template v-for="card in visibleUserCards" :key="card.value.id">
            <ReasoningCard v-if="card.kind === 'reasoning'" :card="card.value" :labels="labels" />
            <ToolGroupCard v-else-if="card.kind === 'toolGroup'" :card="card.value" :auto-expanded="!terminalEvent && card.value.isCurrentPhase === true" :labels="labels" :locale="props.locale" :message-for-tool="messageForTool" />
            <ToolCard v-else :card="card.value" :labels="labels" :locale="props.locale" :message="messageForTool(card.value)" />
          </template>
        </div>
      </section>
      <section
        v-if="props.debugEvents.length"
        aria-label="AG-UI debug event cards"
        class="ef-chat__rail"
        style="max-width: none; padding-left: 0"
      >
        <div class="ef-chat__debug-list">
          <div
            v-for="(event, index) in props.debugEvents"
            :key="`${event}-${index}`"
            class="ef-chat__debug-item"
          >
            <div class="ef-chat__debug-summary">{{ event }}</div>
          </div>
        </div>
      </section>
    </div>
    <WorkTodoCard
      v-if="!terminalEvent && todoSummary"
      :summary="todoSummary"
      :active="!waiting && !presentationClosedWithoutOutcome"
      show-header
      :labels="labels"
      :locale="props.locale"
    />
    <div v-if="!waiting && !terminalEvent && !presentationClosedWithoutOutcome" class="ef-chat__rail-current ef-chat__rail-current--working" role="status">
      <Bot class="ef-chat__rail-current-icon" :size="15" aria-hidden="true" />
      <span class="ef-chat__rail-current-text">{{ labels.working ?? (/^[\u3400-\u9fff]/.test(labels.thinking) ? '工作中' : 'Working') }}</span>
    </div>
  </section>
</template>
