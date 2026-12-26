// Runs inside one dedicated DSH process. The relay owns the other end of fd 3.
// Keep active closures in process. Checkpoint supported data only for opted-in sessions.
import { Socket } from 'node:net'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { trackChanges as notices } from './selection-notice.mjs'
export { inject, name } from './selection-notice.mjs'

async function capture(ctx, spec, load) {
  if (!spec.snapshot) return register(ctx, spec, load)
  const url = pathToFileURL(spec.entry)
  url.searchParams.set('instance', crypto.randomUUID())
  spec = { ...spec, url: url.href }
  const memory = spec.snapshot
    ? (await import(spec.helper)).checkpoint(spec.entry, spec.snapshot, spec.url)
    : undefined
  try {
    return await register(ctx, spec, load, memory)
  } finally {
    memory?.finish()
  }
}
async function register(ctx, spec, load, memory) {
  const plugin = await load(spec)
  if (
    typeof plugin.apply !== 'function' ||
    !Array.isArray(plugin.inject ?? []) ||
    plugin.inject?.some((service) => !['tools', 'agents'].includes(service))
  )
    throw Error('Unsupported DSH services')
  let config = spec.config ?? {}
  if (plugin.Config) {
    const result = await plugin.Config['~standard'].validate(config)
    if (result.issues) throw Error('Invalid DSH config')
    config = result.value
  }
  const bindings = []
  let collecting = true
  function add(register, toolName) {
    if (!collecting) throw Error('Dynamic registration requires native profile')
    const binding = { register, toolName }
    bindings.push(binding)
    return () => {
      if (binding.removed) return false
      binding.removed = true
      const off = binding.off
      binding.off = null
      return off ? off() : true
    }
  }
  const scope = {
    get logger() {
      return ctx.logger
    },
    on(event, listener, options) {
      if (!/^(session|agent|tools|llm|subagent)\//.test(event)) throw Error('Unsupported event')
      return add(() => ctx.on(event, listener, options))
    },
    tools: {
      register(tool) {
        if (typeof tool.execute !== 'function') throw Error('Unsupported tool')
        return add(() => {
          let current = true
          const off = ctx.tools.register({
            ...tool,
            execute(...args) {
              if (!current) throw Error('DSH 插件已暂停')
              const result = tool.execute(...args)
              if (!memory) return result
              if (result?.then)
                return Promise.resolve(result).then((value) => {
                  memory.save()
                  return value
                })
              memory.save()
              return result
            },
          })
          return () => {
            current = false
            return off()
          }
        }, tool.name)
      },
    },
  }
  const result = await plugin.apply(scope, config)
  if (result != null || !bindings.length) throw Error('Requires native lifecycle')
  if (memory)
    add(() =>
      ctx.on('session/event', (_session, event) => {
        if (event?.type === 'turn/end') memory.save()
      }),
    )
  collecting = false
  return {
    snapshot: spec.snapshot,
    activeTools: () => bindings.filter((b) => b.off && b.toolName).map((b) => b.toolName),
    resume() {
      for (const b of bindings)
        if (!b.removed && !b.off) {
          b.off = b.register()
          if (typeof b.off !== 'function') throw Error('Missing disposer')
        }
    },
    async pause() {
      for (const b of [...bindings].reverse())
        if (b.off) {
          const off = b.off
          b.off = null
          await off()
        }
    },
  }
}

export function inventory(ctx, load = (spec) => import(spec.url ?? pathToFileURL(spec.entry).href)) {
  const instances = new Map()
  return async ({ active, slots }) => {
    const wanted = new Set(active.map((b) => b.slot))
    if (wanted.size !== active.length || active.some((b) => !b.slot || !slots.includes(b.slot)))
      throw Error('Invalid selection')
    for (const [slot, instance] of instances) {
      if (!wanted.has(slot)) await instance.pause()
      if (!slots.includes(slot)) instances.delete(slot)
    }
    for (const spec of active) {
      const prior = instances.get(spec.slot)
      if (prior && prior.snapshot !== spec.snapshot) {
        await prior.pause()
        instances.delete(spec.slot)
      }
      if (!instances.has(spec.slot)) instances.set(spec.slot, await capture(ctx, spec, load))
      instances.get(spec.slot).resume()
    }
    return active.flatMap((spec) => instances.get(spec.slot).activeTools())
  }
}

export function apply(ctx) {
  const changed = notices(ctx)
  const select = inventory(ctx)
  const channel = new Socket({ fd: 3, readable: true, writable: true })
  channel.on('error', () => channel.destroy())
  const input = createInterface({ input: channel, crlfDelay: Infinity })
  channel.unref()
  ctx.on('dispose', () => channel.destroy())
  void (async () => {
    for await (const line of input) {
      const request = JSON.parse(line)
      try {
        changed(await select(request))
        channel.write(JSON.stringify({ id: request.id, ok: true }) + '\n')
      } catch {
        channel.write(JSON.stringify({ id: request.id, ok: false }) + '\n')
        break
      }
    }
  })().catch(() => channel.destroy())
}
