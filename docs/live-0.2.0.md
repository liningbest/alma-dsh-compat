# 0.2.0 真实模型验收

2026-12-26 在运行中的 macOS Alma 0.4.3077 上验证。模型按 Alma 提供方和请求标识记录。所有结论限于下述版本、模型与用例。

## 结果

| 路径 | 验证方式 | 结果 |
| --- | --- | --- |
| 默认 Codex CLI (ACP) · gpt-6.2-sol | 仅用自然语言指定单位换算插件 | 记录到 alma_dsh 的 convert，63.25 英里返回 101.791008 公里。模型也读取了自身的插件管理技能说明。 |
| Codex 两个工具联动 | 读取 [routes.csv](../examples/routes.csv)，再调用 convert | 第一轮试验首行 3.75 英里得到 6.03504 公里。最终包读取第二条「海,风」，2 英里得到 3218.688 米。两个 MCP 结果均为 output-available，输出中的 error 为空。 |
| 普通 API · Yozai deepseek-flash | 在真实面板中新建预选工具的会话，读取同一文件并换算 | 首轮直接调用 table_ingest 和 convert，返回 3.218688 公里。无需脚本或手动选择。 |
| DSH 专用 ACP · Yozai deepseek-flash | 在同一会话中读取时间戳，再调用 timing_report 查询第一轮 | 正确给出 Asia/Shanghai 和上一轮结束时间。2.5 秒与账本 2510 毫秒一致，第二轮工具耗时 13 毫秒。 |
| 撤销与重连 | 使用同一个仍在运行的 stdio 客户端 | 取消共享后只列出 table_ingest，旧的 convert 请求被拒绝。断开后列表为空。重新连接后两个工具恢复，1 km 返回 1000 m。 |

使用 dsh-table-ingest 0.2.18、dsh-unitverse 2.0.0、dsh-message-datetime 0.1.3 和 dsh-answer-timing 1.0.1。转换验证覆盖文本返回，未复刻原 DSH 客户端界面。

## 现场发现与限制

- Alma 自己的 MCP 服务显示已连接时，ACP 启动日志仍记录 0 个 MCP 服务，模型找不到工具。已撤销该尝试。最终使用本机 @agentclientprotocol/codex-acp 2.18.0 的 CODEX_CONFIG，只修改内置提供方环境，原 computer-use 选择、全局 MCP 文件及默认模型保留。
- Codex 工具记录和 Guardian Review 记录里均出现宿主附带的 AI_NoSuchToolError，指向 acp.acp_provider_agent_dynamic_tool。最终状态、原始 MCP 返回、模型后续输入和答案均确认执行成功。未修改 Alma 本体或重写消息以消除这个字段。
- 已有普通会话的工具列表可以合并、持久化。实测同一个旧会话仍用上轮的工具清单，通过内置 run_script 间接调用工具。新增「新建工具会话」后复测首轮即直接调用。模型可能自行选择其它内置工具，插件没有更改全局工具策略。
- 首次 macOS 文件授权见 [0.1.1 当时记录](live-acceptance.md)。此次真实桌面文件已有授权，读取成功。未重置系统权限。拒绝和超时分支由自动化测试模拟。对 file、filePath、file_path 字段的常见受保护目录路径做 12 秒预检，其他文件访问仍由宿主和插件处理。
- 在应用运行中重载插件并复查共享配置，未重启用户的 Alma。用本机插件面板 WebSocket 和浏览器渲染检查 320 像素宽度、新建会话与两项共享状态。其余中间测试会话已归档，保留「DSH · Codex 表格与换算」。

## 回归

10 项自动化测试通过。隔离端到端测试使用 9 个真实包和 46 次模拟模型请求，涵盖安装、启停、技能、ACP 挂载、重启和卸载。发布包与实际安装目录内容一致。

发布包 SHA-256 为 `db38335d503f2542a6aa21f44fb7a7152612d089a48b127b014b22682da5232a`。
