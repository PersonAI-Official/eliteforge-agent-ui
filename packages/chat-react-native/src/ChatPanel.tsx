import type { ReactNode } from "react";
import { Text, View } from "react-native";
import {
  waitingInputComposerLabel,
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
  type ChatSubmitMode,
  type ChatUserInputAnswer,
  type ChatUserInputLabels,
  type ChatUserInputRequest,
  type ChatWorkRailLabels,
} from "@personai/agent-ui-chat-core/headless";
import { ApprovalCard } from "./ApprovalCard";
import { Composer, type ComposerProps } from "./Composer";
import { MessageList } from "./MessageList";
import {
  resolveChatTheme,
  type ChatReactNativeTheme,
  type ChatStyle,
} from "./theme";

export interface ChatPanelProps
  extends Partial<
    Pick<
      ComposerProps,
      | "attachLabel"
      | "attachmentUploadPending"
      | "autoFocusComposer"
      | "clipboard"
      | "clipboardEmptyLabel"
      | "composerHeader"
      | "composerKey"
      | "editQueuedLabel"
      | "inputSuggestionLabels"
      | "inputSuggestions"
      | "maxLength"
      | "onEditQueuedMessage"
      | "onPasteAttachment"
      | "onPickAttachment"
      | "onRemoveAttachment"
      | "onRemoveQueuedMessage"
      | "onReorderQueuedMessage"
      | "onSteerQueuedMessage"
      | "pasteLabel"
      | "pastingLabel"
      | "pendingAttachments"
      | "queueDisabled"
      | "queueLabel"
      | "queuedLabel"
      | "queuedMessages"
      | "queuedSteerDisabled"
      | "removeAttachmentLabel"
      | "removeQueuedLabel"
      | "renderAttachment"
      | "renderAttachmentControl"
      | "renderSuggestion"
      | "reorderQueuedLabel"
      | "runningSubmitModes"
      | "showAttachmentControl"
      | "showRunningModeControls"
      | "showStop"
      | "skillSuggestionTriggers"
      | "steerDisabled"
      | "steerLabel"
      | "steerQueuedLabel"
      | "uploadingLabel"
    >
  > {
  messages: ChatMessage[];
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: (mode?: ChatSubmitMode) => void;
  onStop?: () => void;
  sending?: boolean;
  streamingAssistantMessageCode?: string | null;
  disabledInput?: boolean;
  sendDisabled?: boolean;
  showComposer?: boolean;
  showHeader?: boolean;
  showIdentity?: boolean;
  currentUserDisplayName?: string;
  title?: string;
  headerContent?: ReactNode;
  footerAddon?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  inputPlaceholder?: string;
  sendLabel?: string;
  stopLabel?: string;
  /** Pending native approvals/questions; answers go back through the RPC host. */
  userInputRequests?: ChatUserInputRequest[];
  onAnswerUserInput?: (answers: ChatUserInputAnswer[]) => void;
  /** Labels used by the question card and its transcript receipt. */
  userInputLabels?: Partial<ChatUserInputLabels>;
  approvalPending?: boolean;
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
  runtime?: ChatA2uiSession;
  onA2UIAction?: ChatA2uiActionHandler;
  /** Delivered-file labels, per-item state and callbacks (host-provided on native). */
  artifactLabels?: Partial<ChatArtifactLabels>;
  artifactStates?: Record<string, "pending" | "failed">;
  onArtifactAction?: (message: ChatMessage, item: ChatArtifactItem, action: ChatArtifactAction) => void | Promise<void>;
  onArtifactPreview?: (message: ChatMessage, item: ChatArtifactItem) => void;
  locale?: string;
  /** IANA time zone for formatting message and debug event timestamps. */
  timeZone?: string;
  /** Labels for annotation counts and uncited annotation references. */
  annotationLabels?: ChatAnnotationLabels;
  formatAnnotationCount?: (count: number) => string;
  /** Renders host buttons in every non-process message action row below the bubble. */
  renderMessageActions?: (message: ChatMessage) => ReactNode;
  theme?: Partial<ChatReactNativeTheme>;
  style?: ChatStyle;
  contentContainerStyle?: ChatStyle;
  testID?: string;
}

/**
 * Minimal native chat shell: header, virtualized transcript (including folded
 * history/live work rails and async task notice cards matching `chat-react`),
 * pending approval cards and composer. It owns no transport; the host feeds
 * `ChatMessage`s from the RPC client and persists A2UI envelopes through
 * `ChatA2uiSession`.
 */
export function ChatPanel({
  messages,
  draft,
  onDraftChange,
  onSend,
  onStop,
  sending = false,
  streamingAssistantMessageCode,
  disabledInput = false,
  sendDisabled = false,
  showComposer = true,
  showHeader = true,
  showIdentity = false,
  currentUserDisplayName,
  title = "Chat",
  headerContent,
  footerAddon,
  emptyTitle = "No messages yet",
  emptyDescription = "Send a message to start the conversation.",
  inputPlaceholder,
  sendLabel,
  stopLabel,
  userInputRequests = [],
  onAnswerUserInput,
  userInputLabels,
  approvalPending = false,
  workRailLabels,
  historyLabels,
  showAgui = true,
  showReasoningCards = true,
  debugOptions,
  liveAguiAnchorMessageCodes,
  liveAguiEvents,
  liveAguiPendingAnchorMessageCode,
  liveAguiPending,
  protocolEvents,
  runtime,
  onA2UIAction,
  artifactLabels,
  artifactStates,
  onArtifactAction,
  onArtifactPreview,
  locale,
  timeZone,
  annotationLabels,
  formatAnnotationCount,
  renderMessageActions,
  theme: themeOverride,
  style,
  contentContainerStyle,
  testID,
  composerHeader,
  ...composerProps
}: ChatPanelProps): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const pending = userInputRequests.filter((request) => request.status === "Pending");
  const hasPendingInput = pending.length > 0;
  return (
    <View
      style={[{ backgroundColor: theme.panelColor, flex: 1 }, style]}
      testID={testID}
    >
      {showHeader ? (
        <View
          style={{
            alignItems: "center",
            borderBottomColor: theme.borderColor,
            borderBottomWidth: 1,
            flexDirection: "row",
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          <Text style={{ color: theme.textColor, flex: 1, fontSize: 16, fontWeight: "600" }}>
            {title}
          </Text>
          {headerContent}
        </View>
      ) : null}
      <MessageList
        artifactLabels={artifactLabels}
        artifactStates={artifactStates}
        annotationLabels={annotationLabels}
        contentContainerStyle={contentContainerStyle}
        currentUserDisplayName={currentUserDisplayName}
        formatAnnotationCount={formatAnnotationCount}
        debugOptions={debugOptions}
        emptyDescription={emptyDescription}
        emptyTitle={emptyTitle}
        historyLabels={historyLabels}
        ListFooterComponent={
          pending.length > 0 && onAnswerUserInput ? (
            <View style={{ marginTop: 8 }}>
              {pending.map((request) => (
                <ApprovalCard
                  key={request.requestId}
                  labels={userInputLabels}
                  onSubmit={onAnswerUserInput}
                  pending={approvalPending}
                  request={request}
                  theme={themeOverride}
                />
              ))}
            </View>
          ) : undefined
        }
        liveAguiAnchorMessageCodes={liveAguiAnchorMessageCodes}
        liveAguiEvents={liveAguiEvents}
        liveAguiPending={liveAguiPending}
        liveAguiPendingAnchorMessageCode={liveAguiPendingAnchorMessageCode}
        locale={locale}
        messages={messages}
        onA2UIAction={onA2UIAction}
        onArtifactAction={onArtifactAction}
        onArtifactPreview={onArtifactPreview}
        protocolEvents={protocolEvents}
        renderMessageActions={renderMessageActions}
        runtime={runtime}
        scrollToEndKey={pending.length}
        sending={sending}
        showAgui={showAgui}
        showIdentity={showIdentity}
        showReasoningCards={showReasoningCards}
        streamingAssistantMessageCode={streamingAssistantMessageCode}
        theme={themeOverride}
        timeZone={timeZone}
        userInputLabels={userInputLabels}
        userInputRequests={userInputRequests}
        workRailLabels={workRailLabels}
      />
      {showComposer ? (
        <Composer
          {...composerProps}
          composerHeader={composerHeader}
          disabledInput={disabledInput || hasPendingInput}
          disabledInputReason={
            hasPendingInput
              ? (userInputLabels?.composerWaiting ?? waitingInputComposerLabel(locale))
              : undefined
          }
          draft={draft}
          footerAddon={footerAddon}
          inputPlaceholder={inputPlaceholder}
          onDraftChange={onDraftChange}
          onSend={onSend}
          onStop={onStop}
          sendDisabled={sendDisabled || hasPendingInput}
          sendLabel={sendLabel}
          sending={sending}
          stopLabel={stopLabel}
          theme={themeOverride}
        />
      ) : footerAddon ? (
        <View>{footerAddon}</View>
      ) : null}
    </View>
  );
}
