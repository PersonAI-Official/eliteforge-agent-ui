<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId, watch } from "vue";
import {
  buildMcpElicitationContent,
  createMcpElicitationInitialValue,
  mcpElicitationEnumOptionLabel,
  readMcpElicitationSchema,
  resolveMcpElicitationLabels,
  safeMcpElicitationUrl,
  validateMcpElicitationValue,
  type McpElicitationAction,
  type McpElicitationField,
  type McpElicitationFieldError,
  type McpElicitationLabels,
  type McpElicitationRequest,
} from "@personai/agent-ui-chat-core";
import { AgentMotion } from "@personai/agent-ui-motion-vue";
import {
  CircleAlert,
  ExternalLink,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-vue-next";

export interface McpElicitationCardProps {
  request: McpElicitationRequest;
  onSubmit: (
    action: McpElicitationAction,
    content?: Record<string, unknown>,
  ) => void | Promise<void>;
  onOpenUrl?: (url: string) => boolean | Promise<boolean>;
  labels?: Partial<McpElicitationLabels>;
  disabled?: boolean;
}

const props = withDefaults(defineProps<McpElicitationCardProps>(), {
  disabled: false,
  labels: undefined,
  onOpenUrl: undefined,
});

const baseId = useId();
const fieldEls = ref<Record<string, HTMLElement | null>>({});

let generation = 0;
let submitting = false;
let openingGuard = false;

onUnmounted(() => {
  generation += 1;
});

const labels = computed(() => resolveMcpElicitationLabels(props.labels));
const spec = computed(() =>
  readMcpElicitationSchema(props.request.requestedSchema),
);
const value = ref<Record<string, unknown>>(
  createMcpElicitationInitialValue(spec.value),
);
const errors = ref<Record<string, McpElicitationFieldError>>({});
const busyAction = ref<McpElicitationAction | null>(null);
const error = ref<string | null>(null);
const opening = ref(false);

watch(
  () => props.request.id,
  () => {
    generation += 1;
    submitting = false;
    openingGuard = false;
    fieldEls.value = {};
    value.value = createMcpElicitationInitialValue(spec.value);
    errors.value = {};
    error.value = null;
    busyAction.value = null;
    opening.value = false;
  },
);

watch(spec, (nextSpec) => {
  const defaults = createMcpElicitationInitialValue(nextSpec);
  const validFieldNames = new Set(nextSpec.fields.map((f) => f.name));
  let valueChanged = false;
  const nextValue = { ...value.value };
  for (const [k, v] of Object.entries(defaults)) {
    if (!(k in nextValue)) {
      nextValue[k] = v;
      valueChanged = true;
    }
  }
  if (valueChanged) {
    value.value = nextValue;
  }
  let errorsChanged = false;
  const nextErrors: Record<string, McpElicitationFieldError> = {};
  for (const [k, v] of Object.entries(errors.value)) {
    if (validFieldNames.has(k)) {
      nextErrors[k] = v;
    } else {
      errorsChanged = true;
    }
  }
  if (errorsChanged) {
    errors.value = nextErrors;
  }
});

const secureUrl = computed(() => safeMcpElicitationUrl(props.request.url));
const safePayloadOrigin = computed(() =>
  props.request.origin ? safeMcpElicitationUrl(props.request.origin) : null,
);
const displayOrigin = computed(() =>
  props.request.url
    ? (secureUrl.value?.origin ?? null)
    : (safePayloadOrigin.value?.origin ?? null),
);
const sourceLabel = computed(
  () =>
    props.request.serverName?.trim() ||
    props.request.serverCode?.trim() ||
    null,
);
const toolName = computed(() => props.request.toolName?.trim() || null);
const busy = computed(() => props.disabled || busyAction.value !== null);

function setFieldRef(name: string, el: unknown) {
  fieldEls.value[name] = el instanceof HTMLElement ? el : null;
}

function updateField(name: string, next: unknown) {
  value.value = { ...value.value, [name]: next };
  if (name in errors.value) {
    const nextErrors = { ...errors.value };
    delete nextErrors[name];
    errors.value = nextErrors;
  }
}

function inputType(field: McpElicitationField): string {
  if (field.type === "number" || field.type === "integer") return "text";
  if (field.format === "email") return "email";
  if (field.format === "uri") return "url";
  if (field.format === "date") return "date";
  return "text";
}

function selectedEnumIndex(field: McpElicitationField): string {
  const options = field.enumValues ?? [];
  const index = options.findIndex((opt) =>
    Object.is(opt, value.value[field.name]),
  );
  return index >= 0 ? String(index) : "";
}

function handleEnumChange(field: McpElicitationField, event: Event) {
  const raw = (event.target as HTMLSelectElement).value;
  if (raw === "") {
    updateField(field.name, undefined);
    return;
  }
  const options = field.enumValues ?? [];
  updateField(field.name, options[Number(raw)]);
}

function handleInputChange(field: McpElicitationField, event: Event) {
  const raw = (event.target as HTMLInputElement).value;
  updateField(field.name, raw === "" ? undefined : raw);
}

function fieldIdFor(index: number): string {
  return `${baseId}-field-${index}`;
}

function fieldDescribedBy(
  field: McpElicitationField,
  index: number,
): string | undefined {
  const fieldId = fieldIdFor(index);
  const descriptionId = field.description
    ? `${fieldId}-description`
    : undefined;
  const errorId = errors.value[field.name] ? `${fieldId}-error` : undefined;
  return [descriptionId, errorId].filter(Boolean).join(" ") || undefined;
}

async function handleOpenUrl() {
  if (
    !secureUrl.value ||
    !props.onOpenUrl ||
    openingGuard ||
    submitting ||
    props.disabled
  ) {
    return;
  }
  openingGuard = true;
  const gen = generation;
  opening.value = true;
  error.value = null;
  try {
    const opened = await props.onOpenUrl(secureUrl.value.toString());
    if (gen !== generation) return;
    if (!opened) {
      error.value = labels.value.popupBlocked;
    }
  } catch (reason) {
    if (gen !== generation) return;
    error.value =
      reason instanceof Error && reason.message
        ? reason.message
        : labels.value.popupBlocked;
  } finally {
    if (gen === generation) {
      openingGuard = false;
      opening.value = false;
    }
  }
}

async function respond(action: McpElicitationAction) {
  if (props.disabled || submitting) return;
  error.value = null;
  let content: Record<string, unknown> | undefined;
  if (action === "accept") {
    if (props.request.mode === "form") {
      const nextErrors = validateMcpElicitationValue(spec.value, value.value);
      if (Object.keys(nextErrors).length > 0) {
        errors.value = nextErrors;
        const firstKey = spec.value.fields.find(
          (f) => f.name in nextErrors,
        )?.name;
        if (firstKey) {
          await nextTick();
          fieldEls.value[firstKey]?.focus();
        }
        return;
      }
      content = buildMcpElicitationContent(spec.value.fields, value.value);
    } else if (!secureUrl.value) {
      error.value = labels.value.invalidUrl;
      return;
    }
  }
  submitting = true;
  const gen = generation;
  busyAction.value = action;
  try {
    await props.onSubmit(action, content);
  } catch (reason) {
    if (gen !== generation) return;
    error.value =
      reason instanceof Error && reason.message
        ? reason.message
        : labels.value.submitFailed;
  } finally {
    if (gen === generation) {
      submitting = false;
      busyAction.value = null;
    }
  }
}

function handleFormSubmit() {
  if (props.request.mode === "url" && !secureUrl.value) return;
  void respond("accept");
}
</script>

<template>
  <AgentMotion
    as="section"
    preset="enter"
    :replay-key="request.id"
    role="region"
    :aria-label="labels.ariaLabel"
    data-theme-part="mcp-elicitation-card"
    :data-mode="request.mode"
    class="ef-chat__mcp-card"
  >
    <form class="ef-chat__mcp-form" novalidate @submit.prevent="handleFormSubmit">
      <header class="ef-chat__mcp-card-header">
        <div class="ef-chat__mcp-card-title-row">
          <h3 class="ef-chat__mcp-card-title">{{ labels.title }}</h3>
        </div>
        <p v-if="sourceLabel || toolName" class="ef-chat__mcp-meta">
          <span v-if="sourceLabel">{{ labels.source(sourceLabel) }}</span>
          <span v-if="sourceLabel && toolName" aria-hidden="true">·</span>
          <span v-if="toolName">{{ labels.tool(toolName) }}</span>
        </p>
        <p v-if="request.message" class="ef-chat__mcp-message">
          {{ request.message }}
        </p>
      </header>

      <div class="ef-chat__mcp-card-body">
        <div
          v-if="request.mode === 'url'"
          class="ef-chat__mcp-url-box"
          :data-valid="secureUrl ? 'true' : 'false'"
        >
          <p class="ef-chat__mcp-section-label">{{ labels.targetOrigin }}</p>
          <div class="ef-chat__mcp-origin-row">
            <ShieldCheck
              v-if="secureUrl"
              aria-hidden="true"
              :size="16"
              class="ef-chat__mcp-origin-icon"
            />
            <ShieldAlert
              v-else
              aria-hidden="true"
              :size="16"
              class="ef-chat__mcp-origin-icon ef-chat__mcp-origin-icon--invalid"
            />
            <p class="ef-chat__mcp-origin">
              {{ displayOrigin ?? labels.originUnavailable }}
            </p>
          </div>
          <p v-if="request.url" class="ef-chat__mcp-full-url">
            {{ request.url }}
          </p>
          <p
            v-if="!secureUrl"
            role="alert"
            class="ef-chat__mcp-notice ef-chat__mcp-notice--error"
          >
            <CircleAlert aria-hidden="true" :size="14" />
            <span>{{ labels.invalidUrl }}</span>
          </p>
          <div v-else-if="props.onOpenUrl" class="ef-chat__mcp-url-actions">
            <button
              type="button"
              class="ef-chat__mcp-btn ef-chat__mcp-btn--outline"
              :disabled="opening || busy"
              :aria-busy="opening || undefined"
              @click="handleOpenUrl"
            >
              <LoaderCircle
                v-if="opening"
                aria-hidden="true"
                :size="14"
                class="ef-chat__mcp-spinner"
              />
              <ExternalLink v-else aria-hidden="true" :size="14" />
              <span>{{ opening ? labels.openingUrl : labels.openUrl }}</span>
            </button>
          </div>
        </div>

        <div
          v-else-if="spec.fields.length > 0"
          class="ef-chat__mcp-fields"
          :data-columns="spec.fields.length === 1 ? '1' : '2'"
        >
          <div
            v-for="(field, fieldIndex) in spec.fields"
            :key="`${request.id}-${field.name}`"
            class="ef-chat__mcp-field"
          >
            <div class="ef-chat__mcp-field-label-row">
              <label
                :for="fieldIdFor(fieldIndex)"
                class="ef-chat__mcp-field-label"
              >
                {{ field.title }}
              </label>
              <span
                v-if="field.required"
                aria-hidden="true"
                class="ef-chat__mcp-required"
              >
                *
              </span>
            </div>
            <p
              v-if="field.description"
              :id="`${fieldIdFor(fieldIndex)}-description`"
              class="ef-chat__mcp-field-desc"
            >
              {{ field.description }}
            </p>

            <select
              v-if="field.type === 'enum'"
              :id="fieldIdFor(fieldIndex)"
              :ref="(el) => setFieldRef(field.name, el)"
              class="ef-chat__mcp-select"
              :aria-describedby="fieldDescribedBy(field, fieldIndex)"
              :aria-invalid="Boolean(errors[field.name]) || undefined"
              :aria-required="field.required || undefined"
              :disabled="busy"
              :value="selectedEnumIndex(field)"
              @change="handleEnumChange(field, $event)"
            >
              <option value="">{{ labels.selectPlaceholder }}</option>
              <option
                v-for="(option, index) in field.enumValues ?? []"
                :key="`${field.name}-${index}`"
                :value="String(index)"
              >
                {{ mcpElicitationEnumOptionLabel(field, option, index) }}
              </option>
            </select>

            <div
              v-else-if="field.type === 'boolean'"
              class="ef-chat__mcp-switch-row"
            >
              <button
                :id="fieldIdFor(fieldIndex)"
                :ref="(el) => setFieldRef(field.name, el)"
                type="button"
                role="switch"
                :aria-checked="value[field.name] === true"
                :aria-describedby="fieldDescribedBy(field, fieldIndex)"
                :aria-invalid="Boolean(errors[field.name]) || undefined"
                :aria-required="field.required || undefined"
                :disabled="busy"
                class="ef-chat__mcp-switch"
                @click="updateField(field.name, !(value[field.name] === true))"
              >
                <span class="ef-chat__mcp-switch-thumb" />
              </button>
              <span class="ef-chat__mcp-switch-hint">
                {{ labels.booleanHint }}
              </span>
            </div>

            <input
              v-else
              :id="fieldIdFor(fieldIndex)"
              :ref="(el) => setFieldRef(field.name, el)"
              class="ef-chat__mcp-input"
              :aria-describedby="fieldDescribedBy(field, fieldIndex)"
              :aria-invalid="Boolean(errors[field.name]) || undefined"
              :aria-required="field.required || undefined"
              :disabled="busy"
              :type="inputType(field)"
              :inputmode="
                field.type === 'integer'
                  ? 'numeric'
                  : field.type === 'number'
                    ? 'decimal'
                    : undefined
              "
              :minlength="field.minLength"
              :maxlength="field.maxLength"
              :value="
                value[field.name] === undefined ? '' : String(value[field.name])
              "
              @input="handleInputChange(field, $event)"
            />

            <p
              v-if="errors[field.name]"
              :id="`${fieldIdFor(fieldIndex)}-error`"
              role="alert"
              class="ef-chat__mcp-field-error"
            >
              {{ labels.fieldError(field, errors[field.name]) }}
            </p>
          </div>
        </div>

        <p v-else-if="spec.unsupported.length === 0" class="ef-chat__mcp-empty">
          {{ labels.noFields }}
        </p>

        <p
          v-if="spec.unsupported.length > 0"
          role="status"
          class="ef-chat__mcp-notice ef-chat__mcp-notice--warning"
        >
          <CircleAlert aria-hidden="true" :size="14" />
          <span>{{ labels.unsupported(spec.unsupported) }}</span>
        </p>

        <p
          v-if="error"
          role="alert"
          class="ef-chat__mcp-notice ef-chat__mcp-notice--error"
        >
          <CircleAlert aria-hidden="true" :size="14" />
          <span>{{ error }}</span>
        </p>
      </div>

      <footer class="ef-chat__mcp-card-footer">
        <button
          type="button"
          class="ef-chat__mcp-btn ef-chat__mcp-btn--ghost"
          :disabled="busy"
          :aria-busy="busyAction === 'cancel' || undefined"
          @click="respond('cancel')"
        >
          {{ labels.cancel }}
        </button>
        <button
          type="button"
          class="ef-chat__mcp-btn ef-chat__mcp-btn--outline"
          :disabled="busy"
          :aria-busy="busyAction === 'decline' || undefined"
          @click="respond('decline')"
        >
          {{ labels.decline }}
        </button>
        <button
          type="submit"
          class="ef-chat__mcp-btn ef-chat__mcp-btn--primary"
          :disabled="busy || (request.mode === 'url' && !secureUrl)"
          :aria-busy="busyAction === 'accept' || undefined"
        >
          <LoaderCircle
            v-if="busyAction === 'accept'"
            aria-hidden="true"
            :size="14"
            class="ef-chat__mcp-spinner"
          />
          <span>
            {{
              busyAction === "accept"
                ? labels.submitting
                : request.mode === "url"
                  ? labels.complete
                  : labels.confirm
            }}
          </span>
        </button>
      </footer>
    </form>
  </AgentMotion>
</template>
