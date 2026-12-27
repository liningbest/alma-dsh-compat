import fs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { host } from './host.mjs'
import { atomic } from './runtime.mjs'
import { versionState } from './updates.mjs'
import {
  latestRelease,
  releaseBytes,
  replaceRelease,
  stableVersion,
  installedVersion,
  installation,
  swap,
} from './center-release.mjs'

const day = 86400000
const checkError = '无法检查插件中心版本，请稍后重试'
const installError = '更新未完成，请检查网络和目录写入权限'
const read = async (path) => JSON.parse(await fs.readFile(path, 'utf8'))

export class CenterUpdates {
  constructor(center) {
    this.center = center
    this.file = join(center.root, 'center-updates.json')
    this.data = { automatic: true, last: 0 }
  }
  async start() {
    const { extensionPath } = this.center.alma
    if (!extensionPath) return
    try {
      this.current = (await read(join(extensionPath, 'manifest.json'))).version
      if (!installedVersion(this.current)) return
      const data = await read(this.file)
      if (typeof data.automatic !== 'boolean' || !Number.isSafeInteger(data.last) || data.last < 0)
        throw Error()
      this.data = {
        automatic: data.automatic,
        last: Math.min(Date.now(), data.last),
        latest: stableVersion(data.latest) ? data.latest : undefined,
        notified: stableVersion(data.notified) ? data.notified : undefined,
      }
    } catch (e) {
      if (e.code !== 'ENOENT') {
        this.data.automatic = false
        this.error = '无法读取更新记录，定期检查已暂停'
      }
    }
    this.schedule()
  }
  state() {
    if (!installedVersion(this.current)) return
    const { automatic, last, latest } = this.data
    return {
      current: this.current,
      automatic,
      last,
      latest,
      available: !this.pending && !!latest && versionState(this.current, latest) === '有新版',
      busy: this.busy,
      error: this.error,
      pending: this.pending,
      backup: this.backup,
      reloading: !!this.reloading,
    }
  }
  emit() {
    if (!this.center.closing && !this.closed) {
      try {
        this.notify?.(this.state())
      } catch {
        /* panel closed */
      }
    }
  }
  schedule() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.closed || this.busy || this.pending || !this.data.automatic || !installedVersion(this.current))
      return
    const due = Math.max(this.data.last + day, this.retry || 0)
    this.timer = setTimeout(
      () =>
        this.center.enqueue(() => {
          if (this.data.automatic) this.run({ action: 'checkCenter' }, true)
        }),
      Math.max(20000, due - Date.now()),
    )
    this.timer.unref()
  }
  async save(data) {
    await atomic(this.file, JSON.stringify(data))
    this.data = data
  }
  async configure(m) {
    if (m.confirm !== true || typeof m.automatic !== 'boolean' || this.busy) throw Error('请确认定期检查设置')
    await this.save({ ...this.data, automatic: m.automatic })
    this.schedule()
    this.emit()
    return this.state()
  }
  async check(signal, automatic) {
    const { version } = await latestRelease(signal)
    signal.throwIfAborted()
    const remind =
      automatic && this.data.notified !== version && versionState(this.current, version) === '有新版'
    await this.save({ ...this.data, last: Date.now(), latest: version, notified: version })
    this.retry = 0
    if (remind && !this.center.closing && !signal.aborted) {
      const msg =
        this.center.locale === 'en'
          ? 'DSH Plugin Center v' + version + ' is available. Open the center to update.'
          : 'DSH 插件中心 v' + version + ' 已发布，打开插件中心即可更新。'
      try {
        await this.center.alma.ui?.showNotification?.(msg, { type: 'info' })
      } catch {
        /* banner remains */
      }
    }
  }
  // Invoked from the center queue. Do not wait on network requests inside that queue.
  run(m, automatic = false) {
    if (this.closed || this.center.closing || this.busy || this.pending || !installedVersion(this.current))
      return this.state()
    const installing = m.action === 'installCenter'
    if (
      installing &&
      (!this.state().available ||
        m.confirm !== true ||
        m.version !== this.data.latest ||
        typeof m.refresh !== 'boolean')
    )
      throw Error('插件中心状态已变化，请重新检查')
    clearTimeout(this.timer)
    this.controller = new AbortController()
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(installing ? 90000 : 20000)])
    this.busy = installing ? 'install' : 'check'
    this.error = undefined
    this.job = (installing ? this.install(m, signal) : this.check(signal, automatic))
      .catch((e) => {
        this.retry = Date.now() + 3600000
        this.error = installing ? (/^[\u4e00-\u9fff]/.test(e.message) ? e.message : installError) : checkError
      })
      .finally(() => {
        this.busy = undefined
        this.schedule()
        this.emit()
      })
    this.emit()
    return this.state()
  }
  async install(m, signal) {
    const release = await latestRelease(signal)
    if (release.version !== m.version) throw Error('插件中心状态已变化，请重新检查')
    const bytes = await releaseBytes(release, signal)
    signal.throwIfAborted()
    const api = m.refresh ? await host(this.center.alma).catch(() => null) : null
    this.backup = await replaceRelease(this.center, release.version, bytes, signal)
    this.pending = release.version
    // Refresh deactivates this very panel. Never wait on it from a panel RPC or dispose().
    if (api && !this.center.closing) {
      this.reloading = true
      this.reloadTimer = setTimeout(() => this.reload(api), 500)
      this.reloadTimer.unref()
    }
  }
  async reload(api) {
    if (this.closed || this.center.closing) return
    const dir = this.center.alma.extensionPath
    try {
      await api('plugins/refresh', {}, 'POST', 30000)
      const plugin = await api('plugins/alma-dsh-compat')
      // A timeout is ambiguous. Only undo a confirmed activation failure of our build.
      if (
        plugin.sourcePath !== dir ||
        plugin.version !== this.pending ||
        !(plugin.error || plugin.status === 'error')
      )
        return
      if ((await installation(dir)).version !== this.pending) return
      swap(dir, this.backup, join(dirname(this.backup), 'failed'))
      // A fast rollback resumes the parked center, including this same updater.
      // Clear the pending install before the restored panel asks for state.
      this.pending = undefined
      this.backup = undefined
      this.reloading = false
      this.error = '新版启动失败，已恢复旧版，可重新检查更新'
      this.schedule()
      await api('plugins/refresh', {}, 'POST', 30000)
      this.center.alma.logger.warn(this.error)
      await this.center.alma.ui?.showNotification?.(
        this.center.locale === 'en'
          ? 'The update failed to start. The previous version was restored.'
          : this.error,
        { type: 'warning' },
      )
    } catch {
      this.center.alma.logger.warn('请重启 Alma 并核对插件中心版本')
    } finally {
      this.reloading = false
      this.emit()
    }
  }
  close() {
    this.closed = true
    clearTimeout(this.timer)
    clearTimeout(this.reloadTimer)
    this.controller?.abort()
  }
}
