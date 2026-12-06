import { historyToolResult } from "./history";
import { parseToolPayload, unwrapGatewayToolCall } from "./toolPresentation";
import { toolResultIsError } from "./toolResults";
import type { AguiUserWorkCard, ToolWorkCard } from "./transcript";
import type { ChatMessage } from "./types";
import type { WorkTimelineItem } from "./workTimeline";

export type WorkTodoStatus = "pending" | "in_progress" | "completed" | "cancelled" | "failed";
export type WorkTodoPriority = "high" | "medium" | "low";

export interface WorkTodoItem {
  id: string;
  content: string;
  status: WorkTodoStatus;
  position: number;
  priority?: WorkTodoPriority;
}

export interface WorkTodoSummary {
  items: WorkTodoItem[];
  total: number;
  completed: number;
  inProgress: number;
  pending: number;
  cancelled: number;
  failed: number;
}

const TODO_TOOL_NAMES = new Set([
  "todo_update",
  "assistant_todo_update",
  "todo_write",
  "todowrite",
  "update_plan",
  "update_steps",
  "write_todos",
]);

function normalizeToolKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function isTodoToolName(toolName: string): boolean {
  const normalized = normalizeToolKey(toolName);
  if (!normalized) return false;
  if (TODO_TOOL_NAMES.has(normalized)) return true;
  return (
    normalized.endsWith("_todo_update")
    || normalized.endsWith("_todo_write")
    || normalized.endsWith("_update_steps")
  );
}

function normalizeTodoStatus(value: unknown): WorkTodoStatus {
  const raw = typeof value === "string" ? value.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  if (raw === "completed" || raw === "done") return "completed";
  if (raw === "in_progress" || raw === "inprogress" || raw === "running" || raw === "active") return "in_progress";
  if (raw === "cancelled" || raw === "canceled" || raw === "skipped") return "cancelled";
  if (raw === "failed" || raw === "error") return "failed";
  return "pending";
}

function normalizeTodoPriority(value: unknown): WorkTodoPriority | undefined {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw === "high" || raw === "medium" || raw === "low") return raw;
  return undefined;
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function isTextContentBlock(entry: unknown): entry is { type: "text"; text: string } {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const record = entry as Record<string, unknown>;
  return record.type === "text" && typeof record.text === "string" && !("content" in record) && !("status" in record);
}

function extractRawTodoArray(value: unknown, depth = 0): unknown[] | null {
  if (depth > 8 || value == null) return null;
  const parsed = parseJsonValue(value);
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return depth === 0 ? parsed : null;
    }
    if (parsed.every(isTextContentBlock)) {
      for (const block of parsed) {
        const nested = extractRawTodoArray(block.text, depth + 1);
        if (nested !== null) return nested;
      }
      return null;
    }
    return parsed;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  for (const key of ["todos", "steps", "plan", "items"]) {
    const candidate = record[key];
    if (Array.isArray(candidate)) return candidate;
  }
  if (Array.isArray(record.results)) {
    for (let index = record.results.length - 1; index >= 0; index -= 1) {
      const entry = record.results[index];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      if (
        item.isError === true
        || item.status === "Failed"
        || item.status === "Pending"
        || item.status === "Waiting"
        || item.status === "Running"
        || item.status === "NotExecuted"
      ) {
        continue;
      }
      const nested = extractRawTodoArray(item.structured ?? item.result ?? item.content, depth + 1);
      if (nested !== null) return nested;
    }
  }
  for (const wrapperKey of ["structured", "output", "result", "data", "text", "content", "payload"]) {
    if (wrapperKey in record && record[wrapperKey] !== undefined) {
      const nested = extractRawTodoArray(record[wrapperKey], depth + 1);
      if (nested !== null) return nested;
    }
  }
  return null;
}

function parseTodoItems(rawList: unknown[]): WorkTodoItem[] {
  const parsed: Array<{ item: WorkTodoItem; index: number }> = [];
  rawList.forEach((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
    const record = entry as Record<string, unknown>;
    const rawContent = record.content ?? record.title ?? record.step ?? record.text ?? record.label;
    const content = typeof rawContent === "string" ? rawContent.trim() : "";
    if (!content) return;
    const position = typeof record.position === "number" && Number.isFinite(record.position)
      ? record.position
      : index;
    const rawId = record.todoCode ?? record.todo_code ?? record.id;
    const id = typeof rawId === "string" && rawId.trim()
      ? rawId.trim()
      : `${position}:${index}:${content.slice(0, 32)}`;
    const priority = normalizeTodoPriority(record.priority);
    parsed.push({
      index,
      item: {
        id,
        content,
        status: normalizeTodoStatus(record.status),
        position,
        ...(priority ? { priority } : {}),
      },
    });
  });
  parsed.sort((left, right) => (left.item.position - right.item.position) || (left.index - right.index));
  return parsed.map((entry) => entry.item);
}

/**
 * Extracts the normalized todo list from a single tool call.
 * Returns `undefined` if the tool call is not a todo update or failed.
 * Returns `WorkTodoItem[]` (possibly empty) if it is a valid todo update.
 */
export function extractTodoItemsFromTool(input: {
  toolName: string;
  args: unknown;
  result?: unknown;
  failed?: boolean;
}): WorkTodoItem[] | undefined {
  const payload = parseToolPayload(input.args);
  const unwrapped = unwrapGatewayToolCall(input.toolName, payload ?? input.args);
  if (!isTodoToolName(unwrapped.toolName)) return undefined;
  if (input.failed || toolResultIsError(input.result)) return undefined;

  const resultList = extractRawTodoArray(input.result);
  if (resultList !== null) return parseTodoItems(resultList);

  const argsList = extractRawTodoArray(unwrapped.args);
  if (argsList !== null) return parseTodoItems(argsList);

  return undefined;
}

export function summarizeWorkTodos(items: readonly WorkTodoItem[]): WorkTodoSummary | null {
  if (!items.length) return null;
  let completed = 0;
  let inProgress = 0;
  let pending = 0;
  let cancelled = 0;
  let failed = 0;
  for (const item of items) {
    if (item.status === "completed") completed += 1;
    else if (item.status === "in_progress") inProgress += 1;
    else if (item.status === "cancelled") cancelled += 1;
    else if (item.status === "failed") failed += 1;
    else pending += 1;
  }
  return {
    items: [...items],
    total: items.length,
    completed,
    inProgress,
    pending,
    cancelled,
    failed,
  };
}

function collectTodosFromToolCard(card: ToolWorkCard, failed?: boolean): WorkTodoItem[] | undefined {
  return extractTodoItemsFromTool({
    toolName: card.toolName,
    args: card.args,
    result: card.result,
    failed,
  });
}

export function extractWorkTodosFromTimelineItems(items: readonly WorkTimelineItem[]): WorkTodoSummary | null {
  let latest: WorkTodoItem[] | undefined;
  for (const item of items) {
    if (item.kind === "tool") {
      const next = collectTodosFromToolCard(item.value, item.historyStatus === "Failed");
      if (next !== undefined) latest = next;
    } else if (item.kind === "toolGroup") {
      for (const tool of item.value.toolCards) {
        const next = collectTodosFromToolCard(tool, item.historyStatuses?.[tool.id] === "Failed");
        if (next !== undefined) latest = next;
      }
    }
  }
  return latest ? summarizeWorkTodos(latest) : null;
}

export function extractWorkTodosFromAguiCards(cards: readonly AguiUserWorkCard[]): WorkTodoSummary | null {
  let latest: WorkTodoItem[] | undefined;
  for (const card of cards) {
    if (card.kind === "tool") {
      const next = collectTodosFromToolCard(card.value);
      if (next !== undefined) latest = next;
    } else if (card.kind === "toolGroup") {
      for (const tool of card.value.toolCards) {
        const next = collectTodosFromToolCard(tool);
        if (next !== undefined) latest = next;
      }
    }
  }
  return latest ? summarizeWorkTodos(latest) : null;
}

export function extractWorkTodosFromHistoryMessages(messages: readonly ChatMessage[]): WorkTodoSummary | null {
  let latest: WorkTodoItem[] | undefined;
  for (const message of messages) {
    for (const tool of message.history?.tools ?? []) {
      const next = extractTodoItemsFromTool({
        toolName: tool.toolName,
        args: tool.arguments,
        result: historyToolResult(tool),
        failed: tool.status === "Failed",
      });
      if (next !== undefined) latest = next;
    }
  }
  return latest ? summarizeWorkTodos(latest) : null;
}
