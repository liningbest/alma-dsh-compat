import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiCalls } from '../src/api-calls.mjs'

function fixture(t) {
  let hook
  const calls = new ApiCalls({
    on(name, fn) {
      assert.equal(name, 'tool.willExecute')
      assert.equal(hook, undefined)
      hook = fn
      return {
        dispose() {
          hook = undefined
        },
      }
    },
  })
  const first = calls.watch('counter')
  const other = calls.watch('counter_other')
  t.after(() => {
    first.dispose()
    other.dispose()
    assert.equal(hook, undefined)
  })
  const event = (threadId, args = {}, output = {}, tool = 'plugin--alma-dsh-compat--counter') => {
    hook({ tool, context: { threadId }, args }, output)
    return output
  }
  return { calls, first, other, event, active: () => !!hook }
}

test('API hook scopes identical overlapping inputs once, without an argument or focus based fallback', (t) => {
  const { calls, event } = fixture(t)
  const common = Object.freeze({ threadId: 'forged', a: 1 })
  const a = event('alpha', common).args,
    b = event('beta', common).args
  assert.deepEqual(a, common)
  assert.notEqual(a, b)
  assert.equal(calls.thread('counter', b, ''), 'beta')
  assert.equal(calls.thread('counter', common), undefined)
  assert.equal(calls.thread('counter', { ...a }), undefined)
  assert.equal(calls.thread('counter', a), 'alpha')
  assert.equal(calls.thread('counter', a), undefined)
  assert.equal(calls.thread('counter', event('a').args, 'b'), undefined)
  assert.equal(calls.thread('counter', {}, 'direct'), 'direct')
  assert.equal(calls.thread('counter', {}, 'bad/id'), undefined)
  assert.equal(calls.thread('counter_other', event('x').args), undefined)
  assert.equal(new ApiCalls().watch('t'), undefined)
})
test('unrelated, cancelled and invalid hooks are ignored, earlier transforms retained', (t) => {
  const { event, calls } = fixture(t)
  for (const tool of ['Read', 'plugin--other--counter', 'plugin--alma-dsh-compat--missing', 'memory_check']) {
    assert.deepEqual(event('x', {}, {}, tool), {})
  }
  for (const id of [0, null, '', '../x', 'a'.repeat(141)]) assert.deepEqual(event(id), {})
  assert.deepEqual(event('a', {}, { cancel: true }), { cancel: true })
  const { args } = event('x', { a: 'old' }, { args: { a: 'edited' } })
  assert.deepEqual(args, { a: 'edited' })
  assert.equal(calls.thread('counter', args), 'x')
})
test('disposal invalidates in-flight mappings, unregistering only after the last tool', (t) => {
  const { event, calls, first, other, active } = fixture(t)
  const a = event('x').args
  first.dispose()
  assert.ok(active())
  const next = calls.watch('counter')
  assert.equal(calls.thread('counter', a), undefined)
  other.dispose()
  assert.ok(active())
  next.dispose()
  assert.ok(!active())
})

test('API selection is checked per call even if Alma keeps a stale catalog', async (t) => {
  const { calls, event } = fixture(t)
  const row = { id: 'a', tools: ['plugin--alma-dsh-compat--counter'] }
  let defaultToolSelection = 'auto'
  calls.getApi = async () => async (path) => {
    if (path === 'settings') return { chat: { defaultToolSelection } }
    assert.equal(path, 'threads/a')
    return row
  }
  const check = () => calls.resolve('counter', event('a').args, '')
  assert.equal(await check(), 'a')
  row.tools = ['plugin--alma-dsh-compat--counter_other']
  await assert.rejects(check(), /未勾选/)
  row.tools = []
  await assert.rejects(check(), /未勾选/)
  row.tools = null
  assert.equal(await check(), 'a')
  defaultToolSelection = 'none'
  await assert.rejects(check(), /未勾选/)
  row.tools = '__auto__'
  assert.equal(await check(), 'a')
  row.metadata = { isolated: true }
  await assert.rejects(check(), /无法确认/)
  row.metadata = {}
  row.id = 'b'
  await assert.rejects(check(), /无法确认/)
  calls.getApi = async () => {
    throw Error('offline')
  }
  await assert.rejects(check(), /offline/)
  assert.equal(await calls.resolve('counter', {}, ''), undefined)
})

test('API recovery hint only after an actual denial, for the same model, selection and registration', async () => {
  const hooks = new Map()
  const tool = 'plugin--alma-dsh-compat--counter'
  const row = { id: 'a', model: 'p:m', tools: [] }
  let type = 'custom'
  let reads = 0
  const calls = new ApiCalls(
    {
      on(name, fn) {
        hooks.set(name, fn)
        return { dispose: () => hooks.delete(name) }
      },
    },
    async () => async (path) => {
      reads++
      if (path === 'providers') return [{ id: 'p', enabled: true, type }]
      assert.equal(path, 'threads/a')
      return row
    },
  )
  const handle = calls.watch('counter')
  const second = calls.watch('different')
  const prompt = async (threadId = 'a', model = 'm') => {
    const out = { systemPrompt: 'original' }
    await hooks.get('chat.system.transform')({ threadId, providerId: 'p', model }, out)
    return out.systemPrompt
  }
  assert.equal(await prompt(), 'original')
  assert.equal(reads, 0)
  await assert.rejects(calls.resolve('counter', {}, 'a'), /本轮未勾选/)
  assert.match(await prompt(), /本轮未勾选/)
  row.tools = [tool]
  assert.equal(await prompt('b'), 'original')
  assert.equal(await prompt('a', 'other'), 'original')
  type = 'acp'
  assert.equal(await prompt(), 'original')
  type = 'custom'
  row.metadata = { isolated: true }
  assert.equal(await prompt(), 'original')
  row.metadata = {}
  assert.match(await prompt(), /^original\n.*重新勾选 plugin--alma-dsh-compat--counter/)
  assert.equal(await calls.resolve('counter', {}, 'a'), 'a')
  assert.equal(await prompt(), 'original')
  row.tools = []
  await assert.rejects(calls.resolve('counter', {}, 'a'), /本轮未勾选/)
  row.tools = [tool]
  handle.dispose()
  const replaced = calls.watch('counter')
  assert.equal(await prompt(), 'original')
  replaced.dispose()
  second.dispose()
  assert.equal(hooks.size, 0)
})

test('ordinary model reminders use current names only with no invocation history or snapshots', async () => {
  const row = { id: 'a', tools: ['Read'], model: 'p:m' }
  const calls = new ApiCalls(
    {
      on() {
        return { dispose() {} }
      },
    },
    async () => async (path) => (path === 'providers' ? [{ id: 'p', enabled: true, type: 'custom' }] : row),
    (id) => id === 'acp',
  )
  calls.watch('counter')
  calls.watch('other')
  for (const [model, names] of [
    ['m', []],
    ['n', ['other']],
    ['m', ['counter']],
    ['m', []],
  ]) {
    row.model = 'p:' + model
    row.tools = names.map((n) => 'plugin--alma-dsh-compat--' + n)
    const out = {}
    await calls.remind({ threadId: 'a', providerId: 'p', model }, out)
    assert.deepEqual(out.systemPrompt.match(/plugin--alma-dsh-compat--\w+/g) ?? [], row.tools)
  }
  const out = {}
  await calls.remind({ threadId: 'a', providerId: 'acp', model: 'm' }, out)
  assert.equal(out.systemPrompt, undefined)
})

test('API turn notices are isolated, preserve original parts and never list removed tools', async (t) => {
  const hooks = new Map()
  const a = 'plugin--alma-dsh-compat--counter'
  const b = 'plugin--alma-dsh-compat--other'
  const row = { id: 'a', model: 'p:m', tools: [a] }
  const calls = new ApiCalls(
    {
      on(name, fn) {
        hooks.set(name, fn)
        return { dispose: () => hooks.delete(name) }
      },
    },
    async () => async (path) => (path === 'providers' ? [{ id: 'p', type: 'custom', enabled: true }] : row),
    () => false,
  )
  const first = calls.watch('counter')
  const second = calls.watch('other')
  t.after(() => {
    first.dispose()
    second.dispose()
    assert.equal(hooks.size, 0)
  })
  const parts = Object.freeze([
    { type: 'file', url: 'test' },
    { type: 'text', text: '下一段呢？' },
  ])
  const send = async (overrides = {}, out = {}) => {
    await hooks.get('chat.message.willSend')(
      { threadId: 'a', model: 'm', providerId: 'p', parts, ...overrides },
      out,
    )
    return out
  }
  assert.deepEqual(await send(), {})
  assert.equal(await calls.resolve('counter', {}, 'a'), 'a')
  row.tools = ['Read', 'Glob']
  const notice = (await send()).parts
  assert.deepEqual(notice.slice(0, -1), parts)
  assert.match(notice.at(-1).text, /停用/)
  assert.ok(!notice.at(-1).text.includes(a))
  assert.deepEqual(await send({ threadId: 'b' }), {})
  assert.deepEqual(await send({ parts: [{ type: 'text', text: '/help' }] }), {})
  assert.deepEqual(await send({}, { content: 'another plugin' }), { content: 'another plugin' })
  row.model = 'p:new'
  assert.deepEqual(await send({ model: 'new' }), {})
  row.model = 'p:m'
  row.tools = [b]
  const partial = await send({}, { parts: [{ type: 'text', text: 'transformed' }] })
  assert.equal(partial.parts[0].text, 'transformed')
  assert.ok(!partial.parts.at(-1).text.includes(a))
  assert.ok(partial.parts.at(-1).text.includes(b))
  row.tools = [a]
  assert.ok((await send()).parts.at(-1).text.includes(a))
  row.tools = null
  assert.deepEqual(await send(), {})
})

test('a local selection timeout allows one fresh permission read, failing closed', async (t) => {
  const { calls, event } = fixture(t)
  const check = () => calls.resolve('counter', event('a').args, '')
  let count = 0
  let tools = ['plugin--alma-dsh-compat--counter']
  calls.getApi = async () => async () => {
    if (++count % 2 || !tools) throw new DOMException('timeout', 'TimeoutError')
    return { id: 'a', tools }
  }
  assert.equal(await check(), 'a')
  tools = []
  await assert.rejects(check(), /未勾选/)
  tools = null
  await assert.rejects(check(), { name: 'TimeoutError' })
  assert.equal(count, 6)
  calls.getApi = async () => {
    throw Error('unavailable ' + ++count)
  }
  await assert.rejects(check(), /unavailable 7/)
  assert.equal(count, 7)
})
