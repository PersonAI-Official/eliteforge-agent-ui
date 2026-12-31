import { useMemo, useState, type ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";
import {
  chatAnnotationTooltip,
  defaultChatAnnotationLabels,
  formatTime,
  messageActorName,
  parseArtifacts,
  parseAsyncTaskNotice,
  type ChatA2uiActionHandler,
  type ChatA2uiSession,
  type ChatArtifactAction,
  type ChatArtifactItem,
  type ChatAnnotation,
  type ChatAnnotationLabels,
  type ChatArtifactLabels,
  type ChatMessage,
  type AsyncTaskNotice,
} from "@personai/agent-ui-chat-core/headless";
import { A2UIClient, A2UIRenderer } from "@personai/agent-ui-a2ui-react-native";
import { ArtifactList } from "./ArtifactList";
import { InteractionReceipt } from "./InteractionReceipt";
import { Markdown } from "./Markdown";
import {
  chatMetaTextStyle,
  chatTextStyle,
  resolveChatTheme,
  type ChatReactNativeTheme,
  type ChatStyle,
} from "./theme";

export interface MessageBubbleProps {
  message: ChatMessage;
  theme?: Partial<ChatReactNativeTheme>;
  style?: ChatStyle;
  showIdentity?: boolean;
  currentUserDisplayName?: string;
  processMessage?: boolean;
  /** Annotations of the owning user turn, resolved by `chatAnnotationsByMessage`. */
  annotations?: ChatAnnotation[];
  annotationLabels?: ChatAnnotationLabels;
  formatAnnotationCount?: (count: number) => string;
  /** List user comments not cited inline, only at the end of the turn's final answer. */
  showAnnotationCitations?: boolean;
  emptyAssistantMessage?: string;
  runtime?: ChatA2uiSession;
  onA2UIAction?: ChatA2uiActionHandler;
  artifactLabels?: Partial<ChatArtifactLabels>;
  artifactStates?: Record<string, "pending" | "failed">;
  onArtifactAction?: (message: ChatMessage, item: ChatArtifactItem, action: ChatArtifactAction) => void | Promise<void>;
  onArtifactPreview?: (message: ChatMessage, item: ChatArtifactItem) => void;
  locale?: string;
  /** Renders host buttons in every non-process message action row below the bubble. */
  renderMessageActions?: (message: ChatMessage) => ReactNode;
}

function messageBody(message: ChatMessage): string {
  const response = message.interactionResponse;
  if (response) {
    if (response.summaryLabel) return response.summaryLabel;
    return response.rows.map((row) => `${row.label}: ${row.value}`).join(" · ");
  }
  return message.content;
}

function defaultFormatAnnotationCount(count: number): string {
  return `${count} annotation${count === 1 ? "" : "s"}`;
}

function attachmentLabels(message: ChatMessage): string {
  return (message.attachments ?? [])
    .map((attachment) => attachment.fileName || attachment.title || attachment.id)
    .filter(Boolean)
    .join(", ");
}

function MessageA2UI({
  message,
  runtime,
  onA2UIAction,
  theme,
}: {
  message: ChatMessage;
  runtime?: ChatA2uiSession;
  onA2UIAction?: ChatA2uiActionHandler;
  theme: ChatReactNativeTheme;
}): ReactNode {
  const client = useMemo(() => {
    const base =
      message.a2ui?.messages.length === 0 && runtime ? runtime.client : undefined;
    const target = base ?? new A2UIClient();
    try {
      for (const envelope of message.a2ui?.messages ?? []) target.apply(envelope);
    } catch {
      // A malformed persisted envelope must not break the whole message list.
    }
    return target;
  }, [message.a2ui, runtime]);
  const surfaceIds =
    message.a2ui?.surfaceIds ?? Object.keys(client.getSnapshot().surfaces);
  if (!surfaceIds.length) return null;
  return (
    <View style={{ alignSelf: "stretch", marginTop: 6 }}>
      <A2UIRenderer
        client={client}
        onAction={(action, metadata) => {
          const surface = runtime?.getSurface(action.action.surfaceId);
          onA2UIAction?.(
            action,
            runtime && surface ? runtime.metadata(surface.ownerAgentId) : metadata,
            surface
              ? { messageId: message.messageId, sessionId: message.sessionId, surface }
              : undefined,
          );
        }}
        surfaceIds={surfaceIds}
        theme={theme}
      />
    </View>
  );
}

export function AsyncTaskNoticeNativeCard({
  notice,
  theme,
  style,
}: {
  notice: AsyncTaskNotice;
  theme: ChatReactNativeTheme;
  style?: ChatStyle;
}): ReactNode {
  const [expanded, setExpanded] = useState(false);
  const failed = notice.outcome === "failed";
  const completed = notice.outcome === "completed";
  const waiting = notice.outcome === "waiting";
  return (
    <View style={[{ marginVertical: 2 }, style]}>
      <Pressable
        accessibilityLabel={notice.title}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={{
          alignItems: "center",
          flexDirection: "row",
          gap: 8,
          paddingVertical: 6,
        }}
      >
        <Text
          style={{
            color: failed
              ? theme.dangerColor
              : completed
                ? theme.primaryColor
                : theme.mutedTextColor,
            fontSize: 13,
            fontWeight: "600",
            width: 14,
          }}
        >
          {failed ? "✕" : completed ? "✓" : waiting ? "!" : "•"}
        </Text>
        <Text numberOfLines={2} style={[chatTextStyle(theme), { flex: 1 }]}>
          {notice.title}
        </Text>
        <Text style={{ color: theme.mutedTextColor, fontSize: 12 }}>
          {expanded ? "▾" : "▸"}
        </Text>
      </Pressable>
      {expanded ? (
        <View style={{ gap: 6, paddingBottom: 6, paddingLeft: 22, paddingRight: 8 }}>
          {notice.fields.map((field, index) => (
            <View key={index} style={{ gap: 2 }}>
              <Text style={chatMetaTextStyle(theme)}>{field.label}</Text>
              <Text
                selectable
                style={[
                  chatMetaTextStyle(theme),
                  { color: theme.textColor },
                  field.code ? { fontFamily: "monospace" } : null,
                ]}
              >
                {field.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Native message row: identity, Markdown body (assistant), attachment names and
 * embedded A2UI surfaces. Mermaid and annotation selection stay web-only.
 */
export function MessageBubble({
  message,
  theme: themeOverride,
  style,
  showIdentity = false,
  currentUserDisplayName,
  processMessage = false,
  annotations,
  annotationLabels = defaultChatAnnotationLabels,
  formatAnnotationCount = defaultFormatAnnotationCount,
  showAnnotationCitations = true,
  emptyAssistantMessage,
  runtime,
  onA2UIAction,
  artifactLabels,
  artifactStates,
  onArtifactAction,
  onArtifactPreview,
  locale,
  renderMessageActions,
}: MessageBubbleProps): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const [userMessageExpanded, setUserMessageExpanded] = useState(false);
  const asyncNotice = useMemo(
    () => parseAsyncTaskNotice(message, locale),
    [message, locale],
  );
  const artifacts = useMemo(() => parseArtifacts(message.artifacts), [message.artifacts]);
  if (asyncNotice) {
    return <AsyncTaskNoticeNativeCard notice={asyncNotice} style={style} theme={theme} />;
  }
  const isSystemNotice = message.provenance?.sender.kind.toUpperCase() === "SYSTEM";
  const user = message.role === "USER" && !isSystemNotice;
  const actorName = messageActorName(message, currentUserDisplayName);
  const rawBody = messageBody(message);
  const turnAnnotations = annotations ?? message.annotations ?? [];
  const missingCitations = user || processMessage || !showAnnotationCitations
    ? []
    : turnAnnotations.filter((annotation) => !message.content.includes(`#chat-annotation-${annotation.id}`));
  const body =
    rawBody || user || message.a2ui || artifacts || !emptyAssistantMessage
      ? rawBody
      : emptyAssistantMessage;
  const imageAttachments = (message.attachments ?? []).filter(
    (attachment) =>
      attachment.kind === "image" &&
      typeof attachment.imageUrl === "string" &&
      /^(data|file|content|https?):/i.test(attachment.imageUrl.trim()),
  );
  const nonImageLabels = (message.attachments ?? [])
    .filter((attachment) => !imageAttachments.includes(attachment))
    .map((attachment) => attachment.fileName || attachment.title || attachment.id)
    .filter(Boolean)
    .join(", ");
  const attachments = attachmentLabels(message);
  if (user && message.interactionResponse) {
    return (
      <InteractionReceipt
        actorName={actorName}
        hideMessageIdentity={!showIdentity}
        message={message}
        theme={theme}
      />
    );
  }
  const renderedActions =
    !processMessage && renderMessageActions ? renderMessageActions(message) : null;
  const hasActions =
    renderedActions !== null &&
    renderedActions !== undefined &&
    renderedActions !== false;
  return (
    <View
      style={[
        { alignItems: user ? "flex-end" : "flex-start", marginVertical: 4 },
        style,
      ]}
    >
      {showIdentity && !processMessage ? (
        <Text style={[chatMetaTextStyle(theme), { marginBottom: 2 }]}>
          {`${actorName} · ${formatTime(message.createdAt)}`}
        </Text>
      ) : null}
      {user && turnAnnotations.length ? (
        <Text
          accessibilityLabel={turnAnnotations.map((annotation) => chatAnnotationTooltip(annotation, annotationLabels)).join("\n\n")}
          style={[chatMetaTextStyle(theme), { marginBottom: 3 }]}
        >
          {formatAnnotationCount(turnAnnotations.length)}
        </Text>
      ) : null}
      {user && imageAttachments.length ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 6,
            justifyContent: "flex-end",
            marginBottom: body ? 6 : 0,
            maxWidth: "92%",
          }}
        >
          {imageAttachments.map((attachment) => (
            <Image
              key={attachment.id}
              accessibilityLabel={
                attachment.fileName || attachment.title || attachment.id
              }
              resizeMode="cover"
              source={{ uri: attachment.imageUrl! }}
              style={{
                backgroundColor: theme.surfaceColor,
                borderColor: theme.borderColor,
                borderRadius: Math.max(8, theme.borderRadius - 4),
                borderWidth: 1,
                height: 120,
                width: 120,
              }}
            />
          ))}
        </View>
      ) : null}
      {body ? (
        user ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: userMessageExpanded }}
            onPress={() => setUserMessageExpanded((expanded) => !expanded)}
            style={{
              backgroundColor: theme.userBubbleColor,
              borderRadius: theme.borderRadius,
              maxHeight: userMessageExpanded ? undefined : 140,
              maxWidth: "85%",
              overflow: userMessageExpanded ? "visible" : "hidden",
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
          >
            <Text
              numberOfLines={userMessageExpanded ? undefined : 4}
              selectable
              style={[chatTextStyle(theme), { color: theme.userBubbleTextColor }]}
            >
              {body}
            </Text>
          </Pressable>
        ) : (() => {
          const plainProcessBubble = !isSystemNotice && processMessage;
          return (
          <View
            style={{
              backgroundColor: plainProcessBubble
                ? "transparent"
                : isSystemNotice
                  ? theme.surfaceColor
                  : theme.assistantBubbleColor,
              borderColor: isSystemNotice ? theme.borderColor : undefined,
              borderRadius: plainProcessBubble ? 0 : theme.borderRadius,
              borderWidth: isSystemNotice ? 1 : 0,
              maxWidth: plainProcessBubble ? "100%" : "92%",
              paddingHorizontal: plainProcessBubble ? 0 : 12,
              paddingVertical: plainProcessBubble ? 0 : 8,
            }}
          >
            <Markdown content={body} theme={theme} />
            {!user && !isSystemNotice && message.interruptedBySteer ? (
              <View
                accessibilityLiveRegion="polite"
                style={{
                  alignItems: "center",
                  flexDirection: "row",
                  gap: 6,
                  marginTop: 8,
                }}
              >
                <View
                  style={{
                    backgroundColor: theme.borderColor,
                    borderRadius: 3,
                    height: 6,
                    width: 6,
                  }}
                />
                <Text
                  accessibilityRole="text"
                  style={[
                    chatMetaTextStyle(theme),
                    { color: theme.mutedTextColor, flexShrink: 1 },
                  ]}
                >
                  {locale?.toLowerCase().startsWith("zh") ? "已根据插话转向" : "Redirected by your steering message"}
                </Text>
              </View>
            ) : null}
          </View>
          );
        })()
      ) : null}
      {!user && missingCitations.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 4 }}>
          {missingCitations.map((annotation) => (
            <Text
              key={annotation.id}
              accessibilityLabel={chatAnnotationTooltip(annotation, annotationLabels)}
              style={[chatMetaTextStyle(theme), { textDecorationLine: "underline" }]}
            >
              {annotationLabels.annotation(turnAnnotations.indexOf(annotation) + 1)}
            </Text>
          ))}
        </View>
      ) : null}
      {user ? (
        nonImageLabels ? (
          <Text style={[chatMetaTextStyle(theme), { marginTop: 2 }]}>
            {nonImageLabels}
          </Text>
        ) : null
      ) : attachments ? (
        <Text style={[chatMetaTextStyle(theme), { marginTop: 2 }]}>{attachments}</Text>
      ) : null}
      {message.a2ui ? (
        <MessageA2UI
          message={message}
          onA2UIAction={onA2UIAction}
          runtime={runtime}
          theme={theme}
        />
      ) : null}
      {artifacts ? (
        <ArtifactList
          artifacts={artifacts}
          labels={artifactLabels}
          locale={locale}
          onAction={onArtifactAction ? (item, action) => onArtifactAction(message, item, action) : undefined}
          onPreview={onArtifactPreview ? (item) => onArtifactPreview(message, item) : undefined}
          states={artifactStates}
          theme={theme}
        />
      ) : null}
      {hasActions ? (
        <View
          style={{
            alignItems: "center",
            flexDirection: "row",
            gap: 6,
            marginTop: 4,
          }}
        >
          {renderedActions}
        </View>
      ) : null}
    </View>
  );
}
