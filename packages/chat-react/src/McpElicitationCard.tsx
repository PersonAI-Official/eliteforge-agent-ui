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
} from "@personai/agent-ui-chat-core";
import { AgentMotion } from "@personai/agent-ui-motion-react";
import {
  CircleAlert,
  ExternalLink,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";

export interface McpElicitationCardProps {
  request: McpElicitationRequest;
  onSubmit: (
    action: McpElicitationAction,
    content?: Record<string, unknown>,
  ) => void | Promise<void>;
  onOpenUrl?: (url: string) => boolean | Promise<boolean>;
  labels?: Partial<McpElicitationLabels>;
  disabled?: boolean;
  className?: string;
}

/**
 * Pure presentation card for MCP elicitation (`form` and `url` modes).
 *
 * Does not call host APIs, toasts, i18n, or `window.open`. All side effects
 * are delegated to `onSubmit` and `onOpenUrl`.
 */
export function McpElicitationCard({
  request,
  onSubmit,
  onOpenUrl,
  labels: labelOverrides,
  disabled = false,
  className,
}: McpElicitationCardProps) {
  const labels = useMemo(
    () => resolveMcpElicitationLabels(labelOverrides),
    [labelOverrides],
  );
  const baseId = useId();
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const generationRef = useRef(0);
  const submittingRef = useRef(false);
  const openingRef = useRef(false);
  const spec = useMemo(
    () => readMcpElicitationSchema(request.requestedSchema),
    [request.requestedSchema],
  );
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
      fieldRefs.current = {};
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

  function updateField(name: string, next: unknown) {
    setValue((current) => ({ ...current, [name]: next }));
    setErrors((current) => {
      if (!(name in current)) return current;
      const nextErrors = { ...current };
      delete nextErrors[name];
      return nextErrors;
    });
  }

  async function handleOpenUrl() {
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

  async function respond(action: McpElicitationAction) {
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
            requestAnimationFrame(() => {
              fieldRefs.current[firstKey]?.focus();
            });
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

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.mode === "url" && !secureUrl) return;
    void respond("accept");
  }

  const rootClassName = className
    ? `ef-chat__mcp-card ${className}`
    : "ef-chat__mcp-card";

  function inputType(field: McpElicitationField): string {
    if (field.type === "number" || field.type === "integer") return "text";
    if (field.format === "email") return "email";
    if (field.format === "uri") return "url";
    if (field.format === "date") return "date";
    return "text";
  }

  return (
    <AgentMotion
      as="section"
      preset="enter"
      replayKey={request.id}
      role="region"
      aria-label={labels.ariaLabel}
      data-theme-part="mcp-elicitation-card"
      data-mode={request.mode}
      className={rootClassName}
    >
      <form className="ef-chat__mcp-form" onSubmit={handleFormSubmit} noValidate>
        <header className="ef-chat__mcp-card-header">
          <div className="ef-chat__mcp-card-title-row">
            <h3 className="ef-chat__mcp-card-title">{labels.title}</h3>
          </div>
          {sourceLabel || toolName ? (
            <p className="ef-chat__mcp-meta">
              {sourceLabel ? <span>{labels.source(sourceLabel)}</span> : null}
              {sourceLabel && toolName ? (
                <span aria-hidden="true">·</span>
              ) : null}
              {toolName ? <span>{labels.tool(toolName)}</span> : null}
            </p>
          ) : null}
          {request.message ? (
            <p className="ef-chat__mcp-message">{request.message}</p>
          ) : null}
        </header>

        <div className="ef-chat__mcp-card-body">
          {request.mode === "url" ? (
            <div
              className="ef-chat__mcp-url-box"
              data-valid={secureUrl ? "true" : "false"}
            >
              <p className="ef-chat__mcp-section-label">
                {labels.targetOrigin}
              </p>
              <div className="ef-chat__mcp-origin-row">
                {secureUrl ? (
                  <ShieldCheck
                    aria-hidden="true"
                    size={16}
                    className="ef-chat__mcp-origin-icon"
                  />
                ) : (
                  <ShieldAlert
                    aria-hidden="true"
                    size={16}
                    className="ef-chat__mcp-origin-icon ef-chat__mcp-origin-icon--invalid"
                  />
                )}
                <p className="ef-chat__mcp-origin">
                  {displayOrigin ?? labels.originUnavailable}
                </p>
              </div>
              {request.url ? (
                <p className="ef-chat__mcp-full-url">{request.url}</p>
              ) : null}
              {!secureUrl ? (
                <p
                  role="alert"
                  className="ef-chat__mcp-notice ef-chat__mcp-notice--error"
                >
                  <CircleAlert aria-hidden="true" size={14} />
                  <span>{labels.invalidUrl}</span>
                </p>
              ) : onOpenUrl ? (
                <div className="ef-chat__mcp-url-actions">
                  <button
                    type="button"
                    className="ef-chat__mcp-btn ef-chat__mcp-btn--outline"
                    disabled={opening || busy}
                    aria-busy={opening || undefined}
                    onClick={() => {
                      void handleOpenUrl();
                    }}
                  >
                    {opening ? (
                      <LoaderCircle
                        aria-hidden="true"
                        size={14}
                        className="ef-chat__mcp-spinner"
                      />
                    ) : (
                      <ExternalLink aria-hidden="true" size={14} />
                    )}
                    <span>{opening ? labels.openingUrl : labels.openUrl}</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : spec.fields.length > 0 ? (
            <div
              className="ef-chat__mcp-fields"
              data-columns={spec.fields.length === 1 ? "1" : "2"}
            >
              {spec.fields.map((field, fieldIndex) => {
                const fieldId = `${baseId}-field-${fieldIndex}`;
                const descriptionId = field.description
                  ? `${fieldId}-description`
                  : undefined;
                const errorCode = errors[field.name];
                const errorId = errorCode ? `${fieldId}-error` : undefined;
                const describedBy =
                  [descriptionId, errorId].filter(Boolean).join(" ") ||
                  undefined;
                return (
                  <div
                    key={`${request.id}-${field.name}`}
                    className="ef-chat__mcp-field"
                  >
                    <div className="ef-chat__mcp-field-label-row">
                      <label
                        htmlFor={fieldId}
                        className="ef-chat__mcp-field-label"
                      >
                        {field.title}
                      </label>
                      {field.required ? (
                        <span
                          aria-hidden="true"
                          className="ef-chat__mcp-required"
                        >
                          *
                        </span>
                      ) : null}
                    </div>
                    {field.description ? (
                      <p id={descriptionId} className="ef-chat__mcp-field-desc">
                        {field.description}
                      </p>
                    ) : null}
                    {field.type === "enum" ? (
                      <select
                        ref={(node) => {
                          fieldRefs.current[field.name] = node;
                        }}
                        id={fieldId}
                        className="ef-chat__mcp-select"
                        aria-describedby={describedBy}
                        aria-invalid={Boolean(errorCode) || undefined}
                        aria-required={field.required || undefined}
                        disabled={busy}
                        value={(() => {
                          const options = field.enumValues ?? [];
                          const index = options.findIndex((opt) =>
                            Object.is(opt, value[field.name]),
                          );
                          return index >= 0 ? String(index) : "";
                        })()}
                        onChange={(event) => {
                          const raw = event.target.value;
                          if (raw === "") {
                            updateField(field.name, undefined);
                            return;
                          }
                          const options = field.enumValues ?? [];
                          updateField(field.name, options[Number(raw)]);
                        }}
                      >
                        <option value="">{labels.selectPlaceholder}</option>
                        {(field.enumValues ?? []).map((option, index) => (
                          <option
                            key={`${field.name}-${index}`}
                            value={String(index)}
                          >
                            {mcpElicitationEnumOptionLabel(
                              field,
                              option,
                              index,
                            )}
                          </option>
                        ))}
                      </select>
                    ) : field.type === "boolean" ? (
                      <div className="ef-chat__mcp-switch-row">
                        <button
                          ref={(node) => {
                            fieldRefs.current[field.name] = node;
                          }}
                          id={fieldId}
                          type="button"
                          role="switch"
                          aria-checked={value[field.name] === true}
                          aria-describedby={describedBy}
                          aria-invalid={Boolean(errorCode) || undefined}
                          aria-required={field.required || undefined}
                          disabled={busy}
                          className="ef-chat__mcp-switch"
                          onClick={() =>
                            updateField(
                              field.name,
                              !(value[field.name] === true),
                            )
                          }
                        >
                          <span className="ef-chat__mcp-switch-thumb" />
                        </button>
                        <span className="ef-chat__mcp-switch-hint">
                          {labels.booleanHint}
                        </span>
                      </div>
                    ) : (
                      <input
                        ref={(node) => {
                          fieldRefs.current[field.name] = node;
                        }}
                        id={fieldId}
                        className="ef-chat__mcp-input"
                        aria-describedby={describedBy}
                        aria-invalid={Boolean(errorCode) || undefined}
                        aria-required={field.required || undefined}
                        disabled={busy}
                        type={inputType(field)}
                        inputMode={
                          field.type === "integer"
                            ? "numeric"
                            : field.type === "number"
                              ? "decimal"
                              : undefined
                        }
                        minLength={field.minLength}
                        maxLength={field.maxLength}
                        value={
                          value[field.name] === undefined
                            ? ""
                            : String(value[field.name])
                        }
                        onChange={(event) =>
                          updateField(
                            field.name,
                            event.target.value === ""
                              ? undefined
                              : event.target.value,
                          )
                        }
                      />
                    )}
                    {errorCode ? (
                      <p
                        id={errorId}
                        role="alert"
                        className="ef-chat__mcp-field-error"
                      >
                        {labels.fieldError(field, errorCode)}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : spec.unsupported.length === 0 ? (
            <p className="ef-chat__mcp-empty">{labels.noFields}</p>
          ) : null}

          {spec.unsupported.length > 0 ? (
            <p
              role="status"
              className="ef-chat__mcp-notice ef-chat__mcp-notice--warning"
            >
              <CircleAlert aria-hidden="true" size={14} />
              <span>{labels.unsupported(spec.unsupported)}</span>
            </p>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="ef-chat__mcp-notice ef-chat__mcp-notice--error"
            >
              <CircleAlert aria-hidden="true" size={14} />
              <span>{error}</span>
            </p>
          ) : null}
        </div>

        <footer className="ef-chat__mcp-card-footer">
          <button
            type="button"
            className="ef-chat__mcp-btn ef-chat__mcp-btn--ghost"
            disabled={busy}
            aria-busy={busyAction === "cancel" || undefined}
            onClick={() => {
              void respond("cancel");
            }}
          >
            {labels.cancel}
          </button>
          <button
            type="button"
            className="ef-chat__mcp-btn ef-chat__mcp-btn--outline"
            disabled={busy}
            aria-busy={busyAction === "decline" || undefined}
            onClick={() => {
              void respond("decline");
            }}
          >
            {labels.decline}
          </button>
          <button
            type="submit"
            className="ef-chat__mcp-btn ef-chat__mcp-btn--primary"
            disabled={busy || (request.mode === "url" && !secureUrl)}
            aria-busy={busyAction === "accept" || undefined}
          >
            {busyAction === "accept" ? (
              <LoaderCircle
                aria-hidden="true"
                size={14}
                className="ef-chat__mcp-spinner"
              />
            ) : null}
            <span>
              {busyAction === "accept"
                ? labels.submitting
                : request.mode === "url"
                  ? labels.complete
                  : labels.confirm}
            </span>
          </button>
        </footer>
      </form>
    </AgentMotion>
  );
}
