# DSH 插件中心 · DSH Plugin Center for Alma

[English documentation](README.en.md) · [配置与兼容性手册](GUIDE.zh-CN.md) · [版本下载](https://github.com/liningbest/alma-dsh-compat/releases) · [问题反馈](https://github.com/liningbest/alma-dsh-compat/issues)

DSH 插件中心用于在 Alma Desktop 中检索、安装和管理 DeepSeek Harness（DSH）插件。支持普通 API 模型、本机 ACP Agent 和专用 DSH Agent。

**全新安装仅包含插件中心和市场索引。** 第三方 DSH 插件由用户自行选择、安装和启用。向 Agent 共享工具需要单独授权。

## 安装与入口

**URL 安装**　在 Alma「设置 → Plugins → ＋ 安装 → URL」中填写以下仓库地址，确认安装后核对权限并启用插件中心。

```text
https://github.com/liningbest/alma-dsh-compat
```

**本地安装**　下载 [v0.8.5 安装包](https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.5/alma-dsh-compat-0.8.5.zip) 和 [SHA-256 校验文件](https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.5/alma-dsh-compat-0.8.5.zip.sha256)。校验、解压后，在「设置 → Plugins → ＋ 安装 → 本地」选择直接包含 `manifest.json` 的文件夹。URL 安装获取当前 `main` 分支，固定版本使用对应的安装包。

**面板入口**　Alma 会话工具栏 → 三层叠片图标，或命令面板 →「打开 DSH 插件中心」。Alma 的「设置 → Plugins」管理插件中心本身，第三方 DSH 插件在中心面板内管理。

在会话输入框下方点击三层叠片图标，即可边聊边查插件。下图是示例对话，右侧正在搜索表格工具。

![Alma 会话和 DSH 插件中心并排显示](docs/v083-search.png)

[查看插件详情](docs/v083-detail.png) · [命令面板入口](docs/v085-command.png) · [设置与版本号](docs/v085-settings.png) · [更新确认界面](docs/v085-update.png)

| 插件市场 | 已安装 | 运行环境 |
| :---: | :---: | :---: |
| <img src="docs/v082-empty-market-zh.png" width="275" alt="市场目录和用途、能力、兼容模式筛选项"> | <img src="docs/v082-empty-installed-zh.png" width="275" alt="全新配置下已安装的 DSH 插件数量为零"> | <img src="docs/v082-empty-agent-zh.png" width="275" alt="运行环境与 ACP 工具联动设置"> |

## 插件管理

以下路径均以 DSH 插件中心为起点。

| 操作 | 路径与说明 |
| --- | --- |
| 检索与筛选 | 「插件市场」支持按名称、用途、能力和兼容模式筛选。「详情」显示来源、版本及兼容限制。 |
| 从市场安装 | 「插件市场 → 所选插件 → 安装」。核对来源、版本、运行方式与权限风险。确认信任该来源后，可选择「仅安装」保留停用状态，或「安装并启用」。 |
| 本地导入 | 「＋ 本地导入 → 检查插件」。支持 `.tgz`、`.tar.gz` 和包含 `package.json` 的已构建目录。检查结果展示后由用户确认安装。 |
| 启用或停用 | 「已安装 → 所选插件 → 启用 / 停用」。停用后保留安装记录。 |
| 查看使用方法 | 「已安装 → 所选插件 → 使用指南」。查看可用工具、必填参数、技能及当前模式的限制。 |
| 添加到会话 | 「已安装 → 使用指南 → 目标工具或技能 → 在本会话使用」。核对当前会话并确认。自动选择模式下，无需重复添加已可用的能力。 |
| 调整会话选择 | Alma 会话「更多选项 → 工具与技能」。自定义模式下按项勾选或取消。会话切换后可在「已安装」点击「重新检测」。 |
| 卸载 | 「已安装 → 所选插件 → 管理 → 卸载 → 确认卸载」。 |

## 会话与运行环境

| 使用范围 | 配置方式 |
| --- | --- |
| 普通 API 模型 | 在支持工具调用的会话中选择已启用的工具或技能。原生兼容与转换兼容模式无需安装 `dsh`。 |
| Codex、Antigravity 等本机 ACP Agent | 「已安装 → 所选插件 → 共享给 Agent」中选择并保存授权的提供方。建立连接后，新建该提供方的会话。工具由 `alma_dsh` 服务提供。 |
| 按会话控制 ACP 工具 | 「运行环境 → ACP 原生工具联动 → 开启」。新建会话后，通过「工具与技能 → MCP 服务器 → dsh-pick」调整选择。会话选择受提供方授权范围限制。 |
| DSH 事件插件 | 需要安装 `dsh`。在「运行环境」添加专用 Agent，配置模型凭据后，在对应的 ACP 会话中使用。专用配置与原有 DeepSeek Harness 提供方相互独立。 |

本机 ACP Agent 需支持会话级 stdio MCP。外部 Agent 对技能的支持取决于其实现。ACP 原生工具联动、ACP 首轮兼容和重启后恢复会话内存默认关闭。[配置条件与撤销方法](GUIDE.zh-CN.md)

## 市场目录与兼容性

市场索引来自 [Awesome DSH Plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 的 2026-12-25 离线快照，共 17,549 条记录。v0.8.5 中有 1,686 个版本通过安装初筛，[9 个指定版本](test/fixtures.json)参与集成验收。初筛结果不保证完整兼容或代码安全。

v0.8.5 新增 [145 个可安装版本](docs/backend-coverage.md)，并修复技能引用的脚本和文档路径。普通会话可按当前授权推荐相关技能。

| 兼容模式 | 条目数 | 支持范围 |
| --- | ---: | --- |
| 原生兼容 | 1,041 | Alma 工具、按需加载的技能和受支持的静态提示词 |
| 转换兼容 | 276 | 可移植的后端功能，原客户端界面可能不可用 |
| 专用 Agent | 369 | 依赖 DSH 事件或消息生命周期的功能 |
| 仅收录 | 15,863 | 提供来源和初筛信息，无法从中心直接安装 |

## 语言与更新

- **界面语言**　面板顶部提供「跟随 Alma」「简体中文」和「English」。默认跟随 Alma，手动选择在重启后保留。上游内容缺少译文时显示原文。
- **技能说明**　「技能」提供托管技能说明和 52 项 Alma 内置技能的双语速查。修改托管技能的中文摘要不会改动技能正文或 Alma 内置文件。
- **子插件更新**　安装子插件后，「已安装 → 自动检查」可选择关闭、每天或每周，默认关闭。「检查全部更新」可手动查询已安装的 npm 包。更新需逐项确认。其他来源需按原安装方式更新。
- **插件中心升级**　如果标题下方有「检查更新」，可在[插件中心内检查和升级](GUIDE.zh-CN.md#插件中心本体更新)。首次从 v0.8.3 或更早版本升级时，通过 [GitHub Releases](https://github.com/liningbest/alma-dsh-compat/releases) 获取版本。重复提交仓库地址可能返回已安装的版本。升级前备份程序目录、全局存储与自定义技能。停用中心，在原目录替换程序文件后刷新、启用并核对版本。

## 权限与移除

插件中心使用[清单声明的权限](manifest.json)注册工具、读取会话上下文、写入经确认的选择、管理文件和提供方、下载插件及发送通知。第三方插件可在本机执行代码。工作线程不提供安全隔离，校验值仅用于核对文件完整性。

移动或移除中心前，停止专用 Agent，关闭并恢复已启用的 ACP 联动与首轮兼容，断开已接入的提供方。卸载子插件后，再从 Alma 设置中移除专用提供方和插件中心。历史会话、个人凭据和生成文件可能保留在本机。

## 版本与技术资料

独立社区插件，无需修改 Alma 本体。清单要求 Alma 0.4.2985 或更高版本。v0.8.5 已在 Apple Silicon Mac、Alma 0.4.3121 上验收，其他平台尚未验证。

[验收报告](docs/live-0.8.5.md) · [版本与校验值](STABLE.json) · [构建与复测](DEVELOPMENT.md) · [源代码](src/) · [第三方声明](NOTICE.txt)

提交问题时请注明操作系统、Alma 与插件中心版本、插件包名及版本、会话类型和复现步骤，并移除凭据、个人路径及会话内容。
