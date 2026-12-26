// Recover interrupted 0.7.6 catalog changes. New sends never stage tool lists.
import fs from 'node:fs'
import { join } from 'node:path'
import { validThread } from './session-workers.mjs'
import { host } from './host.mjs'

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const prefix = 'plugin--alma-dsh-compat--'
export function bindApiCatalog(c, open = host) {
  const dir = join(c.root, 'catalog-rollback')
  const guard = c.apiCalls.staged
  const warn = () => c.alma.logger.warn('普通 API 工具清单同步未完成，将重新核对原选择')
  const file = (id) => join(dir, id + '.json')
  async function rollback(api, id, item) {
    if (guard.get(id) !== item || item.invalid) return
    const path = 'threads/' + id
    const row = await api(path)
    if (row?.id !== id) throw Error()
    if (equal(row.tools, item.staged)) {
      const saved = await api(path, { tools: item.original }, 'PUT')
      if (!equal(saved.tools, item.original)) throw Error()
    }
    fs.rmSync(file(id), { force: true })
    guard.delete(id)
  }
  // A failed write or host shutdown must not turn a cached declaration into a grant.
  if (fs.existsSync(dir))
    for (const name of fs.readdirSync(dir)) {
      const id = name.slice(0, -5)
      if (!name.endsWith('.json') || !validThread(id)) continue
      try {
        const item = JSON.parse(fs.readFileSync(file(id), 'utf8'))
        if (
          !Array.isArray(item.original) ||
          !Array.isArray(item.staged) ||
          !equal(item.original, item.staged.slice(0, item.original.length)) ||
          !item.staged
            .slice(item.original.length)
            .every((name) => typeof name === 'string' && name.startsWith(prefix))
        )
          throw Error()
        guard.set(id, item)
      } catch {
        warn()
        guard.set(id, { invalid: true })
      }
    }
  const recover = () => {
    if (guard.size)
      void open(c.alma)
        .then(async (api) => {
          for (const [id, item] of guard) await rollback(api, id, item).catch(warn)
        })
        .catch(warn)
  }
  recover()
  const ready = c.alma.events.on('app.ready', recover)
  const deleted = c.alma.events.on('thread.deleted', ({ threadId: id }) => {
    if (validThread(id) && guard.delete(id)) fs.rmSync(file(id), { force: true })
  })
  return {
    dispose() {
      ready.dispose()
      deleted.dispose()
    },
  }
}
