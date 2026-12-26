// Only the center can provision a scope. A worker can update an existing
// scope but cannot recreate it after revocation or a thread deletion.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { join } from 'node:path'
import { validThread } from './session-workers.mjs'

const id = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const remove = (path) => fs.rmSync(path, { recursive: true, force: true })
const mkdir = (dir) => fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
const dirs = (dir) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    : []
export const lifetime = 30 * 86400000

export class MemoryStore {
  constructor(root) {
    this.root = join(root, 'memory-v1')
    this.flag = join(root, 'resume-memory')
  }
  start() {
    if (!fs.existsSync(this.flag)) return
    const generation = fs.readFileSync(this.flag, 'utf8')
    if (!/^[a-f0-9-]{36}$/.test(generation)) return
    this.base = join(this.root, generation)
    this.visit((folder) => {
      const file = join(folder, 'state')
      if (Date.now() - fs.statSync(fs.existsSync(file) ? file : folder).mtimeMs > lifetime) remove(folder)
    })
  }
  set(enabled) {
    if (!enabled) {
      fs.rmSync(this.flag, { force: true })
      this.base = undefined
      remove(this.root)
    } else if (!this.base) {
      const gen = randomUUID()
      fs.writeFileSync(this.flag, gen, { mode: 0o600 })
      this.base = join(this.root, gen)
    }
  }
  scope(slot, provider, thread) {
    if (!this.base || !validThread(thread) || !slot) return
    const folder = join(this.base, id(slot), id(provider), id(thread))
    try {
      mkdir(folder)
      const key = join(folder, 'key')
      if (!fs.existsSync(key)) fs.writeFileSync(key, randomBytes(32), { flag: 'wx', mode: 0o600 })
      return folder
    } catch {
      return undefined
    }
  }
  visit(fn) {
    if (!this.base) return
    for (const slot of dirs(this.base)) {
      const parent = join(this.base, slot)
      for (const provider of dirs(parent)) {
        const root = join(parent, provider)
        for (const thread of dirs(root)) fn(join(root, thread), provider, thread)
      }
    }
  }
  forgetThread(thread) {
    if (validThread(thread))
      this.visit((path, _, name) => {
        if (name === id(thread)) remove(path)
      })
  }
  forgetProvider(provider) {
    if (this.base) for (const slot of dirs(this.base)) remove(join(this.base, slot, id(provider)))
  }
  forget(slot, provider) {
    if (this.base) remove(join(this.base, id(slot), ...(provider === undefined ? [] : [id(provider)])))
  }
}
