// Development only. Never accept an existing thread ID or edit provider settings.
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { requestBridge } from '../src/session-profile.mjs'

export async function createCodexTestThread(port, model, title = 'Codex ACP regression') {
  if (!/^[1-9]\d{0,4}$/.test(String(port)) || +port > 65535 || !/^codex-acp:[^\s]+$/.test(model))
    throw Error('需要 Alma 本机端口和 codex-acp:模型名')
  const api = async (path, method = 'GET', body) => {
    const res = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) throw Error('Alma API ' + res.status)
    return res.json()
  }
  const plugin = await api('plugins/alma-dsh-compat')
  const provider = (await api('providers')).find((p) => p.id === 'codex-acp')
  const [launcher, pointer, mode] = provider?.acpArgs || []
  if (
    !plugin.enabled ||
    !provider?.enabled ||
    provider.type !== 'acp' ||
    mode !== '--codex-refresh' ||
    launcher !== join(plugin.sourcePath, 'acp.mjs')
  )
    throw Error('需要启用 Codex 原生选择联动，未创建会话')
  const { id } = await api('threads', 'POST', { title, model, isIncognito: true })
  if (!/^[\w-]{1,140}$/.test(id ?? '')) throw Error('Alma 返回的会话 ID 无效')
  const path = 'threads/' + id
  // Some Alma versions ignore incognito and metadata during creation.
  const marker = 'ephemeral:' + id
  await api(path, 'PUT', { isIncognito: true, metadata: { almaDshCodexTest: marker } })
  const row = await api(path)
  if (
    row.id !== id ||
    row.model !== model ||
    row.isIncognito !== true ||
    row.metadata?.almaDshCodexTest !== marker ||
    (await requestBridge(pointer, { method: 'codexSelection', threadId: id })).ephemeral !== true
  )
    throw Error('未确认临时会话，请停止测试，勿发送消息')
  return id
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(await createCodexTestThread(...process.argv.slice(2)))
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  }
}
