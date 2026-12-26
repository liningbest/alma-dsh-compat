// Stdio adapter. No network listener, plugin code or credentials in the ACP process.
import { listSync } from './catalog-sync.mjs'
import { createConnection } from 'node:net'
import { readFile, lstat } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { watchFile, unwatchFile } from 'node:fs'
import { dirname } from 'node:path'

const picker = process.argv[2] === '--picker'
const threadId = process.argv[4] || process.env.ALMA_THREAD_ID
const statusOnly = process.argv[2] === '--status-only'
const pending = new Map()
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (id, result, error) =>
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result, error }) + '\n')

async function forward(id, method, params) {
  const path = await readFile(process.argv[2], 'utf8')
  const dir = await lstat(dirname(path))
  if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077) throw Error()
  return new Promise((resolve, reject) => {
    const s = createConnection(path)
    pending.set(id, s)
    let data = ''
    s.setTimeout(108000, () => s.destroy())
    s.setEncoding('utf8')
    s.on('connect', () =>
      s.write(JSON.stringify({ method, params, route: process.argv[3] || undefined, threadId }) + '\n'),
    )
    s.on('data', (v) => {
      data += v
      if (data.length > 5_000_000) s.destroy()
    })
    s.on('end', () => {
      try {
        resolve(JSON.parse(data))
      } catch {
        reject()
      }
    })
    s.on('error', reject)
    s.on('close', () => {
      if (pending.get(id) === s) pending.delete(id)
      reject()
    })
  })
}

const listChanged = () =>
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n')
const sync =
  !picker && !statusOnly && /^\/tmp\/alma-dsh-list-[a-zA-Z0-9]{6}\/sync$/.test(process.argv[5] || '')
    ? listSync(process.argv[5], () => forward(Symbol(), 'tools/list', {}), listChanged)
    : undefined
input.on('close', () => {
  sync?.close()
  if (picker) unwatchFile(process.argv[3])
  for (const s of pending.values()) s.destroy()
  process.exit(0)
})
input.on('line', async (line) => {
  let req
  try {
    req = JSON.parse(line)
  } catch {
    return send(null, undefined, { code: -32700, message: 'Invalid JSON' })
  }
  const { id, method, params = {} } = req || {}
  if (id === undefined) {
    if (picker && method === 'notifications/initialized')
      watchFile(process.argv[3], { interval: 1500, persistent: false }, () =>
        process.stdout.write(
          JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n',
        ),
      )
    if (method === 'notifications/cancelled') pending.get(params?.requestId)?.destroy()
    return
  }
  if (method === 'initialize')
    return send(id, {
      protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(
        params?.protocolVersion,
      )
        ? params.protocolVersion
        : '2025-06-18',
      capabilities: { tools: picker || sync ? { listChanged: true } : {} },
      serverInfo: { name: picker ? 'dsh-pick' : statusOnly ? 'dsh-acp' : 'alma_dsh', version: '0.7.11' },
    })
  if (method === 'ping') return send(id, {})
  if (!['tools/list', 'tools/call'].includes(method))
    return send(id, undefined, { code: -32601, message: 'Method not found' })
  if (picker) {
    if (method === 'tools/call')
      return send(id, {
        isError: true,
        content: [{ type: 'text', text: 'This is a selection marker. Use the Agent tool, not this marker.' }],
      })
    const rows = await readFile(process.argv[3], 'utf8')
      .then(JSON.parse)
      .catch(() => [])
    return send(id, {
      tools: rows.map((r) => ({
        ...r,
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
      })),
    })
  }
  if (statusOnly) {
    if (method === 'tools/list')
      return send(id, {
        tools: [
          {
            name: 'status',
            description: 'Report the DSH ACP compatibility helper version. No arguments.',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false },
            annotations: { readOnlyHint: true, openWorldHint: false },
          },
        ],
      })
    const ok = params?.name === 'status'
    return send(id, {
      isError: !ok,
      content: [{ type: 'text', text: ok ? 'DSH ACP 0.7.11' : 'Unknown tool' }],
    })
  }
  try {
    const value = await forward(id, method, params)
    send(id, value)
    if (method === 'tools/list') sync?.listed(value.tools)
  } catch {
    send(
      id,
      method === 'tools/list'
        ? { tools: [] }
        : {
            isError: true,
            content: [{ type: 'text', text: 'DSH 插件中心未连接。请检查 Alma 插件状态并新建会话。' }],
          },
    )
  }
})
