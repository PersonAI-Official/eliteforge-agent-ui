# @personai/agent-ui-chat-react-native

最小可用的 React Native 聊天组件集，状态类型来自 [`@personai/agent-ui-chat-core/headless`](../chat-core)（平台无关子路径，不引入 DOM/mermaid），A2UI 由 [`@personai/agent-ui-a2ui-react-native`](../a2ui-react-native) 渲染。

## 安装

```sh
npm install --save-exact \
  @personai/agent-ui-chat-react-native@1.0.0-preview.56 \
  @personai/agent-ui-chat-core@1.0.0-preview.56
```

peer dependencies：`react`（>= 19.2）、`react-native`（>= 0.70）。不导出 CSS 入口。

## 组件

| 组件 | 说明 |
| --- | --- |
| `ChatPanel` | 头部 + `MessageList` + 待回答审批卡 + `Composer`（透传工作轨标签、live/protocol AG-UI 事件与输入队列/附件/建议/等待原因） |
| `MessageList` | `FlatList` 虚拟化消息列表，与 `chat-react` 共用 `interactionMessages`、`historyWorkGroups`、`buildTranscriptWorkTimeline`、异步通知折叠与空态滚底逻辑 |
| `MessageBubble` | 区分人类用户与 `SYSTEM` 通知（`provenance.sender.kind === "SYSTEM"`），渲染身份/时间、Markdown 正文、批注计数与最终答复的未引用批注标签、`AsyncTaskNoticeNativeCard`、附件名、交付文件列表、内嵌 A2UI 表面 |
| `WorkRail` 组件集 | `HistoryWorkRail`、`AguiRunWorkRail`、`ToolGroupCard`、`ReasoningCard`、`WorkTodoCard`、`WorkTodoSummaryButton`、`StructuredMessageDetails`、`WaitingRail`（与 Web 工作轨/待办/去重规则一致） |
| `ArtifactList` | 交付文件行：标题、折叠、逐条状态/重试与内联动作按钮；不打开 URL |
| `Composer` | 与 React/Vue 对齐的输入组件：附件、队列、建议、`steer`/`queue` 模式、`composerHeader`/`footerAddon`、`render*` 扩展位与 `clipboard` 适配器 |
| `ApprovalCard` | 复用 `chat-core` 的 `createInteractionClient` 与 A2UI 交互组件渲染审批/问答；卡片自带边框与内边距，不再额外包一层卡片 |
| `McpElicitationCard` | 纯展示的 MCP Elicitation（`form` / `url`）确认卡片，复用 `chat-core/headless` schema 解析、校验、HTTPS origin 安全检查与文案，通过 `onSubmit(action, content?)` 与 `onOpenUrl(url)` 交由宿主处理 |
| `McpStepUpAuthCard` | 纯展示的 MCP `403 insufficient_scope` 补充授权卡片，展示缺失权限列表与补充授权入口，通过 `onAuthorize`、`onOpenUrl` 与 `onDismiss` 交由宿主处理 |
| `InteractionReceipt` | 已回答/已批准的紧凑胶囊；点开展示逐题答案，与 Web 的 `InteractionReceipt` 对齐 |
| `ToolCard` | 与 `chat-react` 一致的工具行：支持 `nested`/`compact`/子代理派发文案与 `labels.tool.completed`/`running` 模板，展开只显示 `toolOperationDetails` 的操作字段，不渲染参数或结果 JSON |
| `A2UISurface` / `A2UIRenderer` | 从 `a2ui-react-native` 透传，方便单包接入 |

> 以上三端对齐的工作轨组件、`SYSTEM` 通知区分与 `chat-core/headless` 新增导出（`workTodos`、`workClock`、`messageProvenance`、`compaction`、`composerLabels`、`toolActionSummary`）自 `1.0.0-preview.38` 起提供。

## 用法

```tsx
import { useState } from "react";
import { ChatPanel } from "@personai/agent-ui-chat-react-native";
import type { ChatMessage } from "@personai/agent-ui-chat-core/headless";

<ChatPanel
  messages={messages}
  draft={draft}
  onDraftChange={setDraft}
  onSend={(mode) => send(draft, mode)}
  onStop={stop}
  sending={running}
  userInputRequests={requests}
  onAnswerUserInput={(answers) => answer(answers)}
/>;
```

`ChatPanel` 不持有传输层：消息和交互请求由宿主（Tron/PersonAI-Mobile 的 RPC 客户端）提供，A2UI 增量通过 `ChatA2uiSession` 应用。

`userInputRequests` 的卡片会按内容自然撑高。`ChatPanel` 把它们放在消息列表尾部，因此卡片变高时由列表滚动；宿主自行组合时也应遵循同样布局，不要放进固定高度或嵌套 `ScrollView`，否则题头或确认按钮会被裁切。

单独使用 `MessageList` 并自行渲染底部卡片时，把待回答数量传给 `scrollToEndKey`，列表会在卡片出现或切换题目后重新滚到底部。`ChatPanel` 会先用 `interactionMessages` 把已回答请求装饰成 `InteractionReceipt`；自行组装消息列表时也应这样做，否则提交后只会移除卡片，转录里不会留下“已解答疑惑”。

`ToolCard` 也接受可选的 `labels: ChatWorkRailLabels`，宿主可在其中提供 `tool.resolveName` 覆盖工具标题；默认标题与 Web 相同，来自 `toolCommandCountLabel` / `toolDisplayName`。`result` 只用于判断顶层 `isError`，不会展示原始输出。

`ChatPanel`、`MessageList` 与 `MessageBubble` 支持 `renderMessageActions(message)`，在每条非工作轨消息气泡下方渲染宿主自定义操作按钮（与 `chat-react` 的 `renderMessageActions` 和 `chat-vue` 的 `#messageActions` 对齐）。

## 乐观插话与时间线边界

自 `1.0.0-preview.55` 起，`chat-react-native` 导出 headless hook `useSteerTimelineBoundary`，用于把宿主点击 `steer` 后的乐观插话接入工作轨时间线。RN 组件不持有 state/transport，也没有内建聊天运行时：`useSteerTimelineBoundary` 只保存当前屏幕的 `SteerBoundaryTracker` 与 begin 现场引用，消息列表、live AG-UI 事件、会话状态、传输层和请求取消都由宿主管理；不要为接入边界而复制 Web 的 `ChatRuntimeWindow`。

平台无关的 `SteerBoundaryTracker` 及 `steerBoundaryTargets`、`isSteerBoundaryEvent`、`matchesSteerBoundaryEvent`、`acknowledgeSteerBoundary`、`confirmSteerBoundaryEvents`、`rollbackSteerBoundary`、`appendSteerBoundaryEvent`、`createSteerWorkSegmentEvents` 由 `@personai/agent-ui-chat-core/headless` 导出；hook 只按与 React/Vue 相同的语义驱动这些辅助函数。`MessageBubble` 已识别 `message.interruptedBySteer`（仅 assistant 片段显示“已根据插话转向”），`MessageList` / `ChatPanel` 的工作轨会消费 `CLIENT_WORK_SEGMENT_*` 边界事件。

宿主接入步骤：

1. 用户点击 `steer` 时立即把乐观 USER 消息并入 `messages`，同时记下 `optimisticMessageId` 与上一条人类用户消息的 `previousUserMessageId`。
2. 调用 `beginSteerBoundary({ previousUserMessageId, optimisticMessageId, expectedRunId, threadId, at, aguiEnabled, currentEvents })`；当 `aguiEnabled !== false` 且有上一条用户消息时，返回 `CLIENT_WORK_SEGMENT_END` / `CLIENT_WORK_SEGMENT_START` 两个事件（否则 `[]`），把返回事件追加到 live AG-UI 事件后按顺序传入 `MessageList` / `ChatPanel` 的 `liveAguiEvents`。
3. 此后每个实时 AG-UI 事件都通过 `advanceSteerBoundaryEvents(current, event)` 合并；边界会在被中断 attempt 的收尾帧期间后移，并在下一 attempt 的第一帧冻结，保证快速到达的 `TEXT_MESSAGE_END` 仍留在旧分段。
4. 收到 ACK 后，先把乐观消息替换为节点返回的持久化消息，再调用 `confirmSteerBoundary(current, { optimisticMessageId, confirmedMessageId, previousUserMessageId, threadId, fallbackAt })` 重写边界事件；tracker 会把乐观 id 保留为 `previousToMessageId`，兼容已经入队的更新。
5. 发送失败或中止时，从 `messages` 移除乐观消息，并调用 `rollbackSteerBoundaryEvents(current, { previousUserMessageId, optimisticMessageId })` 移除对应边界事件；当完全回滚使 `next.boundary === null` 时，hook 还会清空 begin 现场，因此迟到的 ACK 不会重新建立已回滚的边界。
6. 切换会话或重置运行状态时调用 `clearSteerBoundary()`。每个屏幕/会话使用自己的 hook 实例，不要做成全局单例。

> 示例仅展示 steer 路径，普通发送/停止/历史加载等宿主逻辑按实际实现接入。

```tsx
import { useState } from "react";
import {
  ChatPanel,
  useSteerTimelineBoundary,
} from "@personai/agent-ui-chat-react-native";
import {
  mergeChatMessagesChronologically,
  type ChatAguiStreamEvent,
  type ChatMessage,
} from "@personai/agent-ui-chat-core/headless";

function ChatScreen({
  runId,
  threadId,
  sendSteer,
}: {
  runId: string;
  threadId: string;
  sendSteer: (input: { runId: string; content: string }) => Promise<{ message: ChatMessage }>;
}) {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [liveAguiEvents, setLiveAguiEvents] = useState<ChatAguiStreamEvent[]>([]);
  const steerBoundary = useSteerTimelineBoundary();

  // 宿主收到的每条实时 AG-UI 事件都先推进边界，再写入 live 事件列表。
  const pushLiveEvent = (event: ChatAguiStreamEvent) => {
    setLiveAguiEvents((current) =>
      steerBoundary.advanceSteerBoundaryEvents(current, event),
    );
  };

  async function steer(content: string) {
    const previousUser = [...messages]
      .reverse()
      .find((message) => message.role === "USER");
    const eventTimes = liveAguiEvents.map((event) =>
      typeof event.timestamp === "number" ? event.timestamp : 0,
    );
    const at = Math.max(Date.now(), ...eventTimes.map((time) => time + 1));
    const optimisticMessageId = `LOCAL-${Date.now()}-STEER`;
    const optimistic: ChatMessage = {
      id: optimisticMessageId,
      messageId: optimisticMessageId,
      sessionId: threadId,
      runId,
      role: "USER",
      channel: "conversation",
      actor: "user",
      content,
      createdAt: new Date(at).toISOString(),
    };
    setDraft("");
    setMessages((current) =>
      mergeChatMessagesChronologically(current, [optimistic]),
    );
    const boundaryEvents = steerBoundary.beginSteerBoundary({
      previousUserMessageId: previousUser?.messageId,
      optimisticMessageId,
      expectedRunId: runId,
      threadId,
      at,
      currentEvents: liveAguiEvents,
    });
    if (boundaryEvents.length) {
      setLiveAguiEvents((current) => [...current, ...boundaryEvents]);
    }

    try {
      const { message } = await sendSteer({ runId, content });
      setMessages((current) =>
        mergeChatMessagesChronologically(
          current.filter((item) => item.messageId !== optimisticMessageId),
          [message],
        ),
      );
      setLiveAguiEvents((current) =>
        steerBoundary.confirmSteerBoundary(current, {
          optimisticMessageId,
          confirmedMessageId: message.messageId,
          previousUserMessageId: previousUser?.messageId,
          threadId,
          fallbackAt: at,
        }),
      );
    } catch {
      setMessages((current) =>
        current.filter((item) => item.messageId !== optimisticMessageId),
      );
      setLiveAguiEvents((current) =>
        steerBoundary.rollbackSteerBoundaryEvents(current, {
          previousUserMessageId: previousUser?.messageId,
          optimisticMessageId,
        }),
      );
    }
  }

  return (
    <ChatPanel
      draft={draft}
      liveAguiEvents={liveAguiEvents}
      messages={messages}
      onDraftChange={setDraft}
      onSend={(mode) => {
        if (mode === "steer") void steer(draft);
      }}
    />
  );
}
```

Hook 返回 `{ beginSteerBoundary, advanceSteerBoundaryEvents, confirmSteerBoundary, rollbackSteerBoundaryEvents, clearSteerBoundary }`，所有方法保持引用稳定；输入与控制器类型 `BeginSteerBoundaryInput`、`ConfirmSteerBoundaryInput`、`RollbackSteerBoundaryInput`、`SteerTimelineBoundaryController` 随包导出。

## 外部会话变更对账（`useSessionChangeSync`）

自 `1.0.0-preview.61` 起，`chat-react-native` 导出 headless hook `useSessionChangeSync`，与 React / Vue `ChatRuntimeWindow` 共用 `@personai/agent-ui-chat-core/headless` 的 `shouldReconcileSessionChange`、`isIdleHistoryUnchanged` 与 `createSessionChangeReconciler`：

- 输入：`{ sessionId, subscribeSessionChanges?, onReconcile, sending?, completedRunKeys?, debounceMs? }`。
- 返回：`{ notifySessionChange, reconcileNow }`（稳定引用）。
- 行为与 Web 一致：忽略 `metadata_changed`、本地流式期间（`sending`）及 `completedRunKeys` 已记录的 `run_finished` 自回声；80ms 防抖并单飞合并并发对账（最多补跑一次尾随对账）。宿主可在前后台切换、窗口聚焦或重连时调用 `notifySessionChange({ sessionId, kind: "resync" })`。

## 消息批注

`ChatPanel` / `MessageList` 会从 `ChatMessage.annotations` 派生同一用户轮次的批注映射，并传给 `MessageBubble`：

- 用户消息显示批注计数，可用 `formatAnnotationCount(count)` 覆盖文案；`annotationLabels` 可覆盖批注标签和可访问性文案。
- 只有该轮最终答复末尾显示未在正文内联引用（`#chat-annotation-<id>`）的批注标签；过程消息和其他中间助手消息不显示。
- 单独使用 `MessageBubble` 时，传入当前轮次的 `annotations`、`annotationLabels` 与 `showAnnotationCitations`；只有调用方确认为最终答复时才将 `showAnnotationCitations` 设为 `true`。
- `chat-core/headless` 导出平台无关的 `chatAnnotationsByMessage`、`chatAnnotationAnswerMessageIds`、`chatAnnotationTooltip` 和 `chatAnnotationForHref`。`MessageList` 用工作轨解析出的 `finalMessageId` 计算最终答复；没有工作轨数据的普通消息列表回退到该轮最后一条助手消息。
- 文本划线选择、评论编辑与待发送批注仍是 Web 专属能力；RN 只展示消息数据里已有的批注。

## 交付文件

`ChatMessage.artifacts` 为 `version: "v1"` 的扁平文件列表；`chat-core/headless` 导出 `parseArtifacts`、`ARTIFACT_COLLAPSED_COUNT`、`ChatArtifactsProps` 和标签解析函数。`MessageBubble` 在正文与 A2UI 之后挂载 `ArtifactList`，`ChatPanel` / `MessageList` 透传以下属性：

- `artifactLabels`：覆盖标题、折叠、重试、动作、大小和类型文案。
- `artifactStates`：按条目 id 标记 `pending` / `failed`，失败时显示重试。
- `onArtifactAction(message, item, action)`：交互动作为 `open` / `reveal` / `save`；`actions[0]` 为主按钮，其余以内联按钮行展示。
- `onArtifactPreview(message, item)`：原生预览必须由宿主提供；未提供时不显示预览按钮。
- `locale`：内置文案语言。

`actions` 是权威列表，缺省或空数组只展示文件信息。未知版本、畸形条目或空 `items` 不渲染，组件不抛错；超过 4 项默认折叠。原生端不读取 `artifactContentUrl`，也不自行打开链接。

```tsx
<ChatPanel
  artifactLabels={{ title: "本次产出" }}
  artifactStates={{ "report.pdf": "failed" }}
  draft={draft}
  messages={messages}
  onArtifactAction={(message, item, action) => tunnel.call("artifact.action", { itemId: item.id, action })}
  onArtifactPreview={(message, item) => openNativeViewer(item)}
  onDraftChange={setDraft}
  onSend={() => sendDraft()}
  sending={running}
/>
```

## Composer 扩展点

`Composer` 与 `composer-react` / `composer-vue` 保持同一输入契约（`draft`、`onDraftChange`、`onSend`、`onStop`），并增加 RN 专属扩展：

- `composerHeader` / `footerAddon`：输入区上方与工具栏插槽。
- `renderAttachmentControl` / `renderAttachment` / `renderSuggestion`：替换附件按钮、附件卡片、建议行。
- `pendingAttachments` / `onPickAttachment` / `onRemoveAttachment`：附件选择与移除由宿主实现。
- `queuedMessages` 与编辑、删除、排序、引导回调。
- `queuedSteerDisabled`（默认 `false`）：独立禁用排队消息的“立即插话”按钮，并同步其 disabled、`accessibilityState` 与图标透明度；不改变按钮出现条件，也不与 Composer 自身的 `steerDisabled` 混用。`ChatPanel` 会转发该属性，与 `composer-react` / `composer-vue` 对齐。
- `clipboard` + `onPasteAttachment`：React Native 没有粘贴事件，宿主注入 `readFile()`；Composer 在附件按钮上提供长按粘贴，不单独占一个按钮。
- `styles` 逐槽位覆盖，`theme` 复用 `ChatReactNativeTheme`。

移动端剪贴板通常只有一张图片或一个 URL；多文件需宿主原生模块。图片压缩属于宿主上传职责。

## MCP 交互卡片

`McpElicitationCard` 与 `McpStepUpAuthCard` 复用 `@personai/agent-ui-chat-core/headless` 的数据模型、schema 校验与 URL 安全检查，不直接调用宿主 API、toast 或 `Linking`：

- `McpElicitationCard`：`request`、`onSubmit(action, content?)`、`onOpenUrl?(url)`、`labels?`、`disabled?`、`theme?`、`style?`、`testID?`。支持 `form`（`string`/`number`/`integer`/`boolean`/`enum`，可选枚举支持再次点击取消选中）与 `url`（仅允许无凭据 HTTPS）两种模式。
- `McpStepUpAuthCard`：`request`、`authorizeUrl?`、`busy?`、`error?`、`onAuthorize`、`onOpenUrl?(url)`、`onDismiss`、`labels?`、`disabled?`、`theme?`、`style?`、`testID?`。回退链接通过 `safeMcpAuthUrl` 校验（允许无凭据 HTTPS 及 loopback HTTP），仅在同时提供有效 `authorizeUrl` 与 `onOpenUrl` 时渲染。

## 主题

`ChatReactNativeTheme` 在 A2UI token 基础上增加 `panelColor`、`subtleSurfaceColor`、`warningColor`、`warningBackgroundColor`、`dangerBackgroundColor`、`userBubbleColor`、`userBubbleTextColor`、`assistantBubbleColor`；通过 `theme` prop 传入，所有组件共享 `defaultChatReactNativeTheme` 默认值。

## 边界

- 不依赖 `chat-react`、`a2ui-react`、`react-markdown`、`lucide-react` 或任何 CSS。
- Markdown 由本包内置的 RN 渲染器提供：标题、粗体/斜体/删除线、行内与代码块、列表、引用、链接和 GFM 表格；不抓取远程图片，HTML 不渲染。
- Mermaid、文本批注的划线选择/编辑/待发送区、历史侧栏和悬浮窗口仍是 Web 专属能力；RN 只展示消息上已有的批注计数与最终答复的未引用批注标签。
- 完整接入与宿主对接约定见 [React Native 聊天与 A2UI](../../docs/react-native.md)。
