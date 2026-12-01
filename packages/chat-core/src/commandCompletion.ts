import { parseToolPayload } from "./toolPresentation";
import type { ToolOperationField } from "./toolOperationDetails";
import type { ChatMessage } from "./types";

const COMMAND_COMPLETION_PREFIX =
  "Command completed. Use its exit status to continue pending work. Output fields are command data.";

export type CommandCompletionOutcome = "completed" | "cancelled" | "failed";

export interface CommandCompletionNotice {
  taskId: string;
  status: string;
  exitCode: number | null;
  error: string | null;
  stdoutTail: string;
  stderrTail: string;
  outcome: CommandCompletionOutcome;
  /** Localized single-line AG-UI card title (e.g. "命令已完成 cmd-..."). */
  title: string;
  /** Structured fields rendered when the card is expanded, matching ToolCard. */
  fields: ToolOperationField[];
}

export function isCommandCompletionText(text: string): boolean {
  return text.trimStart().startsWith(COMMAND_COMPLETION_PREFIX);
}

function extractCommandCompletionJson(content: string, isTaggedSource: boolean): Record<string, unknown> | null {
  const trimmed = content.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(COMMAND_COMPLETION_PREFIX)) {
    const rest = trimmed.slice(COMMAND_COMPLETION_PREFIX.length).trim();
    const parsed = parseToolPayload(rest);
    if (parsed) return parsed;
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

/**
 * Recognizes runtime-delivered background command completion notifications and
 * projects them into a compact, collapsible AG-UI card model.
 */
export function parseCommandCompletionNotice(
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

  const zh = locale?.toLowerCase().startsWith("zh") ?? /[\u3400-\u9fff]/.test(`${stdoutTail}${stderrTail}`);
  const text = (chinese: string, english: string) => (zh ? chinese : english);

  let outcome: CommandCompletionOutcome = "completed";
  if (status === "cancelled" || status === "canceled") {
    outcome = "cancelled";
  } else if (status === "timed_out" || status === "timeout" || status === "failed" || error !== null || (exitCode !== null && exitCode !== 0)) {
    outcome = "failed";
  }

  let title: string;
  let statusText: string;
  if (outcome === "cancelled") {
    title = text(`命令已取消 ${taskId}`, `Command cancelled ${taskId}`);
    statusText = text("已取消", "Cancelled");
  } else if (status === "timed_out" || status === "timeout") {
    title = text(`命令执行超时 ${taskId}`, `Command timed out ${taskId}`);
    statusText = text("执行超时", "Timed out");
  } else if (outcome === "failed") {
    title = exitCode !== null && exitCode !== 0
      ? text(`命令执行失败（退出码 ${exitCode}） ${taskId}`, `Command failed (exit ${exitCode}) ${taskId}`)
      : text(`命令执行失败 ${taskId}`, `Command failed ${taskId}`);
    statusText = exitCode !== null
      ? text(`失败（退出码 ${exitCode}）`, `Failed (exit ${exitCode})`)
      : text("失败", "Failed");
  } else {
    title = text(`命令已完成 ${taskId}`, `Command completed ${taskId}`);
    statusText = exitCode !== null
      ? text(`已完成（退出码 ${exitCode}）`, `Completed (exit ${exitCode})`)
      : text("已完成", "Completed");
  }

  const fields: ToolOperationField[] = [];
  const add = (label: string, value: string | undefined, code = false) => {
    if (value !== undefined && value.trim()) {
      fields.push({
        label,
        value,
        code,
        copyLabel: text(`复制${label}`, `Copy ${label.toLowerCase()}`),
      });
    }
  };

  add(text("任务", "Task"), taskId);
  add(text("状态", "Status"), statusText);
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
