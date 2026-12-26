// Alma 0.4.3085 calls dispose() without a reason. Only a verified host refresh
// may retain workers. Disable, uninstall, shutdown and unknown hosts cold-stop.
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { inside } from './archive.mjs'

export function refreshing(stack) {
  return (
    typeof stack === 'string' &&
    /\.deactivateAllPlugins \([^\n]*server\.mjs:[0-9:]+\)\s+at (?:async )?[\w$]+\.refresh \([^\n]*server\.mjs:[0-9:]+\)/.test(
      stack,
    )
  )
}

// Each import gets a new URL. Keep one short-lived handoff per installation
// in this JS process, never serialize third party state to disk.
const pending = Symbol.for('alma-dsh-compat.refresh.v1')
const key = (alma) => JSON.stringify([alma.globalStoragePath, alma.extensionPath])
async function digest(files) {
  const h = createHash('sha256')
  for (const file of files)
    h.update(
      createHash('sha256')
        .update(await fs.readFile(file))
        .digest(),
    )
  return h.digest('hex')
}
export const buildId = (alma) =>
  digest(
    ['manifest.json', 'main.mjs', 'worker.mjs', 'runtime.gz', 'checkpoint.mjs'].map((file) =>
      join(alma.extensionPath, file),
    ),
  )
export const packageId = (folder, entry) => digest([join(folder, 'package.json'), inside(folder, entry)])

async function matches(c, alma) {
  if (c.errors.size || !c.build || c.build !== (await buildId(alma))) return false
  const read = (file, fallback) =>
    fs.readFile(join(c.root, file), 'utf8').catch((e) => {
      if (e.code === 'ENOENT') return fallback
      throw e
    })
  const equal = async (file, value, fallback = 'null') =>
    JSON.stringify(JSON.parse(await read(file, fallback))) === JSON.stringify(value)
  if (
    !(await equal('installed.json', [...c.installed.values()], '[]')) ||
    !(await equal('selection.json', c.selection)) ||
    !(await equal('acp-links.json', [...c.links], '[]')) ||
    c.codexEnabled !== ((await read('codex.enabled', '0')) === '1')
  )
    return false
  for (const [name, live] of c.live) {
    const r = c.installed.get(name)
    if (!r?.enabled || r.slot !== live.slot || live.digest !== (await packageId(c.folder(r), r.entry)))
      return false
  }
  if (c.stopBridge) {
    const file = await read('mcp.socket', '')
    if (file !== c.stopBridge.path || !(await fs.stat(file)).isSocket()) return false
  }
  return true
}

export async function park(c, ttl = 5000) {
  c.closing = true
  c.notify = undefined
  const gate = Promise.withResolvers()
  try {
    c.refreshGate = gate.promise
    await c.enqueue(async () => {
      for (const live of c.live.values()) live.detach()
      c.apiCalls.unbind()
      for (const token of c.drafts.keys()) await c.cancel(token)
    })
    const entries = (globalThis[pending] ??= new Map())
    const id = key(c.alma)
    const ticket = { c, gate }
    if (entries.has(id)) throw Error('重复的插件刷新')
    entries.set(id, ticket)
    ticket.timer = setTimeout(() => {
      if (entries.get(id) !== ticket) return
      entries.delete(id)
      gate.resolve(false)
      c.close().catch((e) => c.alma.logger.warn(String(e)))
    }, ttl)
    ticket.timer.unref()
  } catch (error) {
    gate.resolve(false)
    throw error
  }
}

export async function resume(alma) {
  const entries = globalThis[pending]
  const id = key(alma)
  const ticket = entries?.get(id)
  if (!ticket) return
  const { c, gate } = ticket
  let ok = false
  try {
    ok = await matches(c, alma)
  } catch {
    /* missing or changed installation */
  }
  if (entries.get(id) !== ticket) return
  entries.delete(id)
  clearTimeout(ticket.timer)
  if (!ok) {
    gate.resolve(false)
    await c.close()
    return
  }
  try {
    c.alma = alma
    c.apiCalls.events = alma.events
    if (c.apiCalls.tools.size) c.apiCalls.bind(alma.events)
    for (const live of c.live.values()) live.attach(alma)
    c.closing = false
    delete c.refreshGate
    gate.resolve(true)
    return c
  } catch (e) {
    gate.resolve(false)
    await c.close()
    throw e
  }
}
