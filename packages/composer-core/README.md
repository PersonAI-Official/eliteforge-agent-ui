# @personai/agent-ui-composer-core

独立消息输入区的共用类型、建议查询与插入、技能标签解析、换行、粘贴图片或文件、附件显示工具。此包不依赖 chat、React、Vue 或 A2UI。

界面分别使用 `@personai/agent-ui-composer-react` 和 `@personai/agent-ui-composer-vue`。两端共用本包的样式，完整接入说明见仓库的 [docs/composer.md](../../docs/composer.md)。

`ComposerProps` 描述受控草稿、运行模式、队列、建议、待发送附件、禁用状态与文案。`ComposerQueuedMessage` 只要求 `id` 和 `input.content`，允许宿主保留其他队列字段。附件类型保留文件、图片和 inspection 的元数据。

粘贴辅助函数：`pastedFiles(clipboardData)` 返回剪贴板中的全部图片和文件，并给未命名条目生成名称；`pastedImage(clipboardData)` 只返回第一张图片；`pasteKeepsText(clipboardData)` 判断混合粘贴是否应保留浏览器文本插入。

样式入口：`@personai/agent-ui-composer-core/styles.css`。

技能标签显示草稿中的 `$name`；`displayName` 和 `description` 不替代技能标识。

React Composer 源码新增可选的命令建议回调 `onCommandSelect(exactEnter)`（preview.40 原包未包含）。仅在完整命令独占输入框且按 Enter 时参数为 true。同步返回 true 消费命令并保留前文与焦点，返回 false 沿用文本插入。异步任务由宿主处理。
