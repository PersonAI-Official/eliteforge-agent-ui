import "./styles.css";

export * from "./ChatPanel";
export * from "./ChatGoalIndicator";
export * from "./ChatRuntimeWindow";
export * from "./ChatWindow";

export { ChatA2UI } from "./ChatA2UI";
export {
  ChatA2uiResultPanel,
  type ChatA2uiResultPanelProps,
} from "./ChatA2uiResultPanel";
export { ChatArtifacts } from "./ChatArtifacts";
export {
  McpElicitationCard,
  type McpElicitationCardProps,
} from "./McpElicitationCard";
export {
  McpStepUpAuthCard,
  type McpStepUpAuthCardProps,
} from "./McpStepUpAuthCard";
export { ToolResultView } from "./ToolResultView";

export { MotionProvider, AgentMotion, useMotion } from "@personai/agent-ui-motion-react";
export type { MotionConfig, MotionEffects, MotionPreset, ResolvedMotion } from "@personai/agent-ui-motion-react";

export { useComposerDisabled } from "@personai/agent-ui-composer-react";
