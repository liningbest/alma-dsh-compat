# 0.3.0 桌面版真实模型验收

2026-12-26 在运行中的 macOS Alma 0.4.3077 安装并启用。核对了插件目录、安装包校验值、提供方设置、Alma 会话记录和插件中心的调用记录。模型名按配置与 Agent 回报记录，未验证供应商内部路由。

## 真实会话

使用 dsh-unitverse 2.0.0，指定通过 alma_dsh 的 convert 将英里换算成公里。每行新建独立会话。下表输入单位为 mi，结果单位为 km。

| 接入路径 | Alma 选择的模型 | 输入 | 结果 |
| --- | --- | ---: | ---: |
| Antigravity CLI 1.6.4 · 标准 ACP | gemini-4-neon-high | 1.625 | 2.615184 |
| Antigravity CLI 1.6.4 · 标准 ACP | claude-sonnet-5-5-low | 2.375 | 3.822192 |
| Codex ACP 2.18.0 · 标准 ACP | gpt-6.2-sol | 4.625 | 7.443216 |
| Codex CLI · Alma 内置提供方原配置 | gpt-6.2-sol | 9.375 | 15.0876 |
| OpenCode 2.5.1 · 标准 ACP | opencode/deepseek-v4.1-flash-free | 3.125 | 5.0292 |
| DeepSeek Harness · 标准 ACP | yozai / deepseek-flash | 6.625 | 10.661904 |
| 普通 API 会话 · Alma 直接调用 | DeepSeek Flash | 12.375 | 19.915632 |

- Antigravity 分别回报 gemini-4-neon 和 claude-sonnet-5-5。按需批准单次工具调用，保留正常授权流程。Codex 标准路径使用单独的本机命令，未使用内置提供方的 CODEX_CONFIG 覆盖。
- 各 ACP 提供方均记录到插件执行。OpenCode 的 execute 元数据包含 alma_dsh.convert、输入和 completed，换算结果来自最终回复。其余路径还核对了会话中记录的原始工具结果。另用同一 OpenCode 接入直接请求 MCP，得到相同数值。
- 专用 DSH Agent 两轮回归通过。dsh-message-datetime 提供 Asia/Shanghai 的时间，第二轮 dsh-answer-timing 的 timing_report 返回第一轮耗时 2.5 秒。事件机制仍由 DSH 承载。
- 新会话做了真机验证。加载、恢复、分叉请求的透传和追加逻辑由自动化测试覆盖，未逐一做跨客户端的真机恢复。

## 限制和异常

- 独立 Gemini CLI 0.74.1 在创建会话时返回 -32000，提示缺少 Gemini API Key。未更改该提供方或复用其他客户端的身份。Antigravity 中的 Gemini 已单独跑通。
- OpenCode 最初选用的 yozai-1/qwen3.8-flash 返回 404，提示模型不存在。随后切换该客户端已有的 DeepSeek 免费模型完成验证。
- Alma 对动态 ACP 工具可能在等待授权时显示 AI_NoSuchToolError，指向 acp.acp_provider_agent_dynamic_tool。部分记录在成功后仍保留 errorText。最终状态为 output-available，结合工具记录与实际回答判断成功。未修改 Alma 本体或清除消息字段。
- 通过的是上表中的工具与模型组合。遇到工具调用被拒、插件未共享、客户端不支持会话 MCP 等情况，仍需按实际故障排查。

## 隔离、回退和回归

- 仅向测试 OpenCode 提供 convert。实测列表只见该工具，调用未授权的 table_ingest 被拒。保持 MCP 进程存活，从面板取消共享后，旧进程再次请求 convert 被拒，工具列表清空。断开后原启动参数恢复，旧连接仍不可用。
- 保留已启用的内置 Antigravity，仅列出已验证的两种模型并共享 convert。原有 Codex 继续共享 table_ingest 与 convert。全局 MCP 文件与默认模型保持不变。未开启自动接入。三个临时提供方均已还原启动命令后移除，本轮 13 个验收会话全部归档。
- 13 项自动化测试通过。市场复查覆盖 9 个 npm 包和 1 个 Git 来源。独立环境对发布包的回归覆盖 9 个真实插件包、46 次模拟模型请求，以及启停、重启与卸载。面板接入当前 Alma 后检查了共享选择和 320 像素宽度布局。
