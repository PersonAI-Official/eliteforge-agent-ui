<script setup lang="ts">
import { CheckCircle2, CircleAlert, LoaderCircle, Square } from "lucide-vue-next";
import { computed } from "vue";
import { buildAguiRunNotices, chatErrorPresentation, compactionBlockLabel, historyEventRunId, historyRunFailure, isAguiCancellationEvent, type ChatMessage, type ChatWorkRailLabels, type TranscriptAguiEvent } from "@personai/agent-ui-chat-core";
const props = defineProps<{ events: TranscriptAguiEvent[]; messages?: ChatMessage[]; labels: ChatWorkRailLabels }>();
const notices = computed(() => {
  const notices = buildAguiRunNotices(props.events);
  const error = props.messages?.find(message => historyRunFailure(message.history?.run) && !props.events.some(event =>
    isAguiCancellationEvent(event) && historyEventRunId(event) === message.runId))?.history?.run?.error;
  if (error && !notices.some(notice => notice.kind === "runError" && notice.code !== "AGENT_AGUI_REPLAY_INCOMPLETE"))
    notices.push({ kind: "runError", code: "HISTORY_RUN_ERROR", message: error });
  const copy = props.labels.notices;
  return notices.map(notice => {
    let title = "", detail = "", hint = "", failed = false, pending = false;
    let icon: "spinner" | "check" | "square" | "alert" = "alert";
    if (notice.kind === "compaction") {
      pending = notice.status === "requested" || notice.status === "started";
      if (pending) icon = "spinner";
      else if (notice.status === "completed") icon = "check";
      title = ({ requested: copy?.compactionRequested ?? "Preparing to compact context…", started: copy?.compactionStarted ?? "Compacting context…",
        completed: copy?.compactionCompleted ?? "Context compacted", failed: copy?.compactionFailed ?? "Context compaction failed",
        interrupted: copy?.compactionInterrupted ?? "Run ended before compaction completion was reported" })[notice.status];
      detail = notice.code; failed = notice.status === "failed";
    } else if (notice.kind === "integrationWarning") {
      title = copy?.mcpUnavailable ?? "MCP integration unavailable"; detail = notice.message || notice.code;
    } else if (notice.kind === "runStopped") {
      title = props.labels.stopped ?? "Run stopped"; detail = notice.message; icon = "square";
    } else {
      failed = true; title = props.labels.failed ?? "Run failed"; detail = notice.message || notice.code;
      if (notice.code === "AGENT_AGUI_REPLAY_INCOMPLETE") {
        title = copy?.presentationIncomplete ?? "Presentation replay is incomplete";
        detail = copy?.presentationIncompleteDetail ?? "Some output could not be displayed or saved. The execution result is reported separately.";
      }
      if (notice.code.toLowerCase() === "tool_schema_over_budget") {
        title = copy?.toolSchemaOverBudget ?? "Tool definitions exceed the context budget";
        const budget = notice.toolSchemaBudget;
        detail = budget && copy?.toolSchemaBudget ? copy.toolSchemaBudget(budget.estimatedTokens, budget.limitTokens, budget.toolCount) : "";
        hint = copy?.toolSchemaBudgetHint ?? "Reduce exposed tools or increase the Tool Schema budget.";
      }
    }
    return { title, failed, pending, icon, hint, diagnostic: notice.kind === "runError" ? notice.diagnostic : undefined, compaction: notice.kind === "compaction" && !pending ? notice : undefined, error: detail ? chatErrorPresentation(detail, props.labels.failed ?? "Run failed", notice.kind === "runError" || notice.kind === "runStopped" ? notice.code : undefined) : { summary: "", details: "" } };
  });
});
</script>
<template>
  <div v-for="(notice, index) in notices" :key="index" class="ef-chat__run-notice" :class="{ 'ef-chat__run-notice--error': notice.failed }" :role="notice.failed ? 'alert' : 'status'" aria-atomic="true">
    <LoaderCircle v-if="notice.icon === 'spinner'" :size="16" aria-hidden="true" class="animate-spin" />
    <CheckCircle2 v-else-if="notice.icon === 'check'" :size="16" aria-hidden="true" />
    <Square v-else-if="notice.icon === 'square'" :size="16" aria-hidden="true" />
    <CircleAlert v-else :size="16" aria-hidden="true" />
    <div class="ef-chat__run-notice-content">
      <details v-if="notice.compaction" class="ef-chat__compaction-details">
        <summary class="ef-chat__run-notice-title">{{ notice.title }}</summary>
        <ul v-if="notice.compaction.blocks?.length" class="ef-chat__compaction-blocks">
          <li v-for="block in notice.compaction.blocks" :key="block.id">{{ labels.notices?.compactionBlock?.(block) ?? compactionBlockLabel(block) }}</li>
        </ul>
        <div v-else class="ef-chat__run-notice-detail">{{ notice.compaction.blocks
          ? labels.notices?.compactionNoChanges ?? 'No memory blocks needed compaction.'
          : labels.notices?.compactionDetailsUnavailable ?? 'Block details were not recorded for this compaction.' }}</div>
      </details>
      <div v-else class="ef-chat__run-notice-title">{{ notice.title }}</div>
      <template v-if="notice.error.summary">
        <div class="ef-chat__run-notice-detail">{{ notice.error.summary }}</div>
        <details v-if="notice.error.details" class="ef-chat__error-details"><summary>{{ /[\u3400-\u9fff]/.test(labels.thinking) ? '错误详情' : 'Error details' }}</summary><pre>{{ notice.error.details }}</pre></details>
      </template>
      <div v-if="notice.diagnostic" class="ef-chat__run-notice-diagnostic">
        <code>{{ labels.notices?.traceId?.(notice.diagnostic.traceId) ?? `Trace ID: ${notice.diagnostic.traceId}` }}</code>
        <a v-if="notice.diagnostic.href" :href="notice.diagnostic.href">{{ labels.notices?.viewTrace ?? 'View trace' }}</a>
      </div>
      <div v-if="notice.hint" class="ef-chat__run-notice-detail">{{ notice.hint }}</div>
    </div>
  </div>
</template>
