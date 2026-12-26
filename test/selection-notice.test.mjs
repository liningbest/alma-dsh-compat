import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanCatalog, trackChanges, toolDelta } from '../src/selection-notice.mjs'
const entry = (name) => JSON.stringify({ type: 'function', function: { name, description: 'ignored' } })
const marker = entry('dsh-pick__plugin_example')
const lead = 'System: You are running inside Alma, desktop.\n\n'
const body =
  '[Context: <reminder>Authoritative Local DateTime: test]\n[Message sent-at: test]\n调用 test_fn，保留 dsh-pick__plugin_example'
const wrapper = (rows) =>
  lead +
  'You are a function calling AI model. You are provided with function signatures within <tools></tools> XML tags. Here are the available tools: <tools> ' +
  rows.join('\n') +
  ' </tools>\nUse the following pydantic model json schema for each tool call:\n<tool_call>\n{"name": "<function-name>", "arguments": <args-dict>}\n</tool_call> ' +
  body
test('only generated picker signatures disappear, normal tools and the complete user suffix survive', () => {
  assert.equal(cleanCatalog(wrapper([marker])), lead + body)
  const other = entry('proxy')
  assert.equal(cleanCatalog(wrapper([marker, other, entry('dsh-pick__tool_test_fn')])), wrapper([other]))
  for (const raw of [
    wrapper([other]),
    wrapper([marker, '{bad']),
    wrapper([marker]).slice(5),
    wrapper([marker]).replace('[Context:', '[different:'),
    body + wrapper([marker]),
    wrapper([other]) + wrapper([marker]),
  ])
    assert.equal(cleanCatalog(raw), raw)
})
const probe = {
  name: 'test_fn',
  parameters: { properties: { x: { type: 'string' } }, required: ['x'] },
  description: 'secret',
}
test('cold registration uses real definitions, explicit follow-ups refresh even without a selection change', async () => {
  let run
  let tools = [probe]
  const ctx = {
    on: (type, fn) => {
      assert.equal(type, 'agent/pre-step')
      run = fn
    },
    tools: { getAll: () => tools },
  }
  const change = trackChanges(ctx)
  const agent = { session: { requestHeader: () => undefined } }
  const turn = (text, step = 1) =>
    run({ agent, signal: { aborted: false }, step }, async () => ({
      kind: 'enter',
      messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }],
    }))
  change(['test_fn', 'not_registered'])
  const first = await turn(wrapper([marker]))
  assert.equal(first.messages[0].content[0].text, lead + body)
  const hint = first.messages[1].content[0].text
  assert.match(hint, /"name":"test_fn"/)
  assert.match(hint, /"required":\["x"\]/)
  assert.doesNotMatch(hint, /secret|not_registered|dsh-pick/)
  agent.session.requestHeader = () => ({ tools: [probe] })
  assert.equal((await turn('调用 test_fn')).messages.length, 2)
  assert.equal((await turn('test_fn', 2)).messages.length, 1)
  assert.equal((await turn('hello')).messages.length, 1)
  change([])
  tools = []
  const off = await turn('test_fn')
  assert.match(off.messages[1].content[0].text, /No longer available/)
  assert.doesNotMatch(off.messages[1].content[0].text, /Confirmed available/)
  assert.equal((await turn('test_fn')).messages.length, 1)
  tools = [probe]
  agent.session.requestHeader = () => ({ tools: [] })
  change(['test_fn'])
  assert.match((await turn('继续')).messages[1].content[0].text, /"name":"test_fn"/)
})
test('user text cannot advertise a non-existent function or a selection marker', () => {
  assert.equal(
    toolDelta(
      [],
      [{ name: 'dsh-pick__plugin_test' }, { name: 'mcp__proxy' }],
      new Set(['test_fn', 'dsh-pick__plugin_test']),
    ),
    undefined,
  )
})
