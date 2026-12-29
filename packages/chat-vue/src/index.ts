import "./styles.css";

import ChatPanel from "./components/ChatPanel.vue";
import ChatRuntimeWindow from "./components/ChatRuntimeWindow.vue";
import ChatWindow from "./components/ChatWindow.vue";

export type {
  ChatPanelProps,
  ChatRuntimeWindowProps,
  ChatRuntimeSubmitter,
  ChatToolResultSlotProps,
  ChatMessageAddonSlotProps,
  ToastLikeCallback,
  ChatWindowProps,
} from "./types";

export { ChatPanel, ChatRuntimeWindow, ChatWindow };
export { default as ChatArtifacts } from "./components/ChatArtifacts.vue";
export { default as McpElicitationCard } from "./components/McpElicitationCard.vue";
export type { McpElicitationCardProps } from "./components/McpElicitationCard.vue";
export { default as McpStepUpAuthCard } from "./components/McpStepUpAuthCard.vue";
export type { McpStepUpAuthCardProps } from "./components/McpStepUpAuthCard.vue";
export { default as ToolResultView } from "./components/ToolResultView.vue";

export { MotionProvider, AgentMotion, useMotion } from "@personai/agent-ui-motion-vue";
export type { MotionConfig, MotionEffects, MotionPreset, ResolvedMotion } from "@personai/agent-ui-motion-vue";
