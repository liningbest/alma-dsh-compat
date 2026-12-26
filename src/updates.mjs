import fs from 'node:fs/promises'
import { join } from 'node:path'
import { atomic } from './runtime.mjs'

const day = 86400000
const periods = [0, 1, 7]
export function versionState(before, after) {
  const parse = (v) => /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w.-]+))?(?:\+[\w.-]+)?$/.exec(v)
  const a = parse(before),
    b = parse(after)
  if (before === after) return '已是最新'
  if (!a || !b) return '版本不同'
  for (let i = 1; i <= 3; i++) {
    if (BigInt(a[i]) < BigInt(b[i])) return '有新版'
    if (BigInt(a[i]) > BigInt(b[i])) return '本地版本更高'
  }
  if (a[4] === b[4]) return '已是最新'
  if (!b[4]) return '有新版'
  if (!a[4]) return '本地版本更高'
  const x = a[4].split('.'),
    y = b[4].split('.')
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === y[i]) continue
    if (x[i] === undefined) return '有新版'
    if (y[i] === undefined) return '本地版本更高'
    const nx = /^\d+$/.test(x[i]),
      ny = /^\d+$/.test(y[i])
    const newer = nx !== ny ? nx : nx ? BigInt(x[i]) < BigInt(y[i]) : x[i] < y[i]
    return newer ? '有新版' : '本地版本更高'
  }
  return '版本不同'
}
// The timer belongs to the plugin instance, independent of panels and chat events.
export class UpdateChecks {
  constructor(center) {
    this.center = center
    this.file = join(center.root, 'updates.json')
    this.data = { days: 0, last: 0, items: [] }
  }
  async start() {
    try {
      const data = JSON.parse(await fs.readFile(this.file, 'utf8'))
      if (
        !periods.includes(data.days) ||
        !Number.isSafeInteger(data.last) ||
        !Array.isArray(data.items) ||
        !data.items.every((x) => x && typeof x.name === 'string')
      )
        throw Error()
      this.data = data
      this.schedule()
    } catch (e) {
      if (e.code !== 'ENOENT') this.error = '无法读取更新记录，定期检查已暂停'
    }
  }
  state() {
    return { ...this.data, running: !!this.job, error: this.error }
  }
  async save(data) {
    await atomic(this.file, JSON.stringify(data))
    this.data = data
    this.error = undefined
  }
  // Changes and short disk writes share the center queue. Network I/O never holds it.
  // Only verified npm replacements reach this point. Keep the full-scan clock
  // and other packages intact, even if a scan of the old version is in flight.
  async completed({ name, source, version }) {
    const items = this.data.items.filter((x) => x.name !== name)
    items.push({ name, source, version, next: version, status: '已是最新' })
    const data = { ...this.data, items }
    try {
      await this.save(data)
    } catch {
      this.data = data
      this.error = '更新已安装，但未能保存检查结果。请检查存储空间。'
    }
  }
  async configure(days) {
    if (!periods.includes(days)) throw Error('无效的检查周期')
    await this.save({ ...this.data, days })
    if (!days && this.automatic) this.controller?.abort()
    this.schedule()
    this.emit()
    return this.state()
  }
  schedule() {
    clearTimeout(this.timer)
    const { days, last } = this.data
    if (!days || this.closed || this.job) return
    const now = Date.now()
    const delay = Math.max(15000, Math.min(last, now) + days * day - now)
    this.timer = setTimeout(() => this.run(true), delay)
    this.timer.unref()
  }
  emit(count = 0) {
    if (this.closed || this.center.closing) return
    try {
      this.notify?.(this.state())
    } catch {
      /* The panel may already be closed. */
    }
    try {
      if (count)
        Promise.resolve(
          this.center.alma.ui?.showNotification?.(
            this.center.locale === 'en'
              ? `DSH Plugin Center has ${count} plugin update${count === 1 ? '' : 's'}. See Installed for details.`
              : 'DSH 插件中心有 ' + count + ' 个插件可更新，请在「已安装」中查看。',
            { type: 'info' },
          ),
        ).catch(() => {})
    } catch {
      /* The installed tab still shows the count if notifications are unavailable. */
    }
  }
  run(automatic = false) {
    if (this.closed || this.job) return this.job
    clearTimeout(this.timer)
    this.automatic = automatic
    this.controller = new AbortController()
    const signal = this.controller.signal
    let count = 0
    this.job = this.scan(signal)
      .then((n) => {
        count = n
      })
      .catch(() => {
        this.error = '无法保存更新记录，请检查存储空间'
      })
      .finally(() => {
        this.job = undefined
        this.schedule()
        this.emit(automatic ? count : 0)
      })
    this.emit()
    return this.job
  }
  async scan(signal) {
    const c = this.center
    const items = [...c.installed.values()].map(({ name, source, version }) => ({
      name,
      source,
      version,
      status: '需手动核对',
    }))
    const queue = items.filter((x) => x.source === 'npm').values()
    const worker = async () => {
      for (const item of queue) {
        if (signal.aborted) return
        try {
          const { version } = await c.latest(item, signal)
          if (typeof version !== 'string' || !version || version.length > 256) throw Error()
          item.next = version
          item.status = versionState(item.version, version)
        } catch {
          item.status = '检查失败'
        }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    if (signal.aborted) return 0
    return c.enqueue(async () => {
      if (signal.aborted) return 0
      const current = items.filter((x) => {
        const r = c.installed.get(x.name)
        return r && r.source === x.source && r.version === x.version
      })
      const count = current.filter(
        (x) =>
          x.status === '有新版' &&
          !this.data.items.some(
            (old) => old.name === x.name && old.next === x.next && old.status === x.status,
          ),
      ).length
      const scanned = new Set(current.map((x) => x.name))
      for (const x of this.data.items) {
        const r = c.installed.get(x.name)
        if (!scanned.has(x.name) && r && r.source === x.source && r.version === x.version) current.push(x)
      }
      await this.save({ days: this.data.days, last: Date.now(), items: current })
      return count
    })
  }
  close() {
    this.closed = true
    this.controller?.abort()
    clearTimeout(this.timer)
  }
}
