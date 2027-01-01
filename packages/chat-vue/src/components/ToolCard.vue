<script setup lang="ts">
import {
  CheckCircle2,
  CircleAlert,
  CircleX,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Terminal,
} from "lucide-vue-next";
import {
  toolOperationDetails,
  presentToolCall,
  hasPendingBatchItems,
  interactionToolSummary,
  toolCompactLabel,
  toolBatchOutcome,
  toolResultErrorText,
  toolResultIsError,
  detectToolPresentationLocale,
  type ChatMessage,
  type ChatToolResultRenderContext,
  type ChatWorkRailLabels,
  type ToolWorkCard,
} from "@personai/agent-ui-chat-core";
import { Comment, Fragment, Text, computed, h, inject, ref, watch, type VNode } from "vue";
import { cx } from "../utils";
import CopyValueButton from "./CopyValueButton.vue";
import ToolResultView from "./ToolResultView.vue";
import { CHAT_TOOL_RESULT_SLOT } from "../chatExtensionSlots";

const props = defineProps<{
  card: ToolWorkCard;
  labels?: ChatWorkRailLabels;
  statusLabel?: string;
  statusFailed?: boolean;
  nested?: boolean;
  compact?: boolean;
  /** Host language ('zh-CN' | 'en-US' | anything); falls back to label heuristics. */
  locale?: string;
  /** Message that owns a history tool call, forwarded to the host slot. */
  message?: ChatMessage;
}>();

const expanded = ref(false);
const toolResultSlot = inject(CHAT_TOOL_RESULT_SLOT, undefined);

const interactionInfo = computed(() => interactionToolSummary(props.card.toolName, props.card.args));
const partial = computed(() => hasPendingBatchItems(props.card.result));
const complete = computed(() => props.card.ended || (!partial.value && Boolean(props.card.result)));
const batchOutcome = computed(() => toolBatchOutcome(props.card.result));
const partialFailed = computed(() => !partial.value && Boolean(batchOutcome.value?.partialFailed));
const failed = computed(() => {
  if (partial.value || partialFailed.value) return false;
  if (batchOutcome.value) return batchOutcome.value.allFailed || Boolean(props.statusFailed) || props.card.isError === true;
  return Boolean(props.statusFailed) || props.card.isError === true || toolResultIsError(props.card.result);
});
const running = computed(() => props.card.started && !complete.value);
const subagentDispatch = computed(() => props.card.toolName.toLowerCase() === "agent_spawn");
const presentationLocale = computed(() => detectToolPresentationLocale(props.locale, [
  props.labels?.ariaLabel,
  props.labels?.thinking,
  props.labels?.preparing,
  props.labels?.responding,
]));
const operations = computed(() => toolOperationDetails(props.card.toolName, props.card.args, presentationLocale.value, props.card.result));
const topLevelErrorText = computed(() => (
  !batchOutcome.value && failed.value
    ? toolResultErrorText(props.card.result, { requireErrorFlag: !props.statusFailed && props.card.isError !== true })
    : undefined
));
// Interaction forms own their details; other rows expand only for visible fields.
const expandable = computed(() => interactionInfo.value === null && (
  operations.value.some((operation) => operation.fields.length > 0)
  || Boolean(batchOutcome.value?.items.some((item) => item.failed && item.errorText))
  || Boolean(topLevelErrorText.value)
));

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

// Completed results are offered to the host slot even while the standard
// operation details stay collapsed. An empty slot result keeps the existing
// expandable body unchanged.
const toolResultContext = computed<ChatToolResultRenderContext | null>(() => {
  if (!(complete.value && Boolean(props.card.result) && interactionInfo.value === null)) return null;
  return {
    toolName: props.card.toolName,
    ...(props.card.toolId ? { toolId: props.card.toolId } : {}),
    toolCallId: props.card.toolCallId,
    args: props.card.args,
    result: props.card.result,
    isError: failed.value,
    status: props.card.status ?? (failed.value ? "Failed" : "Completed"),
    ...(props.message ? { message: props.message } : {}),
  };
});
const defaultToolResultView = computed<VNode | null>(() => (
  toolResultContext.value
    ? h(ToolResultView, { value: props.card.result, locale: props.locale })
    : null
));
const customToolResult = computed<VNode[] | null>(() => {
  if (!toolResultSlot || !toolResultContext.value || !defaultToolResultView.value) return null;
  const nodes = toolResultSlot({
    ...toolResultContext.value,
    defaultView: defaultToolResultView.value,
  });
  return hasRenderableVNodes(nodes) ? nodes : null;
});
const CustomToolResult = () => customToolResult.value;
const errorLabel = computed(() => presentationLocale.value.toLowerCase().startsWith("zh") ? "错误" : "Error");
function operationOutcome(index: number) {
  return batchOutcome.value?.items.find((item) => item.index === index) ?? batchOutcome.value?.items[index];
}
function operationErrorText(index: number) {
  const outcome = operationOutcome(index);
  return outcome ? (outcome.failed ? outcome.errorText : undefined) : (index === 0 ? topLevelErrorText.value : undefined);
}
const presentation = computed(() => presentToolCall(props.card.toolName, props.card.args, { locale: presentationLocale.value }));
const toolCopy = computed(() => ({
  completed: (name: string) => name,
  running: (name: string) => name,
  subagentDispatched: undefined as ((name: string) => string) | undefined,
  ...props.labels?.tool,
}));
// A host-provided name still wins unless it only echoes the raw tool id; the
// presenter parses and appends the subject.
const hostToolName = computed(() => props.labels?.tool?.resolveName?.(props.card.toolName, props.card.args));
const isSubagentRow = computed(() => props.card.subagentName !== undefined || (subagentDispatch.value && props.card.toolCallId.startsWith("subagent:")));
const toolName = computed(() => hostToolName.value
  ? toolCompactLabel(props.card.toolName, props.card.args, hostToolName.value, presentationLocale.value)
  : presentation.value.title);
const toolLabel = computed(() => {
  if (isSubagentRow.value) {
    const name = props.card.subagentName ?? "";
    return subagentDispatchedLabel(name);
  }
  return props.statusLabel
    ? toolName.value
    : complete.value
      ? toolCopy.value.completed(toolName.value)
      : toolCopy.value.running(toolName.value);
});
const nestedToolLabel = computed(
  () => props.card.subagentName !== undefined
    ? toolLabel.value
    : toolCompactLabel(props.card.toolName, props.card.args, toolName.value, presentationLocale.value),
);
const toolTitle = computed(() => (
  props.nested || (props.compact && nestedToolLabel.value !== toolName.value) ? nestedToolLabel.value : toolLabel.value
));
const useStructuredRow = computed(() => !isSubagentRow.value && !hostToolName.value);
const rowTooltip = computed(() => isSubagentRow.value ? toolLabel.value : (presentation.value.tooltip || toolTitle.value));

watch(
  [running, complete],
  () => {
    if (complete.value) expanded.value = false;
  },
  { immediate: true },
);

function subagentDispatchedLabel(name: string) {
  if (props.labels?.tool?.subagentDispatched) return props.labels.tool.subagentDispatched(name);
  const labels = props.labels;
  const chinese = labels && /[\u3400-\u9fff]/.test([labels.ariaLabel, labels.thinking, labels.preparing, labels.responding].join(" "));
  return chinese ? (name ? `已派发 ${name} 子代理` : "已派发子代理") : (name ? `Dispatched ${name} subagent` : "Subagent dispatched");
}
</script>

<template>
  <div
    :class="
      cx(
        'ef-chat__tool-row',
        !props.nested && 'ef-chat__tool-row--standalone',
      )
    "
  >
    <component
      :is="expandable ? 'button' : 'div'"
      :aria-expanded="expandable ? expanded : undefined"
      :class="
        cx(
          'ef-chat__tool-toggle',
          !expandable && 'ef-chat__tool-toggle--static',
          props.nested && 'ef-chat__tool-toggle--nested',
        )
      "
      :type="expandable ? 'button' : undefined"
      @click="expandable && (expanded = !expanded)"
    >
      <span class="ef-chat__tool-toggle-main">
        <span
          :class="
            cx(
              'ef-chat__tool-badge',
              props.nested
                ? cx(
                    'ef-chat__tool-badge--nested',
                    partialFailed && 'ef-chat__tool-badge--partial',
                    failed && 'ef-chat__tool-badge--failed',
                    complete && !failed && !partialFailed && 'ef-chat__tool-badge--done',
                  )
                : cx(
                    'ef-chat__tool-badge--standalone',
                    partialFailed && 'ef-chat__tool-badge--partial',
                    failed && 'ef-chat__tool-badge--failed',
                    complete && !failed && !partialFailed && 'ef-chat__tool-badge--done',
                  ),
            )
          "
        >
          <span v-if="props.nested && !complete" :class="cx('ef-chat__tool-timeline-dot', running && 'ef-chat__tool-timeline-dot--running')" aria-hidden="true" />
          <template v-else-if="partialFailed">
            <CircleAlert :size="14" />
          </template>
          <template v-else-if="failed">
            <CircleX :size="14" />
          </template>
          <CheckCircle2 v-else-if="complete" :size="14" />
          <LoaderCircle v-else-if="running" class="animate-spin" :size="14" />
          <Terminal v-else :size="14" />
        </span>
        <span class="ef-chat__tool-toggle-text">
          <span class="ef-chat__tool-title-row" :title="rowTooltip">
            <template v-if="useStructuredRow">
              <span :class="cx('ef-chat__tool-action', props.nested && 'ef-chat__tool-action--nested')">
                {{ presentation.action }}
              </span>
              <span v-if="presentation.target" class="ef-chat__tool-target">
                {{ presentation.target }}
              </span>
              <span v-if="presentation.meta" class="ef-chat__tool-meta">
                {{ presentation.meta }}
              </span>
            </template>
            <span
              v-else
              :class="
                cx(
                  'ef-chat__tool-title',
                  props.nested && 'ef-chat__tool-title--nested',
                )
              "
            >
              {{ toolTitle }}
            </span>
          </span>
        </span>
      </span>
      <span v-if="expandable" class="ef-chat__tool-chevron">
        <ChevronDown v-if="expanded" :size="14" />
        <ChevronRight v-else :size="14" />
      </span>
    </component>

    <div v-if="customToolResult" class="ef-chat__tool-result" data-tool-result-view="host">
      <CustomToolResult />
    </div>

    <div
      v-if="expandable && expanded"
      :class="
        cx(
          'ef-chat__tool-body',
          props.nested
            ? 'ef-chat__tool-body--nested'
            : 'ef-chat__tool-body--standalone',
        )
      "
    >
      <div class="ef-chat__tool-sections">
        <div class="ef-chat__tool-operations">
          <template v-for="(operation, index) in operations" :key="index">
          <section v-if="operation.fields.length || operationErrorText(index) || operationOutcome(index)?.failed" class="ef-chat__tool-operation" :data-tool-operation-index="index">
            <p v-if="operations.length > 1 || operationOutcome(index)" class="ef-chat__tool-operation-title">
              <span
                v-if="operationOutcome(index)"
                :class="cx(
                  'ef-chat__tool-operation-status',
                  operationOutcome(index)?.failed ? 'ef-chat__tool-operation-status--failed' : operationOutcome(index)?.status === 'Completed' && 'ef-chat__tool-operation-status--done',
                )"
              >
                <CircleX v-if="operationOutcome(index)?.failed" :size="12" />
                <CheckCircle2 v-else-if="operationOutcome(index)?.status === 'Completed'" :size="12" />
              </span>
              <span>{{ operations.length > 1 ? `${index + 1}. ${toolName}` : toolName }}</span>
            </p>
            <dl v-if="operation.fields.length || operationErrorText(index)" class="ef-chat__tool-operation-fields">
              <div v-for="(field, fieldIndex) in operation.fields" :key="fieldIndex">
                <dt>{{ field.label }}</dt>
                <dd>
                  <div v-if="field.code" class="ef-chat__tool-operation-code">
                    <pre>{{ field.value }}</pre>
                    <CopyValueButton :ariaLabel="field.copyLabel" :title="field.copyLabel" :value="field.value" />
                  </div>
                  <p v-else>{{ field.value }}</p>
                </dd>
              </div>
              <div v-if="operationErrorText(index)">
                <dt>{{ errorLabel }}</dt>
                <dd><p class="ef-chat__tool-operation-error">{{ operationErrorText(index) }}</p></dd>
              </div>
            </dl>
          </section>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
