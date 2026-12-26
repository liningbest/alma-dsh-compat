import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  bindFirstTurn,
  watchThreads,
  prepareThread,
  setStatus,
  status,
  statusKey,
} from '../src/first-turn.mjs'

const model = 'codex-acp:test'
function fixture() {
  const center = {
    alma: { extensionPath: '/demo' },
    agent: '/private/agent',
    errors: new Map(),
    codexEnabled: true,
    links: new Map(),
    installed: new Map([
      ['unit', { slot: '1', enabled: true, share: true }],
      ['timing', { mode: 'agent', enabled: true }],
    ]),
    live: new Map([['unit', { slot: '1', definitions: [{ name: 'convert' }] }]]),
  }
  const state = {
    settings: { chat: {} },
    servers: [],
    writes: [],
    providers: [
      { id: 'codex-acp', type: 'acp', enabled: true, models: ['test'] },
      { id: 'dsh', type: 'acp', enabled: true, models: ['default'], acpEnv: { DSH_HOME: center.agent } },
    ],
    t: { id: 'a', model, messages: [], tools: null },
  }
  const api = async (path, body, method) => {
    if (path === 'mcp-servers' && body) state.servers.push({ ...body, enabled: true })
    if (path === 'mcp-servers/dsh-acp' && method === 'DELETE') state.servers = []
    if (path === 'mcp-servers') return state.servers
    if (path === 'mcp-client/tools')
      return { tools: [{ id: statusKey, serverName: 'dsh-acp', name: 'status' }] }
    if (path === 'providers' || path === 'settings') return state[path]
    if (path === 'threads') return { id: 'a' }
    if (path === 'threads/a') {
      if (body) {
        assert.equal(method, 'PUT')
        state.writes.push(body)
        Object.assign(state.t, body)
      }
      return state.t
    }
    if (method !== 'DELETE') throw Error(path)
  }
  return { center, api, state }
}
test('monitoring stays inactive by default and follows explicit opt-in across reloads', async () => {
  const { center, api } = fixture()
  let ready,
    live = 0,
    starts = 0
  center.alma.events = {
    on(key, fn) {
      assert.equal(key, 'app.ready')
      ready = fn
      return {
        dispose() {
          ready = null
        },
      }
    },
  }
  const attach = () =>
    bindFirstTurn(
      center,
      async () => api,
      () => {
        starts++
        live++
        return [
          {
            dispose() {
              live--
            },
          },
        ]
      },
    )
  const first = attach()
  await delay(0)
  await ready()
  assert.equal(starts, 0)
  await setStatus(center, api, true)
  await setStatus(center, api, true)
  assert.equal(starts, 1)
  first.dispose()
  assert.equal(live, 0)
  const second = attach()
  await delay(0)
  assert.equal(live, 1)
  await setStatus(center, api, false)
  assert.equal(live, 0)
  await ready()
  assert.equal(live, 0)
  second.dispose()
  assert.equal(ready, null)
})
test('first-turn status server is opt-in, reversible and leaves unrelated MCP entries alone', async () => {
  const { center, api, state } = fixture()
  await prepareThread(center, api, 'a', model)
  assert.equal(state.writes.length, 0)
  await setStatus(center, api, true)
  await setStatus(center, api, true)
  assert.equal(state.servers.length, 1)
  await prepareThread(center, api, 'a', model)
  await prepareThread(center, api, 'a', model)
  assert.deepEqual(state.writes, [{ tools: [statusKey] }])
  await setStatus(center, api, false)
  assert.equal(await status(center, api), 'off')
  state.servers.push({ name: 'dsh-acp', config: { command: 'other' } })
  for (const on of [false, true]) await assert.rejects(setStatus(center, api, on), /未覆盖/)
  assert.equal(state.servers.length, 1)
})
test('existing messages, explicit opt-out, global none, unshared agents and changed model are preserved', async () => {
  const { center, api, state } = fixture()
  await setStatus(center, api, true)
  for (const patch of [
    { tools: [] },
    { tools: 'auto' },
    { tools: [statusKey] },
    { metadata: { isolated: true } },
    { isGenerating: true },
    { messages: [{}] },
    { model: 'different' },
  ]) {
    state.t = { id: 'a', model, messages: [], tools: null, ...patch }
    await prepareThread(center, api, 'a', model)
  }
  state.t.model = model
  state.settings.chat.defaultToolSelection = 'none'
  await prepareThread(center, api, 'a', model)
  delete state.settings.chat.defaultToolSelection
  center.installed.get('unit').share = false
  await prepareThread(center, api, 'a', model)
  assert.equal(state.writes.length, 0)
})
test('status-only MCP exposes no plugin execution, even for direct tool calls', () => {
  const requests = [
    ['tools/list', {}],
    ['tools/call', { name: 'status' }],
    ['tools/call', { name: 'convert', arguments: {} }],
  ]
  const result = spawnSync(process.execPath, ['dist/alma-dsh-compat/mcp.mjs', '--status-only'], {
    input:
      requests
        .map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', id, method, params }))
        .join('\n') + '\n',
    encoding: 'utf8',
    timeout: 2500,
  })
  assert.equal(result.status, 0)
  const [list, ok, fail] = result.stdout
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s).result)
  assert.deepEqual(
    list.tools.map((t) => t.name),
    ['status'],
  )
  assert.equal(ok.isError, false)
  assert.equal(fail.isError, true)
})

test('absolute executable only for the Alma SDK proxy, including dedicated DSH without sharing extra tools', async () => {
  const { inject } = await import('../src/acp.mjs')
  const proxy = {
    name: 'acp-ai-sdk-tools',
    command: 'node',
    args: ['-e', 'script'],
    env: [{ name: 'ACP_TOOL_PROXY_PORT', value: '12345' }],
  }
  const custom = { ...proxy, name: 'custom' }
  const raw = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'session/new',
    params: { mcpServers: [proxy, custom] },
  })
  const fixed = inject(raw, null)
  assert.deepEqual(JSON.parse(fixed).params.mcpServers, [{ ...proxy, command: process.execPath }, custom])
  assert.equal(inject(fixed, null), fixed)
  const tools = { name: 'alma_dsh' }
  assert.deepEqual(JSON.parse(inject(raw, tools)).params.mcpServers, [
    { ...proxy, command: process.execPath },
    custom,
    tools,
  ])
})

test('first send adds only the status tool, restores defaults, auto or ordered custom tools, and preserves concurrent changes', async () => {
  const { center, api, state } = fixture()
  await setStatus(center, api, true)
  for (const tools of [null, '__auto__', ['Read', 'Glob', 'other__tool']]) {
    state.t.tools = tools
    const undo = await prepareThread(center, api, 'a', model)
    assert.deepEqual(state.t.tools, [...(Array.isArray(tools) ? tools : []), statusKey])
    assert.equal(await prepareThread(center, api, 'a', model), undefined)
    await undo()
    assert.deepEqual(state.t.tools, tools)
  }
  const undo = await prepareThread(center, api, 'a', model)
  state.t.tools = ['new selection']
  await undo()
  assert.deepEqual(state.t.tools, ['new selection'])
})
async function gate(t, options = {}) {
  const { center, api, state } = fixture()
  const events = new Map()
  center.alma.events = {
    on(key, fn) {
      events.set(key, fn)
      return { dispose: () => events.delete(key) }
    },
  }
  const warnings = []
  center.alma.logger = { warn: (s) => warnings.push(s) }
  await setStatus(center, api, true)
  let cb
  const source = {
    subscribe(fn) {
      cb = fn
    },
    unsubscribe(fn) {
      assert.equal(cb, fn)
      cb = null
    },
  }
  const handles = watchThreads(center, options.open || (() => api), source, options.deadline ?? 150)
  const dispose = () => handles.splice(0).forEach((h) => h.dispose())
  t.after(dispose)
  const req = {
    method: 'POST',
    url: '/api/threads/a/send',
    socket: { remoteAddress: '127.0.0.1' },
    readableFlowing: null,
    paused: false,
    resumes: 0,
    pause() {
      this.paused = true
    },
    isPaused() {
      return this.paused
    },
    resume() {
      this.paused = false
      this.resumes++
    },
  }
  const res = new EventEmitter()
  return {
    state,
    api,
    req,
    res,
    events,
    warnings,
    notify: () => cb({ request: req, response: res }),
    dispose,
  }
}
test('immediate send is staged before consumption, restored on acknowledgement and leaves unrelated requests alone', async (t) => {
  const { state, req, res, events, notify } = await gate(t)
  notify()
  assert.equal(req.paused, false)
  events.get('thread.created')({ threadId: 'a', model })
  req.socket.remoteAddress = '192.0.2.2'
  notify()
  assert.equal(req.paused, false)
  req.socket.remoteAddress = '127.0.0.1'
  req.url = '/api/threads/a/messages'
  notify()
  assert.equal(req.paused, false)
  req.url = '/api/threads/a/send'
  state.t.tools = ['Read', 'Glob']
  notify()
  assert.equal(req.paused, true)
  await delay(0)
  assert.equal(req.resumes, 1)
  assert.deepEqual(state.t.tools, ['Read', 'Glob', statusKey])
  res.emit('finish')
  res.emit('close')
  await delay(0)
  assert.deepEqual(state.t.tools, ['Read', 'Glob'])
  assert.equal(state.writes.length, 2)
})
test('timeout, cancellation and unload release the request once, with no late writes', async (t) => {
  for (const end of ['timeout', 'abort', 'dispose']) {
    let ready
    const wait = new Promise((resolve) => (ready = resolve))
    const { api, state, events, req, res, notify, dispose } = await gate(t, {
      open: () => wait,
      deadline: 12,
    })
    events.get('thread.activated')({ threadId: 'a', model })
    notify()
    if (end === 'abort') res.emit('close')
    if (end === 'dispose') dispose()
    if (end === 'timeout') await delay(26)
    assert.equal(req.resumes, 1)
    ready(api)
    await delay(0)
    assert.equal(req.resumes, 1)
    assert.deepEqual(state.writes, [])
  }
})
test('failed preparation releases local sends without touching the input or blocking the model', async (t) => {
  const { events, req, res, notify, warnings } = await gate(t, {
    open: async () => {
      throw Error('offline')
    },
  })
  events.get('thread.created')({ threadId: 'a', model })
  notify()
  await delay(0)
  assert.equal(req.resumes, 1)
  assert.equal(warnings.length, 1)
  res.emit('finish')
})
