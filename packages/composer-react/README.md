# @personai/agent-ui-composer-react

可独立使用的 React 消息输入区。无需创建聊天会话或安装 chat 包。

```tsx
import { useState } from "react";
import { Composer } from "@personai/agent-ui-composer-react";
import "@personai/agent-ui-composer-react/styles.css";

export function MessageInput() {
  const [draft, setDraft] = useState("");
  return (
    <Composer
      draft={draft}
      onDraftChange={setDraft}
      onSend={(mode = "send") => console.log(mode, draft)}
    />
  );
}
```

`composerHeader` 和 `footerAddon` 接收 ReactNode；`composerRef` 可取得 textarea。`composerKey` 标识输入上下文，配合 `autoFocusComposer` 在切换时聚焦。

`renderAttachmentControl({ disabled, uploading, onClick })` 可自定义附件按钮；组件继续管理文件选择与上传状态。宿主应将 `disabled` 和 `onClick` 传给按钮，并提供国际化标签。`ChatPanel` 与 `ChatRuntimeWindow`（含悬浮窗口）也支持此属性。

支持发送/停止、排队/即时调整、IME、Shift+Enter 换行、命令/技能建议、技能标签、图片与文件粘贴、附件选择/预览/移除、队列编辑/移除、禁用状态和主题覆盖。上传、发送及队列存储由宿主回调处理。粘贴时 `onPasteAttachment` 会按剪贴板顺序对每个图片或文件各调用一次，宿主可自行排队上传。

仓库开发预览：`npm run dev --workspace=@personai/agent-ui-composer-react`。完整参数与主题说明见 [docs/composer.md](../../docs/composer.md)。

React Composer 源码新增可选的命令建议回调 `onCommandSelect(exactEnter)`（preview.40 原包未包含）。仅在完整命令独占输入框且按 Enter 时参数为 true。同步返回 true 消费命令并保留前文与焦点，返回 false 沿用文本插入。异步任务由宿主处理。
