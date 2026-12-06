<script setup lang="ts">
import {
  CheckCircle2,
  Circle,
  CircleSlash,
  CircleX,
  LoaderCircle,
} from "lucide-vue-next";
import { computed } from "vue";
import {
  detectToolPresentationLocale,
  type ChatWorkRailLabels,
  type WorkTodoSummary,
} from "@personai/agent-ui-chat-core";

const props = withDefaults(defineProps<{
  summary: WorkTodoSummary;
  active?: boolean;
  showHeader?: boolean;
  labels?: ChatWorkRailLabels;
  locale?: string;
}>(), {
  active: false,
  showHeader: false,
});

const isChinese = computed(() => {
  const detected = detectToolPresentationLocale(props.locale, [
    props.labels?.ariaLabel,
    props.labels?.thinking,
    props.labels?.preparing,
    props.labels?.responding,
  ]);
  return detected.toLowerCase().startsWith("zh");
});

const stepLabel = computed(() => {
  if (props.labels?.todoSteps) return props.labels.todoSteps(props.summary.completed, props.summary.total);
  return isChinese.value
    ? `${props.summary.completed}/${props.summary.total} 步`
    : `${props.summary.completed}/${props.summary.total} steps`;
});

const title = computed(() => props.labels?.todoTitle ?? (isChinese.value ? "待办步骤" : "Task steps"));
const allDone = computed(() => props.summary.total > 0 && props.summary.completed >= props.summary.total);
const radius = 5.25;
const circumference = 2 * Math.PI * radius;
const ratio = computed(() => (props.summary.total > 0 ? Math.max(0, Math.min(1, props.summary.completed / props.summary.total)) : 0));
const dashOffset = computed(() => circumference * (1 - ratio.value));
</script>

<template>
  <section
    class="ef-chat__todo-card"
    :class="{ 'ef-chat__todo-card--active': active }"
    :aria-label="title"
    data-work-todos
    :data-work-todos-active="active ? 'true' : undefined"
  >
    <div v-if="showHeader" class="ef-chat__todo-card-header">
      <CheckCircle2 v-if="allDone" :size="14" class="ef-chat__todo-ring-done" aria-hidden="true" />
      <svg
        v-else
        class="ef-chat__todo-ring"
        :class="{ 'ef-chat__todo-ring--active': active && summary.inProgress > 0 }"
        width="14"
        height="14"
        viewBox="0 0 14 14"
        aria-hidden="true"
      >
        <circle class="ef-chat__todo-ring-track" cx="7" cy="7" :r="radius" fill="none" stroke-width="1.6" />
        <circle
          v-if="ratio > 0"
          class="ef-chat__todo-ring-fill"
          cx="7"
          cy="7"
          :r="radius"
          fill="none"
          stroke-width="1.6"
          stroke-linecap="round"
          :stroke-dasharray="circumference"
          :stroke-dashoffset="dashOffset"
          transform="rotate(-90 7 7)"
        />
      </svg>
      <span class="ef-chat__todo-card-progress">{{ stepLabel }}</span>
    </div>
    <ol class="ef-chat__todo-list">
      <li
        v-for="item in summary.items"
        :key="item.id"
        class="ef-chat__todo-item"
        :class="[
          `ef-chat__todo-item--${item.status}`,
          item.status === 'in_progress' && active ? 'ef-chat__todo-item--animated' : '',
        ]"
        :data-todo-status="item.status"
      >
        <span class="ef-chat__todo-icon" aria-hidden="true">
          <CheckCircle2 v-if="item.status === 'completed'" :size="15" />
          <LoaderCircle v-else-if="item.status === 'in_progress'" :size="15" :class="{ 'animate-spin': active }" />
          <CircleX v-else-if="item.status === 'failed'" :size="15" />
          <CircleSlash v-else-if="item.status === 'cancelled'" :size="15" />
          <Circle v-else :size="15" />
        </span>
        <span class="ef-chat__todo-text">{{ item.content }}</span>
      </li>
    </ol>
  </section>
</template>
