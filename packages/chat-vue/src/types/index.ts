import type { ComposerVueProps } from "@personai/agent-ui-composer-vue";
import type { MessageSender } from "@personai/agent-ui-chat-core";
import type { ChatA2uiActionHandler as ActionHandler, ChatA2uiResultView, ChatA2uiSession } from "@personai/agent-ui-chat-core";
import type { ChatMessageAddonContext, ChatToolResultRenderContext } from "@personai/agent-ui-chat-core";
import type { VNode } from "vue";
export type { ChatMessageAddonContext, ChatToolResultRenderContext } from "@personai/agent-ui-chat-core";
import type {
  AssistantReplyEffect,
  ChatAdapter,
  ChatArtifactAction,
  ChatArtifactItem,
  ChatArtifactLabels,
  ChatAttachmentLabels,
  ChatAnnotationLabels,
  ChatAnnotation,
  ChatAguiStreamEvent,
  ChatClientConfig,
  ChatDebugOptions,
  ChatFloatingState,
  ChatMessage,
  ChatHistoryLabels,
  ChatInputSuggestion,
  ChatInputSuggestionLabels,
  ChatMessageAttachment,
  ChatQueuedSubmission,
  ChatRunningSubmitMode,
  ChatRuntimeRunState,
  ChatSession,
  ChatSubmitMode,
  ChatUserInputAnswer,
  ChatUserInputLabels,
  ChatUserInputRequest,
  ChatWorkRailLabels,
} from "@personai/agent-ui-chat-core";

export interface ChatPanelProps extends Pick<ComposerVueProps, "pendingAttachments" | "showAttachmentControl" | "attachmentUploadPending" | "onAttachFile" | "onRemoveAttachment" | "attachLabel" | "uploadingLabel" | "removeAttachmentLabel" | "editQueuedLabel" | "removeQueuedLabel" | "reorderQueuedLabel" | "steerQueuedLabel" | "queuedInputPlaceholder" | "steeringInputPlaceholder"> {
  pendingAnnotations?: ChatAnnotation[];
  onPendingAnnotationsChange?: (annotations: ChatAnnotation[]) => void;
  annotationLabels?: ChatAnnotationLabels;
  a2uiSession?: ChatA2uiSession;
  a2uiDisabled?: boolean;
  onA2UIAction?: ActionHandler;
  artifactLabels?: Partial<ChatArtifactLabels>;
  artifactStates?: Record<string, "pending" | "failed">;
  onArtifactAction?: (message: ChatMessage, item: ChatArtifactItem, action: ChatArtifactAction) => void | Promise<void>;
  onArtifactPreview?: (message: ChatMessage, item: ChatArtifactItem) => void;
  attachmentDownloader?: (attachment: ChatMessageAttachment) => Promise<Blob>;
  attachmentLabels?: ChatAttachmentLabels;
  autoFocusComposer?: boolean;
  composerHeader?: ComposerVueProps["composerHeader"];
  /** Content above and outside the composer. The composerTop slot takes precedence. */
  composerTop?: ComposerVueProps["composerHeader"];
  createSessionLabel?: string;
  currentUserDisplayName?: string;
  hideMessageIdentity?: boolean;
  currentSender?: MessageSender;
  debugOptions?: ChatDebugOptions;
  disabledInput?: boolean;
  draft: string;
  emptyDescription?: string;
  emptyTitle?: string;
  formatAnnotationCount?: (count: number) => string;
  inputPlaceholder?: string;
  inputSuggestions?: ChatInputSuggestion[];
  skillSuggestionTriggers?: Array<"$" | "/">;
  inputSuggestionLabels?: ChatInputSuggestionLabels;
  liveAguiAnchorMessageCodes?: Record<string, string>;
  liveAguiEvents?: ChatAguiStreamEvent[];
  liveAguiPendingAnchorMessageCode?: string;
  liveAguiPending?: boolean;
  /** Host language for tool card titles ('zh-CN' | 'en-US' | anything). */
  locale?: string;
  /** IANA time zone for formatting message and debug event timestamps. */
  timeZone?: string;
  messages: ChatMessage[];
  historyLoading?: boolean;
  historyLoadingOlder?: boolean;
  historyLabels?: ChatHistoryLabels;
  onLoadOlderHistory?: () => void;
  onCreateSession?: () => void;
  onNewSession?: () => void;
  onDraftChange: (value: string) => void;
  onPasteAttachment?: (file: File) => void | Promise<void>;
  onEditMessage?: (content: string, message?: ChatMessage) => void;
  onDeleteTurn?: (message: ChatMessage) => void;
  deleteTurnLabel?: string;
  onEditQueuedMessage?: (id: string, content: string) => void;
  onSteerQueuedMessage?: (id: string) => void;
  onReorderQueuedMessage?: (sourceId: string, targetId: string) => void;
  onRemoveQueuedMessage?: (id: string) => void;
  onSend: (mode?: ChatSubmitMode) => void;
  onStop?: () => void;
  protocolEvents?: ChatAguiStreamEvent[];
  queueDisabled?: boolean;
  queuedLabel?: string;
  queuedMessages?: ChatQueuedSubmission[];
  runningSubmitModes?: ChatRunningSubmitMode[];
  runningEnterSubmitMode?: ChatRunningSubmitMode;
  sendDisabled?: boolean;
  sendLabel?: string;
  sending?: boolean;
  streamingAssistantMessageCode?: string | null;
  session?: ChatSession | null;
  showAgui?: boolean;
  showReasoningCards?: boolean;
  showHeader?: boolean;
  showHistoryRail?: boolean;
  showComposer?: boolean;
  showStop?: boolean;
  steerDisabled?: boolean;
  queuedSteerDisabled?: boolean;
  stopLabel?: string;
  title?: string;
  userInputLabels?: ChatUserInputLabels;
  workRailLabels?: ChatWorkRailLabels;
  userInputRequests?: ChatUserInputRequest[];
  userInputRequest?: ChatUserInputRequest | null;
  userInputAnswerPending?: boolean;
  userInputAnswerFailed?: boolean;
  onAnswerUserInput?: (answers: ChatUserInputAnswer[]) => void;
}

export type ToastLikeCallback = (message: string, title?: string) => void;

/** Scoped-slot props for `#tool-result` / `#toolResult` on `ChatPanel` and `ChatRuntimeWindow`. */
export interface ChatToolResultSlotProps extends ChatToolResultRenderContext {
  /** The built-in `<ToolResultView />` VNode for the same payload. */
  defaultView: VNode;
}

/** Scoped-slot props for `#message-addon` / `#messageAddon`. */
export type ChatMessageAddonSlotProps = ChatMessageAddonContext;

/**
 * The only method exposed by `ChatRuntimeWindow` through a template ref: Vue's
 * `ChatRuntimeSubmitter` deliberately exposes `insertDraft` only (no submit or
 * send). There is no `submitterRef` prop on Vue; use `ref<ChatRuntimeSubmitter>()`.
 */
export interface ChatRuntimeSubmitter {
  /** Insert text into the composer draft without sending. */
  insertDraft(text: string, mode?: "append" | "replace"): void;
}

export interface ChatRuntimeWindowProps {
  pendingAnnotations?: ChatAnnotation[];
  onPendingAnnotationsChange?: (annotations: ChatAnnotation[]) => void;
  /** Forward A2UI actions to the host transport. */
  a2uiSession?: ChatA2uiSession;
  a2uiDisabled?: boolean;
  onA2UIAction?: ActionHandler;
  /** Optional labels for delivered-file rows. */
  artifactLabels?: Partial<ChatArtifactLabels>;
  /** Host-reported pending/failed state keyed by artifact item id. */
  artifactStates?: Record<string, "pending" | "failed">;
  /** Called after the adapter completes a delivered-file action. */
  onArtifactAction?: (message: ChatMessage, item: ChatArtifactItem, action: ChatArtifactAction) => void;
  /** Replace the default new-tab preview. */
  onArtifactPreview?: (message: ChatMessage, item: ChatArtifactItem) => void;
  agentReplyEffect?: AssistantReplyEffect;
  agentReplySpeed?: number;
  adapter?: ChatAdapter;
  attachmentLabels?: ChatAttachmentLabels;
  autoFocusComposer?: boolean;
  config: ChatClientConfig;
  composerHeader?: ComposerVueProps["composerHeader"];
  /** Content above and outside the composer. The composerTop slot takes precedence. */
  composerTop?: ComposerVueProps["composerHeader"];
  createSessionLabel?: string;
  currentUserDisplayName?: string;
  currentSender?: MessageSender;
  draft?: string;
  debugOptions?: ChatDebugOptions;
  emptyDescription?: string;
  emptyTitle?: string;
  floatingSubtitle?: string;
  floatingTitle?: string;
  formatAnnotationCount?: (count: number) => string;
  footerAddon?: unknown;
  initialSession?: ChatSession | null;
  /** Host language for tool card titles; `config.locale` is used when omitted. */
  locale?: string;
  /** IANA time zone for formatting message and debug event timestamps; `config.timeZone` is used when omitted. */
  timeZone?: string;
  onCreateSession?: () => void;
  onDraftChange?: (draft: string) => void;
  onError?: ToastLikeCallback;
  confirmDeleteTurn?: (message: ChatMessage) => boolean | Promise<boolean>;
  onInfo?: ToastLikeCallback;
  onPendingAttachmentsChange?: (attachments: ChatMessageAttachment[]) => void;
  /** Hosts can stage pasted files locally until the first submission. */
  onPasteAttachment?: (file: File) => void | Promise<void>;
  onRunStateChange?: (state: ChatRuntimeRunState) => void;
  onSessionChange?: (session: ChatSession | null) => void;
  pendingAttachments?: ChatMessageAttachment[];
  createSendInput?: (
    session: ChatSession,
    content: string,
    attachments: ChatMessageAttachment[],
  ) => import("@personai/agent-ui-chat-core").SendChatMessageInput | null;
  showAttachmentControl?: boolean;
  showHeader?: boolean;
  showHistoryRail?: boolean;
  /** "external": result surfaces are omitted from the transcript for host rendering. Defaults to "inline". */
  a2uiResultPlacement?: "inline" | "external";
  /** Syncs the session's latest result surface, action dispatcher, and busy state to the host. */
  onA2uiResultChange?: (view: ChatA2uiResultView | null) => void;
  /** Called once when a live run ends with a newer result surface revision than last announced. */
  onA2uiResultReady?: (surfaceId: string, revision: number) => void;
  onWindowStateChange?: (state: ChatFloatingState) => void;
  windowState?: ChatFloatingState;
}

export interface ChatWindowProps extends Omit<
  ChatPanelProps,
  "showHeader"
> {
  onStateChange?: (state: ChatFloatingState) => void;
  showNewSession?: boolean;
  state?: ChatFloatingState;
  storageKey?: string;
  title?: string;
  titleSubtitle?: string;
}
