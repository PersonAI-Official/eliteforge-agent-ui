import { useMemo, useState, type ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";
import {
  USER_MESSAGE_COLLAPSED_MAX_HEIGHT,
  USER_MESSAGE_FADE_HEIGHT,
  USER_MESSAGE_MAX_WIDTH,
  chatAnnotationTooltip,
  defaultChatAnnotationLabels,
  formatTime,
  messageActorName,
  messageSenderIsHuman,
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
import { A2UIClient, A2UISurface } from "@personai/agent-ui-a2ui-react-native";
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
  /** IANA time zone for formatting message and interaction timestamps. */
  timeZone?: string;
  /** Renders host buttons in every non-process message action row below the bubble. */
  renderMessageActions?: (message: ChatMessage) => ReactNode;
}

const USER_BUBBLE_PADDING_HORIZONTAL = 12;
const USER_BUBBLE_PADDING_VERTICAL = 8;
const USER_BUBBLE_FADE_OPACITIES = [
  0.06, 0.14, 0.24, 0.36, 0.48, 0.6, 0.72, 0.82, 0.9, 0.96, 1, 1,
];

function hasBlockMarkdown(text: string): boolean {
  return /(?:^|\n)\s*(?:[-*+]|\d+\.)\s+|(?:^|\n)\s*(?:```|~~~)|(?:^|\n)\s*(?:---+|\*\*\*+|___+)\s*(?:\n|$)|\n\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+/.test(
    text,
  );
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
    <View style={{ alignSelf: "stretch", gap: theme.spacing, marginTop: 6 }}>
      {surfaceIds.map((surfaceId) => {
        const surface = runtime?.getSurface(surfaceId);
        const readOnly =
          message.channel === "history" || surface?.mode === "Display";
        return (
          <A2UISurface
            client={client}
            key={surfaceId}
            onAction={
              readOnly
                ? undefined
                : (action, metadata) => {
                    const current = runtime?.getSurface(surfaceId);
                    if (current?.mode === "Display") return;
                    onA2UIAction?.(
                      action,
                      runtime && current
                        ? runtime.metadata(current.ownerAgentId)
                        : metadata,
                      current
                        ? {
                            messageId: message.messageId,
                            sessionId: message.sessionId,
                            surface: current,
                          }
                        : undefined,
                    );
                  }
            }
            readOnly={readOnly}
            surfaceId={surfaceId}
            theme={theme}
          />
        );
      })}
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
  timeZone,
  renderMessageActions,
}: MessageBubbleProps): ReactNode {
  const theme = resolveChatTheme(themeOverride);
  const [containerWidth, setContainerWidth] = useState<number | null>(null);
  const [userMessageNaturalHeight, setUserMessageNaturalHeight] = useState<number | null>(null);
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
        locale={locale}
        message={message}
        theme={theme}
        timeZone={timeZone}
      />
    );
  }
  const renderedActions =
    !processMessage && renderMessageActions ? renderMessageActions(message) : null;
  const hasActions =
    renderedActions !== null &&
    renderedActions !== undefined &&
    renderedActions !== false;
  const userMessageOverflow =
    user &&
    userMessageNaturalHeight != null &&
    userMessageNaturalHeight + USER_BUBBLE_PADDING_VERTICAL * 2 >
      USER_MESSAGE_COLLAPSED_MAX_HEIGHT + 1;
  const userMessageCollapsed = userMessageOverflow && !userMessageExpanded;
  const userBubbleMaxWidth =
    containerWidth != null
      ? Math.min(USER_MESSAGE_MAX_WIDTH, Math.round(containerWidth * 0.85))
      : "85%";
  const handleUserTextLayout = (height: number) => {
    setUserMessageNaturalHeight((prev) => (prev === height ? prev : height));
    if (height + USER_BUBBLE_PADDING_VERTICAL * 2 <= USER_MESSAGE_COLLAPSED_MAX_HEIGHT + 1) {
      setUserMessageExpanded(false);
    }
  };
  return (
    <View
      onLayout={
        user
          ? (event) => {
              const nextWidth = event.nativeEvent.layout.width;
              if (nextWidth > 0 && nextWidth !== containerWidth) {
                setContainerWidth(nextWidth);
              }
            }
          : undefined
      }
      style={[
        { alignItems: user ? "flex-end" : "flex-start", marginVertical: 4 },
        style,
      ]}
    >
      {showIdentity && (!processMessage || (user && !messageSenderIsHuman(message))) ? (
        <Text style={[chatMetaTextStyle(theme), { marginBottom: 2 }]}>
          {`${actorName} · ${formatTime(message.createdAt, { timeZone, locale })}`}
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
          userMessageOverflow ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: userMessageExpanded }}
              onPress={() => setUserMessageExpanded((expanded) => !expanded)}
              style={{
                backgroundColor: theme.userBubbleColor,
                borderRadius: theme.borderRadius,
                maxHeight: userMessageCollapsed
                  ? USER_MESSAGE_COLLAPSED_MAX_HEIGHT
                  : undefined,
                maxWidth: userBubbleMaxWidth,
                overflow: userMessageCollapsed ? "hidden" : "visible",
                paddingHorizontal: USER_BUBBLE_PADDING_HORIZONTAL,
                paddingVertical: USER_BUBBLE_PADDING_VERTICAL,
                position: "relative",
              }}
            >
              <Text
                onLayout={
                  userMessageCollapsed
                    ? undefined
                    : (event) => handleUserTextLayout(event.nativeEvent.layout.height)
                }
                selectable
                style={[chatTextStyle(theme), { color: theme.userBubbleTextColor }]}
              >
                {body}
              </Text>
              {userMessageCollapsed ? (
                <>
                  <View
                    accessibilityElementsHidden
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                    pointerEvents="none"
                    style={{
                      left: USER_BUBBLE_PADDING_HORIZONTAL,
                      opacity: 0,
                      position: "absolute",
                      right: USER_BUBBLE_PADDING_HORIZONTAL,
                      top: USER_BUBBLE_PADDING_VERTICAL,
                    }}
                  >
                    <Text
                      onLayout={(event) =>
                        handleUserTextLayout(event.nativeEvent.layout.height)
                      }
                      selectable={false}
                      style={[
                        chatTextStyle(theme),
                        { color: theme.userBubbleTextColor },
                      ]}
                    >
                      {body}
                    </Text>
                  </View>
                  <View
                    accessibilityElementsHidden
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                    pointerEvents="none"
                    style={{
                      bottom: 0,
                      flexDirection: "column",
                      height: USER_MESSAGE_FADE_HEIGHT,
                      left: 0,
                      position: "absolute",
                      right: 0,
                    }}
                  >
                    {USER_BUBBLE_FADE_OPACITIES.map((opacity, index) => (
                      <View
                        key={index}
                        style={{
                          backgroundColor: theme.userBubbleColor,
                          flex: 1,
                          opacity,
                        }}
                      />
                    ))}
                  </View>
                </>
              ) : null}
            </Pressable>
          ) : (
            <View
              style={{
                backgroundColor: theme.userBubbleColor,
                borderRadius: theme.borderRadius,
                maxWidth: userBubbleMaxWidth,
                paddingHorizontal: USER_BUBBLE_PADDING_HORIZONTAL,
                paddingVertical: USER_BUBBLE_PADDING_VERTICAL,
              }}
            >
              <Text
                onLayout={(event) =>
                  handleUserTextLayout(event.nativeEvent.layout.height)
                }
                selectable
                style={[chatTextStyle(theme), { color: theme.userBubbleTextColor }]}
              >
                {body}
              </Text>
            </View>
          )
        ) : (() => {
          const plainProcessBubble = !isSystemNotice && processMessage;
          const stretchBubble = plainProcessBubble || hasBlockMarkdown(body);
          return (
          <View
            style={{
              alignSelf: stretchBubble ? "stretch" : undefined,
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
              width: plainProcessBubble ? "100%" : stretchBubble ? "92%" : undefined,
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
