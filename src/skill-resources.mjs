import fs from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { hash, inside } from './archive.mjs'

// Every component below an owned root must be real, including during cleanup.
export async function regular(root, rel, directory = false) {
  const file = inside(root, rel)
  let current = root
  for (const part of relative(root, file).split('/')) {
    current = join(current, part)
    const info = await fs.lstat(current).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (!info || !(current === file && !directory ? info.isFile() : info.isDirectory())) return
  }
  return file
}

async function source(folder, canonical, item) {
  const base = item.resourceBase
  if (base && (base.kind !== 'directory' || base.host)) return
  const hint = base?.path || item.path
  const dir = hint ? resolve(folder, base ? hint : dirname(hint)) : inside(folder, 'skills/' + item.name)
  // import.meta.url uses the canonical package path (e.g. /private/var on macOS).
  // Resolve the trusted package root only, not a provider-supplied link.
  let rel = relative(folder, dir)
  if (rel.startsWith('..')) rel = relative(canonical, dir)
  if (!rel || rel.startsWith('..') || rel.split('/').includes('node_modules')) return
  return regular(folder, rel, true)
}

// Alma gives each skill a flat, namespaced directory. Translate only references
// which climb exactly to the sibling level, including imports in nested scripts.
function relocate(text, file, siblings, used) {
  const levels = file.split('/').length
  return text.replace(/(?<![\w./-])((?:\.\.\/)+)([\w.-]+)(?=\/|[\s`\x22\x27)]|$)/g, (match, up, name) => {
    if (up.length !== levels * 3 || !siblings.has(name)) return match
    const id = siblings.get(name)
    used.add(id)
    return up + id
  })
}

export async function resourcePlan(folder, items, prefix) {
  const canonical = await fs.realpath(folder)
  const groups = new Map()
  const nodes = []
  let bytes = 0,
    count = 0
  for (const { item, id } of items) {
    const src = await source(folder, canonical, item)
    if (!src) continue
    const parent = dirname(src)
    if (!groups.has(parent)) groups.set(parent, new Map())
    const siblings = groups.get(parent)
    siblings.set(basename(src), id)
    nodes.push({ id, src, siblings, item })
  }
  // Collect sibling directories on demand. No package-wide copy, and no
  // global "_shared" directory that could collide with another package.
  for (const [parent, siblings] of groups) {
    if (parent === folder) continue
    for (const entry of await fs.readdir(parent, { withFileTypes: true })) {
      const name = entry.name
      if (!entry.isDirectory() || siblings.has(name) || name.startsWith('.') || name === 'node_modules')
        continue
      const src = join(parent, name)
      if (await regular(src, 'SKILL.md')) continue
      const id = prefix + 'assets-' + hash(relative(folder, src)).slice(0, 12)
      siblings.set(name, id)
      nodes.push({ id, src, siblings })
    }
  }
  const pending = new Map(nodes.map((n) => [n.id, n]))
  if (pending.size !== nodes.length) throw Error('技能资源名称冲突')
  const used = new Set(items.map((x) => x.id))
  const assets = new Map()
  // Set iteration includes transitive dependencies added by relocate().
  for (const id of used) {
    if (!pending.has(id)) continue
    const { src, siblings, item } = pending.get(id)
    if (item) item.content = relocate(item.content, 'SKILL.md', siblings, used)
    const files = []
    async function visit(dir, sub = '') {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const name = entry.name
        if (name.startsWith('.') || /^(node_modules|skill\.md)$/i.test(name)) continue
        const path = inside(dir, name)
        const rel = join(sub, name)
        if (entry.isDirectory() && !(await regular(path, 'SKILL.md'))) await visit(path, rel)
        if (!entry.isFile()) continue
        bytes += (await fs.stat(path)).size
        if (++count > 4096 || bytes > 28 * 1024 * 1024) throw Error('技能资源超限')
        let data = await fs.readFile(path)
        if (data.includes('../') && !data.includes(0)) {
          const text = data.toString()
          if (Buffer.from(text).equals(data)) data = Buffer.from(relocate(text, rel, siblings, used))
        }
        files.push([rel, data])
      }
    }
    await visit(src)
    assets.set(id, files)
  }
  return assets
}

export async function removeMapped(root, id, digest, resources = []) {
  const dir = await regular(root, id, true)
  if (!dir) return
  const dirs = new Set([dir])
  if (digest) resources = [...resources, ['SKILL.md', digest]]
  for (const [rel, expected] of resources) {
    const path = await regular(dir, rel)
    if (path && hash(await fs.readFile(path)) === expected) await fs.unlink(path)
    for (let p = dirname(inside(dir, rel)); p !== dir; p = dirname(p)) dirs.add(p)
  }
  for (const path of [...dirs].sort().reverse()) {
    if (path === dir || (await regular(dir, relative(dir, path), true)))
      await fs.rmdir(path).catch((e) => {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e
      })
  }
}
