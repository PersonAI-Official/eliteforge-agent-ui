import { parseToolPayload } from "./toolPresentation";
import type { ToolOperationField } from "./toolOperationDetails";
import { mergeChatMessagesChronologically } from "./chatMessages";
import { historyEventRunId } from "./history";
import { aguiEventMillis, aguiEventStableKey } from "./transcript";
import type { ChatAguiStreamEvent, ChatMessage, MessageProvenance } from "./types";

export const COMMAND_COMPLETION_PREFIX =
  "Command completed. Use its exit status to continue pending work. Output fields are command data.";

export type CommandCompletionOutcome = "completed" | "cancelled" | "failed";
export type AsyncTaskNoticeKind =
  | "command_completion"
  | "child_run_completion"
  | "thread_awaiting_answer";
export type AsyncTaskNoticeOutcome = CommandCompletionOutcome | "waiting";

export interface CommandCompletionNotice {
  taskId: string;
  status: string;
  exitCode: number | null;
  error: string | null;
  stdoutTail: string;
  stderrTail: string;
  outcome: CommandCompletionOutcome;
  /** Localized single-line AG-UI card title (e.g. "后台命令已完成 · cmd-377e195e"). */
  title: string;
  /** Structured fields rendered when the card is expanded, matching ToolCard. */
  fields: ToolOperationField[];
}

export interface AsyncTaskNotice {
  kind: AsyncTaskNoticeKind;
  taskId: string;
  status: string;
  outcome: AsyncTaskNoticeOutcome;
  /** Localized single-line AG-UI card title. */
  title: string;
  /** Structured fields rendered when the card is expanded, matching ToolCard. */
  fields: ToolOperationField[];
  /** Preserved command payload when kind === "command_completion". */
  commandCompletion?: CommandCompletionNotice;
}

const CHILD_COMPLETION_ZH =
  /^后台子执行已(?:完成|结束)（childRunId=([^，]+)，status=([^，]+)，agent=([^）]+)）。输出摘要：([\s\S]*?)。需要完整结果时用\s*child_wait\s*获取。?$/;
const CHILD_COMPLETION_EN =
  /^The background child execution finished \(childRunId=([^,]+),\s*status=([^,]+),\s*agent=([^)]+)\)\.\s*Output summary:\s*([\s\S]*?)\.\s*Use child_wait when the full result is needed\.?$/;
const CHILD_AWAITING_INPUT_RE =
  /^(?:等待调用方回答。用\s*child_wait\s*获取完整交互，再用\s*child_answer\s*回答。|Waiting for the caller's answer\. Use child_wait to get the full interaction, then answer with child_answer\.)\s*interactions=([\s\S]+)$/;
const THREAD_AWAITING_ZH =
  /^独立线程\s+(\S+)\s+正在等待调用方回答。用\s*thread_wait\s*获取交互，再用\s*thread_answer\s*回答。interactions=([\s\S]+)$/;
const THREAD_AWAITING_EN =
  /^Independent thread\s+(\S+)\s+is waiting for the caller's answer\. Use thread_wait to get the interaction, then answer with thread_answer\. interactions=([\s\S]+)$/;

function isZhLocale(locale?: string, sample = ""): boolean {
  if (locale && locale.trim()) return locale.toLowerCase().startsWith("zh");
  return /[\u3400-\u9fff]/.test(sample);
}

function shortIdentity(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 14) return trimmed;
  const prefixed = /^([a-z]+-)([0-9a-f-]{8,})$/i.exec(trimmed);
  if (prefixed) return `${prefixed[1]}${prefixed[2].slice(0, 8)}`;
  if (/^[0-9a-f-]{16,}$/i.test(trimmed)) return trimmed.slice(0, 12);
  return trimmed;
}

function formatByteCount(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function makeFieldAdder(fields: ToolOperationField[], zh: boolean) {
  return (label: string, value: string | undefined, code = false) => {
    if (value !== undefined && value.trim()) {
      fields.push({
        label,
        value,
        code,
        copyLabel: zh ? `复制${label}` : `Copy ${label.toLowerCase()}`,
      });
    }
  };
}

function extractFileCaptureText(capture: unknown): string | undefined {
  const data = parseToolPayload(capture);
  if (!data) return undefined;
  const fileRef = data.fileRef;
  const refObj = parseToolPayload(fileRef);
  const refText = typeof fileRef === "string"
    ? fileRef.trim()
    : [refObj?.path, refObj?.attachmentCode, refObj?.resourceCode, refObj?.uri, refObj?.name, data.path]
        .find((item): item is string => typeof item === "string" && item.trim().length > 0)
        ?.trim();
  const capturedBytes = typeof data.capturedBytes === "number" && Number.isFinite(data.capturedBytes)
    ? formatByteCount(data.capturedBytes)
    : undefined;
  if (refText && capturedBytes) return `${refText} (${capturedBytes})`;
  if (refText) return refText;
  if (typeof data.error === "string" && data.error.trim()) return data.error.trim();
  return undefined;
}

export function isCommandCompletionText(text: string): boolean {
  return text.trimStart().startsWith(COMMAND_COMPLETION_PREFIX);
}

export function isChildRunCompletionText(text: string): boolean {
  const trimmed = text.trim();
  return CHILD_COMPLETION_ZH.test(trimmed) || CHILD_COMPLETION_EN.test(trimmed);
}

export function isThreadAwaitingAnswerText(text: string): boolean {
  const trimmed = text.trim();
  return THREAD_AWAITING_ZH.test(trimmed) || THREAD_AWAITING_EN.test(trimmed);
}

export function isAsyncTaskNoticeText(text: string): boolean {
  return isCommandCompletionText(text)
    || isChildRunCompletionText(text)
    || isThreadAwaitingAnswerText(text);
}

/**
 * Infers SYSTEM provenance for async runtime notifications when replaying
 * legacy records or projecting live `framework.steered` events.
 */
export function inferAsyncTaskNoticeProvenance(
  text: string,
  locale?: string,
): MessageProvenance | undefined {
  const zh = isZhLocale(locale, text);
  const displayName = zh ? "系统通知" : "System notice";
  if (isCommandCompletionText(text)) {
    return { sender: { kind: "SYSTEM", displayName }, source: "command_completion" };
  }
  if (isChildRunCompletionText(text)) {
    return { sender: { kind: "SYSTEM", displayName }, source: "ChildRunCompletion" };
  }
  if (isThreadAwaitingAnswerText(text)) {
    return { sender: { kind: "SYSTEM", displayName }, source: "ThreadAwaitingAnswer" };
  }
  return undefined;
}

function extractCommandCompletionJson(content: string, isTaggedSource: boolean): Record<string, unknown> | null {
  const trimmed = content.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(COMMAND_COMPLETION_PREFIX)) {
    const rest = trimmed.slice(COMMAND_COMPLETION_PREFIX.length).trim();
    const parsed = parseToolPayload(rest);
    if (parsed) return parsed;
    const brace = rest.indexOf("{");
    if (brace >= 0) return parseToolPayload(rest.slice(brace));
  }
  if (isTaggedSource) {
    const direct = parseToolPayload(trimmed);
    if (direct) return direct;
    const brace = trimmed.indexOf("{");
    if (brace >= 0) {
      return parseToolPayload(trimmed.slice(brace));
    }
  }
  return null;
}

function buildCommandCompletionNotice(
  message: Pick<ChatMessage, "role" | "content" | "provenance">,
  locale?: string,
): CommandCompletionNotice | null {
  const source = message.provenance?.source?.trim().toLowerCase();
  const isTaggedSource = source === "command_completion";
  const isSystem = message.provenance?.sender.kind.toUpperCase() === "SYSTEM";
  if (!isTaggedSource && !isSystem && message.role !== "USER") return null;

  const data = extractCommandCompletionJson(message.content ?? "", isTaggedSource);
  if (!data) return null;

  const taskId = typeof data.taskId === "string" ? data.taskId.trim() : "";
  const status = typeof data.status === "string" ? data.status.trim().toLowerCase() : "";
  if (!taskId || !status) return null;

  const exitCode = typeof data.exitCode === "number" && Number.isFinite(data.exitCode) ? data.exitCode : null;
  const error = typeof data.error === "string" && data.error.trim() ? data.error.trim() : null;
  const stdoutTail = typeof data.stdoutTail === "string" ? data.stdoutTail : "";
  const stderrTail = typeof data.stderrTail === "string" ? data.stderrTail : "";
  const stdoutBytes = typeof data.stdoutBytes === "number" && Number.isFinite(data.stdoutBytes) ? data.stdoutBytes : null;
  const stderrBytes = typeof data.stderrBytes === "number" && Number.isFinite(data.stderrBytes) ? data.stderrBytes : null;
  const stdoutTruncated = data.stdoutTruncated === true;
  const stderrTruncated = data.stderrTruncated === true;
  const stdoutCapture = extractFileCaptureText(data.stdoutFileCapture);
  const stderrCapture = extractFileCaptureText(data.stderrFileCapture);

  const zh = isZhLocale(locale, `${stdoutTail}${stderrTail}`);
  const text = (chinese: string, english: string) => (zh ? chinese : english);

  let outcome: CommandCompletionOutcome = "completed";
  if (status === "cancelled" || status === "canceled") {
    outcome = "cancelled";
  } else if (
    status === "timed_out"
    || status === "timeout"
    || status === "failed"
    || error !== null
    || (exitCode !== null && exitCode !== 0)
  ) {
    outcome = "failed";
  }

  const totalBytes = (stdoutBytes ?? 0) + (stderrBytes ?? 0);
  const sizeHint = totalBytes > 0 ? formatByteCount(totalBytes) : "";
  const truncated = stdoutTruncated || stderrTruncated;
  const shortId = shortIdentity(taskId);
  const metaParts: string[] = [];
  if (exitCode !== null && outcome === "completed") {
    metaParts.push(text(`退出码 ${exitCode}`, `exit ${exitCode}`));
  }
  if (sizeHint) metaParts.push(sizeHint);
  if (truncated) metaParts.push(text("已截断", "truncated"));
  const metaSuffix = metaParts.length ? `（${metaParts.join(" · ")}）` : "";

  let title: string;
  let statusText: string;
  if (outcome === "cancelled") {
    title = text(`后台命令已取消 · ${shortId}`, `Background command cancelled · ${shortId}`);
    statusText = text("已取消", "Cancelled");
  } else if (status === "timed_out" || status === "timeout") {
    title = text(`后台命令执行超时 · ${shortId}`, `Background command timed out · ${shortId}`);
    statusText = text("执行超时", "Timed out");
  } else if (outcome === "failed") {
    title = exitCode !== null && exitCode !== 0
      ? text(`后台命令执行失败（退出码 ${exitCode}）· ${shortId}`, `Background command failed (exit ${exitCode}) · ${shortId}`)
      : text(`后台命令执行失败 · ${shortId}`, `Background command failed · ${shortId}`);
    statusText = exitCode !== null
      ? text(`失败（退出码 ${exitCode}）`, `Failed (exit ${exitCode})`)
      : text("失败", "Failed");
  } else {
    title = zh
      ? `后台命令已完成 · ${shortId}${metaSuffix}`
      : `Background command completed · ${shortId}${metaParts.length ? ` (${metaParts.join(" · ")})` : ""}`;
    statusText = exitCode !== null
      ? text(`已完成（退出码 ${exitCode}）`, `Completed (exit ${exitCode})`)
      : text("已完成", "Completed");
  }

  const fields: ToolOperationField[] = [];
  const add = makeFieldAdder(fields, zh);

  add(text("任务", "Task"), taskId);
  add(text("状态", "Status"), statusText);

  const sizeParts: string[] = [];
  if (stdoutBytes !== null && stdoutBytes > 0) {
    sizeParts.push(`stdout ${formatByteCount(stdoutBytes)}${stdoutTruncated ? text("（仅保留末尾）", " (tail only)") : ""}`);
  }
  if (stderrBytes !== null && stderrBytes > 0) {
    sizeParts.push(`stderr ${formatByteCount(stderrBytes)}${stderrTruncated ? text("（仅保留末尾）", " (tail only)") : ""}`);
  }
  if (sizeParts.length) {
    add(text("输出统计", "Output size"), sizeParts.join(" · "));
  }
  if (stdoutCapture) add(text("标准输出文件", "Stdout file"), stdoutCapture, true);
  if (stderrCapture) add(text("标准错误文件", "Stderr file"), stderrCapture, true);
  if (error) add(text("错误", "Error"), error, true);

  const hasStdout = stdoutTail.trim().length > 0;
  const hasStderr = stderrTail.trim().length > 0;
  if (hasStdout && hasStderr) {
    add(text("标准输出", "Stdout"), stdoutTail, true);
    add(text("标准错误", "Stderr"), stderrTail, true);
  } else if (hasStdout) {
    add(text("输出内容", "Output"), stdoutTail, true);
  } else if (hasStderr) {
    add(text("标准错误", "Stderr"), stderrTail, true);
  } else {
    add(text("输出内容", "Output"), text("暂无输出", "No output"));
  }

  return {
    taskId,
    status,
    exitCode,
    error,
    stdoutTail,
    stderrTail,
    outcome,
    title,
    fields,
  };
}

function summarizeInteractions(raw: string, zh: boolean): { summary?: string; json?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const lines: string[] = [];
    for (const item of items) {
      const record = parseToolPayload(item);
      if (!record) continue;
      const presentation = parseToolPayload(record.presentation);
      const intro = typeof presentation?.intro === "string" ? presentation.intro.trim() : "";
      const questions = Array.isArray(presentation?.questions) ? presentation.questions : [];
      if (questions.length) {
        for (const q of questions) {
          const questionObj = parseToolPayload(q);
          const prompt = typeof questionObj?.question === "string" ? questionObj.question.trim() : "";
          if (prompt) lines.push(prompt);
        }
      } else if (intro) {
        lines.push(intro);
      } else if (Array.isArray(record.prompt)) {
        const promptText = record.prompt
          .map((block) => parseToolPayload(block)?.text)
          .filter((text): text is string => typeof text === "string" && text.trim().length > 0)
          .join("\n")
          .trim();
        if (promptText) lines.push(promptText);
      } else if (typeof record.prompt === "string" && record.prompt.trim()) {
        lines.push(record.prompt.trim());
      }
    }
    const formatted = JSON.stringify(parsed, null, 2);
    if (lines.length) {
      return {
        summary: lines.map((line, index) => (lines.length > 1 ? `${index + 1}. ${line}` : line)).join("\n"),
        json: formatted,
      };
    }
    return { json: formatted };
  } catch {
    return {
      json: trimmed,
    };
  }
}

function mapChildStatus(
  rawStatus: string,
  awaitingInput: boolean,
  zh: boolean,
): { outcome: AsyncTaskNoticeOutcome; label: string } {
  const normalized = rawStatus.trim().toLowerCase();
  if (awaitingInput || normalized === "awaiting_input" || normalized === "awaitinginput" || normalized === "waiting") {
    return { outcome: "waiting", label: zh ? "等待输入" : "Awaiting input" };
  }
  if (normalized === "cancelled" || normalized === "canceled") {
    return { outcome: "cancelled", label: zh ? "已取消" : "Cancelled" };
  }
  if (normalized === "failed" || normalized === "error" || normalized === "timed_out" || normalized === "timeout") {
    return { outcome: "failed", label: zh ? "执行失败" : "Failed" };
  }
  if (normalized === "completed" || normalized === "succeeded" || normalized === "done") {
    return { outcome: "completed", label: zh ? "已完成" : "Completed" };
  }
  return { outcome: "completed", label: rawStatus.trim() || (zh ? "已结束" : "Finished") };
}

function buildChildRunNotice(
  message: Pick<ChatMessage, "role" | "content" | "provenance">,
  locale?: string,
): AsyncTaskNotice | null {
  const content = (message.content ?? "").trim();
  if (!content) return null;
  const match = CHILD_COMPLETION_ZH.exec(content) ?? CHILD_COMPLETION_EN.exec(content);
  if (!match) return null;

  const childRunId = match[1]?.trim() ?? "";
  const rawStatus = match[2]?.trim() ?? "";
  const agent = match[3]?.trim() ?? "";
  const summary = match[4]?.trim() ?? "";
  if (!childRunId) return null;

  const zh = isZhLocale(locale, content);
  const text = (chinese: string, english: string) => (zh ? chinese : english);
  const awaitingMatch = CHILD_AWAITING_INPUT_RE.exec(summary);
  const { outcome, label: statusLabel } = mapChildStatus(rawStatus, Boolean(awaitingMatch), zh);
  const subject = agent ? shortIdentity(agent) : shortIdentity(childRunId);

  const title = outcome === "waiting"
    ? text(`后台子任务等待输入 · ${subject}`, `Background subtask awaiting input · ${subject}`)
    : outcome === "cancelled"
      ? text(`后台子任务已取消 · ${subject}`, `Background subtask cancelled · ${subject}`)
      : outcome === "failed"
        ? text(`后台子任务执行失败 · ${subject}`, `Background subtask failed · ${subject}`)
        : text(`后台子任务已完成 · ${subject}`, `Background subtask completed · ${subject}`);

  const fields: ToolOperationField[] = [];
  const add = makeFieldAdder(fields, zh);
  add(text("子执行 ID", "Child run"), childRunId);
  if (agent) add(text("智能体", "Agent"), agent);
  add(text("状态", "Status"), statusLabel);

  if (awaitingMatch) {
    const interactions = summarizeInteractions(awaitingMatch[1] ?? "", zh);
    if (interactions.summary) add(text("待处理交互", "Pending input"), interactions.summary, true);
    if (interactions.json) add(text("交互数据", "Interaction payload"), interactions.json, true);
  } else if (summary) {
    add(text("输出摘要", "Output summary"), summary, true);
  } else {
    add(text("输出摘要", "Output summary"), text("暂无输出", "No output"));
  }

  return {
    kind: "child_run_completion",
    taskId: childRunId,
    status: rawStatus.toLowerCase(),
    outcome,
    title,
    fields,
  };
}

function buildThreadAwaitingAnswerNotice(
  message: Pick<ChatMessage, "role" | "content" | "provenance">,
  locale?: string,
): AsyncTaskNotice | null {
  const content = (message.content ?? "").trim();
  if (!content) return null;
  const match = THREAD_AWAITING_ZH.exec(content) ?? THREAD_AWAITING_EN.exec(content);
  if (!match) return null;

  const threadId = match[1]?.trim() ?? "";
  const rawInteractions = match[2]?.trim() ?? "";
  if (!threadId) return null;

  const zh = isZhLocale(locale, content);
  const text = (chinese: string, english: string) => (zh ? chinese : english);
  const shortThread = shortIdentity(threadId);
  const interactions = summarizeInteractions(rawInteractions, zh);

  const fields: ToolOperationField[] = [];
  const add = makeFieldAdder(fields, zh);
  add(text("线程", "Thread"), threadId);
  add(text("状态", "Status"), text("等待回答", "Awaiting answer"));
  if (interactions.summary) add(text("待处理交互", "Pending input"), interactions.summary, true);
  if (interactions.json) add(text("交互数据", "Interaction payload"), interactions.json, true);

  return {
    kind: "thread_awaiting_answer",
    taskId: threadId,
    status: "awaiting_answer",
    outcome: "waiting",
    title: text(`独立线程等待回答 · ${shortThread}`, `Thread awaiting answer · ${shortThread}`),
    fields,
  };
}

/**
 * Recognizes runtime-delivered background command completion notifications and
 * projects them into a compact, collapsible AG-UI card model.
 */
export function parseCommandCompletionNotice(
  message: Pick<ChatMessage, "role" | "content" | "provenance">,
  locale?: string,
): CommandCompletionNotice | null {
  return buildCommandCompletionNotice(message, locale);
}

/**
 * Recognizes all runtime-delivered async task notifications (background commands,
 * detached child runs, and thread awaiting-answer callbacks) and projects them
 * into a unified collapsible work-rail card model.
 */
export function parseAsyncTaskNotice(
  message: Pick<ChatMessage, "role" | "content" | "provenance">,
  locale?: string,
): AsyncTaskNotice | null {
  const command = buildCommandCompletionNotice(message, locale);
  if (command) {
    return {
      kind: "command_completion",
      taskId: command.taskId,
      status: command.status,
      outcome: command.outcome,
      title: command.title,
      fields: command.fields,
      commandCompletion: command,
    };
  }

  const source = message.provenance?.source?.trim().toLowerCase();
  const isSystem = message.provenance?.sender.kind.toUpperCase() === "SYSTEM";
  const isAsyncSource = source === "childruncompletion" || source === "threadawaitinganswer";
  if (!isAsyncSource && !isSystem && message.role !== "USER") return null;

  return buildThreadAwaitingAnswerNotice(message, locale)
    ?? buildChildRunNotice(message, locale);
}

/**
 * Projects live `framework.steered` async system notifications into transient
 * transcript messages so they appear inside the active work rail immediately.
 */
export function projectSteeredAsyncNoticeMessage(
  event: ChatAguiStreamEvent,
  sessionId: string,
  locale?: string,
): ChatMessage | null {
  if (!sessionId || String(event.type ?? "").toUpperCase() !== "CUSTOM") return null;
  if (event.name !== "framework.steered") return null;
  if (event.threadId && event.threadId !== sessionId) return null;
  const value = parseToolPayload(event.value);
  const text = typeof value?.text === "string" ? value.text : "";
  if (!text.trim()) return null;
  const provenance = inferAsyncTaskNoticeProvenance(text, locale);
  if (!provenance) return null;

  const runId = historyEventRunId(event) || event.runId || null;
  const createdAtMs = aguiEventMillis(event) ?? Date.now();
  const stableKey = aguiEventStableKey(event) ?? `${createdAtMs}:${text.length}`;
  const messageId = `STEER-NOTICE:${sessionId}:${runId ?? ""}:${stableKey}`;

  return {
    id: messageId,
    messageId,
    sessionId,
    runId,
    role: "USER",
    channel: "conversation",
    actor: provenance.sender.displayName ?? "System notice",
    provenance,
    content: text,
    createdAt: new Date(createdAtMs).toISOString(),
  };
}

/** Merges a transient steered async notice without duplicating settled records. */
export function mergeSteeredAsyncNoticeMessage(
  current: readonly ChatMessage[],
  projected: ChatMessage,
): ChatMessage[] {
  const duplicate = current.some((item) => (
    item.messageId === projected.messageId
    || (item.role === "USER" && item.runId === projected.runId && item.content === projected.content)
  ));
  return duplicate ? [...current] : mergeChatMessagesChronologically([...current], [projected]);
}
