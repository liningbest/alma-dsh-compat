import { join, isAbsolute, delimiter } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { homedir } from 'node:os'
import fs from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import { atomic } from './runtime.mjs'
import { pointer } from './bridge.mjs'

export const codexId = 'codex-acp'
const pathFor = (c) => join(c.root, 'acp-links.json')
const launcher = (c) => join(c.alma.extensionPath, 'acp.mjs')
const stamp = (p) =>
  createHash('sha256')
    .update(JSON.stringify([p.acpCommand, p.acpArgs || []]))
    .digest('hex')
export const linked = (c, p) => c.links.get(p.id)?.stamp === stamp(p)
export function granted(r, id) {
  return id === codexId ? !!r.share : !!r.agents?.includes(id)
}
export async function restoreLinks(c) {
  const data = await fs.readFile(pathFor(c), 'utf8').then(JSON.parse, (e) => {
    if (e.code !== 'ENOENT') throw e
    return []
  })
  c.links = new Map(data)
}
async function persist(c, links) {
  await atomic(pathFor(c), JSON.stringify([...links]))
  c.links = links
}
export function available(c, p) {
  return p.type === 'acp' && p.acpCommand && p.acpEnv?.DSH_HOME !== c.agent
}
export async function executable(p) {
  const cmd = p.acpCommand
  if (typeof cmd !== 'string' || !cmd || cmd.includes('\0')) return
  const candidates = []
  if (isAbsolute(cmd)) candidates.push(cmd)
  else if (!cmd.includes('/')) {
    const home = homedir()
    for (const dir of new Set(
      [
        ...(process.env.PATH || '').split(delimiter),
        join(home, '.local/bin'),
        join(home, '.gemini/bin'),
        join(home, '.local/share/vite-plus/bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ].filter(isAbsolute),
    ))
      candidates.push(join(dir, cmd))
    if (cmd === 'agy') candidates.push('/Applications/Gemini.app/Contents/Helpers/agy')
    if (cmd === 'opencode') candidates.push('/Applications/OpenCode.app/Contents/Resources/opencode-cli')
  }
  for (const file of candidates) {
    try {
      await fs.access(file, 1)
      if ((await fs.stat(file)).isFile()) return file
    } catch {}
  }
}
export async function reason(c, p) {
  if (linked(c, p)) return ''
  if (c.links.has(p.id) || p.acpArgs?.includes(launcher(c))) return '启动配置已变动，请先检查提供方'
  if (!p.enabled) return '请先在 Alma 中启用'
  if (p.acpApiProviderId) return '关联的 API 代理需要专用接入'
  if (!Array.isArray(p.acpArgs ?? []) || !(p.acpArgs ?? []).every((a) => typeof a === 'string'))
    return '启动参数格式不支持'
  if (p.id !== codexId && !(await executable(p))) return '未找到本机命令，请在提供方设置完整路径'
  return ''
}
// Only wrap the existing argv. The panel cannot supply a command, arguments or secrets.
export async function configureAgent(c, p, on, api, proxyOnly = false, codexEnv) {
  const codex = p.id === codexId && !!codexEnv
  const allowed = proxyOnly
    ? c.agent && p.type === 'acp' && p.acpEnv?.DSH_HOME === c.agent && (on || c.links.get(p.id)?.proxyOnly)
    : available(c, p)
  if (!allowed || (p.id === codexId && !codex)) throw Error('不支持该提供方')
  const path = 'providers/' + encodeURIComponent(p.id)
  const links = new Map(c.links)
  const before = { acpCommand: p.acpCommand, acpArgs: p.acpArgs || [] }
  if (on && linked(c, p)) return
  if (!on && !links.has(p.id)) return
  let next
  if (on) {
    const issue = await reason(c, p)
    if (issue) throw Error(issue)
    const command = codex ? await resolveCodex(p) : await executable(p)
    if (!command) throw Error('无法定位 ACP 命令')
    const token = randomUUID()
    next = {
      acpCommand: process.execPath,
      acpArgs: [
        launcher(c),
        pointer(c),
        codex ? '--codex-refresh' : proxyOnly ? '--proxy-only' : token,
        command,
        p.acpCommand,
        ...before.acpArgs,
      ],
    }
    links.set(p.id, { token, proxyOnly, stamp: stamp(next), empty: p.acpArgs === null })
  } else {
    if (!linked(c, p)) throw Error('启动配置已变动，未覆盖')
    next = { acpCommand: before.acpArgs[4], acpArgs: links.get(p.id).empty ? null : before.acpArgs.slice(5) }
    links.delete(p.id)
  }
  if (codex) {
    next.acpEnv = codexEnv
    before.acpEnv = p.acpEnv
  }
  const fresh = (await api('providers')).find((r) => r.id === p.id)
  if (
    !fresh ||
    stamp(fresh) !== stamp(p) ||
    (codex && !isDeepStrictEqual(fresh.acpEnv, p.acpEnv)) ||
    (on && !fresh.enabled && !codex)
  )
    throw Error('提供方已变动，请重新检测')
  const saved = await api(path, next, 'PUT')
  try {
    if (stamp(saved) !== stamp(next) || (codex && !isDeepStrictEqual(saved.acpEnv, next.acpEnv)))
      throw Error('Alma 未接受启动配置，请检查提供方')
    await persist(c, links)
  } catch (e) {
    const current = (await api('providers')).find((r) => r.id === p.id)
    if (
      current &&
      stamp(current) === stamp(saved) &&
      (!codex || isDeepStrictEqual(current.acpEnv, saved.acpEnv))
    )
      await api(path, before, 'PUT')
    throw e
  }
  c.observed.delete(p.id)
  return saved
}

// Alma normally resolves this shorthand through its own npx cache. Never install
// a new package or fall back to a different npm cache during a settings change.
async function resolveCodex(p) {
  const direct = await executable(p)
  if (direct || p.acpCommand !== 'codex-acp') return direct
  const root = join(homedir(), '.alma/npm-cache/_npx')
  const candidates = []
  for (const item of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!item.isDirectory()) continue
    const modules = join(root, item.name, 'node_modules')
    const bin = join(modules, '.bin/codex-acp')
    try {
      const pkg = join(modules, '@agentclientprotocol/codex-acp')
      const info = JSON.parse(await fs.readFile(join(pkg, 'package.json'), 'utf8'))
      if (
        info.name !== '@agentclientprotocol/codex-acp' ||
        (await fs.realpath(bin)) !== (await fs.realpath(join(pkg, info.bin['codex-acp'])))
      )
        continue
      await fs.access(bin, 1)
      candidates.push({ bin, time: (await fs.stat(bin)).mtimeMs })
    } catch {}
  }
  return candidates.sort((a, b) => b.time - a.time)[0]?.bin
}
