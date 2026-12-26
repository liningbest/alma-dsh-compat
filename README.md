# DSH 插件中心 · DSH Plugin Center for Alma

**[English guide](README.en.md) · [中文进阶手册](GUIDE.zh-CN.md) · [下载 v0.8.2](https://github.com/liningbest/alma-dsh-compat/releases/tag/v0.8.2) · [反馈问题](https://github.com/liningbest/alma-dsh-compat/issues)**

在 **Alma Desktop** 里找、装、用 **DeepSeek Harness（DSH）** 插件。可以给普通 API 模型添加工具和技能，也能把指定工具共享给 Codex、Antigravity 等本机 ACP Agent。常用工具无需安装 `dsh`。

Find and install DeepSeek Harness plugins in Alma Desktop. Use tools and skills in regular chats, share selected tools with local ACP agents, or run event plugins in a dedicated DSH profile. [Read the illustrated English walkthrough →](README.en.md)

## 复制这条链接安装 · Install by URL

```text
https://github.com/liningbest/alma-dsh-compat
```

**Alma → 设置 Settings → Plugins → ＋ 安装 Install → URL**。粘贴上面的仓库地址，确认安装，检查权限并启用。打开任意聊天，点击工具栏的**三层叠片图标**，或在命令面板搜索「打开 DSH 插件中心」/ `Open DSH Plugin Center`。

> 在 Alma 的「已安装」里只会看到一个 DSH 插件中心。下图的插件市场在聊天侧栏内。进入这里才能安装各个 DSH 插件。

| 按用途找插件 | 安装后看使用指南 | 用中文查内置技能 |
| :---: | :---: | :---: |
| <img src="docs/v082-design-zh.png" alt="按设计用途筛选 UI、Blender 和网页设计插件" width="275"> | <img src="docs/v082-guide-zh.png" alt="表格读取工具及可复制的 CSV 示例" width="275"> | <img src="docs/v082-skills-zh.png" alt="用截图检索 Alma 内置 screenshot 技能" width="275"> |

这是独立社区插件，无需修改 Alma 本体。最低声明版本为 Alma 0.4.2985，实测环境为 macOS Apple Silicon、Alma 0.4.3089。其他系统尚未验收。安装中心无需 Git、npm 或命令行。

**下载失败或需要固定版本？** 下载 [v0.8.2 安装 ZIP](https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.2/alma-dsh-compat-0.8.2.zip) 和 [SHA-256](https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.2/alma-dsh-compat-0.8.2.zip.sha256)。解压后，在「安装 → 本地」选择直接包含 `manifest.json` 的 `alma-dsh-compat` 文件夹。URL 输入框只填仓库地址，ZIP 留给本地安装。

## 第一次使用，先做一次单位换算

1. 在 Alma 打开一个支持工具调用的普通 API 模型会话，进入插件中心。
2. 点击「插件市场 → 已实测」，搜索 `dsh-unitverse`。点「安装」，核对包名、来源和版本。信任作者后选择「安装并启用」。
3. 在自动展开的「使用指南」里找到 `convert`。如果会话使用自定义工具列表，点「在本会话使用」并确认。自动选择模式下工具可能已经可用。
4. 回到聊天框，发送下面的消息。**检查工具调用记录**，确认实际调用了 `convert`，结果应为 **59.545728 km**。只看到正确答案不能证明插件被调用。

> 请实际调用一次 convert，把 37 英里（mi）换成公里（km），保留六位小数。

| ① 搜索已实测的插件 | ② 核对来源并确认 | ③ 查看换算示例 |
| :---: | :---: | :---: |
| <img src="docs/v082-find-zh.png" width="275" alt="① 搜索已实测的插件"> | <img src="docs/v082-approve-zh.png" width="275" alt="② 核对来源并确认"> | <img src="docs/v082-ready-zh.png" width="275" alt="③ 查看换算示例"> |

还可以下载 [示例 CSV](https://raw.githubusercontent.com/liningbest/alma-dsh-compat/main/examples/routes.csv)，用 `dsh-table-ingest` 读取表头和前两行。预期表头是「线路、英里」，第二行的「海,风」应保留在同一个单元格里。工具要能访问文件的本地路径。

## 哪些插件可以用？

市场可以先选设计、产品、开发、办公、数据分析等**用途**，再选工具、技能、命令、事件等**能力**。最后看兼容模式，确认当前模型能使用哪部分功能。

| 模式 | 候选数 | 可以做什么 | 起步示例 |
| --- | ---: | --- | --- |
| 原生兼容 | 1,024 | 在 Alma 聊天中调用工具或按需加载技能 | `dsh-table-ingest`、`dsh-research-skills` |
| 转换兼容 | 148 | 运行可移植的后端能力，原客户端界面可能缺失 | `dsh-unitverse`、`dsh-suggest-actions` |
| 专用 Agent | 369 | 通过独立 DSH 配置处理事件、消息生命周期等 | `dsh-answer-timing`、`dsh-message-datetime` |
| 仅收录 | 16,008 | 可查来源和未通过初筛的原因，不能从中心直接安装 | 打开「详情」查看限制 |

数据来自 [Awesome DSH Plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 的 2026-12-25 离线快照。共 **17,549 条记录，1,541 个安装候选**。实际验收覆盖 [9 个指定版本](test/fixtures.json)。候选数不等于通过完整测试的数量。安装和检查上游更新需要联网。

## 按使用方式配置

| 你的会话 | 操作 |
| --- | --- |
| 普通 API 模型 | 在「已安装 → 使用指南」添加需要的工具或技能。选择器中工具名可能带 `plugin--alma-dsh-compat--` 前缀。 |
| Codex、Antigravity 等本机 ACP | 确认 Agent 本身可用。在工具卡片点「共享给 Agent」，只授权需要的提供方，然后打开该提供方的新会话。模型看到的服务名是 `alma_dsh`。 |
| 需要按聊天勾选 ACP 工具 | 在「运行环境」开启「ACP 原生工具联动」，再新建一次会话。之后可在「工具与技能 → MCP 服务器 → dsh-pick」里切换。共享授权和会话勾选分别控制范围。 |
| DSH 事件插件 | 安装 `dsh`，在「运行环境」添加专用 Agent，配置自己的模型凭据，在专用 ACP 会话中使用。已有的 DeepSeek Harness 提供方使用另一套配置。 |

本机 Agent 需支持会话级 stdio MCP。外部 Agent 如何加载技能取决于自身实现。默认关闭 ACP 原生工具联动、首轮兼容和重启后恢复内存。日常桌面聊天通常无需开启首轮兼容。[查看接入步骤、会话隔离和撤销方法](GUIDE.zh-CN.md)

## 语言、更新与安全

- **语言**　顶部选择「跟随 Alma」「简体中文」或「English」。提供 52 项内置技能速查和常用插件摘要。没有译文的上游内容保留原文。可编辑托管技能的中文说明，原始技能正文保持不变。
- **子插件更新**　在「已安装 → 自动检查」选择每天或每周，默认关闭。中心检查已安装的 npm 包并汇总提醒，逐项确认后才安装。升级工具后检查是否需要重新授权。[查看更新流程](docs/live-0.8.1.md)
- **插件中心升级**　先看 [GitHub Releases](https://github.com/liningbest/alma-dsh-compat/releases)。重复粘贴地址可能只返回已安装的版本。先备份插件目录、全局存储和自定义技能，再停用中心，用新版 ZIP 替换中心程序文件，刷新、启用并核对版本。保留原有存储。
- **信任边界**　中心需要读写聊天、管理本地文件和提供方、联网下载与通知等[权限](manifest.json)。第三方包可以在本机执行代码，Worker 无法提供安全隔离。只安装可信来源，授权前核对工具、参数和文件范围。
- **卸载**　先停止专用 Agent，关闭并恢复「ACP 原生工具联动」和已开启的首轮兼容，断开各提供方，卸载子插件，再删除专用提供方和插件中心。这样可避免启动命令指向已删除的文件。历史消息和个人配置不会自动清空。

## 常见问题

**找不到入口？** 在 Alma「设置 → Plugins」确认已启用，点刷新后打开聊天。中心市场和 Alma 自带市场是两个入口。

**已启用却看不到工具？** 先在「已安装」点「重新检测」，核对当前会话、模型和勾选项。ACP 再确认共享范围，首次接入或更改启动命令后新建会话。旧版 REST 发送接口可能复用旧清单，详见[进阶手册](GUIDE.zh-CN.md)。

**如何报错？** [新建 Issue](https://github.com/liningbest/alma-dsh-compat/issues/new)，写明操作系统、Alma 版本、中心版本、插件包名与版本、会话类型、操作步骤及预期结果。请隐去密钥、个人路径和聊天内容。

## 版本与开发

- [v0.8.2 实测与限制](docs/live-0.8.2.md) · [四类模型逐轮记录](docs/live-0.8.2.json) · [版本校验值](STABLE.json)
- [构建与发布验证 / Build & verify](DEVELOPMENT.md) · [核心代码](src/) · [界面与语言包](ui/) · [第三方声明](NOTICE.txt)

仓库根目录提供 Alma 直接安装所需的预构建文件。开发者请使用 `git clone`，或在 Release 下载带 `-source` 的源码包。
