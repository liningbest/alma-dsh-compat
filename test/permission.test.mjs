import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { inject, permissionGate } from '../src/acp.mjs'
const server = { name: 'alma_dsh' }
const raw = { ServerName: server.name, ToolName: 'convert', Arguments: { value: 123 } }
const options = [
  { kind: 'allow_once', optionId: 'yes' },
  { kind: 'reject_always', optionId: 'forever' },
  { kind: 'reject_once', optionId: 'no' },
]
const line = (obj) => JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n'
const ask = (id, sessionId = 'mine', rawInput = raw, choices = options) =>
  line({
    id,
    method: 'session/request_permission',
    params: { sessionId, options: choices, toolCall: { rawInput, title: 'MCP Tool convert' } },
  })
function setup(check) {
  const replies = []
  const { observeRequest, output } = permissionGate(check, (s) => replies.push(JSON.parse(s)))
  function start(id, name, conflict = false, method = 'session/new') {
    const params = { mcpServers: conflict ? [server] : [] }
    if (method !== 'session/new') params.sessionId = name
    inject(line({ id, method, params }), server, false, observeRequest)
    return line({ id, result: method === 'session/new' ? { sessionId: name } : {} })
  }
  const read = (data) =>
    text(
      Readable.from([...Buffer.from(data)].map((b) => Buffer.from([b])))
        .setEncoding('utf8')
        .pipe(output),
    )
  return { start, read, replies, output, observeRequest }
}
test('permission gate forwards normal approvals, only rejects once, then forwards again', async () => {
  const calls = []
  const { start, read, replies } = setup(async (name) => {
    calls.push(name)
    return calls.length !== 2
  })
  const head = start(1, 'mine') + ask(4)
  const tail = line({ method: 'session/update', params: { text: '中文' } }) + ask(5) + 'opaque'
  assert.equal(await read(head + ask(0) + tail), head + tail)
  assert.deepEqual(calls, ['convert', 'convert', 'convert'])
  assert.deepEqual(replies, [
    { jsonrpc: '2.0', id: 0, result: { outcome: { outcome: 'selected', optionId: 'no' } } },
  ])
})
test('permission gate leaves unrelated servers, ambiguous names and unowned sessions alone', async () => {
  let checks = 0
  const { start, read, replies } = setup(() => {
    checks++
    return false
  })
  const data =
    start(1, 'mine') +
    start(2, 'other', true) +
    ask(3, 'other') +
    ask(4, 'mine', { ...raw, ServerName: 'another' }) +
    ask(5, 'mine', {}) +
    ask(6, 'unknown') +
    start(7, 'mine', true, 'session/load') +
    ask(8)
  assert.equal(await read(data), data)
  assert.equal(checks, 0)
  assert.deepEqual(replies, [])
})
test('a disconnected bridge cancels an owned request without permanent refusal', async () => {
  const { start, read, replies } = setup(async () => {
    throw Error('offline')
  })
  const head = start(1, 'mine', false, 'session/resume')
  assert.equal(await read(head + ask('id', 'mine', raw, options.slice(0, 2)).trim()), head)
  assert.deepEqual(replies, [{ jsonrpc: '2.0', id: 'id', result: { outcome: { outcome: 'cancelled' } } }])
})
test('only a silent, blocked turn gets a single labeled notice, before the original completion', async () => {
  const { start, output, observeRequest } = setup(async () => false)
  output.setEncoding('utf8')
  const received = text(output)
  const write = (data) => new Promise((resolve) => output.write(data, resolve))
  const head = start(0, 'mine')
  await write(head)
  const end = (id) => line({ id, result: { stopReason: 'end_turn' } })
  const prompt = (id) => observeRequest({ method: 'session/prompt', id, params: { sessionId: 'mine' } })
  prompt(1)
  await write(ask(10) + end(1))
  prompt(2)
  const answer = line({
    method: 'session/update',
    params: {
      sessionId: 'mine',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '不可用' } },
    },
  })
  await write(ask(11) + answer + end(2))
  prompt(3)
  output.end(end(3))
  const lines = (await received).trim().split('\n')
  const notice = JSON.parse(lines.splice(1, 1)[0])
  assert.equal(notice.method, 'session/update')
  assert.equal(notice.params.sessionId, 'mine')
  assert.match(notice.params.update.content.text, /^【DSH 插件中心】.*convert/)
  assert.equal(lines.join('\n') + '\n', head + end(1) + answer + end(2) + end(3))
})

test('summary-only requests use the exact qualified title, never the summary, and still require normal approval', async () => {
  const calls = []
  const { start, read, replies, observeRequest } = setup((name) => {
    calls.push(name)
    return calls.length > 1
  })
  const askRun = (id, title, rawInput = { toolSummary: 'Run mcp_alma_dsh_wrong' }, sessionId = 'mine') =>
    line({
      id,
      method: 'session/request_permission',
      params: { sessionId, options, toolCall: { title, rawInput } },
    })
  const title = 'Run mcp_alma_dsh_memory_check'
  const open = start(1, 'mine')
  observeRequest({ id: 20, params: { mcpServers: [{ name: 'alma_dsh_memory' }] } }, true)
  const rest =
    line({ id: 20, result: { sessionId: 'ambiguous' } }) +
    askRun(2, title, undefined, 'ambiguous') +
    askRun(3, title, undefined, 'unknown') +
    askRun(4, 'Run mcp_someone_else_memory_check') +
    askRun(5, title + ' extra') +
    askRun(6, title, { toolSummary: '', ServerName: 'elsewhere' }) +
    askRun(7, 'MCP Tool memory_check') +
    askRun(8, title, { server: 'x', toolSummary: 'not ours' }) +
    askRun(9, title)
  assert.equal(await read(open + askRun(0, title) + rest), open + rest)
  assert.deepEqual(calls, ['memory_check', 'memory_check'])
  assert.deepEqual(replies, [
    { jsonrpc: '2.0', id: 0, result: { outcome: { outcome: 'selected', optionId: 'no' } } },
  ])
})
