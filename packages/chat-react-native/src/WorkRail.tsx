import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import {
  aguiEventRunId,
  aguiReasoningEffort,
  aguiWorkElapsedMilliseconds,
  buildAguiRunNotices,
  buildAguiUserWorkCards,
  chatErrorPresentation,
  compactionBlockLabel,
  currentAguiTerminalEvent,
  defaultHistoryLabels,
  detectToolPresentationLocale,
  extractWorkTodosFromAguiCards,
  extractWorkTodosFromHistoryMessages,
  extractWorkTodosFromTimelineItems,
  historyEventRunId,
  historyRunFailure,
  historyToolResult,
  historyWorkCompleted,
  isAguiCancellationEvent,
  isAguiPresentationFailureEvent,
  parseAsyncTaskNotice,
  summarizeReasoning,
  WorkElapsedClock,
  workTimelineElapsedMilliseconds,
  type AguiRunNotice,
  type AguiUserWorkCard,
  type ChatAguiStreamEvent,
  type ChatHistoryLabels,
  type ChatMessage,
  type ChatToolWorkLabels,
  type ChatUserInputRequest,
  type ChatWorkRailLabels,
  type ToolGroupWorkCard,
  type ToolWorkCard,
  type TranscriptWorkRun,
  type WorkTodoSummary,
} from "@personai/agent-ui-chat-core/headless";
import { Markdown } from "./Markdown";
import { AsyncTaskNoticeNativeCard } from "./MessageBubble";
import { ToolCard } from "./ToolCard";
import {
  chatMetaTextStyle,
  chatTextStyle,
  resolveChatTheme,
  type ChatReactNativeTheme,
} from "./theme";

export function formatAguiDuration(milliseconds: number): string {
  if (milliseconds < 1000) return "<1s";
  const totalSeconds = Math.max(1, Math.round(milliseconds / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) return seconds ? `${totalMinutes}m ${seconds}s` : `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

export const defaultNativeWorkRailLabels: ChatWorkRailLabels = {
  ariaLabel: "Agent work",
  preparing: "Preparing request…",
  responding: "Drafting response…",
  thinking: "Thinking…",
  workedFor: (duration) => `Work completed ${duration}`,
  workingFor: (duration) => `Working for ${duration}`,
  failed: "Run failed",
  notices: {
    mcpUnavailable: "MCP integration unavailable",
    presentationIncomplete: "Presentation replay is incomplete",
    presentationIncompleteDetail: "Some output could not be displayed or saved. The execution result is reported separately.",
    traceId: (traceId) => `Trace ID: ${traceId}`,
    viewTrace: "View trace",
    compactionRequested: "Preparing to compact context…",
    compactionStarted: "Compacting context…",
    compactionCompleted: "Context compacted",
    compactionFailed: "Context compaction failed",
    compactionInterrupted: "Run ended before compaction completion was reported",
    toolSchemaOverBudget: "Tool definitions exceed the context budget",
    toolSchemaBudget: (actual, limit, count) =>
      `Tool definitions use about ${actual.toLocaleString()} tokens, exceeding the ${limit.toLocaleString()} limit (${count.toLocaleString()} tools).`,
    toolSchemaBudgetHint: "Reduce exposed tools or increase the Tool Schema budget.",
  },
};

const DEFAULT_TOOL_LABELS: Required<
  Pick<
    ChatToolWorkLabels,
    | "ariaLabel"
    | "group"
    | "reasoningCaptured"
    | "reasoningThinking"
    | "reasoningAria"
    | "emptyReasoning"
  >
> = {
  ariaLabel: "Tool run steps",
  group: (count: number) => `${count} ${count === 1 ? "tool call" : "tool calls"}`,
  reasoningCaptured: "Reasoning captured.",
  reasoningThinking: "Thinking...",
  reasoningAria: "Thinking",
  emptyReasoning: "No reasoning content was produced.",
};

function toolCardStatus(card: ToolWorkCard, statusFailed = false): string {
  if (card.ended || (!card.started && card.result)) {
    return statusFailed ? "Failed" : "Completed";
  }
  return card.started ? "Running" : "Pending";
}

function isChineseTodoLocale(labels?: ChatWorkRailLabels, locale?: string): boolean {
  const detected = detectToolPresentationLocale(locale, [
    labels?.ariaLabel,
    labels?.thinking,
    labels?.preparing,
    labels?.responding,
  ]);
  return detected.toLowerCase().startsWith("zh");
}

function todoStepsText(summary: WorkTodoSummary, labels?: ChatWorkRailLabels, locale?: string): string {
  if (labels?.todoSteps) return labels.todoSteps(summary.completed, summary.total);
  return isChineseTodoLocale(labels, locale)
    ? `${summary.completed}/${summary.total} 步`
    : `${summary.completed}/${summary.total} steps`;
}

export function WorkTodoSummaryButton({
  summary,
  expanded,
  onToggle,
  labels,
  locale,
  theme: themeOverride,
}: {
  summary: WorkTodoSummary;
  expanded: boolean;
  onToggle: () => void;
  labels?: ChatWorkRailLabels;
  locale?: string;
  theme?: Partial<ChatReactNativeTheme>;
}): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const title = labels?.todoTitle ?? (isChineseTodoLocale(labels, locale) ? "待办步骤" : "Task steps");
  const label = todoStepsText(summary, labels, locale);
  const allDone = summary.total > 0 && summary.completed >= summary.total;
  return (
    <Pressable
      accessibilityLabel={`${title}: ${label}`}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      onPress={onToggle}
      style={{
        alignItems: "center",
        backgroundColor: expanded ? theme.assistantBubbleColor : theme.surfaceColor,
        borderColor: theme.borderColor,
        borderRadius: 999,
        borderWidth: 1,
        flexDirection: "row",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 4,
      }}
    >
      <Text style={{ color: allDone ? theme.primaryColor : theme.mutedTextColor, fontSize: 12, fontWeight: "700" }}>
        {allDone ? "✓" : "○"}
      </Text>
      <Text style={[chatMetaTextStyle(theme), { color: theme.textColor }]}>{label}</Text>
    </Pressable>
  );
}

export function WorkTodoCard({
  summary,
  active = false,
  showHeader = false,
  labels,
  locale,
  theme: themeOverride,
}: {
  summary: WorkTodoSummary;
  active?: boolean;
  showHeader?: boolean;
  labels?: ChatWorkRailLabels;
  locale?: string;
  theme?: Partial<ChatReactNativeTheme>;
}): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const title = labels?.todoTitle ?? (isChineseTodoLocale(labels, locale) ? "待办步骤" : "Task steps");
  const label = todoStepsText(summary, labels, locale);
  const allDone = summary.total > 0 && summary.completed >= summary.total;
  return (
    <View
      accessibilityLabel={title}
      style={{
        backgroundColor: theme.surfaceColor,
        borderColor: active ? theme.primaryColor : theme.borderColor,
        borderRadius: theme.borderRadius,
        borderWidth: 1,
        gap: 6,
        marginTop: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
      }}
    >
      {showHeader ? (
        <View style={{ alignItems: "center", flexDirection: "row", gap: 6 }}>
          <Text style={{ color: allDone ? theme.primaryColor : theme.mutedTextColor, fontSize: 12, fontWeight: "700" }}>
            {allDone ? "✓" : "•"}
          </Text>
          <Text style={[chatMetaTextStyle(theme), { color: theme.textColor, fontWeight: "600" }]}>
            {label}
          </Text>
        </View>
      ) : null}
      {summary.items.map((item) => {
        const glyph = item.status === "completed"
          ? "✓"
          : item.status === "failed"
            ? "✕"
            : item.status === "cancelled"
              ? "⊘"
              : item.status === "in_progress"
                ? "•"
                : "○";
        const color = item.status === "completed"
          ? theme.primaryColor
          : item.status === "failed"
            ? theme.dangerColor
            : item.status === "in_progress"
              ? theme.textColor
              : theme.mutedTextColor;
        return (
          <View key={item.id} style={{ alignItems: "flex-start", flexDirection: "row", gap: 8 }}>
            <Text style={{ color, fontSize: 12, fontWeight: "700", width: 14 }}>{glyph}</Text>
            <Text
              style={[
                chatTextStyle(theme),
                {
                  color: item.status === "cancelled" ? theme.mutedTextColor : theme.textColor,
                  flex: 1,
                  fontSize: 13,
                  lineHeight: 19,
                },
              ]}
            >
              {item.content}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

export function ReasoningCard({
  card,
  labels = defaultNativeWorkRailLabels,
  unfolded = false,
  theme: themeOverride,
}: {
  card: Extract<AguiUserWorkCard, { kind: "reasoning" }>["value"];
  labels?: ChatWorkRailLabels;
  unfolded?: boolean;
  theme?: Partial<ChatReactNativeTheme>;
}): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const [expanded, setExpanded] = useState(false);
  const toolCopy = { ...DEFAULT_TOOL_LABELS, ...labels.tool };
  const summary =
    summarizeReasoning(card) ||
    (card.ended ? toolCopy.reasoningCaptured : toolCopy.reasoningThinking);
  const detail = card.summary;

  if (unfolded) {
    return (
      <View accessibilityLabel={toolCopy.reasoningAria} style={{ gap: 4, marginVertical: 2 }}>
        <Markdown content={detail || summary} theme={theme} />
      </View>
    );
  }

  return (
    <View style={{ marginVertical: 2 }}>
      <Pressable
        accessibilityLabel={toolCopy.reasoningAria}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={{ alignItems: "center", flexDirection: "row", gap: 8, paddingVertical: 6 }}
      >
        <Text style={{ color: theme.mutedTextColor, fontSize: 13, fontWeight: "600", width: 14 }}>
          {card.ended ? "◇" : "•"}
        </Text>
        <Text numberOfLines={2} style={[chatMetaTextStyle(theme), { color: theme.textColor, flex: 1 }]}>
          {summary}
        </Text>
        <Text style={{ color: theme.mutedTextColor, fontSize: 12 }}>{expanded ? "▾" : "▸"}</Text>
      </Pressable>
      {expanded && detail ? (
        <View style={{ paddingBottom: 6, paddingLeft: 22, paddingRight: 8 }}>
          <Markdown content={detail} theme={theme} />
        </View>
      ) : null}
    </View>
  );
}

export function ToolGroupCard({
  card,
  labels = defaultNativeWorkRailLabels,
  statusLabels,
  failedStatuses,
  locale,
  autoExpanded = false,
  theme: themeOverride,
}: {
  card: ToolGroupWorkCard;
  labels?: ChatWorkRailLabels;
  statusLabels?: Record<string, string>;
  failedStatuses?: Record<string, boolean>;
  locale?: string;
  autoExpanded?: boolean;
  theme?: Partial<ChatReactNativeTheme>;
}): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const toolCopy = { ...DEFAULT_TOOL_LABELS, ...labels.tool };
  const toolCards = card.toolCards.filter((toolCard) => toolCard.started);
  const [expanded, setExpanded] = useState(autoExpanded);

  useEffect(() => {
    setExpanded(autoExpanded);
  }, [autoExpanded]);

  if (!toolCards.length) return null;
  if (toolCards.length === 1) {
    const tool = toolCards[0]!;
    return (
      <ToolCard
        args={tool.args}
        labels={labels}
        locale={locale}
        result={tool.result}
        status={toolCardStatus(tool, Boolean(failedStatuses?.[tool.id]))}
        statusFailed={failedStatuses?.[tool.id]}
        statusLabel={statusLabels?.[tool.id]}
        subagentName={tool.subagentName}
        theme={theme}
        toolCallId={tool.toolCallId}
        toolName={tool.toolName}
      />
    );
  }
  const summary = toolCopy.group(toolCards.length);
  return (
    <View style={{ marginVertical: 2 }}>
      <Pressable
        accessibilityLabel={toolCopy.ariaLabel}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={{ alignItems: "center", flexDirection: "row", gap: 8, paddingVertical: 6 }}
      >
        <Text style={{ color: theme.mutedTextColor, fontSize: 13, fontWeight: "600", width: 14 }}>
          ≡
        </Text>
        <Text style={[chatTextStyle(theme), { flex: 1, fontWeight: "600" }]}>{summary}</Text>
        <Text style={{ color: theme.mutedTextColor, fontSize: 12 }}>{expanded ? "▾" : "▸"}</Text>
      </Pressable>
      {expanded ? (
        <View style={{ paddingLeft: 14 }}>
          {toolCards.map((tool) => (
            <ToolCard
              key={tool.id}
              args={tool.args}
              labels={labels}
              locale={locale}
              nested
              result={tool.result}
              status={toolCardStatus(tool, Boolean(failedStatuses?.[tool.id]))}
              statusFailed={failedStatuses?.[tool.id]}
              statusLabel={statusLabels?.[tool.id]}
              subagentName={tool.subagentName}
              theme={theme}
              toolCallId={tool.toolCallId}
              toolName={tool.toolName}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function RunErrorDetails({
  raw,
  fallback,
  code,
  theme,
}: {
  raw: string;
  fallback: string;
  code?: string;
  theme: ChatReactNativeTheme;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const error = chatErrorPresentation(raw, fallback, code);
  const detailsLabel = /[\u3400-\u9fff]/.test(fallback) ? "错误详情" : "Error details";
  return (
    <View style={{ gap: 4 }}>
      <Text selectable style={[chatMetaTextStyle(theme), { color: theme.textColor }]}>
        {error.summary}
      </Text>
      {error.details ? (
        <View style={{ gap: 4 }}>
          <Pressable onPress={() => setOpen((value) => !value)}>
            <Text style={[chatMetaTextStyle(theme), { color: theme.primaryColor }]}>
              {detailsLabel} {open ? "▾" : "▸"}
            </Text>
          </Pressable>
          {open ? (
            <Text selectable style={[chatMetaTextStyle(theme), { fontFamily: "monospace" }]}>
              {error.details}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function AguiRunNotices({
  notices,
  labels,
  theme,
}: {
  notices: AguiRunNotice[];
  labels: ChatWorkRailLabels;
  theme: ChatReactNativeTheme;
}): ReactNode {
  const [expandedCompaction, setExpandedCompaction] = useState<Record<number, boolean>>({});
  const copy = { ...defaultNativeWorkRailLabels.notices, ...labels.notices };
  if (!notices.length) return null;
  return (
    <View style={{ gap: 6, marginTop: 4 }}>
      {notices.map((notice, index) => {
        let pending = false;
        let failed = false;
        let title: string;
        let detail = "";
        let hint = "";
        if (notice.kind === "compaction") {
          pending = notice.status === "requested" || notice.status === "started";
          failed = notice.status === "failed";
          title = {
            requested: copy.compactionRequested ?? "Preparing to compact context…",
            started: copy.compactionStarted ?? "Compacting context…",
            completed: copy.compactionCompleted ?? "Context compacted",
            failed: copy.compactionFailed ?? "Context compaction failed",
            interrupted: copy.compactionInterrupted ?? "Run ended before compaction completion was reported",
          }[notice.status];
          detail = notice.code;
        } else if (notice.kind === "integrationWarning") {
          title = copy.mcpUnavailable ?? "MCP integration unavailable";
          detail = notice.message || notice.code;
        } else if (notice.kind === "runStopped") {
          title = labels.stopped ?? "Run stopped";
          detail = notice.message;
        } else {
          failed = true;
          title = labels.failed ?? defaultNativeWorkRailLabels.failed!;
          detail = notice.message || notice.code;
          if (notice.code === "AGENT_AGUI_REPLAY_INCOMPLETE") {
            title = copy.presentationIncomplete ?? "Presentation replay is incomplete";
            detail = copy.presentationIncompleteDetail ?? "";
          } else if (notice.code.toLowerCase() === "tool_schema_over_budget") {
            title = copy.toolSchemaOverBudget ?? "Tool definitions exceed the context budget";
            const budget = notice.toolSchemaBudget;
            detail = budget && copy.toolSchemaBudget
              ? copy.toolSchemaBudget(budget.estimatedTokens, budget.limitTokens, budget.toolCount)
              : "";
            hint = copy.toolSchemaBudgetHint ?? "";
          }
        }
        const compactionOpen = Boolean(expandedCompaction[index]);
        return (
          <View
            key={
              notice.kind === "integrationWarning"
                ? notice.id
                : notice.kind === "runError" || notice.kind === "runStopped"
                  ? `${notice.kind}:${notice.code}`
                  : `${notice.kind}:${index}`
            }
            style={{
              backgroundColor: theme.surfaceColor,
              borderColor: failed ? theme.dangerColor : theme.borderColor,
              borderRadius: theme.borderRadius,
              borderWidth: 1,
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 8,
            }}
          >
            {notice.kind === "compaction" && !pending ? (
              <View style={{ gap: 4 }}>
                <Pressable
                  onPress={() => setExpandedCompaction((prev) => ({ ...prev, [index]: !compactionOpen }))}
                  style={{ alignItems: "center", flexDirection: "row", justifyContent: "space-between" }}
                >
                  <Text style={[chatMetaTextStyle(theme), { color: theme.textColor, fontWeight: "600" }]}>
                    {title}
                  </Text>
                  <Text style={chatMetaTextStyle(theme)}>{compactionOpen ? "▾" : "▸"}</Text>
                </Pressable>
                {compactionOpen ? (
                  notice.blocks?.length ? (
                    <View style={{ gap: 2 }}>
                      {notice.blocks.map((block) => (
                        <Text key={block.id} style={chatMetaTextStyle(theme)}>
                          • {copy.compactionBlock?.(block) ?? compactionBlockLabel(block)}
                        </Text>
                      ))}
                    </View>
                  ) : (
                    <Text style={chatMetaTextStyle(theme)}>
                      {notice.blocks
                        ? copy.compactionNoChanges ?? "No memory blocks needed compaction."
                        : copy.compactionDetailsUnavailable ?? "Block details were not recorded for this compaction."}
                    </Text>
                  )
                ) : null}
              </View>
            ) : (
              <Text style={[chatMetaTextStyle(theme), { color: failed ? theme.dangerColor : theme.textColor, fontWeight: "600" }]}>
                {title}
              </Text>
            )}
            {detail ? (
              <RunErrorDetails
                code={notice.kind === "runError" || notice.kind === "runStopped" ? notice.code : undefined}
                fallback={labels.failed ?? "Run failed"}
                raw={detail}
                theme={theme}
              />
            ) : null}
            {notice.kind === "runError" && notice.diagnostic ? (
              <Text selectable style={[chatMetaTextStyle(theme), { fontFamily: "monospace" }]}>
                {(copy.traceId ?? defaultNativeWorkRailLabels.notices!.traceId!)(notice.diagnostic.traceId)}
              </Text>
            ) : null}
            {hint ? <Text style={chatMetaTextStyle(theme)}>{hint}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

export function StructuredMessageDetails({
  message,
  workOnly = false,
  showReasoningCards = true,
  labels,
  hasRunError = false,
  historyLabels = defaultHistoryLabels,
  locale,
  theme: themeOverride,
}: {
  message: ChatMessage;
  workOnly?: boolean;
  showReasoningCards?: boolean;
  labels?: ChatWorkRailLabels;
  hasRunError?: boolean;
  historyLabels?: ChatHistoryLabels;
  locale?: string;
  theme?: Partial<ChatReactNativeTheme>;
}): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const view = message.history;
  if (!view) return null;
  const reasoning = view.message.content
    .filter((block) => block.type === "Reasoning")
    .map((block) => ("text" in block ? block.text : ""))
    .join("");
  const blocks = view.message.content.filter(
    (block) => block.type === "Json" || block.type === "Media" || block.type === "Resource",
  );
  const showError = !workOnly && message.role === "ASSISTANT" && Boolean(historyRunFailure(view.run)) && !hasRunError;
  if (workOnly ? (!showReasoningCards || !reasoning.trim()) && !view.tools.length : !blocks.length && view.message.structured == null && !showError) {
    return null;
  }
  return (
    <View style={{ gap: 4, marginVertical: 2 }}>
      {workOnly && showReasoningCards && reasoning ? (
        <ReasoningCard
          card={{
            content: reasoning,
            endMillis: view.step?.finishedAtMs ?? null,
            ended: view.message.status !== "Running",
            firstMillis: view.message.createdAtMs,
            id: `${message.messageId}:reasoning`,
            runId: message.runId ?? "",
            summary: reasoning,
            toolCards: [],
          }}
          labels={labels}
          theme={theme}
        />
      ) : null}
      {!workOnly
        ? blocks.map((block, index) => (
            <Text
              key={index}
              selectable
              style={[
                chatMetaTextStyle(theme),
                block.type === "Json" ? { fontFamily: "monospace" } : null,
              ]}
            >
              {block.type === "Json"
                ? JSON.stringify(block.value, null, 2)
                : block.name ?? (block.type === "Resource" ? block.uri : block.mimeType)}
            </Text>
          ))
        : null}
      {!workOnly && view.message.structured != null ? (
        <Text selectable style={[chatMetaTextStyle(theme), { fontFamily: "monospace" }]}>
          {JSON.stringify(view.message.structured, null, 2)}
        </Text>
      ) : null}
      {workOnly
        ? view.tools.map((tool) => (
            <ToolCard
              key={tool.id}
              args={tool.arguments}
              labels={labels}
              locale={locale}
              result={historyToolResult(tool)}
              status={tool.status}
              statusLabel={historyLabels.statuses[tool.status]}
              theme={theme}
              toolCallId={tool.id}
              toolName={tool.toolName}
            />
          ))
        : null}
      {showError ? (
        <RunErrorDetails
          fallback={labels?.failed ?? historyLabels.statuses.Failed}
          raw={view.run!.error!}
          theme={theme}
        />
      ) : null}
    </View>
  );
}

export function HistoryWorkRail({
  messages,
  labels = defaultNativeWorkRailLabels,
  historyLabels = defaultHistoryLabels,
  showReasoningCards = true,
  locale,
  theme: themeOverride,
}: {
  messages: ChatMessage[];
  labels?: ChatWorkRailLabels;
  historyLabels?: ChatHistoryLabels;
  showReasoningCards?: boolean;
  locale?: string;
  theme?: Partial<ChatReactNativeTheme>;
}): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const completed = historyWorkCompleted(messages);
  const [expanded, setExpanded] = useState(false);
  const [todoExpanded, setTodoExpanded] = useState(false);
  const todoSummary = useMemo(() => extractWorkTodosFromHistoryMessages(messages), [messages]);

  useEffect(() => {
    if (completed) {
      setExpanded(false);
      setTodoExpanded(false);
    }
  }, [completed]);

  const runs = messages.flatMap((message) => (message.history?.run ? [message.history.run] : []));
  const starts = runs.map((run) => run.startedAtMs);
  const ends = runs.flatMap((run) => (run.finishedAtMs == null ? [] : [run.finishedAtMs]));
  const duration = formatAguiDuration(starts.length && ends.length ? Math.max(...ends) - Math.min(...starts) : 0);
  const failed = runs.some((run) => run.status === "Failed");
  const interrupted = !failed && runs.some((run) => run.status === "Interrupted");
  const statusNotice = failed
    ? historyLabels.statuses.Failed
    : interrupted
      ? historyLabels.statuses.Interrupted
      : null;
  const summary = completed ? labels.workedFor(duration) : labels.workingFor(duration);

  return (
    <View accessibilityLabel={labels.ariaLabel} style={{ marginVertical: 4 }}>
      <View style={{ alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          style={{ alignItems: "center", flexDirection: "row", gap: 6, paddingVertical: 4 }}
        >
          <Text style={[chatMetaTextStyle(theme), { color: theme.textColor, fontWeight: "600" }]}>
            {summary}
          </Text>
          <Text style={chatMetaTextStyle(theme)}>{expanded ? "▾" : "▸"}</Text>
        </Pressable>
        {completed && todoSummary ? (
          <WorkTodoSummaryButton
            expanded={todoExpanded}
            labels={labels}
            locale={locale}
            onToggle={() => setTodoExpanded((value) => !value)}
            summary={todoSummary}
            theme={theme}
          />
        ) : null}
      </View>
      {completed && todoSummary && todoExpanded ? (
        <WorkTodoCard labels={labels} locale={locale} summary={todoSummary} theme={theme} />
      ) : null}
      {statusNotice ? (
        <View
          style={{
            backgroundColor: theme.surfaceColor,
            borderColor: failed ? theme.dangerColor : theme.borderColor,
            borderRadius: theme.borderRadius,
            borderWidth: 1,
            marginTop: 4,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}
        >
          <Text style={[chatMetaTextStyle(theme), { color: failed ? theme.dangerColor : theme.textColor, fontWeight: "600" }]}>
            {statusNotice}
          </Text>
        </View>
      ) : null}
      {expanded ? (
        <View style={{ gap: 2, marginTop: 4, paddingLeft: 8 }}>
          {messages.map((message) => {
            const notice = parseAsyncTaskNotice(message, locale);
            if (notice) {
              return <AsyncTaskNoticeNativeCard key={message.messageId} notice={notice} theme={theme} />;
            }
            return (
              <StructuredMessageDetails
                key={message.messageId}
                historyLabels={historyLabels}
                labels={labels}
                locale={locale}
                message={message}
                showReasoningCards={showReasoningCards}
                theme={theme}
                workOnly
              />
            );
          })}
        </View>
      ) : null}
      {!completed && todoSummary ? (
        <WorkTodoCard active labels={labels} locale={locale} showHeader summary={todoSummary} theme={theme} />
      ) : null}
    </View>
  );
}

export function AguiRunWorkRail({
  historyCovered = false,
  debugEvents = [],
  events = [],
  labels = defaultNativeWorkRailLabels,
  messageId,
  userInputRequests = [],
  timeline,
  renderMessage,
  historyLabels = defaultHistoryLabels,
  showReasoningCards = true,
  locale,
  theme: themeOverride,
}: {
  historyCovered?: boolean;
  debugEvents?: string[];
  events?: ChatAguiStreamEvent[];
  labels?: ChatWorkRailLabels;
  messageId?: string;
  userInputRequests?: ChatUserInputRequest[];
  timeline?: TranscriptWorkRun;
  renderMessage?: (message: ChatMessage) => ReactNode;
  historyLabels?: ChatHistoryLabels;
  showReasoningCards?: boolean;
  locale?: string;
  theme?: Partial<ChatReactNativeTheme>;
}): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const notices = useMemo(() => {
    const built = buildAguiRunNotices(events);
    const error = timeline?.messages.find(
      (message) =>
        historyRunFailure(message.history?.run) &&
        !events.some(
          (event) => isAguiCancellationEvent(event) && historyEventRunId(event) === message.runId,
        ),
    )?.history?.run?.error;
    if (error && !built.some((notice) => notice.kind === "runError" && notice.code !== "AGENT_AGUI_REPLAY_INCOMPLETE")) {
      built.push({ kind: "runError", code: "HISTORY_RUN_ERROR", message: error });
    }
    return built;
  }, [events, timeline]);

  const userCards = useMemo<AguiUserWorkCard[]>(
    () => buildAguiUserWorkCards(events).filter((card) => showReasoningCards || card.kind !== "reasoning"),
    [events, showReasoningCards],
  );
  const visibleTimelineItems = useMemo(
    () => timeline?.items.filter((item) => showReasoningCards || item.kind !== "reasoning") ?? [],
    [timeline, showReasoningCards],
  );
  const todoSummary = useMemo(
    () =>
      timeline
        ? extractWorkTodosFromTimelineItems(timeline.items)
        : extractWorkTodosFromAguiCards(userCards),
    [timeline, userCards],
  );
  const matchingUserInputRequests = useMemo(() => {
    const runCodes = new Set(events.map((event) => aguiEventRunId(event)));
    return userInputRequests.filter(
      (request) => runCodes.has(request.runId) || Boolean(messageId && request.assistantMessageId === messageId),
    );
  }, [events, messageId, userInputRequests]);
  const orderedWorkItems = useMemo(
    () =>
      userCards
        .map((card) => ({
          firstMillis: card.value.firstMillis,
          kind: "agui" as const,
          card,
        }))
        .sort((left, right) => left.firstMillis - right.firstMillis),
    [userCards],
  );
  const pendingUserInputRequest = matchingUserInputRequests.find((request) => request.status === "Pending");
  const reasoningEffort = useMemo(() => aguiReasoningEffort(events), [events]);
  const terminalEvent = useMemo(() => currentAguiTerminalEvent(events), [events]);
  const terminalSummary = useMemo(() => {
    if (!terminalEvent) return null;
    const stopped =
      isAguiCancellationEvent(terminalEvent) &&
      !notices.some((notice) => notice.kind === "runError" && notice.code !== "AGENT_AGUI_REPLAY_INCOMPLETE");
    return {
      duration: formatAguiDuration(aguiWorkElapsedMilliseconds(events)),
      failed: String(terminalEvent.type).toUpperCase() === "RUN_ERROR" && !stopped,
      stopped,
      runId: aguiEventRunId(terminalEvent),
    };
  }, [events, notices, terminalEvent]);
  const completed = timeline?.completed ?? (historyCovered || (Boolean(terminalSummary) && !pendingUserInputRequest));
  const waiting = timeline?.waitingAtMs !== undefined || Boolean(pendingUserInputRequest);
  const [expanded, setExpanded] = useState(!completed);
  const [todoExpanded, setTodoExpanded] = useState(false);

  const clockId = timeline?.id ?? messageId ?? aguiEventRunId(events[0] ?? {});
  const clock = useMemo(
    () =>
      new WorkElapsedClock(
        timeline
          ? workTimelineElapsedMilliseconds(timeline)
          : aguiWorkElapsedMilliseconds(events, Date.now(), pendingUserInputRequest?.requestedAt || undefined),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clockId],
  );
  const [elapsed, setElapsed] = useState(() => clock.elapsed());
  const duration = formatAguiDuration(elapsed);

  useEffect(() => {
    clock.setRunning(!completed && !waiting);
    setElapsed(clock.elapsed());
    if (completed || waiting) return;
    const timer = setInterval(() => setElapsed(clock.elapsed()), 1_000);
    return () => {
      clearInterval(timer);
      clock.setRunning(false);
    };
  }, [clock, completed, waiting]);

  useEffect(() => {
    setExpanded(!completed);
    if (completed) setTodoExpanded(false);
  }, [completed]);

  if (!timeline && historyCovered && !debugEvents.length) {
    return notices.length ? <AguiRunNotices labels={labels} notices={notices} theme={theme} /> : null;
  }
  if (!timeline && !terminalSummary && !events.length && !orderedWorkItems.length && !debugEvents.length) {
    return null;
  }
  const onlyPresentationHealth =
    notices.length > 0 &&
    !terminalSummary &&
    events.every((event) => event.type === "CUSTOM" && event.name === "agent.presentation.incomplete");
  if (onlyPresentationHealth) {
    return <AguiRunNotices labels={labels} notices={notices} theme={theme} />;
  }

  const hasDetails = (timeline ? visibleTimelineItems.length > 0 : orderedWorkItems.length > 0) || debugEvents.length > 0;
  const historyFailure = !timeline?.events.length && timeline?.messages.some((message) => message.history?.run?.status === "Failed");
  const historyInterrupted =
    !historyFailure && !timeline?.events.length && timeline?.messages.some((message) => message.history?.run?.status === "Interrupted");
  const historyStatusNotice = historyFailure
    ? historyLabels.statuses.Failed
    : historyInterrupted
      ? historyLabels.statuses.Interrupted
      : null;
  const presentationClosedWithoutOutcome = !terminalSummary && events.some(isAguiPresentationFailureEvent);
  const summaryText = completed
    ? labels.workedFor(duration)
    : waiting
      ? `${labels.waitingForAnswer ?? "Waiting for your answer"} · ${duration}`
      : labels.workingFor(duration);

  return (
    <View accessibilityLabel={labels.ariaLabel} style={{ marginVertical: 4 }}>
      <View style={{ alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {hasDetails ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded((value) => !value)}
            style={{ alignItems: "center", flexDirection: "row", gap: 6, paddingVertical: 4 }}
          >
            <Text style={[chatMetaTextStyle(theme), { color: theme.textColor, fontWeight: "600" }]}>
              {summaryText}
              {reasoningEffort ? ` · ${reasoningEffort}` : ""}
            </Text>
            <Text style={chatMetaTextStyle(theme)}>{expanded ? "▾" : "▸"}</Text>
          </Pressable>
        ) : (
          <Text style={[chatMetaTextStyle(theme), { color: theme.textColor, fontWeight: "600", paddingVertical: 4 }]}>
            {summaryText}
            {reasoningEffort ? ` · ${reasoningEffort}` : ""}
          </Text>
        )}
        {completed && todoSummary ? (
          <WorkTodoSummaryButton
            expanded={todoExpanded}
            labels={labels}
            locale={locale}
            onToggle={() => setTodoExpanded((value) => !value)}
            summary={todoSummary}
            theme={theme}
          />
        ) : null}
      </View>
      {completed && todoSummary && todoExpanded ? (
        <WorkTodoCard labels={labels} locale={locale} summary={todoSummary} theme={theme} />
      ) : null}
      <AguiRunNotices labels={labels} notices={notices} theme={theme} />
      {historyStatusNotice ? (
        <View
          style={{
            backgroundColor: theme.surfaceColor,
            borderColor: historyFailure ? theme.dangerColor : theme.borderColor,
            borderRadius: theme.borderRadius,
            borderWidth: 1,
            marginTop: 4,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}
        >
          <Text style={[chatMetaTextStyle(theme), { color: historyFailure ? theme.dangerColor : theme.textColor, fontWeight: "600" }]}>
            {historyStatusNotice}
          </Text>
        </View>
      ) : null}
      {expanded && hasDetails ? (
        <View style={{ gap: 2, marginTop: 4, paddingLeft: 8 }}>
          {timeline
            ? visibleTimelineItems.map((item) => {
                if (item.kind === "message") {
                  return <View key={item.id}>{renderMessage?.(item.message)}</View>;
                }
                if (item.kind === "reasoning") {
                  return <ReasoningCard key={item.id} card={item.value} labels={labels} theme={theme} />;
                }
                if (item.kind === "toolGroup") {
                  return (
                    <ToolGroupCard
                      key={item.id}
                      autoExpanded={!completed && item.value.isCurrentPhase === true}
                      card={item.value}
                      failedStatuses={
                        item.historyStatuses
                          ? Object.fromEntries(
                              Object.entries(item.historyStatuses).map(([id, status]) => [id, status === "Failed"]),
                            )
                          : undefined
                      }
                      labels={labels}
                      locale={locale}
                      statusLabels={
                        item.historyStatuses
                          ? Object.fromEntries(
                              Object.entries(item.historyStatuses).map(([id, status]) => [
                                id,
                                historyLabels.statuses[status],
                              ]),
                            )
                          : undefined
                      }
                      theme={theme}
                    />
                  );
                }
                return (
                  <ToolCard
                    key={item.id}
                    args={item.value.args}
                    compact
                    labels={labels}
                    locale={locale}
                    result={item.value.result}
                    status={toolCardStatus(item.value, item.historyStatus === "Failed")}
                    statusFailed={item.historyStatus === "Failed"}
                    statusLabel={item.historyStatus ? historyLabels.statuses[item.historyStatus] : undefined}
                    subagentName={item.value.subagentName}
                    theme={theme}
                    toolCallId={item.value.toolCallId}
                    toolName={item.value.toolName}
                  />
                );
              })
            : orderedWorkItems.map((entry) =>
                entry.card.kind === "reasoning" ? (
                  <ReasoningCard
                    key={entry.card.value.id}
                    card={entry.card.value}
                    labels={labels}
                    theme={theme}
                  />
                ) : entry.card.kind === "toolGroup" ? (
                  <ToolGroupCard
                    key={entry.card.value.id}
                    autoExpanded={!completed && entry.card.value.isCurrentPhase === true}
                    card={entry.card.value}
                    labels={labels}
                    locale={locale}
                    theme={theme}
                  />
                ) : (
                  <ToolCard
                    key={entry.card.value.id}
                    args={entry.card.value.args}
                    labels={labels}
                    locale={locale}
                    result={entry.card.value.result}
                    status={toolCardStatus(entry.card.value)}
                    subagentName={entry.card.value.subagentName}
                    theme={theme}
                    toolCallId={entry.card.value.toolCallId}
                    toolName={entry.card.value.toolName}
                  />
                ),
              )}
          {debugEvents.length ? (
            <View style={{ gap: 2, marginTop: 4 }}>
              {debugEvents.map((event, index) => (
                <Text key={`${event}-${index}`} style={chatMetaTextStyle(theme)}>
                  {event}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      {!completed && todoSummary ? (
        <WorkTodoCard
          active={!waiting && !presentationClosedWithoutOutcome}
          labels={labels}
          locale={locale}
          showHeader
          summary={todoSummary}
          theme={theme}
        />
      ) : null}
      {!completed && !waiting && !presentationClosedWithoutOutcome ? (
        <Text style={[chatMetaTextStyle(theme), { marginTop: 4 }]}>
          {labels.working ?? (/^[\u3400-\u9fff]/.test(labels.thinking) ? "工作中" : "Working")}
        </Text>
      ) : null}
    </View>
  );
}

export function WaitingRail({
  labels = defaultNativeWorkRailLabels,
  theme: themeOverride,
}: {
  labels?: ChatWorkRailLabels;
  theme?: Partial<ChatReactNativeTheme>;
}): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  return (
    <View accessibilityLabel={labels.ariaLabel} style={{ paddingVertical: 6 }}>
      <Text style={chatMetaTextStyle(theme)}>{labels.preparing}</Text>
    </View>
  );
}
