// Reap only directories created and marked by this installation. No traversal
// of package symlinks, arbitrary user profiles or unrelated temp directories.
import fs from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
const marker = '.alma-dsh-owner-v1'
const scope = (root) => createHash('sha256').update(fs.realpathSync(root)).digest('hex')
const identity = (stat) => [stat.dev, stat.ino, stat.birthtimeMs].join(':')
export function ownTemp(dir, root) {
  if (!root) return
  const path = join(dir, marker)
  const item = { root: scope(root), dir: identity(fs.lstatSync(dir)), pid: process.pid }
  fs.writeFileSync(path, JSON.stringify(item), { flag: 'wx', mode: 0o600 })
  return (child) => {
    if (!child) return
    const tmp = path + '.new'
    fs.writeFileSync(tmp, JSON.stringify({ ...item, child }), { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, path)
  }
}
function gone(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (e) {
    return e.code === 'ESRCH'
  }
}
export async function reapTemps(root, tmp = '/tmp') {
  const hash = scope(root)
  const profiles = join(root, 'agent', 'profiles')
  let count = 0
  for (const [parent, pattern] of [
    [profiles, /^alma-[a-zA-Z0-9]{6}$/],
    [tmp, /^alma-dsh-(?:list-)?[a-zA-Z0-9]{6}$/],
  ]) {
    const entries = await fs.promises.readdir(parent, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || !pattern.test(entry.name)) continue
      const dir = join(parent, entry.name),
        file = join(dir, marker)
      try {
        const stat = await fs.promises.lstat(dir)
        if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077) continue
        const info = await fs.promises.lstat(file)
        if (!info.isFile() || info.uid !== stat.uid || info.size > 1024 || info.mode & 0o077) continue
        const owner = JSON.parse(await fs.promises.readFile(file, 'utf8'))
        if (
          owner.root !== hash ||
          owner.dir !== identity(stat) ||
          !gone(owner.pid) ||
          (owner.child !== undefined && !gone(owner.child))
        )
          continue
        if (identity(fs.lstatSync(dir)) !== owner.dir) continue
        await fs.promises.rm(dir, { recursive: true, force: true })
        count++
      } catch {
        /* Missing, active or unrecognizable directories are left alone. */
      }
    }
  }
  return count
}
