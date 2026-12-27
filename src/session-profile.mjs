// Each dedicated DSH relay owns a private profile with fixed bundles and optional live bindings.
// The same DSH_HOME retains its credentials and session store.
import { ownTemp } from './temp-owner.mjs'
import { createHash } from 'node:crypto'
import { createConnection } from 'node:net'
import fs from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export async function requestBridge(pointer, payload) {
  const path = await fs.readFile(pointer, 'utf8')
  const dir = await fs.lstat(dirname(path))
  if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077)
    throw Error('无效的插件连接目录')
  const sock = createConnection(path)
  try {
    sock.setTimeout(6500, () => sock.destroy(Error('timeout')))
    sock.write(JSON.stringify(payload) + '\n')
    let data = ''
    sock.setEncoding('utf8')
    for await (const chunk of sock) data += chunk
    return JSON.parse(data)
  } finally {
    sock.destroy()
  }
}
async function request(pointer, threadId, method) {
  const result = await requestBridge(pointer, { method, threadId })
  if (!Array.isArray(result.bundles)) throw Error('DSH 插件中心未就绪，请重新连接')
  return method === 'codexSelection' || Array.isArray(result.slots) ? result : result.bundles
}
// Adapt only the verified upstream build, inside the disposable profile.
// Different builds and other plugins keep their original symlink.
async function stageTiming(bundle, dest) {
  if (bundle.name !== 'dsh-answer-timing' || bundle.version !== '1.0.1') return false
  const files = [
    'index.js',
    'lib/fold.mjs',
    'lib/format.mjs',
    'lib/store.mjs',
    'package.json',
    'cordis.patch.yml',
    'LICENSE',
  ]
  const data = await Promise.all(files.map((file) => fs.readFile(join(bundle.path, file)))).catch(() => null)
  if (
    !data ||
    data.map((bytes) => bytes.length).join(',') !== '5334,7774,5471,2906,1345,64,1070' ||
    createHash('sha256').update(Buffer.concat(data)).digest('hex') !==
      'c2e63499921704d2bfe0bcdfd93a81d1f3622724df030a5bb78700ffe17569af'
  )
    return false
  const entry = data[0]
    .toString()
    .replace('folds.set(id, fold);', 'restoreTiming(fold, id, store.records); folds.set(id, fold);')
    .replaceAll('fold.apply(event);', 'if (!fold.turns.get(event?.data?.turn)?.restored) fold.apply(event);')
    .replace('formatTurnDetail(fold.summary(turnNo))', 'detailFor(turnNo)')
    .replace('formatTurnDetail(summary)', 'detailFor(turnNo)')
    .replace(
      'if (scope === "session")',
      `const detailFor = n => fold.turns.get(n)?.restored
      ? formatTurnLine(fold.summary(n)) + "（历史汇总，未保存步骤明细）"
      : formatTurnDetail(fold.summary(n));
    if (scope === "session")`,
    )
  data[0] = 'import { restoreTiming } from "./timing-state.mjs";\n' + entry
  await fs.mkdir(join(dest, 'lib'), { recursive: true })
  await fs.copyFile(new URL('./timing-state.mjs', import.meta.url), join(dest, 'timing-state.mjs'))
  for (const [i, file] of files.entries()) await fs.writeFile(join(dest, file), data[i], { mode: 0o600 })
  return true
}

export async function prepareProfile(home, bundles, resumed = false, live = false) {
  const profiles = join(home, 'profiles')
  const dir = await fs.mkdtemp(join(profiles, 'alma-'))
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  try {
    const track = ownTemp(dir, dirname(home))
    const source = join(profiles, 'acp')
    const list = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-acp-app']
    const dependencies = Object.create(null)
    for (const b of bundles) {
      if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(b.name)) throw Error('无效插件名')
      const link = join(dir, 'node_modules', b.name)
      await fs.mkdir(dirname(link), { recursive: true })
      if (!(await stageTiming(b, link))) await fs.symlink(b.path, link, 'dir')
      dependencies[b.name] = b.version
      list.push(b.name)
    }
    if (live || resumed || bundles.length) {
      const name = 'alma-dsh-selection-notice'
      const folder = join(dir, 'node_modules', name)
      await fs.mkdir(dirname(folder), { recursive: true })
      await fs.mkdir(folder)
      await fs.copyFile(
        new URL('./selection-notice.mjs', import.meta.url),
        join(folder, live ? 'selection-notice.mjs' : 'index.mjs'),
      )
      if (live) await fs.copyFile(new URL('./live-bundles.mjs', import.meta.url), join(folder, 'index.mjs'))
      await fs.writeFile(
        join(folder, 'package.json'),
        JSON.stringify({
          name,
          version: '1.0.0',
          main: 'index.mjs',
          type: 'module',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        }),
      )
      await fs.writeFile(join(folder, 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: name, name }] }]))
      list.push(name)
    }
    await fs.writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-acp',
        private: true,
        dependencies,
        dsh: { profile: { bundles: list } },
      }),
      { mode: 0o600 },
    )
    await fs.writeFile(join(dir, 'cordis.yml'), '[]\n', { mode: 0o600 })
    await fs.symlink(join(source, 'cordis.patch.yml'), join(dir, 'cordis.patch.yml'))
    // On process recovery only, keep any existing on-disk recovery adapter.
    // Live switches in a new session use the unmodified plugin entry.
    const recovered = new Map()
    async function specs(selected, restore) {
      const result = []
      for (const b of selected) {
        if (!b.live) continue
        if (restore && !recovered.has(b.slot)) {
          const dest = join(dir, 'restore', String(recovered.size))
          const entry = (await stageTiming(b, dest)) ? join(dest, 'index.js') : b.live.entry
          recovered.set(b.slot, entry)
        }
        result.push({
          ...(b.live.snapshot
            ? { snapshot: b.live.snapshot, helper: new URL('./checkpoint.mjs', import.meta.url).href }
            : {}),
          slot: b.slot,
          entry: recovered.get(b.slot) ?? b.live.entry,
          config: b.live.config,
        })
      }
      return result
    }
    return { name: basename(dir), cleanup, live, specs, track }
  } catch (e) {
    cleanup()
    throw e
  }
}
export async function sessionPolicy(pointer, threadId, codex) {
  const state = join(dirname(pointer), 'selection.json')
  try {
    await fs.lstat(state)
  } catch (e) {
    if (e.code === 'ENOENT' && !codex) return null
    throw e
  }
  if (!threadId) throw Error('缺少会话标识')
  return async () => {
    await fs.access(state)
    return request(pointer, threadId, codex ? 'codexSelection' : 'profile')
  }
}
