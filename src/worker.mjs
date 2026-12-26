import { parentPort as port, workerData as options } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs/promises'
import path from 'node:path'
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
const ctx = {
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
        execute: ({ input = '' }, { signal }) =>
          c.handler({ signal, rawInput: input, commandId: randomUUID(), attachments: [] }),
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
  for (const key of required)
    if (typeof key === 'string' && !Object.hasOwn(ctx, key))
      throw Error('缺少宿主服务 ' + key + '，请尝试 DSH Agent')
  const config = typeof mod.Config === 'function' ? mod.Config(options.config) : options.config
  keep(await mod.apply(ctx, config))
  memory?.finish()
  for (const p of providers)
    for (const key of await p.list()) {
      const item = await p.get(key)
      if (item) add(skills, { ...key, ...item })
    }
  for (const [i, s] of prompts.entries()) {
    if (typeof s.text !== 'string') throw Error('动态提示词请使用 DSH Agent')
    add(skills, {
      name: 'prompt-' + (i + 1),
      description: '按需使用 ' + options.name + ' 的提示词',
      content: s.text,
    })
  }
  if (!tools.size && !skills.size) throw Error('没有注册可用工具或技能')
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
    tools: published,
    skills: [...skills.values()].map(({ name, content, description }) => ({ name, content, description })),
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
port.on('message', async ({ id, kind, name, args }) => {
  if (kind === 'abort') return running.get(id)?.abort()
  if (kind === 'dispose') {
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
    const raw = await t.execute(args, { signal: controller.signal })
    let result = (await t.output?.render?.(args, raw)) ?? raw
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
