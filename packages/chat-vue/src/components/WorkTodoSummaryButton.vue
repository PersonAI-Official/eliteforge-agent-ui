<script setup lang="ts">
import { CheckCircle2 } from "lucide-vue-next";
import { computed } from "vue";
import {
  detectToolPresentationLocale,
  type ChatWorkRailLabels,
  type WorkTodoSummary,
} from "@personai/agent-ui-chat-core";

const props = defineProps<{
  summary: WorkTodoSummary;
  expanded: boolean;
  labels?: ChatWorkRailLabels;
  locale?: string;
}>();

const emit = defineEmits<{
  toggle: [];
}>();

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
  <button
    type="button"
    class="ef-chat__todo-summary"
    :class="{ 'ef-chat__todo-summary--expanded': expanded }"
    :aria-expanded="expanded"
    :aria-label="`${title}: ${stepLabel}`"
    @click="emit('toggle')"
  >
    <CheckCircle2 v-if="allDone" :size="14" class="ef-chat__todo-ring-done" aria-hidden="true" />
    <svg v-else class="ef-chat__todo-ring" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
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
    <span>{{ stepLabel }}</span>
  </button>
</template>
