import { resourcePlan, removeMapped, regular } from './skill-resources.mjs'
import { summary } from './zh.mjs'
import { host } from './host.mjs'
import { validThread } from './session-workers.mjs'
import { Worker } from 'node:worker_threads'
import { randomUUID } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import { hash, inside } from './archive.mjs'

export const key = (name) => hash(name).slice(0, 12)
export async function atomic(file, data) {
  const tmp = file + '.' + randomUUID()
  await fs.mkdir(dirname(file), { recursive: true })
  await fs.writeFile(tmp, data, { mode: 0o600 })
  await fs.rename(tmp, file)
}
export async function prepare(base, storage) {
  const packed = await fs.readFile(join(base, 'runtime.gz'))
  const dir = join(storage, 'node_modules')
  const digest = hash(packed)
  if ((await fs.readFile(join(dir, '.version'), 'utf8').catch(() => null)) === digest) return
  const tmp = join(storage, '.runtime-' + randomUUID())
  for (const [name, body] of Object.entries(JSON.parse(gunzipSync(packed)))) {
    const file = inside(tmp, name)
    await fs.mkdir(dirname(file), { recursive: true })
    await fs.writeFile(file, body)
  }
  await fs.writeFile(join(tmp, '.version'), digest)
  await fs.rm(dir, { recursive: true, force: true })
  await fs.rename(tmp, dir)
}
export const skillRoot = () => join(homedir(), '.config', 'alma', 'skills')
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .slice(0, 45)
export async function clearSkills(storage, name) {
  const index = join(storage, 'mapped', key(name) + '.json')
  const entries = await fs.readFile(index, 'utf8').then(JSON.parse, (e) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  for (const [id, digest, resources] of entries) {
    if (/^dsh-[a-z0-9-]+$/.test(id) && id.startsWith('dsh-' + key(name).slice(0, 8) + '-'))
      await removeMapped(skillRoot(), id, digest, resources)
  }
  await fs.rm(index, { force: true })
}
function annotated(item, prefs) {
  const zh = prefs.notes?.[item.id] || item.zh
  return prefs.chinese !== false && zh && !item.description.startsWith(zh)
    ? zh + ' · ' + item.description
    : item.description
}
// Only update the description of a managed file whose entire digest still matches.
export async function localize(storage, live, prefs, persist = prefs) {
  const writes = []
  for (const [name, instance] of live) {
    if (!instance.guide?.skills.length) continue
    const index = join(storage, 'mapped', key(name) + '.json')
    const old = await fs.readFile(index, 'utf8'),
      entries = JSON.parse(old)
    for (const item of instance.guide.skills) {
      const entry = entries.find((e) => e[0] === item.id)
      const file = await regular(skillRoot(), item.id + '/SKILL.md')
      if (!file) throw Error('技能文件已变化，请重新检测')
      const text = await fs.readFile(file, 'utf8')
      if (!entry || hash(text) !== entry[1]) throw Error('技能已被外部修改，未覆盖 ' + item.id)
      const next = text.replace(
        /^(---\nname: [^\n]+\ndescription: )[^\n]+/,
        (_, head) => head + JSON.stringify(annotated(item, prefs)),
      )
      if (next !== text) writes.push([file, text, next])
      entry[1] = hash(next)
    }
    writes.push([index, old, JSON.stringify(entries)])
  }
  const done = []
  try {
    for (const [file, old, next] of writes) {
      if ((await fs.readFile(file, 'utf8')) !== old) throw Error('技能文件已变化，请重新检测')
      await atomic(file, next)
      done.push([file, old])
    }
    if (persist) await atomic(join(storage, 'language.json'), JSON.stringify(persist))
  } catch (e) {
    for (const [file, old] of done.reverse()) await atomic(file, old)
    throw e
  }
}
async function publish(storage, name, skills, guide, prefs, folder) {
  if (!skills.length) return []
  if (skills.length > 128) throw Error('技能数量超限')
  const prefix = 'dsh-' + key(name).slice(0, 8) + '-'
  const items = skills.map((item) => {
    if (!item.content || typeof item.content !== 'string' || item.content.length > 512000)
      throw Error('技能内容为空或超限')
    return { item, id: prefix + slug(item.name) }
  })
  const assets = await resourcePlan(folder, items, prefix)
  const entries = []
  const root = skillRoot()
  await fs.mkdir(root, { recursive: true })
  async function write(id, body) {
    const files = assets.get(id) ?? []
    const dir = join(root, id)
    await fs.mkdir(dir)
    const entry = [id, body ? hash(body) : null, files.map(([rel, data]) => [rel, hash(data)])]
    entries.push(entry)
    try {
      await atomic(join(storage, 'mapped', key(name) + '.json'), JSON.stringify(entries))
      for (const [rel, data] of files) {
        const path = inside(dir, rel)
        await fs.mkdir(dirname(path), { recursive: true })
        await fs.writeFile(path, data, { flag: 'wx' })
      }
      if (body) await fs.writeFile(join(dir, 'SKILL.md'), body, { flag: 'wx' })
    } catch (e) {
      await removeMapped(root, ...entry)
      throw e
    }
  }
  const ids = new Set(items.map((x) => x.id))
  for (const id of assets.keys()) if (!ids.has(id)) await write(id)
  for (const { item, id } of items) {
    const description = [item.description || item.name, item.whenToUse].filter(Boolean).join(' · ')
    const info = { id, description, manual: item.manual, zh: summary(item, guide.plugin) }
    guide.skills.push(info)
    const manual = item.manual ? 'disable-model-invocation: true\n' : ''
    const body =
      '---\nname: ' +
      id +
      '\ndescription: ' +
      JSON.stringify(annotated(info, prefs)) +
      '\n' +
      manual +
      '---\n\n' +
      item.content
    await write(id, body)
  }
  return [...ids]
}
async function probeFile(path) {
  // access() alone may succeed before macOS asks for consent on open().
  const info = await fs.stat(path)
  if (!info.isFile()) return
  const handle = await fs.open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  await handle.close()
}
export async function withFileCheck(args, signal, run, check = probeFile, delay = 12000) {
  const file = args?.file ?? args?.filePath ?? args?.file_path
  if (
    process.platform === 'darwin' &&
    typeof file === 'string' &&
    ['Desktop', 'Documents', 'Downloads'].some((d) => file.startsWith(join(homedir(), d) + '/'))
  ) {
    const hint =
      '请在 macOS 授权提示或系统设置 → 隐私与安全性 → 文件与文件夹中确认 Alma 权限，再手动重试。不要改用命令行。'
    let timer
    try {
      await Promise.race([
        check(file),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('等待文件访问超时。' + hint)), delay)
        }),
      ])
    } catch (e) {
      if (['EPERM', 'EACCES'].includes(e.code)) throw Error('文件访问被拒绝。' + hint)
      if (e.code !== 'ENOENT') throw e
    } finally {
      clearTimeout(timer)
    }
  }
  signal?.throwIfAborted()
  return run()
}
function openWorker(alma, storage, r, folder, onFault, snapshot) {
  const worker = new Worker(join(alma.extensionPath, 'worker.mjs'), {
    workerData: {
      snapshot,
      file: inside(folder, r.entry),
      name: r.name,
      mode: r.mode,
      config: r.config,
      usesDirectory: r.usesDirectory,
      privateDir: join(storage, 'work', key(r.name)),
      output: join(storage, 'images', key(r.name)),
    },
    env: Object.fromEntries(
      ['HOME', 'PATH', 'TMPDIR', 'LANG', 'TZ', ...(r.env || [])]
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    ),
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 160 },
  })
  const pending = new Map()
  let closed = false,
    firstError,
    signalClose,
    ready,
    fail
  const started = new Promise((ok, no) => {
    ready = ok
    fail = no
  })
  const stopped = new Promise((ok) => {
    signalClose = ok
  })
  function fault(e) {
    if (firstError || closed) return
    firstError = e
    fail(e)
    for (const p of [...pending.values()]) p(e)
    onFault(e)
  }
  worker.on('error', fault)
  worker.on('exit', () => {
    signalClose()
    if (!closed) fault(new Error('插件进程已退出'))
  })
  worker.on('message', (m) => {
    if (m.kind === 'ready') ready(m)
    if (m.kind === 'failure') fault(Error(m.error))
    if (m.kind === 'closed') signalClose()
    if (m.kind === 'result') pending.get(m.id)?.(m.error ? Error(m.error) : null, m.result)
  })
  function call(name, args, signal, workspace) {
    if (closed || firstError) return Promise.reject(firstError || Error('插件已停用'))
    return withFileCheck(
      args,
      signal,
      () =>
        new Promise((ok, no) => {
          if (closed || firstError) return no(firstError || Error('插件已停用'))
          const id = randomUUID()
          const finish = (e, v) => {
            pending.delete(id)
            clearTimeout(timer)
            signal?.removeEventListener('abort', cancel)
            e ? no(e) : ok(v)
          }
          const cancel = () => {
            worker.postMessage({ kind: 'abort', id })
            finish(
              Error(
                signal?.aborted ? '已取消' : '插件执行超时，请检查文件权限、网络或缩小输入。请勿自动重试。',
              ),
            )
          }
          const timer = setTimeout(cancel, 90000)
          if (signal?.aborted) return cancel()
          signal?.addEventListener('abort', cancel, { once: true })
          pending.set(id, finish)
          try {
            worker.postMessage({ kind: 'call', name, id, args, workspace })
          } catch (e) {
            finish(e)
          }
        }),
    )
  }
  async function stop() {
    if (closed) return
    closed = true
    fail(Error('插件已停用'))
    for (const p of [...pending.values()]) p(Error('插件已停用'))
    worker.postMessage({ kind: 'dispose' })
    await Promise.race([stopped, new Promise((ok) => setTimeout(ok, 600))])
    await worker.terminate()
  }
  const timeout = setTimeout(() => fault(Error('加载插件超时')), 15000)
  return {
    ready: started.finally(() => clearTimeout(timeout)),
    call,
    stop,
    get failed() {
      return firstError
    },
  }
}
export async function mount(alma, storage, r, folder, claimed, onFault, pool, apiCalls, prefs = {}) {
  const owner = Symbol(r.name)
  let needsDirectory = false
  const privateDir = join(storage, 'work', key(r.name))
  await fs.mkdir(privateDir, { recursive: true, mode: 0o700 })
  async function workdir(thread) {
    if (!needsDirectory || !validThread(thread)) return privateDir
    try {
      const api = await host(alma)
      const t = await api('threads/' + encodeURIComponent(thread))
      if (t.id !== thread || !t.workspaceId || t.metadata?.isolated) return privateDir
      const ws = (await api('workspaces')).find((x) => x.id === t.workspaceId)
      if (
        ws &&
        !ws.remoteHostId &&
        !ws.archivedAt &&
        ws.path?.startsWith('/') &&
        ws.path !== '/' &&
        ws.path !== homedir() &&
        (await fs.stat(ws.path)).isDirectory()
      )
        return ws.path
    } catch {}
    return privateDir
  }
  const handles = [],
    definitions = [],
    names = []
  let closed = false,
    active = false
  const runtime = { extensionPath: alma.extensionPath }
  const sdk = [],
    registrations = []
  const open = (fault, snapshot) => openWorker(runtime, storage, r, folder, fault, snapshot)
  let attached = false
  function detach() {
    attached = false
    for (const h of registrations.splice(0)) h.dispose()
  }
  function attach(host) {
    for (const [id, definition] of sdk) registrations.push(host.tools.register(id, definition))
    attached = true
  }
  // Discover once. Only this mount publishes skills and owns Alma registrations.
  const initial = open((e) => {
    if (active) onFault(e)
  })
  async function stop() {
    if (closed) return
    closed = true
    active = false
    detach()
    for (const h of handles) h.dispose()
    for (const id of names) claimed.delete(id)
    await Promise.all([initial.stop(), pool.release((e) => e.owner === owner)])
    await clearSkills(storage, r.name)
  }
  async function execute(name, args, context, provider, thread) {
    if (closed || !attached) throw Error('插件已停用')
    const signal = context?.abortSignal
    signal?.throwIfAborted()
    const workspace = needsDirectory ? await workdir(thread) : privateDir
    const invoke = (worker) => worker.call(name, args, signal, workspace)
    if (r.globalMemory === true) return invoke(initial)
    const snapshot = context?.persistent === true ? pool.memory?.scope(r.slot, provider, thread) : undefined
    return pool.run(owner, provider, thread, (fault) => open(fault, snapshot), invoke, snapshot)
  }
  try {
    const data = await initial.ready
    if (r.globalMemory !== true) await initial.stop()
    needsDirectory = !!data.needsDirectory
    const guide = {
      plugin: { name: r.name, description: r.description },
      skills: [],
      tools: [],
      warnings: data.warnings || [],
    }
    const skills = await publish(storage, r.name, data.skills, guide, prefs, folder)
    delete guide.plugin
    for (const t of data.tools) {
      const id = /^[a-zA-Z0-9_-]{1,38}$/.test(t.name) ? t.name : 'dsh_' + hash(t.name).slice(0, 20)
      if (claimed.has(id)) throw Error('与其他插件工具重名：' + id)
      guide.tools.push({
        id,
        zh: summary(t, r),
        description: t.description.slice(0, 700),
        required: Array.isArray(t.parameters?.required)
          ? t.parameters.required.filter((x) => typeof x === 'string').slice(0, 15)
          : [],
      })
      const definition = {
        description: t.description,
        parameters: t.parameters,
        execute: async (args, context) => {
          const privacy = {}
          const thread = await apiCalls.resolve(id, args, context?.threadId, privacy)
          return execute(
            t.name,
            args,
            {
              abortSignal: context?.abortSignal,
              persistent: privacy.persistent,
            },
            null,
            thread,
          )
        },
      }
      definitions.push({
        name: id,
        description: t.description,
        inputSchema: t.parameters,
        execute: (args, context) => execute(t.name, args, context, context.provider, context.threadId),
      })
      sdk.push([id, definition])
      names.push(id)
      claimed.add(id)
      const watch = apiCalls.watch(id)
      if (watch) handles.push(watch)
    }
    attach(alma)
    if (initial.failed) throw initial.failed
    active = true
    const revoke = (provider) => pool.release((e) => e.owner === owner && e.provider === provider)
    return { stop, attach, detach, skills, guide, tools: names, definitions, slot: r.slot, revoke }
  } catch (e) {
    await stop()
    throw e
  }
}
