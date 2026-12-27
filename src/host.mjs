import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// Only contact the Alma instance that loaded this copy of the plugin.
export async function endpoint(storage, parent = process.ppid) {
  const i = process.argv.indexOf('--port')
  const port = i >= 0 ? process.argv[i + 1] : process.argv.find((v) => v.startsWith('--port='))?.slice(7)
  if (port && /^\d{1,5}$/.test(port) && +port > 0) return 'http://127.0.0.1:' + port
  // Desktop runs the Node plug-in host as a child of the native server.
  // A stale pid file or a different Alma profile must never pick the port.
  if (storage && parent > 1) {
    const dir = dirname(dirname(storage))
    const ports = []
    for (const file of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const match = /^native-server-([1-9]\d{0,4})\.pid$/.exec(file.name)
      if (!match || !file.isFile() || +match[1] > 65535) continue
      const pid = await readFile(join(dir, file.name), 'utf8').catch(() => '')
      if (pid.split(/\r?\n/, 1)[0] === String(parent)) ports.push(match[1])
    }
    if (ports.length > 1) throw Error('发现多个匹配的 Alma 端口，请手动配置')
    if (ports.length) return 'http://127.0.0.1:' + ports[0]
  }
  const url = process.env.ALMA_API_URL
  if (url && /^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}\/?$/.test(url)) return new URL(url).origin
}
export async function host(alma) {
  const base = await endpoint(alma.globalStoragePath)
  if (!base) throw Error('未找到 Alma 本机 API 端口，请使用手动配置')
  async function api(path, body, method = body ? 'POST' : 'GET', timeout = 2200) {
    const res = await fetch(base + '/api/' + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      method,
      ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    if (!res.ok) throw Error('Alma API ' + res.status + '，请手动配置')
    return res.status === 204 ? null : res.json()
  }
  const own = await api('plugins/alma-dsh-compat')
  if (own.sourcePath !== alma.extensionPath) throw Error('无法确认 Alma 实例')
  if (Array.isArray(own.permissions))
    api.notifications = own.permissions.some(
      (p) => p.permission === 'notifications' && p.status === 'granted',
    )
  return api
}
export async function refreshSkills(alma) {
  try {
    const api = await host(alma)
    await api('skills/refresh', {})
    return true
  } catch (e) {
    alma.logger.warn('技能索引将等待宿主刷新：' + e.message)
    return false
  }
}
export async function connect(alma, agent) {
  if (!agent.executable) throw Error('找不到 dsh，请按下方步骤手动配置')
  const api = await host(alma)
  const rows = await api('providers')
  if (!Array.isArray(rows)) throw Error('无法读取提供方状态')
  const name = 'DSH 插件中心 · ACP'
  const existing = rows.find((r) => r.type === 'acp' && r.acpEnv?.DSH_HOME === agent.home)
  if (existing) return { provider: existing.id, created: false }
  if (rows.some((r) => r.name === name)) throw Error('已有同名提供方，未覆盖。请在 Alma 设置中检查。')
  const result = await api('providers', {
    name,
    type: 'acp',
    enabled: true,
    models: ['default'],
    acpCommand: agent.executable,
    acpArgs: ['--profile', 'acp'],
    acpEnv: { DSH_HOME: agent.home },
  })
  return { provider: result.id, created: true }
}
