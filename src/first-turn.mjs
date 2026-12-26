import { channel } from 'node:diagnostics_channel'
// Alma 0.4.3077 collects the SDK tool set before starting an ACP session.
// A real, selected MCP tool makes Alma declare its provider's dynamic tool
// on the first turn too. The status server has no route into the plugin.
import { join } from 'node:path'
import { host } from './host.mjs'
import { codexId, linked, configureAgent } from './agents.mjs'
import { exposed } from './bridge.mjs'

const name = 'dsh-acp'
export const statusKey = name + '__status'
const path = 'mcp-servers/' + name
const config = (c) => ({
  command: process.execPath,
  args: [join(c.alma.extensionPath, 'mcp.mjs'), '--status-only'],
})
function owned(c, p) {
  const ref = config(c)
  return (
    p?.name === name &&
    p.config?.command === ref.command &&
    JSON.stringify(p.config.args) === JSON.stringify(ref.args) &&
    Object.keys(p.config).every((k) => ['args', 'command', 'disabled'].includes(k))
  )
}
const find = async (api) => (await api('mcp-servers')).find((p) => p.name === name)
async function ready(api) {
  return (await api('mcp-client/tools')).tools.some(
    (t) => t.id === statusKey && t.serverName === name && t.name === 'status',
  )
}
// Only an existing, owned MCP entry opts this profile in. No request or
// conversation listeners are needed while the compatibility switch is off.
export function bindFirstTurn(c, open = host, subscribe = watchThreads) {
  let handles,
    disposed = false,
    generation = 0
  const sync = (enabled) => {
    generation++
    if (disposed) return
    if (enabled) handles ??= subscribe(c)
    else if (handles) {
      for (const h of handles.splice(0).reverse()) h.dispose()
      handles = undefined
    }
  }
  c.syncFirstTurn = sync
  async function restore() {
    const ticket = generation
    try {
      const entry = await find(await open(c.alma))
      if (ticket === generation) sync(owned(c, entry) && entry.enabled)
    } catch {
      // Desktop can activate plugins before its local API is ready.
      // The app.ready event or the next panel inspection retries discovery.
    }
  }
  const readyHandle = c.alma.events.on('app.ready', restore)
  void restore()
  return {
    dispose() {
      sync(false)
      disposed = true
      readyHandle.dispose()
      delete c.syncFirstTurn
    },
  }
}

export async function status(c, api) {
  const p = await find(api)
  if (!p) return 'off'
  if (!owned(c, p)) return 'conflict'
  return p.enabled && (await ready(api)) ? 'on' : 'offline'
}
export async function setStatus(c, api, on) {
  const p = await find(api)
  if (p && !owned(c, p)) throw Error('已有其他同名 MCP 服务，未覆盖')
  const dedicated = (await api('providers')).find(
    (p) => c.agent && p.type === 'acp' && p.acpEnv?.DSH_HOME === c.agent && p.acpCommand,
  )
  if (!on) {
    if (!c.selection && dedicated && c.links.get(dedicated.id)?.proxyOnly)
      await configureAgent(c, dedicated, false, api, true)
    if (p) await api(path, undefined, 'DELETE')
    c.syncFirstTurn?.(false)
  } else {
    if (!p) await api('mcp-servers', { name, config: config(c) })
    for (let n = 0; n < 15; n++) {
      if ((await status(c, api)) === 'on') {
        if (dedicated?.enabled && mounted(c)) await configureAgent(c, dedicated, true, api, true)
        c.syncFirstTurn?.(true)
        return { changed: true }
      }
      await new Promise((r) => setTimeout(r, 200))
    }
    throw Error('请在 Alma 的 MCP 设置检查 dsh-acp 连接')
  }
  return { changed: true }
}
const mounted = (c) =>
  [...c.installed.values()].some((r) => r.mode === 'agent' && r.enabled && !c.errors.has(r.name))
export function eligible(c, model, providers) {
  if (typeof model !== 'string' || !model.includes(':')) return false
  const id = model.split(':')[0]
  const p = providers.find((p) => p.id === id && p.type === 'acp' && p.enabled)
  if (!p) return false
  if (c.agent && p.acpEnv?.DSH_HOME === c.agent)
    return linked(c, p) && c.links.get(id)?.proxyOnly && mounted(c)
  return (id === codexId ? c.codexEnabled : linked(c, p)) && exposed(c, id).size > 0
}
// The desktop uses Alma's native ACP stream. The local /send handler instead
// snapshots thread.tools before the plugin's willSend hook. Stage just for that
// snapshot, never while creating the thread or in the user's message parts.
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export async function prepareThread(c, api, id, model, cancelled = () => false) {
  if (!id || c.closing || cancelled()) return
  const [providers, settings, mode] = await Promise.all([api('providers'), api('settings'), status(c, api)])
  if (mode !== 'on' || cancelled() || c.closing) return
  const target = 'threads/' + encodeURIComponent(id)
  const t = await api(target)
  const current = t.model || settings.chat?.defaultModel
  if (
    t.id !== id ||
    (model && current !== model) ||
    !eligible(c, current, providers) ||
    t.metadata?.isolated ||
    t.isGenerating ||
    !Array.isArray(t.messages) ||
    t.messages.length ||
    cancelled() ||
    c.closing
  )
    return
  const original = t.tools ?? null
  if (original == null && settings.chat?.defaultToolSelection === 'none') return
  if (
    original !== null &&
    original !== '__auto__' &&
    (!Array.isArray(original) || !original.length || original.some((x) => typeof x !== 'string'))
  )
    return
  const tools = Array.isArray(original) ? [...original] : []
  if (tools.includes(statusKey)) return
  const staged = [...tools, statusKey]
  if (original == null || original === '__auto__') (c.stagedAuto ??= new Set()).add(id)
  async function rollback() {
    try {
      await restore()
    } finally {
      c.stagedAuto?.delete(id)
    }
  }
  async function restore() {
    const latest = await api(target)
    // Do not replace changes made in the picker while a request was pending.
    if (latest.id !== id || !equal(latest.tools, staged)) return
    const saved = await api(target, { tools: original }, 'PUT')
    if (!equal(saved.tools ?? null, original)) throw Error('还原工具清单失败')
  }
  try {
    const saved = await api(target, { tools: staged }, 'PUT')
    if (!equal(saved.tools, staged)) throw Error('首轮状态工具未就绪')
    return rollback
  } catch (e) {
    await rollback()
    throw e
  }
}

// Only gate a known ACP thread's local REST request, before the body is
// consumed. Do not inspect payloads, rewrite responses, or patch host methods.
export function watchThreads(c, open = host, source = channel('http.server.request.start'), deadline = 850) {
  const known = new Map(),
    pending = new Map()
  const remember = ({ threadId, model }) => {
    if (!threadId || typeof threadId !== 'string') return
    known.delete(threadId)
    if (model != null && typeof model !== 'string') return
    const id = model?.split(':')[0]
    if (id && id !== codexId && !c.links.has(id)) return
    known.set(threadId, model)
    if (known.size > 512) known.delete(known.keys().next().value)
  }
  const forget = ({ threadId }) => known.delete(threadId)
  const warn = () => c.alma.logger.warn('ACP 首轮兼容未完成，请检查本机服务与工具选择')
  function start({ request: req, response: res }) {
    if (
      c.closing ||
      req?.method !== 'POST' ||
      !res ||
      req.readableFlowing !== null ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
    )
      return
    const id = /^\/api\/threads\/([\w-]{1,128})\/send\/?(?:\?.*)?$/.exec(req.url)?.[1]
    if (!id || !known.has(id) || pending.has(id) || (!c.codexEnabled && !c.links.size)) return
    const model = known.get(id)
    let finished = false,
      released = false,
      undo,
      timer
    const release = () => {
      if (released) return
      released = true
      if (!req.destroyed && req.isPaused()) req.resume()
    }
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      res.off('finish', finish)
      res.off('close', finish)
      release()
      pending.delete(id)
      if (undo) void undo().catch(() => undo().catch(warn))
    }
    pending.set(id, finish)
    res.once('finish', finish)
    res.once('close', finish)
    timer = setTimeout(finish, deadline)
    req.pause()
    void (async () => {
      try {
        const api = await open(c.alma)
        undo = await prepareThread(c, api, id, model, () => finished || req.destroyed || res.headersSent)
        if (finished && undo) await undo()
      } catch {
        warn()
      } finally {
        release()
      }
    })()
  }
  const listener = (event) => {
    try {
      start(event)
    } catch {
      warn()
    }
  }
  source.subscribe(listener)
  const dispose = () => {
    source.unsubscribe(listener)
    for (const end of pending.values()) end()
    known.clear()
  }
  return [
    { dispose },
    c.alma.events.on('thread.created', remember),
    c.alma.events.on('thread.activated', remember),
    c.alma.events.on('thread.deleted', forget),
    c.alma.events.on('chat.message.didReceive', forget),
  ]
}
