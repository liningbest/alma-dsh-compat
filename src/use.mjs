// Explicit confirmation selects one item. It never sends a chat turn or grants a provider.
import { marker } from './selection.mjs'
import { exposed } from './bridge.mjs'
import { validThread } from './session-workers.mjs'
import { atomic, key } from './runtime.mjs'
import { join } from 'node:path'
import fs from 'node:fs/promises'
export const undoFile = (c, id) => join(c.root, 'choices', key(id) + '.json')
export async function undoFor(c, id) {
  if (!validThread(id)) return
  if (c.privateUndo?.has(id)) return c.privateUndo.get(id)
  const record = await fs.readFile(undoFile(c, id), 'utf8').then(JSON.parse, (e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (record?.id === id) return record
}
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
export async function choose(c, m, state, api) {
  if (m.confirm !== true || !validThread(m.id) || state.id !== m.id || state.model !== m.model)
    throw Error('请重新检测并确认当前会话')
  const path = 'threads/' + m.id,
    t = await api(path)
  if (t.id !== m.id || (t.model && t.model !== state.model) || t.isGenerating || t.metadata?.isolated)
    throw Error('会话变化或正在回复，请稍后重新检测')
  const file = undoFile(c, m.id)
  const prev = await undoFor(c, m.id)
  if (m.action === 'undoUse') {
    if (!prev || prev.model !== m.model || !same(t[prev.field], prev.next))
      throw Error('选择已变动，未覆盖。请在会话中手动调整')
    const active = await c.alma.chat.getActiveThread()
    if (active?.id !== m.id) throw Error('会话已切换，未恢复')
    const saved = await api(path, { [prev.field]: prev.before }, 'PUT')
    if (!same(saved[prev.field], prev.before)) throw Error('未恢复，请手动检查会话选择')
    c.privateUndo?.delete(t.id)
    await fs.rm(file, { force: true })
    return { changed: true }
  }
  const r = c.get(m.name),
    live = c.live.get(m.name)
  if (!r.enabled || c.errors.has(r.name)) throw Error('请先启用插件')
  let field = 'tools',
    value
  if (m.skill) {
    if (!live?.skills.includes(m.skill)) throw Error('当前技能已不可用')
    const skills = (await api('skills')).skills
    const skill = skills.find((x) => x.name === m.skill && x.source === 'personal' && x.enabled !== false)
    if (!skill) throw Error('请先启用技能或等待技能索引刷新')
    field = 'skillIds'
    value = skill.id
  } else if (r.mode === 'agent') {
    if (state.kind !== 'agent' || !state.selection?.ok)
      throw Error('请使用专用 DSH Agent，并开启原生工具联动')
    value = 'dsh-pick__' + marker(r.name, true)
  } else {
    if (!live?.tools.includes(m.tool)) throw Error('该工具不可用')
    if (state.kind === 'normal') value = 'plugin--alma-dsh-compat--' + m.tool
    else {
      const provider = state.providers.find((p) => p.id === state.current)
      if (!provider?.connected || !exposed(c, state.current).has(m.tool))
        throw Error('请先在「共享给 Agent」中授权当前提供方')
      if (!state.selection?.ok) throw Error('请在运行环境中开启 ACP 原生工具联动')
      value = 'dsh-pick__' + marker(m.tool)
    }
  }
  const before = t[field] ?? null
  if (
    field === 'tools' &&
    (before === '__auto__' ||
      before === '__all__' ||
      (before === null && (await api('settings')).chat?.defaultToolSelection !== 'none'))
  )
    return { auto: true }
  if (before !== null && !Array.isArray(before)) throw Error('请在 Alma 原生选择器中调整')
  if (before?.includes(value)) return { already: true }
  const next = [...(before || []), value]
  const active = await c.alma.chat.getActiveThread()
  const now = await api(path)
  if (active?.id !== t.id || now.model !== t.model || now.isGenerating || !same(now[field], before))
    throw Error('会话或选择已变动，请重新检测')
  const record = { id: t.id, model: m.model, field, before, next }
  if (t.isIncognito) {
    c.privateUndo ??= new Map()
    c.privateUndo.set(t.id, record)
  } else await atomic(file, JSON.stringify(record))
  const saved = await api(path, { [field]: next }, 'PUT')
  if (!same(saved[field], next)) throw Error('未能保存选择，请检查原生工具面板')
  return { changed: true }
}
