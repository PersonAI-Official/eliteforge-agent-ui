<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import {
  resolveMcpStepUpAuthLabels,
  safeMcpAuthUrl,
  type McpStepUpAuthLabels,
  type McpStepUpAuthRequest,
} from "@personai/agent-ui-chat-core";
import { AgentMotion } from "@personai/agent-ui-motion-vue";
import { CircleAlert, LoaderCircle } from "lucide-vue-next";

export interface McpStepUpAuthCardProps {
  request: McpStepUpAuthRequest;
  authorizeUrl?: string | null;
  busy?: boolean;
  error?: string | null;
  onAuthorize: () => void | Promise<void>;
  onOpenUrl?: (url: string) => void | boolean | Promise<void | boolean>;
  onDismiss: () => void;
  labels?: Partial<McpStepUpAuthLabels>;
  disabled?: boolean;
}

const props = withDefaults(defineProps<McpStepUpAuthCardProps>(), {
  authorizeUrl: null,
  busy: false,
  error: null,
  onOpenUrl: undefined,
  labels: undefined,
  disabled: false,
});

let generation = 0;
let authorizing = false;

onUnmounted(() => {
  generation += 1;
});

const localBusy = ref(false);
const localError = ref<string | null>(null);

watch(
  () => props.request.id,
  () => {
    generation += 1;
    authorizing = false;
    localBusy.value = false;
    localError.value = null;
  },
);

const labels = computed(() => resolveMcpStepUpAuthLabels(props.labels));
const serverLabel = computed(
  () =>
    props.request.serverName?.trim() ||
    props.request.serverCode?.trim() ||
    null,
);
const openableUrl = computed(
  () => safeMcpAuthUrl(props.authorizeUrl)?.toString() ?? null,
);
const uniqueScopes = computed(() =>
  Array.from(new Set(props.request.missingScopes)),
);
const displayError = computed(() => props.error ?? localError.value);
const effectiveBusy = computed(() => props.busy || localBusy.value);
const locked = computed(() => props.disabled || effectiveBusy.value);

async function handleAuthorize() {
  if (locked.value || authorizing) return;
  authorizing = true;
  const gen = generation;
  localBusy.value = true;
  localError.value = null;
  try {
    await props.onAuthorize();
  } catch (reason) {
    if (gen !== generation) return;
    localError.value =
      reason instanceof Error && reason.message
        ? reason.message
        : labels.value.authorizeFailed;
  } finally {
    if (gen === generation) {
      authorizing = false;
      localBusy.value = false;
    }
  }
}

async function handleOpenLink(event: MouseEvent) {
  if (props.disabled) {
    event.preventDefault();
    return;
  }
  if (!props.onOpenUrl || !openableUrl.value) return;
  event.preventDefault();
  const gen = generation;
  localError.value = null;
  try {
    const opened = await props.onOpenUrl(openableUrl.value);
    if (gen !== generation) return;
    if (opened === false) {
      localError.value = labels.value.popupBlocked;
    }
  } catch (reason) {
    if (gen !== generation) return;
    localError.value =
      reason instanceof Error && reason.message
        ? reason.message
        : labels.value.popupBlocked;
  }
}

function handleDismiss() {
  if (props.disabled) return;
  props.onDismiss();
}
</script>

<template>
  <AgentMotion
    as="section"
    preset="enter"
    :replay-key="request.id"
    role="region"
    :aria-label="labels.ariaLabel"
    data-theme-part="mcp-step-up-auth-card"
    class="ef-chat__mcp-card"
  >
    <header class="ef-chat__mcp-card-header">
      <div class="ef-chat__mcp-card-title-row">
        <h3 class="ef-chat__mcp-card-title">{{ labels.title }}</h3>
        <span class="ef-chat__mcp-badge ef-chat__mcp-badge--warning">
          {{ labels.badge }}
        </span>
      </div>
      <p v-if="serverLabel || request.providerId" class="ef-chat__mcp-meta">
        <span v-if="serverLabel">{{ labels.source(serverLabel) }}</span>
        <span v-if="serverLabel && request.providerId" aria-hidden="true">·</span>
        <code v-if="request.providerId" class="ef-chat__mcp-meta-code">{{
          request.providerId
        }}</code>
      </p>
      <p v-if="request.message" class="ef-chat__mcp-message">
        {{ request.message }}
      </p>
    </header>

    <div
      v-if="uniqueScopes.length > 0 || openableUrl || displayError"
      class="ef-chat__mcp-card-body"
    >
      <div
        v-if="uniqueScopes.length > 0"
        class="ef-chat__mcp-scope-section"
      >
        <p class="ef-chat__mcp-section-label">{{ labels.missingScopes }}</p>
        <ul class="ef-chat__mcp-scope-list">
          <li
            v-for="scope in uniqueScopes"
            :key="scope"
            class="ef-chat__mcp-scope-chip"
          >
            {{ scope }}
          </li>
        </ul>
      </div>

      <p v-if="openableUrl" class="ef-chat__mcp-auth-link">
        <span v-if="disabled" aria-disabled="true">{{ labels.openLink }}</span>
        <a
          v-else
          :href="openableUrl"
          target="_blank"
          rel="noopener noreferrer"
          @click="handleOpenLink"
        >
          {{ labels.openLink }}
        </a>
      </p>

      <p
        v-if="displayError"
        role="alert"
        class="ef-chat__mcp-notice ef-chat__mcp-notice--error"
      >
        <CircleAlert aria-hidden="true" :size="14" />
        <span>{{ displayError }}</span>
      </p>
    </div>

    <footer class="ef-chat__mcp-card-footer">
      <button
        type="button"
        class="ef-chat__mcp-btn ef-chat__mcp-btn--ghost"
        :disabled="disabled"
        @click="handleDismiss"
      >
        {{ labels.later }}
      </button>
      <button
        type="button"
        class="ef-chat__mcp-btn ef-chat__mcp-btn--primary"
        :disabled="locked"
        :aria-busy="effectiveBusy || undefined"
        @click="handleAuthorize"
      >
        <LoaderCircle
          v-if="effectiveBusy"
          aria-hidden="true"
          :size="14"
          class="ef-chat__mcp-spinner"
        />
        <span>{{ effectiveBusy ? labels.authorizing : labels.authorize }}</span>
      </button>
    </footer>
  </AgentMotion>
</template>
