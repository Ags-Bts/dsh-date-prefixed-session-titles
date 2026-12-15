# 日期前缀英文关键词标题

把会话标题写成紧凑的 `1115 | PDF`、`1115 | Git` 形式。

## 行为

- 四位前缀（`MMDD`）来自会话自身的创建时间（本地时区），不是标题生成时间。
- 标题正文由首条有效用户消息生成一个英文关键词。专有名词或产品名最多可用两个单词，例如 `Kimi Code`、`Ghost Downloader`；输出使用 Title Case。
- 关键词通过 DSH 现有的 `session-title` 服务及其单次辅助模型请求生成。本插件替换内置的“首条消息自动标题”提供器，因此不会增加模型请求次数。
- 结果标题裁剪到 16 个显示列（约 8 个汉字或 16 个字母），在默认 280px 侧栏中可完整显示，不出现省略号。
- 手动重命名（`source.kind === "user"`）保持原样。
- 自动兜底标题以及已经活跃的旧会话的自动标题会补上日期前缀，但不会改写成关键词；只有提供器路径会生成关键词。
- 对于自动生成的标题，分支或恢复的会话使用自身的创建日期前缀；继承来的自动前缀会被替换，不会重复叠加。手动重命名标题的分支会保留原手动标题。

## 配置

无需配置。`title.js` 中的 `TITLE_COLUMNS` 和 `KEYWORD_MAX_WORDS` 分别控制标题宽度上限和关键词单词数上限。

## 说明

- 修正会作为普通的 `session/title` 事件持久化，因此重放、恢复、分页和搜索后仍然有效。
- 请使用 **Plugins** 页面中的整个插件包开关来关闭插件。插件包同时会禁用内置的“首条消息自动标题”提供器；只关闭本插件行会让配置失去自动标题提供器，关闭整个插件包会恢复内置提供器及其默认长度设置。
- 禁用后，已经写入会话日志的标题保持不变。
- 插件加载时，也会为当前已活跃会话的自动标题补日期前缀；已经存储但尚未加载的会话会在加载后处理。

## 从 GitHub / 插件市场安装

2.1.0 支持 DSH 0.3.0-rc.2；2.0.0 条目仍保留在插件市场索引中，供 DSH 0.2.2-rc.5 使用。

本仓库同时是一个 DSH 插件市场索引源。在 DSH 的 **Plugins** 页面打开
**Experimental plugins** 下的 **Custom plugin indexes**，进入 **Discover**，添加：

`https://raw.githubusercontent.com/Ags-Bts/dsh-date-prefixed-session-titles/main/market-index.json`

市场条目会通过 Git 的固定提交安装插件。直接安装时，**Plugins → Add plugin**
也接受 `git+https://github.com/Ags-Bts/dsh-date-prefixed-session-titles.git#<commit>`
形式的固定提交地址。

维护者流程：先提交插件改动，再运行 `pnpm run build:market`，并提交重新生成的
`market-index.json`，让索引指向包含本次改动的提交。
