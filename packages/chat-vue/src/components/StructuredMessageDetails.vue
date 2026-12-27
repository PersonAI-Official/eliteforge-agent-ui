<script setup lang="ts">
import { computed } from "vue";
import { chatErrorPresentation, defaultHistoryLabels, historyRunFailure, historyToolResult, historyBlockUrl, type ChatHistoryLabels, type ChatMessage, type ChatWorkRailLabels, type ToolWorkCard } from "@personai/agent-ui-chat-core";
import ReasoningCard from "./ReasoningCard.vue";
import ToolCard from "./ToolCard.vue";
const props = defineProps<{ message: ChatMessage; workOnly?: boolean; showReasoningCards?: boolean; labels?: ChatHistoryLabels; workRailLabels?: ChatWorkRailLabels; hideRunError?: boolean; locale?: string }>();
const emit = defineEmits<{ previewImage: [source: string, alt: string] }>();
const labels = computed(() => props.labels ?? defaultHistoryLabels);
const view = computed(() => props.message.history);
const errorFallback = computed(() => props.workRailLabels?.failed ?? labels.value.statuses.Failed);
const error = computed(() => chatErrorPresentation(view.value?.run?.error ?? "", errorFallback.value));
const reasoning = computed(() => view.value?.message.content.filter((b) => b.type === "Reasoning").map((b) => "text" in b ? b.text : "").join("") ?? "");
const contentBlocks = computed(() => view.value?.message.content.filter((b) => b.type === "Json" || b.type === "Media" || b.type === "Resource") ?? []);
const showError = computed(() => Boolean(!props.workOnly && props.message.role === "ASSISTANT" && historyRunFailure(view.value?.run) && !props.hideRunError));
const hasVisibleContent = computed(() => Boolean(
  view.value && (props.workOnly
    ? ((props.showReasoningCards !== false && reasoning.value.trim()) || view.value.tools.length)
    : (contentBlocks.value.length || view.value.message.structured != null || showError.value)),
));
const tools = computed(() => view.value?.tools.map((tool) => ({ tool, card: {
  id: tool.id, runId: tool.runId, toolCallId: tool.id, toolName: tool.toolName, args: tool.arguments,
  toolId: tool.toolId, isError: tool.isError ?? undefined, status: tool.status,
  result: historyToolResult(tool), logs: [], parentReasoningId: null, firstMillis: tool.startedAtMs ?? view.value!.message.createdAtMs,
  started: tool.status === "Running", ended: ["Completed", "Failed"].includes(tool.status),
} satisfies ToolWorkCard })) ?? []);
</script>
<template>
  <section v-if="view && hasVisibleContent" class="ef-chat__history-details" :data-history-message-id="message.messageId">
    <ReasoningCard v-if="workOnly && showReasoningCards !== false && reasoning" :labels="props.workRailLabels" :card="{ id: `${message.messageId}:reasoning`, runId: message.runId ?? '', content: reasoning, summary: reasoning, ended: view.message.status !== 'Running', firstMillis: view.message.createdAtMs, endMillis: view.step?.finishedAtMs ?? null, toolCards: [] }" />
    <template v-for="(block, index) in workOnly ? [] : contentBlocks" :key="index">
      <pre v-if="block.type === 'Json'">{{ JSON.stringify(block.value, null, 2) }}</pre>
      <button v-else-if="block.type === 'Media' && block.mimeType.startsWith('image/') && historyBlockUrl(block)" type="button" class="ef-chat__history-image-thumbnail" data-theme-part="chat-image-thumbnail" :aria-label="block.name ?? block.mimeType" aria-haspopup="dialog" @click="emit('previewImage', historyBlockUrl(block)!, block.name ?? block.mimeType)"><img :src="historyBlockUrl(block)!" :alt="block.name ?? block.mimeType" loading="lazy" /></button>
      <template v-else-if="block.type === 'Resource' || block.type === 'Media'">
        <a v-if="historyBlockUrl(block)" :href="historyBlockUrl(block)!" target="_blank" rel="noreferrer">{{ block.name ?? (block.type === 'Resource' ? block.uri : block.mimeType) }}</a>
        <code v-else>{{ block.name ?? (block.type === 'Resource' ? block.uri : block.mimeType) }}</code>
      </template>
    </template>
    <pre v-if="!workOnly && view.message.structured != null">{{ JSON.stringify(view.message.structured, null, 2) }}</pre>
    <div v-for="item in workOnly ? tools : []" :key="item.tool.id" :data-tool-invocation-id="item.tool.id">
      <ToolCard :card="item.card" :labels="props.workRailLabels" :locale="props.locale" :message="props.message" :status-label="labels.statuses[item.tool.status]" :status-failed="item.tool.status === 'Failed'" />
    </div>
    <div v-if="showError" role="status">{{ error.summary }}<details v-if="error.details" class="ef-chat__error-details"><summary>{{ /[\u3400-\u9fff]/.test(errorFallback) ? "错误详情" : "Error details" }}</summary><pre>{{ error.details }}</pre></details></div>
  </section>
</template>

<style scoped>
.ef-chat__error-details pre {
  max-width: 100%;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
