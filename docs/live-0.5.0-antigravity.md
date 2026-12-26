# Antigravity 同会话工具选择复验

2026-12-26，使用当前 Alma 桌面端已安装的 alma-dsh-compat v0.5.0 和 dsh-unitverse 2.0.0。Antigravity ACP 选择 gemini-4-neon-high，名称来自 Alma 提供方配置。原生工具联动开启，首轮兼容关闭。

通过本机接口预建一个空白验收会话 AG81，初始选择 Glob 和 Read。三次勾选操作和三次消息发送均在 Alma 桌面端进行。所有授权均只允许一次，第三轮没有提示模型工具已经恢复。

| 桌面操作 | convert 参数 | 工具记录 | 结果 |
|---|---|---|---|
| 勾选 tool_convert | 81.625 mi | output-available | 131.362704 km |
| 取消，仅留 Glob 和 Read | 82.625 mi | output-error | Agent 仍弹出授权请求，单次允许后被插件拒绝，无换算输出 |
| 重新勾选 tool_convert | 83.625 mi | output-available | 134.581392 km |

三轮均使用同一个 Alma 会话和同一组 ACP 转接、MCP 进程。逐轮回读了工具清单，核实实际调用来自 alma_dsh，成功输出与换算公式一致。第一轮还读取了 convert 的工具定义。后两轮均正确复述了只在首轮提供的暗号。六条消息中未发现 AI_NoSuchToolError。

与 v0.4.0 的同会话实测行为一致。取消勾选会阻止执行，客户端仍可能显示已缓存的工具和授权弹窗。本次覆盖该模型配置和换算插件。提供方接入字段、MCP 配置、默认模型及插件配置验收前后一致，测试会话已归档，专用测试进程已退出。
