import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inventory } from '../src/live-bundles.mjs'
import { canSuspend } from '../src/archive.mjs'

function harness() {
  const listeners = new Set(),
    tools = new Map(),
    loads = []
  const ctx = {
    on(event, fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    tools: {
      register(tool) {
        assert.ok(!tools.has(tool.name))
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
  }
  const set = inventory(ctx, async (spec) => {
    loads.push(spec.slot)
    return {
      inject: ['tools'],
      apply(ctx) {
        let count = 0,
          hits = 0
        ctx.on('session/event', () => hits++)
        ctx.tools.register({
          name: spec.slot,
          execute() {
            return [++count, hits]
          },
        })
      },
    }
  })
  return {
    tools,
    loads,
    fire() {
      for (const f of listeners) f()
    },
    select: (slotsActive, slots = ['a', 'b']) =>
      set({ active: slotsActive.map((slot) => ({ slot })), slots }),
  }
}
test('independent tool and listener state survives changes without duplicate callbacks or inactive execution', async () => {
  const { tools, loads, select, fire } = harness()
  await select(['a'])
  const stale = tools.get('a')
  fire()
  assert.deepEqual(stale.execute(), [1, 1])
  await select(['b'])
  assert.equal(tools.has('a'), false)
  assert.throws(() => stale.execute(), /暂停/)
  fire()
  assert.deepEqual(tools.get('b').execute(), [1, 1])
  await select(['a', 'b'])
  await select(['a', 'b'])
  fire()
  assert.deepEqual(tools.get('a').execute(), [2, 2])
  assert.throws(() => stale.execute(), /暂停/)
  assert.deepEqual(tools.get('b').execute(), [2, 2])
  await select([])
  fire()
  assert.equal(tools.size, 0)
  await select(['a'])
  assert.deepEqual(tools.get('a').execute(), [3, 2])
  assert.deepEqual(loads, ['a', 'b'])
})
test('revoked slots and different conversations never share state or load unchecked plugins', async () => {
  const a = harness(),
    b = harness()
  await a.select(['a'])
  a.tools.get('a').execute()
  await a.select([], ['b'])
  await a.select(['a'])
  await b.select(['a'])
  assert.deepEqual(a.tools.get('a').execute(), [1, 0])
  assert.deepEqual(b.tools.get('a').execute(), [1, 0])
  assert.deepEqual(a.loads, ['a', 'a'])
  await assert.rejects(a.select(['a'], ['b']), /Invalid/)
})
test('classify by lifecycle and registration shape rather than known package names', () => {
  const valid = [{ insert: [{ id: 'test', name: 'example' }] }]
  const visit = (code, rows = valid) => canSuspend(rows, 'example', code)
  const source = 'export function apply(api){api.on("session/event", f);api.tools.register(tool)}'
  assert.ok(visit(source))
  assert.ok(visit('export const apply = (ctx)=>{ctx.on("agent/pre-step",f)}'))
  assert.equal(visit(source, valid.concat(valid)), false)
  for (const extra of [
    'api.on("dispose",fn)',
    'api.on(topic,f)',
    'api.plugin(foo)',
    'setInterval(f,1)',
    'api.effect(f)',
    'process.on("exit",fn)',
  ])
    assert.equal(visit(source + extra), false, extra)
})
test('unsupported services are refused before activation', async () => {
  let ran = false
  const select = inventory({}, async () => ({
    inject: ['fs'],
    apply() {
      ran = true
    },
  }))
  await assert.rejects(select({ slots: ['x'], active: [{ slot: 'x' }] }), /Unsupported/)
  assert.equal(ran, false)
})
