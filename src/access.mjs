import { setSelection, inspectSelection } from './selection.mjs'
import { status, setStatus } from './first-turn.mjs'
import { available, linked, configureAgent, reason, codexId } from './agents.mjs'
import { join } from 'node:path'
import { pointer } from './bridge.mjs'
import { host } from './host.mjs'

// Alma 0.4.3077's MCP list is file-backed. Its ACP session builder still
// reads a different registry. Scope this override to the Codex ACP provider.
const key = 'mcp_servers.alma_dsh'
const isCodex = (p) =>
  p.type === 'acp' &&
  p.id === 'codex-acp' &&
  (p.acpCommand?.split('/').pop() === 'codex-acp' || p.acpArgs?.[2] === '--codex-refresh')
const config = (center, scoped = !!center.selection) => ({
  ...(scoped ? { env_vars: ['ALMA_THREAD_ID'] } : {}),
  command: process.execPath,
  args: [join(center.alma.extensionPath, 'mcp.mjs'), pointer(center)],
})
function overrides(p) {
  const raw = p.acpEnv?.CODEX_CONFIG
  const obj = raw ? JSON.parse(raw) : {}
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('CODEX_CONFIG 格式不受支持')
  return obj
}
function owned(center, obj) {
  const c = config(center),
    old = obj[key]
  return (
    old?.command === c.command &&
    JSON.stringify(old.args) === JSON.stringify(c.args) &&
    (Object.keys(old).length === 2 ||
      (Object.keys(old).length === 3 && JSON.stringify(old.env_vars) === '["ALMA_THREAD_ID"]'))
  )
}
export async function configureBridge(center, on, api, scoped = !!center.selection, updating = false) {
  const provider = (await api('providers')).find(isCodex)
  const wrapped = center.links.has(codexId)
  if (wrapped && (!provider || !linked(center, provider))) throw Error('Codex 启动配置已变化，未覆盖')
  if (updating && !provider && !scoped) return
  if (!provider || (on && !provider.enabled && !updating)) throw Error('未找到已启用的 Codex CLI (ACP)')
  let obj
  try {
    obj = overrides(provider)
  } catch {
    throw Error('无法解析已有 CODEX_CONFIG，未覆盖')
  }
  const existing = owned(center, obj)
  if (updating && !existing) {
    if (!scoped && !(key in obj) && !wrapped) return
    throw Error('Codex 的 MCP 配置已变动，未覆盖。请检查提供方并重新接入')
  }
  const wrap = on && scoped
  if (wrapped === wrap && existing === on && (!on || !!obj[key].env_vars === scoped)) return
  if (
    obj.mcp_servers?.alma_dsh ||
    (key in obj && !existing) ||
    Object.keys(obj).some((k) => k.startsWith(key + '.'))
  )
    throw Error('Codex 已有其他同名 MCP 配置，未覆盖')
  if (on) obj[key] = config(center, scoped)
  else delete obj[key]
  const env = { ...provider.acpEnv }
  if (Object.values(env).some((v) => typeof v !== 'string' || /^(\*|•){3}/.test(v)))
    throw Error('已有环境变量被隐藏，无法安全修改')
  if (Object.keys(obj).length) env.CODEX_CONFIG = JSON.stringify(obj)
  else delete env.CODEX_CONFIG
  const saved =
    wrapped !== wrap
      ? await configureAgent(center, provider, wrap, api, false, env)
      : await api('providers/codex-acp', { acpEnv: env }, 'PUT')
  if (owned(center, overrides(saved)) !== on || (on && !!overrides(saved)[key]?.env_vars !== scoped))
    throw Error('Alma 未保存 Codex 连接')
}
// Opt-in only. Discover on panel open/refresh, without background polling or model calls.
export async function discover(c, providers, api) {
  const errors = new Map()
  for (let i = 0; i < providers.length; i++) {
    const p = providers[i]
    if (!available(c, p) || !p.enabled || p.id === codexId) continue
    const pending = [...c.installed.values()].filter(
      (r) => r.enabled && r.future && !r.future.includes(p.id) && c.live.get(r.name)?.tools.length,
    )
    if (!pending.length) continue
    try {
      if (await reason(c, p)) continue
      await c.ensureBridge()
      await configureAgent(c, p, true, api)
      providers[i] = (await api('providers')).find((row) => row.id === p.id) || p
      if (!linked(c, providers[i])) throw Error('接入状态已变动')
      for (const r of pending) await c.share({ name: r.name, provider: p.id, enabled: true, confirm: true })
    } catch (e) {
      errors.set(p.id, e.message)
      await c.syncBridge()
    }
  }
  return errors
}
export async function context(center, api) {
  const active = await center.alma.chat?.getActiveThread?.().catch(() => null)
  const [providers, settings] = await Promise.all([api('providers'), api('settings')])
  const issues = await discover(center, providers, api)
  const thread = active?.id ? await api('threads/' + encodeURIComponent(active.id)).catch(() => null) : null
  const model = thread?.model || settings.chat?.defaultModel || ''
  const provider = providers.find((p) => p.id === model.split(':')[0] && p.enabled)
  const agent = providers.find((p) => p.enabled && p.type === 'acp' && p.acpEnv?.DSH_HOME === center.agent)
  const cx = providers.find((p) => p.enabled && isCodex(p))
  let cxLinked = false
  try {
    cxLinked = !!(cx && owned(center, overrides(cx)) && center.codexEnabled && center.stopBridge)
  } catch {}
  const kind = !provider
    ? 'unknown'
    : provider.id === agent?.id
      ? 'agent'
      : provider.id === cx?.id
        ? 'codex'
        : provider.type === 'acp'
          ? 'other'
          : 'normal'
  const firstTurn = await status(center, api).catch(() => 'unknown')
  if (firstTurn !== 'unknown' && firstTurn !== 'offline') center.syncFirstTurn?.(firstTurn === 'on')
  return {
    model,
    kind,
    id: thread?.id,
    title: thread?.title?.slice(0, 60),
    tools: thread?.tools || [],
    linked: cxLinked,
    hasCodex: !!cx,
    current: provider?.id,
    modelLabel: provider ? provider.name + ' · ' + model.slice(provider.id.length + 1) : model,
    firstTurn,
    notifications: api.notifications,
    selection: await inspectSelection(center, api, providers).catch(() => null),
    grants: [...center.installed.values()].map((r) => ({
      name: r.name,
      agents: r.agents || [],
      share: r.share,
    })),
    providers: await Promise.all(
      providers
        .filter((p) => available(center, p))
        .map(async (p) => {
          const status = center.observed.get(p.id)
          return {
            id: p.id,
            name: p.name,
            enabled: p.enabled,
            connected: p.id === codexId ? cxLinked : linked(center, p),
            method: p.id === codexId ? 'Codex 配置' : '标准 ACP',
            issue: issues.get(p.id) || (await reason(center, p)),
            blockedPermissions: status?.blockedPermissions ?? 0,
            called: status?.called || [],
            listed: status?.listed,
          }
        }),
    ),
    agentReady: !!agent,
    models: providers
      .filter((p) => p.enabled && p.type !== 'acp' && Array.isArray(p.models))
      .flatMap((p) =>
        p.models
          .map((m) => {
            const id = typeof m === 'string' ? m : m?.id
            return id && { value: p.id + ':' + id, label: p.name + ' · ' + id }
          })
          .filter(Boolean),
      ),
    ordinary: providers.find((p) => p.enabled && p.type !== 'acp' && p.models?.length)?.name,
  }
}
export async function enableTools(center, m, api) {
  const state = await context(center, api)
  const requested = [...center.live.values()]
    .flatMap((r) => r.tools)
    .map((n) => 'plugin--alma-dsh-compat--' + n)
  if (!requested.length) throw Error('没有可用的工具')
  if (m.action === 'newChat') {
    const selected = state.models.find((row) => row.value === m.model)
    if (!selected) throw Error('模型已不可用，请重新检测')
    const title =
      (center.locale === 'en' ? 'DSH tools · ' : 'DSH 工具 · ') +
      new Date().toLocaleTimeString(center.locale || 'zh-CN', { hour12: false })
    const fields = { title, model: selected.value, tools: requested }
    const created = await api('threads', fields)
    const saved = await api('threads/' + encodeURIComponent(created.id), fields, 'PUT')
    if (!requested.every((n) => saved.tools?.includes(n))) throw Error('会话已创建，请手动选择工具')
    return { id: created.id, title }
  }
  if (state.kind !== 'normal' || !state.id || state.id !== m.id || state.model !== m.model)
    throw Error('会话或模型已切换，请重新检查')
  const names = requested
  const tools = [...new Set([...state.tools, ...names])]
  const saved = await api('threads/' + encodeURIComponent(state.id), { tools }, 'PUT')
  if (!tools.every((n) => saved.tools?.includes(n))) throw Error('保存工具失败，请手动选择')
  return { count: names.length }
}
export async function access(center, m) {
  const api = await host(center.alma)
  if (m.action === 'context') return context(center, api)
  if (m.confirm !== true) throw Error('需要确认')
  if (m.action === 'selection' && typeof m.enabled === 'boolean')
    return setSelection(center, api, m.enabled, (scoped) => configureBridge(center, true, api, scoped, true))
  if (m.action === 'firstTurn' && typeof m.enabled === 'boolean') return setStatus(center, api, m.enabled)
  if (m.action === 'future') {
    const old = center.get(m.name)
    if (!center.live.get(old.name)?.tools.length || typeof m.enabled !== 'boolean')
      throw Error('请选择已启用的工具')
    const future = m.enabled
      ? (await api('providers')).filter((p) => p.type === 'acp').map((p) => p.id)
      : undefined
    await center.saveRecord(old, { ...old, future })
    return { changed: old.name }
  }
  if (m.action === 'enableTools' || m.action === 'newChat') return enableTools(center, m, api)
  if (m.action === 'bridge') {
    if (typeof m.enabled !== 'boolean') throw Error('请指定连接状态')
    const id = m.provider ?? codexId
    if (id !== codexId) {
      const p = (await api('providers')).find((v) => v.id === id)
      if (!p) throw Error('没有找到 Agent')
      if (m.enabled) await center.ensureBridge()
      try {
        await configureAgent(center, p, m.enabled, api)
        if (!m.enabled) {
          await center.pool.release((e) => e.provider === id)
          center.memory?.forgetProvider(id)
        }
      } finally {
        await center.syncBridge()
      }
      return { changed: true }
    }
    const alreadyRunning = !!center.stopBridge
    if (m.enabled) await center.ensureBridge()
    try {
      await configureBridge(center, m.enabled, api)
      await center.setBridge(m.enabled)
    } catch (e) {
      if (!alreadyRunning && center.stopBridge) await center.setBridge(false)
      throw e
    }
    return { changed: true }
  }
}
