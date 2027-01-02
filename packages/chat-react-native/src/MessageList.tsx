import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { FlatList, Text, View } from "react-native";
import {
  buildTranscriptPresentation,
  buildTranscriptWorkTimeline,
  chatAnnotationAnswerMessageIds,
  chatAnnotationsByMessage,
  defaultChatAnnotationLabels,
  defaultHistoryLabels,
  describeDebugEvent,
  historyEventRunId,
  historyRunFailure,
  historyWorkGroups,
  interactionMessages,
  isAguiPresentationFailureEvent,
  parseArtifacts,
  parseAsyncTaskNotice,
  type ChatA2uiActionHandler,
  type ChatA2uiSession,
  type ChatAguiStreamEvent,
  type ChatAnnotationLabels,
  type ChatArtifactAction,
  type ChatArtifactItem,
  type ChatArtifactLabels,
  type ChatDebugOptions,
  type ChatHistoryLabels,
  type ChatMessage,
  type ChatUserInputLabels,
  type ChatUserInputRequest,
  type ChatWorkRailLabels,
  type TranscriptWorkRun,
} from "@personai/agent-ui-chat-core/headless";
import { MessageBubble } from "./MessageBubble";
import {
  AguiRunWorkRail,
  HistoryWorkRail,
  StructuredMessageDetails,
  WaitingRail,
  defaultNativeWorkRailLabels,
} from "./WorkRail";
import {
  chatMetaTextStyle,
  resolveChatTheme,
  type ChatReactNativeTheme,
  type ChatStyle,
} from "./theme";

export interface MessageListProps {
  messages: ChatMessage[];
  theme?: Partial<ChatReactNativeTheme>;
  style?: ChatStyle;
  contentContainerStyle?: ChatStyle;
  showIdentity?: boolean;
  currentUserDisplayName?: string;
  runtime?: ChatA2uiSession;
  onA2UIAction?: ChatA2uiActionHandler;
  artifactLabels?: Partial<ChatArtifactLabels>;
  artifactStates?: Record<string, "pending" | "failed">;
  onArtifactAction?: (message: ChatMessage, item: ChatArtifactItem, action: ChatArtifactAction) => void | Promise<void>;
  onArtifactPreview?: (message: ChatMessage, item: ChatArtifactItem) => void;
  locale?: string;
  /** IANA time zone for formatting message and debug event timestamps. */
  timeZone?: string;
  annotationLabels?: ChatAnnotationLabels;
  formatAnnotationCount?: (count: number) => string;
  /** Renders host buttons in every non-process message action row below the bubble. */
  renderMessageActions?: (message: ChatMessage) => ReactNode;
  sending?: boolean;
  streamingAssistantMessageCode?: string | null;
  userInputRequests?: ChatUserInputRequest[];
  userInputLabels?: Partial<ChatUserInputLabels>;
  workRailLabels?: ChatWorkRailLabels;
  historyLabels?: ChatHistoryLabels;
  showAgui?: boolean;
  showReasoningCards?: boolean;
  debugOptions?: ChatDebugOptions;
  liveAguiAnchorMessageCodes?: Record<string, string>;
  liveAguiEvents?: ChatAguiStreamEvent[];
  liveAguiPendingAnchorMessageCode?: string;
  liveAguiPending?: boolean;
  protocolEvents?: ChatAguiStreamEvent[];
  emptyTitle?: string;
  emptyDescription?: string;
  autoScrollToEnd?: boolean;
  /** Extra dependency for auto-scroll; bump when a footer grows (e.g. pending cards). */
  scrollToEndKey?: string | number;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
}

/**
 * Native transcript list. Powered by `FlatList` so long transcripts stay
 * virtualized; mirrors `chat-react`'s work-rail grouping, process message
 * hiding, and async-task-notice folding over `ChatMessage` from `chat-core`.
 */
export function MessageList({
  messages,
  theme: themeOverride,
  style,
  contentContainerStyle,
  showIdentity = false,
  currentUserDisplayName,
  runtime,
  onA2UIAction,
  artifactLabels,
  artifactStates,
  onArtifactAction,
  onArtifactPreview,
  locale,
  timeZone,
  annotationLabels = defaultChatAnnotationLabels,
  formatAnnotationCount,
  renderMessageActions,
  sending = false,
  streamingAssistantMessageCode: activeStreamingAssistantMessageCode,
  userInputRequests = [],
  userInputLabels,
  workRailLabels,
  historyLabels = defaultHistoryLabels,
  showAgui = true,
  showReasoningCards = true,
  debugOptions,
  liveAguiAnchorMessageCodes,
  liveAguiEvents,
  liveAguiPendingAnchorMessageCode,
  liveAguiPending,
  protocolEvents,
  emptyTitle = "No messages yet",
  emptyDescription,
  autoScrollToEnd = true,
  scrollToEndKey,
  ListHeaderComponent,
  ListFooterComponent,
}: MessageListProps): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const listRef = useRef<any>(null);

  const streamingAssistantMessageCode = useMemo(() => {
    if (activeStreamingAssistantMessageCode !== undefined) {
      return activeStreamingAssistantMessageCode || undefined;
    }
    if (!sending) return undefined;
    const latestMessage = messages[messages.length - 1];
    return latestMessage?.role === "ASSISTANT" ? latestMessage.messageId : undefined;
  }, [activeStreamingAssistantMessageCode, messages, sending]);

  const transcriptMessages = useMemo(
    () =>
      interactionMessages(messages, userInputRequests, workRailLabels, userInputLabels).filter(
        (message) =>
          message.messageId !== streamingAssistantMessageCode ||
          message.content.trim().length > 0 ||
          Boolean(message.a2ui) ||
          parseArtifacts(message.artifacts) !== null,
      ),
    [messages, userInputRequests, workRailLabels, userInputLabels, streamingAssistantMessageCode],
  );

  const historyWork = useMemo(() => historyWorkGroups(transcriptMessages), [transcriptMessages]);
  const historyWorkNoticeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const group of historyWork.values()) {
      for (const message of group) {
        if (parseAsyncTaskNotice(message, locale)) ids.add(message.messageId);
      }
    }
    return ids;
  }, [historyWork, locale]);

  const lastHistoryErrorByRun = useMemo(
    () =>
      new Map(
        transcriptMessages
          .filter((message) => message.role === "ASSISTANT" && historyRunFailure(message.history?.run))
          .map((message) => [message.runId, message.messageId]),
      ),
    [transcriptMessages],
  );

  const displayedErrorRuns = useMemo(() => {
    const runs = new Set<string>();
    if (showAgui) {
      for (const event of [...(protocolEvents ?? []), ...(liveAguiEvents ?? [])]) {
        if (event.type !== "RUN_ERROR" || isAguiPresentationFailureEvent(event)) continue;
        if (event.runId) runs.add(event.runId);
        runs.add(historyEventRunId(event));
      }
    }
    return runs;
  }, [showAgui, protocolEvents, liveAguiEvents]);

  const sessionId = useMemo(
    () => transcriptMessages.find((message) => message.sessionId)?.sessionId ?? "",
    [transcriptMessages],
  );

  const presentation = useMemo(
    () =>
      buildTranscriptPresentation({
        debugOptions,
        liveAguiAnchorMessageCodes,
        liveAguiEvents,
        liveAguiPendingAnchorMessageCode,
        liveAguiPending,
        messages: transcriptMessages,
        protocolEvents,
        sessionId,
      }),
    [
      debugOptions,
      liveAguiAnchorMessageCodes,
      liveAguiEvents,
      liveAguiPendingAnchorMessageCode,
      liveAguiPending,
      transcriptMessages,
      protocolEvents,
      sessionId,
    ],
  );

  const workTimeline = useMemo(
    () => buildTranscriptWorkTimeline(transcriptMessages, presentation, userInputRequests, { showReasoningCards }),
    [transcriptMessages, presentation, userInputRequests, showReasoningCards],
  );
  const annotationMap = useMemo(() => chatAnnotationsByMessage(messages), [messages]);
  const annotationAnswerIds = useMemo(() => {
    const finalAnswerIds = new Set<string>();
    for (const runs of [...workTimeline.before.values(), ...workTimeline.after.values()]) {
      for (const run of runs) if (run.finalMessageId) finalAnswerIds.add(run.finalMessageId);
    }
    return chatAnnotationAnswerMessageIds(transcriptMessages, finalAnswerIds);
  }, [transcriptMessages, workTimeline]);

  const hasRunError = (message: ChatMessage): boolean =>
    workTimeline.managedMessageIds.has(message.messageId) ||
    displayedErrorRuns.has(message.runId ?? "") ||
    lastHistoryErrorByRun.get(message.runId) !== message.messageId;

  const renderProcessMessage = (message: ChatMessage): ReactNode => (
    <View>
      <StructuredMessageDetails
        hasRunError={hasRunError(message)}
        historyLabels={historyLabels}
        labels={workRailLabels}
        locale={locale}
        message={message}
        theme={theme}
      />
      {message.content.trim() || message.a2ui || message.interactionResponse || parseArtifacts(message.artifacts) ? (
        <MessageBubble
          annotationLabels={annotationLabels}
          annotations={annotationMap.get(message.messageId)}
          artifactLabels={artifactLabels}
          artifactStates={artifactStates}
          currentUserDisplayName={currentUserDisplayName}
          formatAnnotationCount={formatAnnotationCount}
          locale={locale}
          message={message}
          onA2UIAction={onA2UIAction}
          onArtifactAction={onArtifactAction}
          onArtifactPreview={onArtifactPreview}
          processMessage
          runtime={runtime}
          showAnnotationCitations={false}
          showIdentity={showIdentity}
          theme={themeOverride}
          timeZone={timeZone}
        />
      ) : null}
    </View>
  );

  const renderWorkRun = (run: TranscriptWorkRun): ReactNode => (
    <AguiRunWorkRail
      key={run.id}
      debugEvents={
        run.includeRunMetadata === false
          ? []
          : (run.runIds ?? [run.runId])
              .flatMap((runId) => presentation.debugEventsByRunCode.get(runId) ?? [])
              .map((event) => describeDebugEvent(event, { timeZone, locale }))
      }
      events={run.events as ChatAguiStreamEvent[]}
      historyLabels={historyLabels}
      labels={workRailLabels ?? defaultNativeWorkRailLabels}
      locale={locale}
      renderMessage={renderProcessMessage}
      showReasoningCards={showReasoningCards}
      theme={themeOverride}
      timeline={run}
      userInputRequests={userInputRequests}
    />
  );

  const renderableMessages = useMemo(
    () =>
      transcriptMessages.filter((message) => {
        if (showAgui && (workTimeline.before.get(message.messageId)?.length || workTimeline.after.get(message.messageId)?.length)) {
          return true;
        }
        if (showAgui && message.messageId === presentation.waitingForModelAnchorMessageCode) {
          return true;
        }
        if (showAgui && workTimeline.processMessageIds.has(message.messageId)) {
          return false;
        }
        if (!workTimeline.managedMessageIds.has(message.messageId) && historyWork.has(message.messageId)) {
          return true;
        }
        const isSystemNotice = message.provenance?.sender.kind.toUpperCase() === "SYSTEM";
        if (message.role === "USER" && !isSystemNotice) {
          return true;
        }
        if (!workTimeline.managedMessageIds.has(message.messageId) && historyWorkNoticeIds.has(message.messageId)) {
          return false;
        }
        if (message.history && !message.a2ui && !message.content.trim() && parseArtifacts(message.artifacts) === null) {
          const blocks = message.history.message.content.some(
            (block) => block.type === "Json" || block.type === "Media" || block.type === "Resource",
          );
          const showErr = message.role === "ASSISTANT" && Boolean(historyRunFailure(message.history.run)) && !hasRunError(message);
          return blocks || message.history.message.structured != null || showErr;
        }
        return true;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transcriptMessages, showAgui, workTimeline, presentation.waitingForModelAnchorMessageCode, historyWork, historyWorkNoticeIds, displayedErrorRuns, lastHistoryErrorByRun],
  );

  useEffect(() => {
    if (!autoScrollToEnd || (!renderableMessages.length && scrollToEndKey === undefined)) return;
    listRef.current?.scrollToEnd?.({ animated: true });
  }, [autoScrollToEnd, renderableMessages.length, scrollToEndKey]);

  return (
    <FlatList
      contentContainerStyle={[
        { flexGrow: 1, paddingHorizontal: 12, paddingVertical: 8 },
        contentContainerStyle,
      ]}
      data={renderableMessages}
      keyExtractor={(message: ChatMessage) => message.messageId}
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={
        <View style={{ alignItems: "center", flex: 1, justifyContent: "center", padding: 24 }}>
          <Text style={{ color: theme.textColor, fontSize: 16, fontWeight: "600" }}>
            {emptyTitle}
          </Text>
          {emptyDescription ? (
            <Text style={[chatMetaTextStyle(theme), { marginTop: 6, textAlign: "center" }]}>
              {emptyDescription}
            </Text>
          ) : null}
        </View>
      }
      ListFooterComponent={
        ListFooterComponent ? <>{ListFooterComponent}</> : undefined
      }
      ListHeaderComponent={
        ListHeaderComponent ? <>{ListHeaderComponent}</> : undefined
      }
      ref={listRef}
      renderItem={({ item: message }: { item: ChatMessage }) => {
        const isHumanUser =
          message.role === "USER" &&
          message.provenance?.sender.kind.toUpperCase() !== "SYSTEM";
        const skipUnmanagedHistoryNotice =
          !workTimeline.managedMessageIds.has(message.messageId) &&
          historyWorkNoticeIds.has(message.messageId);
        const skipEmptyHistory =
          Boolean(message.history) &&
          !message.a2ui &&
          !message.content.trim() &&
          parseArtifacts(message.artifacts) === null;
        return (
          <View>
            {showAgui ? workTimeline.before.get(message.messageId)?.map(renderWorkRun) : null}
            {!showAgui || !workTimeline.processMessageIds.has(message.messageId) ? (
              <>
                {!workTimeline.managedMessageIds.has(message.messageId) && historyWork.has(message.messageId) ? (
                  <HistoryWorkRail
                    historyLabels={historyLabels}
                    labels={workRailLabels ?? defaultNativeWorkRailLabels}
                    locale={locale}
                    messages={historyWork.get(message.messageId)!}
                    showReasoningCards={showReasoningCards}
                    theme={themeOverride}
                  />
                ) : null}
                {isHumanUser ? (
                  <>
                    <StructuredMessageDetails
                      hasRunError={hasRunError(message)}
                      historyLabels={historyLabels}
                      labels={workRailLabels}
                      locale={locale}
                      message={message}
                      theme={theme}
                    />
                    <MessageBubble
                      annotationLabels={annotationLabels}
                      annotations={annotationMap.get(message.messageId)}
                      artifactLabels={artifactLabels}
                      artifactStates={artifactStates}
                      currentUserDisplayName={currentUserDisplayName}
                      formatAnnotationCount={formatAnnotationCount}
                      locale={locale}
                      message={message}
                      onA2UIAction={onA2UIAction}
                      onArtifactAction={onArtifactAction}
                      onArtifactPreview={onArtifactPreview}
                      renderMessageActions={renderMessageActions}
                      runtime={runtime}
                      showAnnotationCitations={annotationAnswerIds.has(message.messageId)}
                      showIdentity={showIdentity}
                      theme={themeOverride}
                      timeZone={timeZone}
                    />
                  </>
                ) : !skipUnmanagedHistoryNotice ? (
                  <>
                    <StructuredMessageDetails
                      hasRunError={hasRunError(message)}
                      historyLabels={historyLabels}
                      labels={workRailLabels}
                      locale={locale}
                      message={message}
                      theme={theme}
                    />
                    {!skipEmptyHistory ? (
                      <MessageBubble
                        annotationLabels={annotationLabels}
                        annotations={annotationMap.get(message.messageId)}
                        artifactLabels={artifactLabels}
                        artifactStates={artifactStates}
                        currentUserDisplayName={currentUserDisplayName}
                        formatAnnotationCount={formatAnnotationCount}
                        locale={locale}
                        message={message}
                        onA2UIAction={onA2UIAction}
                        onArtifactAction={onArtifactAction}
                        onArtifactPreview={onArtifactPreview}
                        renderMessageActions={renderMessageActions}
                        runtime={runtime}
                        showAnnotationCitations={annotationAnswerIds.has(message.messageId)}
                        showIdentity={showIdentity}
                        theme={themeOverride}
                        timeZone={timeZone}
                      />
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
            {showAgui && message.messageId === presentation.waitingForModelAnchorMessageCode ? (
              <WaitingRail labels={workRailLabels ?? defaultNativeWorkRailLabels} theme={themeOverride} />
            ) : null}
            {showAgui ? workTimeline.after.get(message.messageId)?.map(renderWorkRun) : null}
          </View>
        );
      }}
      style={[{ flex: 1 }, style]}
    />
  );
}
