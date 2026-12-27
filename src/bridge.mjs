import { selectionFor, selected, profile } from './selection.mjs'
import { granted, codexId } from './agents.mjs'
import { createServer } from 'node:net'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { ownTemp } from './temp-owner.mjs'
import { atomic } from './runtime.mjs'

function format(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null)
  return { type: 'text', text }
}
export function exposed(center, provider = codexId) {
  const tools = new Map()
  for (const [name, live] of center.live) {
    const r = center.installed.get(name)
    if (!r?.enabled || !granted(r, provider) || r.slot !== live.slot || r.mode === 'agent') continue
    for (const tool of live.definitions) tools.set(tool.name, tool)
  }
  return tools
}
export async function dispatch(center, { method, params, route, threadId }, signal, api) {
  if (center.refreshGate && !(await center.refreshGate)) throw Error('插件中心已关闭')
  if (method === 'profile') return profile(center, threadId, api)
  const resolveProvider = () =>
    route === undefined
      ? center.codexEnabled
        ? codexId
        : null
      : [...center.links].find(([, v]) => v.token === route)?.[0]
  const provider = resolveProvider()
  const policy = center.selection
  const privacy = {}
  const filter = provider ? await selectionFor(center, threadId, provider, api, privacy).catch(() => []) : []
  const tools =
    provider && provider === resolveProvider() && policy === center.selection && !center.closing
      ? exposed(center, provider)
      : new Map()
  for (const name of tools.keys()) if (!selected(filter, name)) tools.delete(name)
  if (method === 'permission/check') {
    const allowed = !!route && tools.has(params?.name)
    if (provider && route && !allowed) {
      const state = center.observed.get(provider) ?? { called: [], listed: [] }
      state.blockedPermissions = (state.blockedPermissions ?? 0) + 1
      center.observed.set(provider, state)
    }
    return { allowed }
  }
  if (method === 'codexSelection' && provider === codexId && policy?.ready && policy === center.selection) {
    return { bundles: [...tools.keys()].sort(), ...(privacy.ephemeral && { ephemeral: true }) }
  }
  const observe = (name) => {
    if (!provider) return
    const previous = center.observed.get(provider)
    const called = new Set(previous?.called || [])
    if (name) called.add(name)
    center.observed.set(provider, {
      blockedPermissions: previous?.blockedPermissions ?? 0,
      called: [...called].filter((n) => tools.has(n)),
      listed: [...tools.keys()],
    })
  }
  if (method === 'tools/list') observe()
  if (method === 'tools/list')
    return {
      tools: [...tools.values()].map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
    }
  try {
    const tool = tools.get(params?.name)
    if (!tool || method !== 'tools/call')
      throw Error('工具未在本会话勾选、未共享或已停用，请检查工具与技能和 DSH 插件中心')
    const args = params.arguments ?? {}
    if (typeof args !== 'object' || Array.isArray(args)) throw Error('工具参数应为对象')
    const result = await tool.execute(args, {
      abortSignal: signal,
      provider,
      threadId,
      persistent: privacy.persistent,
    })
    if (!result?.isError) observe(tool.name)
    if (
      Array.isArray(result) &&
      result.length &&
      result.every((x) => x?.type === 'text' && typeof x.text === 'string')
    )
      return { content: result.map((x) => format(x.text)) }
    return { content: [format(result)] }
  } catch (e) {
    return { isError: true, content: [format(String(e.message || e).slice(0, 1000))] }
  }
}
export const pointer = (center) => join(center.root, 'mcp.socket')
export async function listen(center) {
  const dir = await fs.mkdtemp('/tmp/alma-dsh-')
  const file = join(dir, 'ipc')
  const clients = new Set()
  const server = createServer((socket) => {
    const ctrl = new AbortController()
    clients.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      clients.delete(socket)
      ctrl.abort()
    })
    socket.setTimeout(5000, () => socket.destroy())
    let data = ''
    socket.setEncoding('utf8')
    socket.on('data', async (part) => {
      data += part
      if (data.length > 1024 * 1024) return socket.destroy()
      if (!data.includes('\n')) return
      socket.pause()
      socket.setTimeout(106000)
      try {
        const reply = JSON.stringify(await dispatch(center, JSON.parse(data), ctrl.signal))
        socket.end(
          reply.length <= 4_000_000
            ? reply
            : JSON.stringify({ isError: true, content: [format('结果过大，请缩小查询范围')] }),
        )
      } catch {
        socket.destroy()
      }
    })
  })
  server.maxConnections = 16
  async function stop() {
    for (const socket of clients) socket.destroy()
    server.close()
    if ((await fs.readFile(pointer(center), 'utf8').catch(() => null)) === file)
      await fs.rm(pointer(center), { force: true })
    await fs.rm(dir, { recursive: true, force: true })
  }
  try {
    await fs.chmod(dir, 0o700)
    ownTemp(dir, center.root)
    server.listen(file)
    await once(server, 'listening')
    await atomic(pointer(center), file)
    stop.path = file
    return stop
  } catch (e) {
    await stop()
    throw e
  }
}
