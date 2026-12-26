// Optional local client for scripts. Desktop already uses this socket.
// Submit a single turn via Alma's own generation pipeline. No transcript
// replay, HTTP interception, retry or write to the tool picker.
import { pathToFileURL } from 'node:url'
import { text } from 'node:stream/consumers'
import { randomUUID } from 'node:crypto'
export function selectedCatalog(row, mcp = []) {
  if (!Array.isArray(row.tools) || row.tools.some((x) => typeof x !== 'string' || x.startsWith('__')))
    throw Error('需要会话中的自定义工具清单')
  const tools = [...new Set(row.tools)]
  const enabledMCPServerIds = [
    ...new Set(mcp.filter((x) => tools.includes(x.id) && x.serverName).map((x) => x.serverName)),
  ]
  return { tools, enabledMCPServerIds }
}
export async function sendSelected({ port, threadId, text: message, model }) {
  if (
    !/^[1-9]\d{0,4}$/.test(String(port)) ||
    +port > 65535 ||
    !/^[\w-]{1,128}$/.test(threadId ?? '') ||
    typeof message !== 'string' ||
    !message.trim()
  )
    throw Error('需要本机端口、会话 ID 和消息正文')
  const addr = '127.0.0.1:' + port
  const path = 'threads/' + threadId
  const get = async (path) => {
    const res = await fetch('http://' + addr + '/api/' + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
    })
    if (!res.ok) throw Error('无法读取 Alma 会话设置')
    return res.json()
  }
  const [row, providers] = await Promise.all([get(path), get('providers')])
  if (
    row.id !== threadId ||
    row.metadata?.isolated ||
    row.isGenerating ||
    !row.model ||
    (model && model !== row.model)
  )
    throw Error('会话不可用或模型已切换')
  const provider = providers.find((p) => p.id === row.model.split(':')[0])
  if (!provider?.enabled || provider.type === 'acp') throw Error('此入口仅限普通 API 模型')
  const hasMcp = Array.isArray(row.tools) && row.tools.some((x) => typeof x === 'string' && x.includes('__'))
  const catalog = selectedCatalog(row, hasMcp ? (await get('mcp-client/tools')).tools : [])
  const id = 'dsh-' + randomUUID()
  const frame = {
    type: 'generate_response',
    data: {
      threadId,
      model: row.model,
      ...catalog,
      source: 'dsh-client',
      userMessageMetadata: { automated: true },
      userMessage: { id, role: 'user', parts: [{ type: 'text', text: message }] },
    },
  }
  const ws = new WebSocket('ws://' + addr + '/ws/threads')
  return new Promise((resolve, reject) => {
    let sent = false,
      done = false
    const finish = (err) => {
      if (done) return
      done = true
      clearTimeout(timer)
      ws.close()
      if (err) reject(err)
      else resolve({ started: true, threadId })
    }
    const failed = () =>
      finish(Error(sent ? '未确认发送结果，请先核对原会话，未自动重发' : '连接未就绪，未发送'))
    const timer = setTimeout(failed, 12000)
    ws.onerror = failed
    ws.onclose = failed
    ws.onopen = async () => {
      try {
        const [fresh, status] = await Promise.all([get(path), get(path + '/run-status')])
        if (done) return
        if (
          fresh.id !== threadId ||
          fresh.metadata?.isolated ||
          fresh.isGenerating ||
          status.busy !== false ||
          row.model !== fresh.model ||
          JSON.stringify(row.tools) !== JSON.stringify(fresh.tools)
        )
          return finish(Error('会话忙或选择已更改，本轮未发送'))
        sent = true
        ws.send(JSON.stringify(frame))
      } catch {
        failed()
      }
    }
    ws.onmessage = ({ data }) => {
      if (!sent || done) return
      let e
      try {
        e = JSON.parse(data)
      } catch {
        return
      }
      if (e.data?.threadId !== threadId) return
      if (e.type === 'generation_error') return failed()
      if (
        e.type === 'message_added' &&
        e.data.message?.role === 'user' &&
        (e.data.message.id === id ||
          e.data.id === id ||
          (e.data.metadata?.source === 'dsh-client' && e.data.message.parts?.[0]?.text === message))
      )
        finish()
    }
  })
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , port, threadId, model] = process.argv
  try {
    console.log(
      JSON.stringify(await sendSelected({ port, threadId, model, text: await text(process.stdin) })),
    )
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
