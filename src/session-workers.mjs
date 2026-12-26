export const validThread = (id) => typeof id === 'string' && /^[\w-]{1,140}$/.test(id)

// Each mount owns a fresh identity. Never recycle workers across installations,
// grants, providers or threads. A worker holds all tools of one plugin.
export class SessionWorkers {
  constructor({ limit = 24, idleMs = 30 * 60_000 } = {}) {
    this.limit = limit
    this.idleMs = idleMs
    this.entries = new Set()
    this.stopping = new Map()
  }
  drop(entry) {
    if (!this.entries.delete(entry)) return this.stopping.get(entry)
    clearTimeout(entry.timer)
    const stopped = entry.worker.stop().finally(() => this.stopping.delete(entry))
    this.stopping.set(entry, stopped)
    return stopped
  }
  async release(matches) {
    await Promise.all([...this.entries, ...this.stopping.keys()].filter(matches).map((e) => this.drop(e)))
  }
  async run(owner, provider, id, open, invoke, snapshot) {
    const thread = validThread(id) ? id : null
    let entry =
      thread &&
      [...this.entries].find((e) => e.owner === owner && e.provider === provider && e.thread === thread)
    if (entry && entry.snapshot !== snapshot) {
      if (entry.busy) throw Error('当前插件正在切换内存模式，请稍后重试')
      void this.drop(entry)
      entry = undefined
    }
    if (!entry) {
      if (this.entries.size >= this.limit) {
        // The set is ordered by last completed call. Never recycle a busy worker.
        const oldest = [...this.entries].find((e) => !e.busy)
        if (!oldest) throw Error('插件并发实例已达上限，请稍后重试')
        void this.drop(oldest)
      }
      entry = { owner, provider, thread, snapshot, busy: 0 }
      entry.worker = open(() => {
        void this.drop(entry)
      })
      this.entries.add(entry)
    }
    entry.busy++
    clearTimeout(entry.timer)
    try {
      await entry.worker.ready
      if (!this.entries.has(entry)) throw Error('插件会话已结束')
      return await invoke(entry.worker)
    } catch (error) {
      if (entry.worker.failed) await this.drop(entry)
      throw error
    } finally {
      if (!--entry.busy && this.entries.delete(entry)) {
        this.entries.add(entry)
        if (thread) {
          entry.timer = setTimeout(() => {
            void this.drop(entry)
          }, this.idleMs)
          entry.timer.unref()
        } else await this.drop(entry)
      }
    }
  }
}
