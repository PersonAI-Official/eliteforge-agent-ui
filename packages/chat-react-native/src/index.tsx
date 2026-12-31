export * from "./theme";
export * from "./MessageBubble";
export * from "./ArtifactList";
export * from "./Markdown";
export * from "./MessageList";
export * from "./Composer";
export type {
  ComposerAttachment,
  ComposerQueuedMessage,
  ComposerSubmitMode,
  ComposerSuggestion,
  ComposerSuggestionLabels,
} from "@personai/agent-ui-composer-core";
export * from "./ApprovalCard";
export * from "./McpElicitationCard";
export * from "./McpStepUpAuthCard";
export * from "./InteractionReceipt";
export * from "./ToolCard";
export * from "./WorkRail";
export * from "./ChatPanel";
export {
  useSteerTimelineBoundary,
  type BeginSteerBoundaryInput,
  type ConfirmSteerBoundaryInput,
  type RollbackSteerBoundaryInput,
  type SteerTimelineBoundaryController,
} from "./useSteerTimelineBoundary";
export {
  useSessionChangeSync,
  type SessionChangeSyncController,
  type UseSessionChangeSyncOptions,
} from "./useSessionChangeSync";

/**
 * Re-export the A2UI native renderer so a host only needs this package for a
 * basic chat screen. The components stay owned by `a2ui-react-native` — this
 * is a convenience export, not a fork.
 */
export { A2UIRenderer, A2UISurface } from "@personai/agent-ui-a2ui-react-native";
export type {
  A2UIReactNativeTheme,
  A2UIRendererProps,
  A2UISurfaceProps,
} from "@personai/agent-ui-a2ui-react-native";
