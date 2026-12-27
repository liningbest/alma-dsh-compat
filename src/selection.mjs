import { inspect } from './archive.mjs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { atomic } from './runtime.mjs'
import { host } from './host.mjs'
import { configureAgent, linked } from './agents.mjs'
import { statusKey } from './first-turn.mjs'

const server = 'dsh-pick'
const statePath = (c) => join(c.root, 'selection.json')
const file = (c) => join(c.root, 'picker.json')
const config = (c) => ({
  command: process.execPath,
  args: [join(c.alma.extensionPath, 'mcp.mjs'), '--picker', file(c)],
})
const find = async (api) => (await api('mcp-servers')).find((p) => p.name === server)
function owns(c, p) {
  const expected = config(c)
  return (
    p?.name === server &&
    p.config?.command === expected.command &&
    JSON.stringify(p.config.args) === JSON.stringify(expected.args) &&
    Object.keys(p.config).every((k) => ['command', 'args', 'disabled'].includes(k))
  )
}
export function marker(name, agent = false) {
  const prefix = agent ? 'plugin_' : 'tool_'
  const valid = /^[a-zA-Z0-9_-]{1,42}$/.test(name)
  const tag = valid
    ? name
    : name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 25) +
      '_' +
      createHash('sha256').update(name).digest('hex').slice(0, 12)
  return prefix + tag
}
export function catalog(c) {
  const items = []
  for (const r of c.installed.values()) {
    if (!r.enabled || c.errors.has(r.name)) continue
    const agent = r.mode === 'agent'
    for (const name of agent ? [r.name] : c.live.get(r.name)?.tools || []) {
      items.push({
        name: marker(name, agent),
        description:
          'DSH · ' +
          r.name +
          ' · ' +
          (agent ? '专用 Agent 插件' : name) +
          '。仅在 Alma 勾选，不能调用此标记。Selection only. Never call.',
      })
    }
  }
  return items.sort((a, b) => a.name.localeCompare(b.name))
}
export async function publish(c) {
  if (!c.selection) return
  const json = JSON.stringify(catalog(c))
  if ((await fs.readFile(file(c), 'utf8').catch(() => null)) !== json) await atomic(file(c), json)
}
export async function loadSelection(c) {
  c.selection = await fs.readFile(statePath(c), 'utf8').then(JSON.parse, (e) => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
}
export function selected(tools, name, agent = false) {
  return (
    tools === '__auto__' ||
    tools === '__all__' ||
    (Array.isArray(tools) &&
      (tools.includes(server + '__' + marker(name, agent)) ||
        (!agent && tools.includes('plugin--alma-dsh-compat--' + name))))
  )
}
export async function selectionFor(c, id, provider, api, privacy) {
  if (!c.selection) return '__auto__'
  if (!c.selection.ready || !provider || typeof id !== 'string' || !/^[\w-]{1,140}$/.test(id)) return []
  api ??= await host(c.alma)
  const t = await api('threads/' + encodeURIComponent(id))
  if (!t || t.id !== id || t.metadata?.isolated) return []
  let tools = t.tools
  const settings = !t.model || tools == null ? (await api('settings')).chat : null
  if ((t.model || settings?.defaultModel || '').split(':')[0] !== provider) return []
  if (privacy) {
    privacy.persistent = t.isIncognito === false
    // A copied conversation, a title or incognito alone must never opt in.
    if (
      provider === 'codex-acp' &&
      t.isIncognito === true &&
      t.metadata?.almaDshCodexTest === 'ephemeral:' + id
    )
      privacy.ephemeral = true
  }
  if (tools == null) tools = settings?.defaultToolSelection === 'none' ? [] : '__auto__'
  if (Array.isArray(tools) && tools.length === 1 && tools[0] === statusKey && c.stagedAuto?.has(id))
    tools = '__auto__'
  return tools
}
const capabilities = new WeakMap()
async function suspendable(r, path) {
  if (!r.entry || !r.slot) return false
  if (!capabilities.has(r))
    capabilities.set(
      r,
      inspect(path)
        .then((m) => m.suspendable && m.entry === r.entry && m.name === r.name && m.version === r.version)
        .catch(() => false),
    )
  return capabilities.get(r)
}
export async function profile(c, threadId, api) {
  if (!c.selection) return { legacy: true }
  if (!c.selection.ready) throw Error('联动配置未完成')
  const policy = c.selection
  const id = policy.agent
  if (!id || !c.links.get(id)?.proxyOnly) throw Error('专用 DSH 未接入')
  const privacy = {}
  const tools = await selectionFor(c, threadId, id, api, privacy)
  if (policy !== c.selection || c.closing || !c.links.get(id)?.proxyOnly) throw Error('专用 DSH 连接已变动')
  const bundles = []
  const slots = []
  for (const r of c.installed.values()) {
    if (!r.enabled || r.mode !== 'agent' || c.errors.has(r.name)) continue
    slots.push(r.slot)
    if (!selected(tools, r.name, true)) continue
    const path = c.folder(r)
    const b = { name: r.name, version: r.version, slot: r.slot, path }
    if (await suspendable(r, path)) b.live = { entry: join(path, r.entry), config: r.config ?? {} }
    if (b.live && privacy.persistent && c.memory?.base) b.live.snapshot = c.memory.scope(r.slot, id, threadId)
    bundles.push(b)
  }
  if (policy !== c.selection || c.closing) throw Error('专用 DSH 连接已变动')
  return { bundles, slots }
}
export async function inspectSelection(c, api, providers) {
  const p = await find(api)
  const agent = providers.find((p) => p.type === 'acp' && p.acpEnv?.DSH_HOME === c.agent)
  const conflict = !!p && !owns(c, p)
  const configured = !!c.selection
  const items = catalog(c).map((t) => t.name)
  const seen =
    configured && p?.enabled && !conflict
      ? (await api('mcp-client/tools').catch(() => null))?.tools
          ?.filter((t) => t.serverName === server)
          .map((t) => t.id)
      : null
  const pickerReady =
    !!seen && seen.length === items.length && items.every((name) => seen.includes(server + '__' + name))
  const ok = !!(
    (!c.codexEnabled || providers.some((p) => p.id === 'codex-acp' && linked(c, p))) &&
    pickerReady &&
    configured &&
    c.selection.ready &&
    p?.enabled &&
    !conflict &&
    (!agent || (agent.id === c.selection.agent && c.links.get(agent.id)?.proxyOnly && linked(c, agent)))
  )
  return { configured, conflict, ok, pickerReady, items }
}
async function save(c, state) {
  if (state) await atomic(statePath(c), JSON.stringify(state))
  else await fs.rm(statePath(c), { force: true })
  c.selection = state
}
export async function setSelection(c, api, on, syncCodex) {
  const rows = await api('providers')
  const ds = rows.find((p) => p.type === 'acp' && p.acpEnv?.DSH_HOME === c.agent)
  const old = c.selection
  const prior = await find(api)
  if (prior && !owns(c, prior) && on) throw Error('已有其他 dsh-pick 服务，未覆盖')
  if (on && ds && !linked(c, ds) && JSON.stringify(ds.acpArgs) !== JSON.stringify(['--profile', 'acp']))
    throw Error('专用 DSH 启动参数已变化，未覆盖')
  if (!on && !old) return { changed: false }
  if (on && prior && !old) throw Error('已有同名选择器，未接管')
  const steps = []
  try {
    if (on) {
      const state = { ready: false, agent: ds?.id }
      await save(c, state)
      await publish(c)
      if (!old) steps.push(() => fs.rm(file(c), { force: true }))
      if (!prior) {
        await api('mcp-servers', { name: server, config: config(c) })
        steps.push(async () => {
          if (owns(c, await find(api))) await api('mcp-servers/' + server, undefined, 'DELETE')
        })
      } else if (!prior.enabled) throw Error('请在 Alma 中启用 dsh-pick')
      if (ds) {
        await c.ensureBridge()
        if (!linked(c, ds)) {
          await configureAgent(c, ds, true, api, true)
          steps.push(async () => {
            const current = (await api('providers')).find((r) => r.id === ds.id)
            if (current) await configureAgent(c, current, false, api, true)
          })
        }
      }
      if (c.codexEnabled) {
        await syncCodex(true)
        steps.push(() => syncCodex(!!old))
      }
      await save(c, { ...state, ready: true })
    } else {
      const target = rows.find((p) => p.id === old.agent)
      const needsProxy = (await api('mcp-servers')).some(
        (p) => p.name === 'dsh-acp' && p.config?.args?.[0] === join(c.alma.extensionPath, 'mcp.mjs'),
      )
      if (target && c.links.get(target.id)?.proxyOnly && !needsProxy) {
        await configureAgent(c, target, false, api, true)
        steps.push(async () => {
          const current = (await api('providers')).find((r) => r.id === target.id)
          if (current) await configureAgent(c, current, true, api, true)
        })
      }
      if (c.codexEnabled) {
        await syncCodex(false)
        steps.push(() => syncCodex(true))
      }
      if (owns(c, prior)) {
        const fresh = await find(api)
        if (!owns(c, fresh)) throw Error('dsh-pick 已发生变化')
        await api('mcp-servers/' + server, undefined, 'DELETE')
        steps.push(() => api('mcp-servers', { name: server, config: prior.config }))
      }
      await c.syncBridge()
      await save(c, null)
      await fs.rm(file(c), { force: true }).catch(() => {})
    }
    c.observed.clear()
    return { changed: true }
  } catch (e) {
    let failed = false
    for (const undo of steps.reverse())
      try {
        await undo()
      } catch {
        failed = true
      }
    if (failed) {
      await save(c, { ...(old || c.selection), ready: false })
      throw Error('联动变更未完成，请检查接入配置后重试恢复')
    }
    await save(c, old)
    await c.syncBridge()
    throw e
  }
}
