import type { InjectionKey, VNode } from "vue";
import type { ChatToolResultSlotProps } from "./types";

/**
 * `#tool-result` is a scoped slot on `ChatPanel`; tool cards live deeper in the
 * transcript tree, so `ChatPanel` provides the slot through this key.
 */
export type ChatToolResultSlot = (props: ChatToolResultSlotProps) => VNode[];

export const CHAT_TOOL_RESULT_SLOT: InjectionKey<ChatToolResultSlot> = Symbol(
  "agent-ui-chat-tool-result-slot",
);
