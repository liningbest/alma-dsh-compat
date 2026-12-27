# Alma Codex 测试

- 在日常 Alma 实例上做 Codex ACP 回归时，使用 `node scripts/codex-test-thread.mjs <端口> codex-acp:<模型名> [标题]` 新建测试会话，拿到 ID 后再发首条消息。脚本报错时先修复接入或改用隔离环境。仅设置 `isIncognito` 仍会写入日常 Codex 历史。
- 测试持久化、进程重启恢复、未接入插件的 Codex 或旧版客户端时，使用独立 Alma 实例及临时 `CODEX_HOME`。详见 DEVELOPMENT.md。保留正常聊天、个人设置和已归档记录。
