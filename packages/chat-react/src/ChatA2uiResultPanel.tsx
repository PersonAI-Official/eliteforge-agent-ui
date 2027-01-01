import "@personai/agent-ui-a2ui-react/styles.css";
import type { ReactNode } from "react";
import type { ChatA2uiActionHandler, ChatA2uiSession, ChatA2uiSurface } from "@personai/agent-ui-chat-core";
import { ChatA2uiSurfaceFrame } from "./ChatA2UI";

export interface ChatA2uiResultPanelProps {
  session: ChatA2uiSession;
  surface?: ChatA2uiSurface;
  dispatchAction?: ChatA2uiActionHandler;
  busy?: boolean;
  emptyText?: ReactNode;
  className?: string;
}

export function ChatA2uiResultPanel({
  session,
  surface,
  dispatchAction,
  busy = false,
  emptyText = null,
  className,
}: ChatA2uiResultPanelProps) {
  if (!surface) {
    return emptyText ? <div className={className}>{emptyText}</div> : null;
  }
  return (
    <div className={className ? `ef-chat__a2ui ${className}` : "ef-chat__a2ui"}>
      <ChatA2uiSurfaceFrame
        client={session.client}
        surfaceId={surface.surfaceId}
        disabled={busy}
        runtime={session}
        sessionId={session.sessionId}
        messageId={surface.messageId}
        onAction={dispatchAction}
      />
    </div>
  );
}
