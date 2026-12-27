import { parentPort as port, workerData as options } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs/promises'
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

const tools = new Map(),
  skills = new Map(),
  providers = [],
  prompts = [],
  cleanup = new Set(),
  running = new Map()
const logger = Object.assign(
  () => logger,
  Object.fromEntries(['info', 'debug', 'warn', 'error', 'success'].map((k) => [k, () => {}])),
)
function add(map, item) {
  if (!item?.name || map.has(item.name)) throw Error('缺少名称或名称重复：' + item?.name)
  map.set(item.name, item)
  return () => map.delete(item.name)
}
function keep(fn) {
  if (typeof fn === 'function') cleanup.add(fn)
  return fn
}
const directory = new AsyncLocalStorage()
const lifetime = new AbortController()
const pending = []
const warnings = new Set()
let needsDirectory = false
const currentDirectory = () => directory.getStore() || options.privateDir
const workingDirectory = {
  get: currentDirectory,
  async ensure(_agent, signal) {
    signal?.throwIfAborted()
    const cwd = currentDirectory()
    const info = await fs.stat(cwd)
    signal?.throwIfAborted()
    if (!info.isDirectory()) throw Error('工作目录不可用')
    return cwd
  },
}

// A conversion can keep independent registrations from a mixed UI/backend
// bundle. Never bind a port, invoke a route handler or claim to serve a URL.
const panelRoutes = {
  register(route) {
    if (
      !['exact', 'prefix'].includes(route?.kind) ||
      typeof route.path !== 'string' ||
      !route.path.startsWith('/') ||
      (typeof route.handler !== 'function' && typeof route.resource !== 'function')
    )
      throw Error('不支持的 DSH 网页路由')
    warnings.add('已跳过 DSH 网页路由，依赖原面板或本地网页服务的功能不可用')
    return () => {}
  },
}
function inject(keys, fn) {
  const required = Array.isArray(keys) ? keys : keys?.required || []
  if (!Array.isArray(required) || typeof fn !== 'function') throw Error('不支持的服务注入格式')
  const missing = required.filter((k) => typeof k !== 'string' || !Object.hasOwn(ctx, k))
  if (missing.length) {
    warnings.add('未加载依赖以下服务的功能：' + missing.join('、'))
    return () => {}
  }
  let disposed = false,
    release
  const dispose = () => {
    if (!disposed) {
      disposed = true
      release?.()
    }
  }
  const accept = (value) => {
    if (typeof value === 'function') {
      if (disposed) value()
      else release = value
    }
  }
  if (required.includes('workingDirectory')) needsDirectory = true
  const result = fn(ctx)
  if (typeof result?.then === 'function') pending.push(Promise.resolve(result).then(accept))
  else accept(result)
  return keep(dispose)
}
const ctx = {
  inject,
  signal: lifetime.signal,
  get workingDirectory() {
    needsDirectory = true
    return workingDirectory
  },
  logger,
  get: (k) => ctx[k],
  effect: (fn) => keep(fn()),
  on: (type, fn) => {
    if (type !== 'dispose') throw Error('需 DSH Agent 处理事件 ' + type)
    return keep(fn)
  },
  tools: { register: (tool) => add(tools, tool) },
  skills: {
    register: (s) => add(skills, s),
    registerProvider: (create) => {
      const p = create({ changed() {}, notify() {} })
      providers.push(p)
      return () => {
        const i = providers.indexOf(p)
        if (i >= 0) providers.splice(i, 1)
      }
    },
  },
  commands: {
    register: (c) =>
      add(tools, {
        name: 'cmd_' + c.name,
        description: c.description || c.name,
        parameters: { type: 'object', properties: { input: { type: 'string' } } },
        execute: ({ input = '' }, context) =>
          c.handler({ ...context, rawInput: input, commandId: randomUUID(), attachments: [] }),
      }),
  },
  systemPrompt: {
    section: (s) => {
      prompts.push(s)
      return () => {}
    },
    getSectionOrder: () => 100,
  },
  credentials: {
    resolve: async (key) => (process.env[key] ? { value: process.env[key], source: 'env' } : undefined),
  },
  attachments: {
    saveImage: async ({ data, mediaType }) => {
      const ext = new Map([
        ['image/png', 'png'],
        ['image/jpeg', 'jpg'],
        ['image/webp', 'webp'],
        ['image/gif', 'gif'],
      ]).get(mediaType)
      if (!ext || !ArrayBuffer.isView(data) || data.byteLength > 20 * 1024 * 1024)
        throw Error('不支持的图片格式或大小')
      await fs.mkdir(options.output, { recursive: true })
      const name = randomUUID() + '.' + ext,
        file = path.join(options.output, name)
      await fs.writeFile(file, data, { flag: 'wx', mode: 0o600 })
      return { name, mediaType, bytes: data.byteLength, attachmentId: name, path: file }
    },
  },
}
let memory
async function boot() {
  if (options.snapshot) {
    const { checkpoint } = await import('./checkpoint.mjs')
    memory = checkpoint(options.file, options.snapshot)
  }
  const imported = await import(pathToFileURL(options.file))
  const mod = imported.apply && Object.hasOwn(imported, 'apply') ? imported : imported.default
  if (!mod || typeof mod.apply !== 'function' || typeof mod === 'function')
    throw Error('找不到 DSH apply 入口')
  const required = Array.isArray(mod.inject) ? mod.inject : mod.inject?.required || []
  // Do not activate optional web-only injections. They may start UI stores
  // or background jobs unrelated to the tools we expose.
  if (options.mode === 'convert' && required.includes('webServer')) ctx.webServer = panelRoutes
  if (required.includes('workingDirectory')) needsDirectory = true
  for (const key of required)
    if (typeof key === 'string' && !Object.hasOwn(ctx, key))
      throw Error('缺少宿主服务 ' + key + '，请尝试 DSH Agent')
  const config = typeof mod.Config === 'function' ? mod.Config(options.config) : options.config
  keep(await mod.apply(ctx, config))
  while (pending.length) await Promise.all(pending.splice(0))
  memory?.finish()
  const lookup = { signal: lifetime.signal }
  for (const p of providers) {
    const list = await p.list(lookup)
    const candidates = Array.isArray(list) ? list : (list?.candidates ?? list)
    if (list?.complete === false) warnings.add('技能提供器只返回了部分技能')
    if (!candidates?.[Symbol.iterator] && !candidates?.[Symbol.asyncIterator])
      throw Error('技能目录格式不受支持')
    for await (const key of candidates) {
      const item = await p.get(key, lookup)
      if (item) add(skills, { ...key, ...item })
    }
  }
  for (const [i, s] of prompts.entries()) {
    if (typeof s.text !== 'string') {
      warnings.add('动态提示词未激活，请使用专用 DSH Agent')
      continue
    }
    add(skills, {
      name: 'prompt-' + (i + 1),
      description: '按需使用 ' + options.name + ' 的提示词',
      content: s.text,
    })
  }
  if (!tools.size && !skills.size) throw Error([...warnings].join('；') || '没有注册可用工具或技能')
  const published = [...tools.values()].map((t) => {
    if (typeof t.execute !== 'function') throw Error('工具缺少执行函数')
    return {
      name: t.name,
      description: String(t.description || t.name),
      parameters: t.parameters || { type: 'object', properties: {} },
    }
  })
  port.postMessage({
    kind: 'ready',
    warnings: [...warnings],
    needsDirectory: needsDirectory || options.usesDirectory,
    tools: published,
    skills: [...skills.values()]
      .filter((s) => s.invocation?.modelInvocable !== false || s.invocation?.userInvocable !== false)
      .map((s) => ({
        name: s.name,
        content: s.content,
        description: s.description,
        whenToUse: s.whenToUse,
        path:
          s.path ??
          (typeof s.locator === 'string' && path.basename(s.locator) === 'SKILL.md' ? s.locator : undefined),
        resourceBase: s.resourceBase,
        manual: s.invocation?.modelInvocable === false,
      })),
  })
}
function convert(blocks) {
  if (!Array.isArray(blocks)) return blocks
  for (const b of blocks) {
    if (b.type !== 'text' || typeof b.text !== 'string' || !b.text.startsWith('{')) continue
    let parsed
    try {
      parsed = JSON.parse(b.text)
    } catch {
      continue
    }
    if (
      parsed?.rev &&
      Array.isArray(parsed.actions) &&
      parsed.actions.every((a) => typeof a?.label === 'string')
    ) {
      return (
        parsed.actions
          .map(
            (a, i) =>
              i +
              1 +
              '. ' +
              a.label +
              (a.recommended ? '（推荐）' : '') +
              (a.opensNewSession ? '（新会话）' : '') +
              (a.prompt && a.prompt !== a.label ? ' — ' + a.prompt : ''),
          )
          .join('\n') || '暂无建议'
      )
    }
  }
  return blocks
}
port.on('message', async ({ id, kind, name, args, workspace }) => {
  if (kind === 'abort') return running.get(id)?.abort()
  if (kind === 'dispose') {
    lifetime.abort()
    for (const task of running.values()) task.abort()
    for (const fn of [...cleanup].reverse())
      try {
        await fn()
      } catch {}
    port.postMessage({ kind: 'closed' })
    return
  }
  if (kind !== 'call') return
  try {
    const controller = new AbortController()
    running.set(id, controller)
    const t = tools.get(name)
    let result = await directory.run(workspace, async () => {
      const context = { signal: controller.signal }
      // Directory-aware tools often guard ensure() on exec.agent. Only
      // expose this call's local directory, never a mutable global session.
      if (needsDirectory || options.usesDirectory)
        context.agent = { session: { header: { cwd: currentDirectory() } } }
      const raw = await t.execute(args, context)
      return (await t.output?.render?.(args, raw)) ?? raw
    })
    if (options.mode === 'convert') result = convert(result)
    if (!controller.signal.aborted) memory?.save()
    port.postMessage({ kind: 'result', id, result })
  } catch (e) {
    port.postMessage({ kind: 'result', id, error: String(e.message || e) })
  } finally {
    running.delete(id)
  }
})
boot().catch((e) => port.postMessage({ kind: 'failure', error: String(e.message || e) }))
