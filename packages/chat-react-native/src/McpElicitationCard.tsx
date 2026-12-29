import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  buildMcpElicitationContent,
  createMcpElicitationInitialValue,
  mcpElicitationEnumOptionLabel,
  readMcpElicitationSchema,
  resolveMcpElicitationLabels,
  safeMcpElicitationUrl,
  validateMcpElicitationValue,
  type McpElicitationAction,
  type McpElicitationField,
  type McpElicitationFieldError,
  type McpElicitationLabels,
  type McpElicitationRequest,
} from "@personai/agent-ui-chat-core/headless";
import {
  resolveChatTheme,
  type ChatReactNativeTheme,
  type ChatStyle,
} from "./theme";

export interface McpElicitationCardProps {
  request: McpElicitationRequest;
  onSubmit: (
    action: McpElicitationAction,
    content?: Record<string, unknown>,
  ) => void | Promise<void>;
  onOpenUrl?: (url: string) => boolean | Promise<boolean>;
  labels?: Partial<McpElicitationLabels>;
  disabled?: boolean;
  theme?: Partial<ChatReactNativeTheme>;
  style?: ChatStyle;
  testID?: string;
}

/**
 * Native presentation card for MCP elicitation (`form` and `url` modes).
 *
 * Reuses `chat-core/headless` schema parsing, validation, content assembly,
 * URL safety checks, and default labels. No host APIs, toasts, or Linking
 * calls are made here.
 */
export function McpElicitationCard({
  request,
  onSubmit,
  onOpenUrl,
  labels: labelOverrides,
  disabled = false,
  theme: themeOverride,
  style,
  testID,
}: McpElicitationCardProps): ReactNode {
  const theme = useMemo(() => resolveChatTheme(themeOverride), [themeOverride]);
  const labels = useMemo(
    () => resolveMcpElicitationLabels(labelOverrides),
    [labelOverrides],
  );
  const spec = useMemo(
    () => readMcpElicitationSchema(request.requestedSchema),
    [request.requestedSchema],
  );
  const inputRefs = useRef<Record<string, { focus?: () => void } | null>>({});
  const generationRef = useRef(0);
  const submittingRef = useRef(false);
  const openingRef = useRef(false);
  const [value, setValue] = useState<Record<string, unknown>>(() =>
    createMcpElicitationInitialValue(spec),
  );
  const [errors, setErrors] = useState<Record<string, McpElicitationFieldError>>(
    {},
  );
  const [busyAction, setBusyAction] = useState<McpElicitationAction | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
    };
  }, []);

  const prevRequestIdRef = useRef(request.id);
  useEffect(() => {
    if (prevRequestIdRef.current !== request.id) {
      prevRequestIdRef.current = request.id;
      generationRef.current += 1;
      submittingRef.current = false;
      openingRef.current = false;
      inputRefs.current = {};
      setValue(createMcpElicitationInitialValue(spec));
      setErrors({});
      setError(null);
      setBusyAction(null);
      setOpening(false);
      return;
    }
    const defaults = createMcpElicitationInitialValue(spec);
    const validFieldNames = new Set(spec.fields.map((f) => f.name));
    setValue((current) => {
      let changed = false;
      const next = { ...current };
      for (const [k, v] of Object.entries(defaults)) {
        if (!(k in next)) {
          next[k] = v;
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setErrors((current) => {
      let changed = false;
      const next: Record<string, McpElicitationFieldError> = {};
      for (const [k, v] of Object.entries(current)) {
        if (validFieldNames.has(k)) {
          next[k] = v;
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [request.id, spec]);

  const secureUrl = safeMcpElicitationUrl(request.url);
  const safePayloadOrigin = request.origin
    ? safeMcpElicitationUrl(request.origin)
    : null;
  const displayOrigin = request.url
    ? (secureUrl?.origin ?? null)
    : (safePayloadOrigin?.origin ?? null);
  const sourceLabel =
    request.serverName?.trim() || request.serverCode?.trim() || null;
  const toolName = request.toolName?.trim() || null;
  const busy = disabled || busyAction !== null;

  function updateField(name: string, next: unknown): void {
    setValue((current) => ({ ...current, [name]: next }));
    setErrors((current) => {
      if (!(name in current)) return current;
      const nextErrors = { ...current };
      delete nextErrors[name];
      return nextErrors;
    });
  }

  async function handleOpenUrl(): Promise<void> {
    if (
      !secureUrl ||
      !onOpenUrl ||
      openingRef.current ||
      submittingRef.current ||
      disabled
    ) {
      return;
    }
    openingRef.current = true;
    const gen = generationRef.current;
    setOpening(true);
    setError(null);
    try {
      const opened = await onOpenUrl(secureUrl.toString());
      if (gen !== generationRef.current) return;
      if (!opened) {
        setError(labels.popupBlocked);
      }
    } catch (reason) {
      if (gen !== generationRef.current) return;
      setError(
        reason instanceof Error && reason.message
          ? reason.message
          : labels.popupBlocked,
      );
    } finally {
      if (gen === generationRef.current) {
        openingRef.current = false;
        setOpening(false);
      }
    }
  }

  async function respond(action: McpElicitationAction): Promise<void> {
    if (disabled || submittingRef.current) return;
    setError(null);
    let content: Record<string, unknown> | undefined;
    if (action === "accept") {
      if (request.mode === "form") {
        const nextErrors = validateMcpElicitationValue(spec, value);
        if (Object.keys(nextErrors).length > 0) {
          setErrors(nextErrors);
          const firstKey = spec.fields.find((f) => f.name in nextErrors)?.name;
          if (firstKey) {
            inputRefs.current[firstKey]?.focus?.();
          }
          return;
        }
        content = buildMcpElicitationContent(spec.fields, value);
      } else if (!secureUrl) {
        setError(labels.invalidUrl);
        return;
      }
    }
    submittingRef.current = true;
    const gen = generationRef.current;
    setBusyAction(action);
    try {
      await onSubmit(action, content);
    } catch (reason) {
      if (gen !== generationRef.current) return;
      setError(
        reason instanceof Error && reason.message
          ? reason.message
          : labels.submitFailed,
      );
    } finally {
      if (gen === generationRef.current) {
        submittingRef.current = false;
        setBusyAction(null);
      }
    }
  }

  function keyboardType(field: McpElicitationField) {
    if (field.type === "number" || field.type === "integer") {
      if (field.minimum === undefined || field.minimum < 0) {
        return "numbers-and-punctuation" as const;
      }
      return field.type === "integer"
        ? ("number-pad" as const)
        : ("decimal-pad" as const);
    }
    if (field.format === "email") return "email-address" as const;
    if (field.format === "uri") return "url" as const;
    return "default" as const;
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
        {sourceLabel || toolName ? (
          <Text
            style={{
              color: theme.mutedTextColor,
              fontSize: 12,
              lineHeight: 17,
            }}
          >
            {sourceLabel ? labels.source(sourceLabel) : ""}
            {sourceLabel && toolName ? " · " : ""}
            {toolName ? labels.tool(toolName) : ""}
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

      {/* Body */}
      <View style={{ gap: 12, paddingHorizontal: 14, paddingVertical: 12 }}>
        {request.mode === "url" ? (
          <View
            style={{
              backgroundColor: theme.subtleSurfaceColor,
              borderColor: secureUrl ? theme.borderColor : theme.dangerColor,
              borderRadius: 8,
              borderWidth: 1,
              gap: 8,
              padding: 12,
            }}
          >
            <Text
              style={{
                color: theme.mutedTextColor,
                fontSize: 11,
                fontWeight: "600",
                letterSpacing: 0.5,
                textTransform: "uppercase",
              }}
            >
              {labels.targetOrigin}
            </Text>
            <Text
              selectable
              style={{
                color: secureUrl ? theme.textColor : theme.dangerColor,
                fontSize: 14,
                fontWeight: "600",
              }}
            >
              {displayOrigin ?? labels.originUnavailable}
            </Text>
            {request.url ? (
              <Text
                selectable
                style={{
                  backgroundColor: theme.panelColor,
                  borderColor: theme.borderColor,
                  borderRadius: 6,
                  borderWidth: 1,
                  color: theme.mutedTextColor,
                  fontSize: 11.5,
                  lineHeight: 16,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                }}
              >
                {request.url}
              </Text>
            ) : null}
            {!secureUrl ? (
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
                {labels.invalidUrl}
              </Text>
            ) : onOpenUrl ? (
              <Pressable
                accessibilityLabel={opening ? labels.openingUrl : labels.openUrl}
                accessibilityRole="button"
                accessibilityState={{ busy: opening, disabled: opening || busy }}
                disabled={opening || busy}
                onPress={() => {
                  void handleOpenUrl();
                }}
                style={({ pressed }) => ({
                  alignItems: "center",
                  alignSelf: "flex-start",
                  backgroundColor: theme.panelColor,
                  borderColor: theme.borderColor,
                  borderRadius: 6,
                  borderWidth: 1,
                  flexDirection: "row",
                  gap: 6,
                  minHeight: 34,
                  opacity: opening || busy ? 0.5 : pressed ? 0.75 : 1,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                })}
              >
                {opening ? (
                  <ActivityIndicator color={theme.textColor} size="small" />
                ) : null}
                <Text
                  style={{
                    color: theme.textColor,
                    fontSize: 13,
                    fontWeight: "500",
                  }}
                >
                  {opening ? labels.openingUrl : labels.openUrl}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : spec.fields.length > 0 ? (
          <View style={{ gap: 12 }}>
            {spec.fields.map((field) => {
              const errorCode = errors[field.name];
              const isEmailOrUri =
                field.format === "email" || field.format === "uri";
              return (
                <View key={`${request.id}-${field.name}`} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", gap: 4 }}>
                    <Text
                      style={{
                        color: theme.textColor,
                        fontSize: 13,
                        fontWeight: "500",
                      }}
                    >
                      {field.title}
                    </Text>
                    {field.required ? (
                      <Text
                        style={{ color: theme.dangerColor, fontWeight: "600" }}
                      >
                        *
                      </Text>
                    ) : null}
                  </View>
                  {field.description ? (
                    <Text
                      style={{
                        color: theme.mutedTextColor,
                        fontSize: 12,
                        lineHeight: 16,
                      }}
                    >
                      {field.description}
                    </Text>
                  ) : null}
                  {field.type === "enum" ? (
                    <View
                      accessibilityLabel={field.title}
                      accessibilityRole="radiogroup"
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
                    >
                      {(field.enumValues ?? []).map((option, index) => {
                        const selected = Object.is(value[field.name], option);
                        return (
                          <Pressable
                            key={`${field.name}-${index}`}
                            accessibilityRole="radio"
                            accessibilityState={{
                              checked: selected,
                              disabled: busy,
                            }}
                            disabled={busy}
                            onPress={() =>
                              updateField(
                                field.name,
                                selected && !field.required
                                  ? undefined
                                  : option,
                              )
                            }
                            style={({ pressed }) => ({
                              backgroundColor: selected
                                ? theme.primaryColor
                                : theme.subtleSurfaceColor,
                              borderColor: selected
                                ? theme.primaryColor
                                : errorCode
                                  ? theme.dangerColor
                                  : theme.borderColor,
                              borderRadius: 6,
                              borderWidth: 1,
                              opacity: busy ? 0.55 : pressed ? 0.75 : 1,
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                            })}
                          >
                            <Text
                              style={{
                                color: selected
                                  ? theme.primaryTextColor
                                  : theme.textColor,
                                fontSize: 13,
                              }}
                            >
                              {mcpElicitationEnumOptionLabel(
                                field,
                                option,
                                index,
                              )}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : field.type === "boolean" ? (
                    <View
                      style={{
                        alignItems: "center",
                        flexDirection: "row",
                        gap: 8,
                      }}
                    >
                      <Switch
                        accessibilityLabel={field.title}
                        disabled={busy}
                        onValueChange={(next) => updateField(field.name, next)}
                        trackColor={{
                          false: theme.borderColor,
                          true: theme.primaryColor,
                        }}
                        value={value[field.name] === true}
                      />
                      <Text
                        style={{ color: theme.mutedTextColor, fontSize: 12 }}
                      >
                        {labels.booleanHint}
                      </Text>
                    </View>
                  ) : (
                    <TextInput
                      ref={(node) => {
                        inputRefs.current[field.name] = node;
                      }}
                      accessibilityLabel={field.title}
                      autoCapitalize={isEmailOrUri ? "none" : undefined}
                      autoCorrect={isEmailOrUri ? false : undefined}
                      editable={!busy}
                      keyboardType={keyboardType(field)}
                      maxLength={field.maxLength}
                      onChangeText={(next) =>
                        updateField(field.name, next === "" ? undefined : next)
                      }
                      style={{
                        backgroundColor: theme.subtleSurfaceColor,
                        borderColor: errorCode
                          ? theme.dangerColor
                          : theme.borderColor,
                        borderRadius: 6,
                        borderWidth: 1,
                        color: theme.textColor,
                        fontSize: 13,
                        minHeight: 36,
                        opacity: busy ? 0.55 : 1,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                      }}
                      value={
                        value[field.name] === undefined
                          ? ""
                          : String(value[field.name])
                      }
                    />
                  )}
                  {errorCode ? (
                    <Text
                      accessibilityLiveRegion="assertive"
                      style={{ color: theme.dangerColor, fontSize: 12 }}
                    >
                      {labels.fieldError(field, errorCode)}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : spec.unsupported.length === 0 ? (
          <Text
            style={{
              color: theme.mutedTextColor,
              fontSize: 13,
              lineHeight: 19,
            }}
          >
            {labels.noFields}
          </Text>
        ) : null}

        {spec.unsupported.length > 0 ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{
              backgroundColor: theme.warningBackgroundColor,
              borderColor: theme.warningColor,
              borderRadius: 6,
              borderWidth: 1,
              color: theme.warningColor,
              fontSize: 12,
              lineHeight: 17,
              paddingHorizontal: 10,
              paddingVertical: 8,
            }}
          >
            {labels.unsupported(spec.unsupported)}
          </Text>
        ) : null}

        {error ? (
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
            {error}
          </Text>
        ) : null}
      </View>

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
          accessibilityLabel={labels.cancel}
          accessibilityRole="button"
          accessibilityState={{
            busy: busyAction === "cancel",
            disabled: busy,
          }}
          disabled={busy}
          onPress={() => {
            void respond("cancel");
          }}
          style={({ pressed }) => ({
            minHeight: 34,
            justifyContent: "center",
            opacity: busy ? 0.5 : pressed ? 0.7 : 1,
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
            {labels.cancel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={labels.decline}
          accessibilityRole="button"
          accessibilityState={{
            busy: busyAction === "decline",
            disabled: busy,
          }}
          disabled={busy}
          onPress={() => {
            void respond("decline");
          }}
          style={({ pressed }) => ({
            backgroundColor: theme.panelColor,
            borderColor: theme.borderColor,
            borderRadius: 6,
            borderWidth: 1,
            justifyContent: "center",
            minHeight: 34,
            opacity: busy ? 0.5 : pressed ? 0.75 : 1,
            paddingHorizontal: 12,
          })}
        >
          <Text
            style={{ color: theme.textColor, fontSize: 13, fontWeight: "500" }}
          >
            {labels.decline}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={
            busyAction === "accept"
              ? labels.submitting
              : request.mode === "url"
                ? labels.complete
                : labels.confirm
          }
          accessibilityRole="button"
          accessibilityState={{
            busy: busyAction === "accept",
            disabled: busy || (request.mode === "url" && !secureUrl),
          }}
          disabled={busy || (request.mode === "url" && !secureUrl)}
          onPress={() => {
            void respond("accept");
          }}
          style={({ pressed }) => ({
            alignItems: "center",
            backgroundColor: theme.primaryColor,
            borderRadius: 6,
            flexDirection: "row",
            gap: 6,
            justifyContent: "center",
            minHeight: 34,
            opacity:
              busy || (request.mode === "url" && !secureUrl)
                ? 0.5
                : pressed
                  ? 0.8
                  : 1,
            paddingHorizontal: 14,
          })}
        >
          {busyAction === "accept" ? (
            <ActivityIndicator color={theme.primaryTextColor} size="small" />
          ) : null}
          <Text
            style={{
              color: theme.primaryTextColor,
              fontSize: 13,
              fontWeight: "500",
            }}
          >
            {busyAction === "accept"
              ? labels.submitting
              : request.mode === "url"
                ? labels.complete
                : labels.confirm}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
