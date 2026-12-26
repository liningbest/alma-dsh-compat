# 0.3.1 首轮动态工具验收

2026-12-26，在 macOS 运行中的 Alma 上更新 DSH 插件中心。未修改应用本体或数据库。用全新会话发起真实调用，完成后重新读取 Alma 保存的每条消息。

## 复现与修复

同一 Codex 会话的第一轮成功换算，但 convert 和 Guardian Review 都带有 AI_NoSuchToolError，第二轮不再出现。提前读取 ACP 命令清单仍可复现。单独验证显式选择已有 MCP 工具后，首轮错误消失。

该版本的 Alma 在启动 ACP 会话前整理 SDK 工具清单。尚无会话且未选中可用 MCP 工具时，缺少 acp.acp_provider_agent_dynamic_tool 声明。插件让 Alma 在首轮选中只读的 dsh-acp__status，走宿主自身登记动态工具的流程。Alma 日志显示调用 acpTools，SDK 工具计数为 2。状态服务只返回版本，与插件调用通道分开。

DSH 复测时另发现，Alma 内置的 acp-ai-sdk-tools 用相对命令 node，DSH 两次在会话建立时以 -32602 拒绝。转接程序对符合该代理名称、启动参数和端口变量特征的条目使用 Alma 自带运行时的绝对路径。专用 DSH 转接仅处理代理路径，不添加共享工具。修复后两种 DSH 会话均在首轮成功。

## 最终安装包实测

六项单位换算使用 dsh-unitverse 2.0.0。表中换算以英里输入、公里输出。模型名按 Alma 请求值记录，Antigravity 分别回报 gemini-4-neon 和 claude-sonnet-5-5。独立 Gemini CLI 不在本次结论内。

| 新会话 | 输入与返回 | 已保存工具记录 | 残留报错 |
| --- | --- | ---: | ---: |
| Codex CLI · gpt-6.2-sol | 3.625 → 5.833872 | 2 | 0 |
| Antigravity · gemini-4-neon-high | 6.625 → 10.661904 | 2 | 0 |
| Antigravity · claude-sonnet-5-5-low | 7.625 → 12.271248 | 2 | 0 |
| OpenCode · opencode/deepseek-v4.1-flash-free | 4.625 → 7.443216 | 2 | 0 |
| DeepSeek Harness · Yozai DeepSeek Flash | 5.375 → 8.650224 | 1 | 0 |
| 专用 DSH · Yozai DeepSeek Flash | timing_report 首轮返回 2.8 秒 | 1 | 0 |
| 关闭再开启后从面板新建 Codex 会话 | 11.375 → 18.306288 | 2 | 0 |

共 7 个会话。12 条工具记录全部为 output-available，errorText 为空，完整消息中没有 AI_NoSuchToolError。记录数包括工具定义读取、搜索和 Guardian Review。OpenCode 另核对了嵌套的 alma_dsh.convert 已完成。Antigravity 在等待单次授权时也未显示原来的动态工具错误。开发过程中另在 Alma 桌面输入框使用 Codex，7.125 英里返回 11.466576 公里，两条工具记录均正常。

## 回归及范围

- 17 项自动化测试通过。发布包在独立环境回归 9 个真实插件包，46 次模拟模型请求通过。面板使用运行中的 Alma 服务验证了创建入口与窄屏布局。
- 关闭开关后，MCP 设置与修复前一致，专用 DSH 命令、参数及环境变量恢复。再次开启并复测通过。默认模型保持 codex-acp:gpt-6.2-sol。两个临时提供方已移除，本轮 20 个诊断与验收会话已归档。
- 自动预选依赖新会话创建事件，验收确认预选落盘后才发首条消息。建会话与发消息同时进行的客户端、手动指定工具的会话及旧消息不保证覆盖。可使用面板的「新建 ACP 工具会话」在发送前确认设置。
