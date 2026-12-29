import {
  resolveMcpStepUpAuthLabels,
  safeMcpAuthUrl,
  type McpStepUpAuthLabels,
  type McpStepUpAuthRequest,
} from "@personai/agent-ui-chat-core";
import { AgentMotion } from "@personai/agent-ui-motion-react";
import { CircleAlert, LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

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
  className?: string;
}

/**
 * Pure presentation card for MCP step-up authorization (`403 insufficient_scope`).
 *
 * Does not call host OAuth APIs, polling, toasts, i18n, or `window.open`.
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
  className,
}: McpStepUpAuthCardProps) {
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
  const rootClassName = className
    ? `ef-chat__mcp-card ${className}`
    : "ef-chat__mcp-card";

  async function handleAuthorize() {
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

  async function handleOpenUrl(url: string) {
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
    <AgentMotion
      as="section"
      preset="enter"
      replayKey={request.id}
      role="region"
      aria-label={labels.ariaLabel}
      data-theme-part="mcp-step-up-auth-card"
      className={rootClassName}
    >
      <header className="ef-chat__mcp-card-header">
        <div className="ef-chat__mcp-card-title-row">
          <h3 className="ef-chat__mcp-card-title">{labels.title}</h3>
          <span className="ef-chat__mcp-badge ef-chat__mcp-badge--warning">
            {labels.badge}
          </span>
        </div>
        {serverLabel || request.providerId ? (
          <p className="ef-chat__mcp-meta">
            {serverLabel ? <span>{labels.source(serverLabel)}</span> : null}
            {serverLabel && request.providerId ? (
              <span aria-hidden="true">·</span>
            ) : null}
            {request.providerId ? (
              <code className="ef-chat__mcp-meta-code">
                {request.providerId}
              </code>
            ) : null}
          </p>
        ) : null}
        {request.message ? (
          <p className="ef-chat__mcp-message">{request.message}</p>
        ) : null}
      </header>

      {uniqueScopes.length > 0 || openableUrl || displayError ? (
        <div className="ef-chat__mcp-card-body">
          {uniqueScopes.length > 0 ? (
            <div className="ef-chat__mcp-scope-section">
              <p className="ef-chat__mcp-section-label">
                {labels.missingScopes}
              </p>
              <ul className="ef-chat__mcp-scope-list">
                {uniqueScopes.map((scope) => (
                  <li key={scope} className="ef-chat__mcp-scope-chip">
                    {scope}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {openableUrl ? (
            <p className="ef-chat__mcp-auth-link">
              {disabled ? (
                <span aria-disabled="true">{labels.openLink}</span>
              ) : onOpenUrl ? (
                <a
                  href={openableUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    event.preventDefault();
                    void handleOpenUrl(openableUrl);
                  }}
                >
                  {labels.openLink}
                </a>
              ) : (
                <a
                  href={openableUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {labels.openLink}
                </a>
              )}
            </p>
          ) : null}

          {displayError ? (
            <p
              role="alert"
              className="ef-chat__mcp-notice ef-chat__mcp-notice--error"
            >
              <CircleAlert aria-hidden="true" size={14} />
              <span>{displayError}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      <footer className="ef-chat__mcp-card-footer">
        <button
          type="button"
          className="ef-chat__mcp-btn ef-chat__mcp-btn--ghost"
          disabled={disabled}
          onClick={() => {
            onDismiss();
          }}
        >
          {labels.later}
        </button>
        <button
          type="button"
          className="ef-chat__mcp-btn ef-chat__mcp-btn--primary"
          disabled={locked}
          aria-busy={effectiveBusy || undefined}
          onClick={() => {
            void handleAuthorize();
          }}
        >
          {effectiveBusy ? (
            <LoaderCircle
              aria-hidden="true"
              size={14}
              className="ef-chat__mcp-spinner"
            />
          ) : null}
          <span>{effectiveBusy ? labels.authorizing : labels.authorize}</span>
        </button>
      </footer>
    </AgentMotion>
  );
}
