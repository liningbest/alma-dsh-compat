# v0.8.2 语言切换和功能回归

2026-12-26，macOS arm64，Alma 0.4.3089。安装包 `alma-dsh-compat-0.8.2.zip` 的 SHA-256 为 `5e0ae3ee6399143ffd4ab3a0ebd9714abecfe4ef6ec21dd3010d5f8d25120f18`。已将解压后的所有文件与现用 Alma 插件目录逐一比对。

## 语言切换

浏览器通过 Alma 的面板消息接口操作插件实际提供的 HTML。下图来自使用独立主目录和数据目录的 Alma 实例。

| [跟随 Alma · 中文](v082-market-zh.png) | [Follow Alma · English](v082-market-en.png) |
| --- | --- |
| ![中文市场](v082-market-zh.png) | ![English marketplace](v082-market-en.png) |

- **自动切换**　在隔离实例中从 v0.8.1 升级。保持面板打开，将客户端语言从中文切换为英文，再切回中文。面板、命令、分类、使用指南和技能目录随之更新。保留了搜索词和筛选条件。英文环境下可通过 screenshot 查到内置截屏技能。[英文使用指南](v082-usage-en.png) · [320 像素宽侧栏](v082-narrow.png)
- **手动选择**　指定简体中文后，把隔离实例切到 en-US，面板仍为中文。选择跟随后切到英文。指定 English 后重启隔离实例，英文偏好保留。最后恢复跟随中文。
- **现用 Alma**　客户端语言始终为中文。用现用实例的面板依次选择 English、简体中文和跟随 Alma。每次都核对了菜单命令、显示语言、5 个子插件的版本与运行状态、自动检查周期及 6 个 Brooks 技能的原生说明。最终为跟随 Alma、中文，每天检查更新。测试中未重启日常使用的 Alma。
- **范围**　设置页使用固定双语名称。52 个内置技能的双语说明仅在插件中心提供。第三方内容没有本地译文时展示原文。中心托管的个人技能在英文模式下使用作者的原始说明。自动化测试覆盖自定义中文备注、关闭中文摘要、文件被外部修改时的保护和语言偏好迁移。

## 插件和更新

87 项自动化测试全部通过。隔离集成验收使用 9 个真实插件包和 84 次本地模拟模型请求，覆盖导入、安装、使用指南、技能、面板切换、ACP、重启、停用和卸载。

独立的 npm 更新测试从已安装的旧版本开始。在英文模式下定期检查触发了一次汇总通知。取消更新时旧版本继续运行，随后逐个确认安装更新。复查与重启均未重复通知。更新后和重启后均核对了 8 个托管技能，并实际执行了 CSV 预览。[英文更新提醒](v082-available.png)

| 插件 | 更新前 | 更新后 |
| --- | --- | --- |
| dsh-plugin-guide | 0.6.9 | 0.6.11 |
| dsh-table-ingest | 0.2.18 | 0.2.19 |
| dsh-research-skills | 0.1.15 | 0.1.16 |

## 现用 Alma 的真实模型回归

通过 Alma 桌面端使用的会话 WebSocket 接口提交 16 轮请求。每类模型使用独立的临时会话，首轮勾选，中间两轮取消后正常聊天，第四轮重新勾选。核对了每轮的工具选择、事件和实际输出。[逐轮记录](live-0.8.2.json)

| 接入方式 | 首轮 | 取消后两轮 | 重新勾选 |
| --- | --- | --- | --- |
| 普通 API · deepseek-flash | convert 返回 59.545728 km | 0 次工具调用 | convert 返回 117.482112 km |
| Codex ACP · gpt-6.2-sol | convert 返回 59.545728 km | 0 次工具调用 | convert 返回 117.482112 km |
| 专用 DSH · deepseek-flash | timing_report 为第 1 轮 | 0 次工具调用 | 同一会话累计第 2 轮 |
| Antigravity ACP · gemini-4-neon-high | 模型报告可见 convert | 0 次工具调用 | 模型再次报告可见 |

16 轮未发现 `AI_NoSuchToolError`。Codex 两个勾选轮次各有一次 Guardian Review。Antigravity 只验证了模型报告的可见性和取消后的聊天行为，本轮没有授权或执行换算。四个临时会话均已归档。另在隔离实例中复现了[旧版 REST 发送接口复用工具清单的已知限制](../GUIDE.zh-CN.md)，该路径与上述桌面会话分开测试。

## 完整性与回退

核对了升级前后的 54 个 Alma 文件（含 52 个内置技能）、236 个子插件文件、托管映射、6 份个人技能、原有插件配置、提供方及 MCP 配置摘要和授权状态。最终均与升级前一致。新增的插件偏好文件 `center-v1/language.json` 保存了跟随模式。未改写 Alma 本体或日常客户端语言设置。

本次安装前已备份 v0.8.1 程序、配置、映射和托管技能。回退时先停用插件中心，用备份中的 `alma-dsh-compat` 目录恢复程序，再刷新、启用。如需恢复本次升级前的语言偏好，可在停用时移走新增的 `language.json` 并保留副本。若后续编辑过中文备注或安装过其他插件，请保留这些新增内容。

## GitHub URL 安装验收

在两个空白 Alma 实例分别设置中文和英文。使用桌面 URL 安装对话框对应的请求，将公开仓库地址 `https://github.com/liningbest/alma-dsh-compat` 传入 Alma 的插件安装接口。服务端从 GitHub 下载 main 分支归档，识别、启用 v0.8.2。两个实例均未传递 GitHub 登录信息。安装目录的 20 个文件与验收 ZIP 内容逐字节一致。

通过浏览器连接各自的 Alma 插件面板，搜索并从线上市场安装 dsh-unitverse 2.0.0，查看并确认来源，再检查使用指南。在本地模拟模型的请求下，真实 convert 工具把 37 mi 换算为 59.545728 km。此项从安装接口开始，未自动点击原生桌面设置窗口。

[中文安装过程](../README.md) · [English walkthrough](../README.en.md) · [复测命令](../DEVELOPMENT.md)

### 正式发布后复查 / Post-release verification

- 从 GitHub Latest 匿名下载两份 ZIP 和各自校验文件。插件和源码包 SHA-256 均匹配，源码包中的 184 个文件与 v0.8.2 标签一致。页面、两份语言指南的 15 张插图和 CSV 示例均可公开读取。
- 用空白配置通过公开 URL 安装。联网安装完成后，以断网模式重启同一隔离实例，等待宿主注册插件命令，再执行离线更新错误、面板、工具、技能、ACP、重启和卸载用例。9 个真实包和 84 次模拟请求通过。另在没有 dsh 命令的隔离实例中通过市场下载、启用并调用真实单位换算工具，结果一致。
- 开发者复测请使用 main 分支的[测试脚本](../test/accept.py)。发布后调整了测试环境，把在线安装与断网场景拆开。v0.8.2 的插件文件没有变化。

The published ZIPs matched both SHA-256 checksums. A clean Alma instance installed the center using the public URL, then passed integration tests with nine real packages and 84 simulated model requests. A second profile without the dsh command downloaded and ran the real unit converter. For the URL regression, use the main branch test harness, which separates online installation from the offline update test.
