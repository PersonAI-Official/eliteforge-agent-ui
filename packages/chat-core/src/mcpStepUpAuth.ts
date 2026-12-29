/**
 * Platform-neutral MCP step-up authorization (`403 insufficient_scope`) display
 * model, URL check, and default English labels.
 *
 * Hosts own OAuth session startup, polling, browser launching, and toasts.
 */

export interface McpStepUpAuthRequest {
  id: string;
  providerId?: string | null;
  accountKind?: string | null;
  serverCode?: string | null;
  serverName?: string | null;
  missingScopes: string[];
  resourceMetadata?: string | null;
  message?: string | null;
  createdAt?: number;
}

export interface McpStepUpAuthLabels {
  ariaLabel: string;
  title: string;
  badge: string;
  source: (server: string) => string;
  missingScopes: string;
  openLink: string;
  later: string;
  authorize: string;
  authorizing: string;
  authorizeFailed: string;
  popupBlocked: string;
}

export const defaultMcpStepUpAuthLabels: McpStepUpAuthLabels = {
  ariaLabel: "Additional MCP authorization",
  title: "Additional MCP authorization",
  badge: "403 insufficient_scope",
  source: (server) => `From MCP server ${server}`,
  missingScopes: "Missing permissions",
  openLink: "Open the authorization page again",
  later: "Later",
  authorize: "Grant missing permissions",
  authorizing: "Waiting for authorization...",
  authorizeFailed: "The additional authorization could not be started.",
  popupBlocked:
    "The authorization page could not be opened. Allow popups and try again.",
};

export function resolveMcpStepUpAuthLabels(
  overrides?: Partial<McpStepUpAuthLabels>,
): McpStepUpAuthLabels {
  if (!overrides) return defaultMcpStepUpAuthLabels;
  return { ...defaultMcpStepUpAuthLabels, ...overrides };
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

/**
 * Validates an authorization URL: rejects embedded credentials, always allows
 * HTTPS, and allows HTTP only on loopback hosts.
 */
export function safeMcpAuthUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === "https:") return parsed;
    if (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/** Checks whether an authorization fallback link is safe to open. */
export function isOpenableMcpAuthUrl(raw: string | null | undefined): boolean {
  return Boolean(safeMcpAuthUrl(raw));
}
