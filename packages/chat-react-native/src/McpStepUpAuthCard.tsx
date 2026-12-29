import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  resolveMcpStepUpAuthLabels,
  safeMcpAuthUrl,
  type McpStepUpAuthLabels,
  type McpStepUpAuthRequest,
} from "@personai/agent-ui-chat-core/headless";
import {
  resolveChatTheme,
  type ChatReactNativeTheme,
  type ChatStyle,
} from "./theme";

export interface McpStepUpAuthCardProps {
  request: McpStepUpAuthRequest;
  authorizeUrl?: string | null;
  busy?: boolean;
  error?: string | null;
  onAuthorize: () => void | Promise<void>;
  onOpenUrl?: (url: string) => void | boolean | Promise<void | boolean>;
  onDismiss: () => void;
  labels?: Partial<McpStepUpAuthLabels>;
  disabled?: boolean;
  theme?: Partial<ChatReactNativeTheme>;
  style?: ChatStyle;
  testID?: string;
}

/**
 * Native presentation card for MCP step-up authorization (`403 insufficient_scope`).
 *
 * No host OAuth APIs, polling, toasts, or Linking calls are made here.
 */
export function McpStepUpAuthCard({
  request,
  authorizeUrl,
  busy = false,
  error,
  onAuthorize,
  onOpenUrl,
  onDismiss,
  labels: labelOverrides,
  disabled = false,
  theme: themeOverride,
  style,
  testID,
}: McpStepUpAuthCardProps): ReactNode {
  const theme = useMemo(() => resolveChatTheme(themeOverride), [themeOverride]);
  const labels = useMemo(
    () => resolveMcpStepUpAuthLabels(labelOverrides),
    [labelOverrides],
  );
  const generationRef = useRef(0);
  const authorizingRef = useRef(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
    };
  }, []);

  const prevRequestIdRef = useRef(request.id);
  useEffect(() => {
    if (prevRequestIdRef.current === request.id) return;
    prevRequestIdRef.current = request.id;
    generationRef.current += 1;
    authorizingRef.current = false;
    setLocalBusy(false);
    setLocalError(null);
  }, [request.id]);

  const serverLabel =
    request.serverName?.trim() || request.serverCode?.trim() || null;
  const openableUrl = safeMcpAuthUrl(authorizeUrl)?.toString() ?? null;
  const uniqueScopes = useMemo(
    () => Array.from(new Set(request.missingScopes)),
    [request.missingScopes],
  );
  const displayError = error ?? localError;
  const effectiveBusy = busy || localBusy;
  const locked = disabled || effectiveBusy;
  const showOpenLink = Boolean(openableUrl && onOpenUrl);

  async function handleAuthorize(): Promise<void> {
    if (locked || authorizingRef.current) return;
    authorizingRef.current = true;
    const gen = generationRef.current;
    setLocalBusy(true);
    setLocalError(null);
    try {
      await onAuthorize();
    } catch (reason) {
      if (gen !== generationRef.current) return;
      setLocalError(
        reason instanceof Error && reason.message
          ? reason.message
          : labels.authorizeFailed,
      );
    } finally {
      if (gen === generationRef.current) {
        authorizingRef.current = false;
        setLocalBusy(false);
      }
    }
  }

  async function handleOpenUrl(url: string): Promise<void> {
    if (disabled || !onOpenUrl) return;
    const gen = generationRef.current;
    setLocalError(null);
    try {
      const opened = await onOpenUrl(url);
      if (gen !== generationRef.current) return;
      if (opened === false) {
        setLocalError(labels.popupBlocked);
      }
    } catch (reason) {
      if (gen !== generationRef.current) return;
      setLocalError(
        reason instanceof Error && reason.message
          ? reason.message
          : labels.popupBlocked,
      );
    }
  }

  return (
    <View
      accessibilityLabel={labels.ariaLabel}
      style={[
        {
          alignSelf: "stretch",
          backgroundColor: theme.panelColor,
          borderColor: theme.borderColor,
          borderRadius: theme.borderRadius,
          borderWidth: 1,
          minWidth: 0,
          overflow: "hidden",
        },
        style,
      ]}
      testID={testID}
    >
      {/* Header */}
      <View
        style={{
          borderBottomColor: theme.borderColor,
          borderBottomWidth: 1,
          gap: 4,
          paddingHorizontal: 14,
          paddingVertical: 12,
        }}
      >
        <View
          style={{
            alignItems: "center",
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{
              color: theme.textColor,
              fontSize: 14,
              fontWeight: "600",
              lineHeight: 20,
            }}
          >
            {labels.title}
          </Text>
          <View
            style={{
              backgroundColor: theme.warningBackgroundColor,
              borderColor: theme.warningColor,
              borderRadius: 999,
              borderWidth: 1,
              paddingHorizontal: 7,
              paddingVertical: 2,
            }}
          >
            <Text
              style={{
                color: theme.warningColor,
                fontSize: 11,
                fontWeight: "500",
              }}
            >
              {labels.badge}
            </Text>
          </View>
        </View>
        {serverLabel || request.providerId ? (
          <Text
            style={{
              color: theme.mutedTextColor,
              fontSize: 12,
              lineHeight: 17,
            }}
          >
            {serverLabel ? labels.source(serverLabel) : ""}
            {serverLabel && request.providerId ? " · " : ""}
            {request.providerId ? request.providerId : ""}
          </Text>
        ) : null}
        {request.message ? (
          <Text
            selectable
            style={{
              color: theme.textColor,
              fontSize: 13.5,
              lineHeight: 20,
              marginTop: 2,
            }}
          >
            {request.message}
          </Text>
        ) : null}
      </View>

      {uniqueScopes.length > 0 || showOpenLink || displayError ? (
        <View style={{ gap: 10, paddingHorizontal: 14, paddingVertical: 12 }}>
          {uniqueScopes.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text
                style={{
                  color: theme.mutedTextColor,
                  fontSize: 11,
                  fontWeight: "600",
                  letterSpacing: 0.5,
                  textTransform: "uppercase",
                }}
              >
                {labels.missingScopes}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {uniqueScopes.map((scope) => (
                  <View
                    key={scope}
                    style={{
                      backgroundColor: theme.subtleSurfaceColor,
                      borderColor: theme.borderColor,
                      borderRadius: 6,
                      borderWidth: 1,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                    }}
                  >
                    <Text
                      selectable
                      style={{ color: theme.textColor, fontSize: 12 }}
                    >
                      {scope}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {showOpenLink && openableUrl ? (
            <Pressable
              accessibilityLabel={labels.openLink}
              accessibilityRole="link"
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() => {
                void handleOpenUrl(openableUrl);
              }}
              style={({ pressed }) => ({
                opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
              })}
            >
              <Text
                style={{
                  color: theme.primaryColor,
                  fontSize: 12,
                  textDecorationLine: "underline",
                }}
              >
                {labels.openLink}
              </Text>
            </Pressable>
          ) : null}

          {displayError ? (
            <Text
              accessibilityLiveRegion="assertive"
              style={{
                backgroundColor: theme.dangerBackgroundColor,
                borderColor: theme.dangerColor,
                borderRadius: 6,
                borderWidth: 1,
                color: theme.dangerColor,
                fontSize: 12,
                lineHeight: 17,
                paddingHorizontal: 10,
                paddingVertical: 8,
              }}
            >
              {displayError}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Footer */}
      <View
        style={{
          alignItems: "center",
          backgroundColor: theme.subtleSurfaceColor,
          borderTopColor: theme.borderColor,
          borderTopWidth: 1,
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 8,
          justifyContent: "flex-end",
          paddingHorizontal: 14,
          paddingVertical: 10,
        }}
      >
        <Pressable
          accessibilityLabel={labels.later}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => {
            onDismiss();
          }}
          style={({ pressed }) => ({
            justifyContent: "center",
            minHeight: 34,
            opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
            paddingHorizontal: 12,
          })}
        >
          <Text
            style={{
              color: theme.mutedTextColor,
              fontSize: 13,
              fontWeight: "500",
            }}
          >
            {labels.later}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={
            effectiveBusy ? labels.authorizing : labels.authorize
          }
          accessibilityRole="button"
          accessibilityState={{ busy: effectiveBusy, disabled: locked }}
          disabled={locked}
          onPress={() => {
            void handleAuthorize();
          }}
          style={({ pressed }) => ({
            alignItems: "center",
            backgroundColor: theme.primaryColor,
            borderRadius: 6,
            flexDirection: "row",
            gap: 6,
            justifyContent: "center",
            minHeight: 34,
            opacity: locked ? 0.5 : pressed ? 0.8 : 1,
            paddingHorizontal: 14,
          })}
        >
          {effectiveBusy ? (
            <ActivityIndicator color={theme.primaryTextColor} size="small" />
          ) : null}
          <Text
            style={{
              color: theme.primaryTextColor,
              fontSize: 13,
              fontWeight: "500",
            }}
          >
            {effectiveBusy ? labels.authorizing : labels.authorize}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
