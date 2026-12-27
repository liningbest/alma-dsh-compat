import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { createInterface } from 'node:readline'
import { managedSession, codexTurn } from '../src/session-refresh.mjs'
import { toolDelta } from '../src/selection-notice.mjs'
import { inject, codexLaunch } from '../src/acp.mjs'
import { withoutMarkers } from '../src/sdk-tools.mjs'

async function setup(
  t,
  codex,
  servers = [{ name: 'existing', command: '/bin/other' }],
  live = false,
  sync,
  initial,
) {
  const root = await fs.mkdtemp(join(tmpdir(), 'acp-refresh-'))
  const file = join(root, 'agent')
  const trace = join(root, 'trace')
  await fs.mkdir(join(root, 'profiles', 'acp'), { recursive: true })
  await fs.writeFile(
    file,
    `#!/usr/bin/env node
if(process.env.LIVE_TEST && require("node:fs").existsSync(process.env.DSH_HOME+"/profiles/"+process.argv[3]+"/node_modules/alma-dsh-selection-notice/selection-notice.mjs")){
 const fd=new (require("node:net").Socket)({fd:3,readable:true,writable:true})
 fd.unref()
 require("node:readline").createInterface({input:fd}).on('line',line=>{
  const msg=JSON.parse(line)
  fd.write(JSON.stringify({id:msg.id,ok:!msg.active.some(b=>b.slot==='unsupported')})+"\\n")
 })
}
const rl=require("node:readline").createInterface({input:process.stdin})
rl.on('line',line=>{
 const m=JSON.parse(line)
 require("node:fs").appendFileSync(process.env.TRACE,JSON.stringify({...m,pid:process.pid})+"\\n")
 if(m.id==null)return
 const r={id:m.id,jsonrpc:'2.0',result:m.method==='session/new'?{sessionId:'s'}:{}}
 if(m.method==='session/resume' && require("node:fs").existsSync(process.env.TRACE+'.fail')){delete r.result;r.error={code:-32603}}
 console.log(JSON.stringify(r))
})`,
    { mode: 0o700 },
  )
  const input = new PassThrough(),
    output = new PassThrough()
  const lines = createInterface({ input: output })[Symbol.asyncIterator]()
  const state = {
    value: initial ?? (live ? { bundles: [], slots: ['a', 'unsupported'] } : []),
    policy() {
      return state.value
    },
  }
  const env = {
    ...process.env,
    DSH_HOME: root,
    TRACE: trace,
    LIVE_TEST: live ? '1' : '',
    CODEX_CONFIG: JSON.stringify({
      keep: 'setting',
      'mcp_servers.alma_dsh': {
        command: process.execPath,
        args: [join(process.cwd(), 'src/mcp.mjs'), 'pointer'],
        env_vars: ['ALMA_THREAD_ID'],
      },
    }),
  }
  const done = managedSession({
    command: file,
    args: [],
    codex,
    policy: () => state.policy(),
    fix: (x) => x,
    input,
    output,
    env,
    ...(codex ? codexLaunch('pointer', 'test-thread', env, sync) : {}),
    timeout: 2500,
  })
  let id = 0
  function send(method, params = {}, request = true) {
    input.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: request ? ++id : undefined,
        method,
        params,
      }) + '\n',
    )
  }
  const receive = async () => JSON.parse((await lines.next()).value)
  async function call(method, params) {
    send(method, params)
    const m = await receive()
    assert.equal(m.id, id)
    return m
  }
  async function close() {
    input.end()
    await done
  }
  t.after(async () => {
    await close()
    await fs.rm(root, { recursive: true, force: true })
  })
  await call('initialize', { protocolVersion: 1 })
  await call('session/new', { cwd: root, mcpServers: servers })
  await call('session/set_model', { sessionId: 's', modelId: 'original' })
  const msg = { sessionId: 's', prompt: [{ type: 'text', text: 'hello' }] }
  return {
    state,
    root,
    send,
    receive,
    close,
    trace,
    msg,
    prompt: () => call('session/prompt', msg),
    log: async () =>
      (await fs.readFile(trace, 'utf8'))
        .trim()
        .split('\n')
        .map((x) => JSON.parse(x)),
  }
}

for (const codex of [true, false]) {
  test(
    (codex ? 'Codex' : 'DSH') +
      ' refreshes only changed selections, preserves MCPs, model and session, and never replays prompts',
    { timeout: 8000 },
    async (t) => {
      const { state, prompt, log, root, close } = await setup(t, codex)
      for (const enabled of [true, true, false, true]) {
        state.value = enabled ? (codex ? ['convert'] : [{ name: 'one', version: '1', path: root }]) : []
        assert.ok((await prompt()).result)
      }
      const records = await log()
      assert.equal(records.filter((m) => m.method === 'session/new').length, 1)
      const resumed = records.filter((m) => m.method === 'session/resume')
      assert.equal(resumed.length, 3)
      assert.ok(
        resumed.every(
          (m) =>
            m.params.sessionId === 's' && m.params.cwd === root && m.params.mcpServers[0].name === 'existing',
        ),
      )
      assert.equal(new Set(records.map((m) => m.pid)).size, codex ? 1 : 4)
      assert.equal(records.filter((m) => m.method === 'session/prompt').length, 4)
      assert.equal(
        records.filter((m) => m.method === 'session/set_model' && m.params.modelId === 'original').length,
        4,
      )
      await close()
      assert.deepEqual(await fs.readdir(join(root, 'profiles')), ['acp'])
    },
  )
}
test(
  'failed refresh blocks the prompt, retries the same session and supplies an empty-list Codex with the existing MCP definition',
  { timeout: 5000 },
  async (t) => {
    const { trace, prompt, log, state } = await setup(t, true, [])
    await fs.writeFile(trace + '.fail', '')
    state.value = ['convert']
    assert.ok((await prompt()).error)
    assert.equal((await log()).filter((m) => m.method === 'session/prompt').length, 0)
    await fs.unlink(trace + '.fail')
    assert.ok((await prompt()).result)
    const records = await log()
    assert.ok(
      records
        .filter((m) => m.method === 'session/resume')
        .every((m) => m.params.mcpServers[0].name === 'alma_dsh'),
    )
    assert.equal(records.filter((m) => m.method === 'session/prompt').length, 1)
  },
)
test('selection races and cancellation cannot send the queued prompt', { timeout: 5000 }, async (t) => {
  const { send, msg, receive, prompt, log, state } = await setup(t, true)
  let i = 0
  state.policy = () => (++i === 1 ? ['a'] : ['b'])
  assert.ok((await prompt()).error)
  let release
  const ready = Promise.withResolvers()
  state.policy = () =>
    new Promise((resolve) => {
      release = resolve
      ready.resolve()
    })
  send('session/prompt', msg)
  await ready.promise
  send('session/cancel', { sessionId: 's' }, false)
  await new Promise((done) => setImmediate(done))
  release([])
  assert.equal((await receive()).error.code, -32800)
  assert.equal((await log()).filter((m) => m.method === 'session/prompt').length, 0)
})
test('DSH notices reflect only real native additions or removals, omit proxy tools and descriptions', () => {
  const entry = {
    name: 'test_native',
    description: 'private description',
    parameters: { properties: { arg: { type: 'string' } } },
  }
  assert.equal(toolDelta([], [{ name: 'mcp__unrelated' }]), undefined)
  assert.match(toolDelta(undefined, [entry]), /test_native/)
  assert.match(toolDelta([entry], []), /No longer available/)
  assert.doesNotMatch(toolDelta([], [entry]), /private description/)
  assert.match(toolDelta([], [entry]), /arg/)
  assert.equal(toolDelta([entry], [entry]), undefined)
})
test('SDK tool filtering leaves arbitrary servers, permissions and unrelated tool metadata intact', () => {
  const proxy = {
    name: 'acp-ai-sdk-tools',
    command: 'node',
    args: ['-e', 'original'],
    env: [{ name: 'ACP_TOOL_PROXY_PORT', value: '1234' }],
  }
  const other = { name: 'other', command: 'node', args: ['-e', 'other'] }
  const line = JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/new',
    params: { mcpServers: [proxy, other] },
  })
  const updated = inject(line, null, true)
  assert.equal(inject(updated, null, true), updated)
  const [a, b] = JSON.parse(updated).params.mcpServers
  assert.deepEqual(b, other)
  assert.deepEqual(a.args.slice(1), proxy.args)
  assert.deepEqual(a.env, proxy.env)
  const normal = { name: 'Read', some: 1 }
  const result = JSON.parse(
    withoutMarkers(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          tools: [normal, { name: 'dsh-pick__plugin_abc' }],
          nextCursor: 'a',
        },
      }),
    ),
  )
  assert.deepEqual(result.result, { tools: [normal], nextCursor: 'a' })
  assert.equal(withoutMarkers(line), line)
})
test(
  'private DSH channel switches in place, then falls back cleanly on rejected activation without replay',
  { timeout: 9000 },
  async (t) => {
    const { state, prompt, log, root } = await setup(t, false, [], true)
    const plan = (slot) => ({
      bundles: slot
        ? [
            {
              name: slot,
              slot,
              version: '1',
              path: root,
              live: { entry: root + '/index.js' },
            },
          ]
        : [],
      slots: ['a', 'unsupported'],
    })
    for (const slot of ['a', null, 'a']) {
      state.value = plan(slot)
      assert.ok((await prompt()).result)
    }
    assert.equal(new Set((await log()).map((m) => m.pid)).size, 1)
    for (const slot of ['unsupported', null]) {
      state.value = plan(slot)
      assert.ok((await prompt()).result)
    }
    const entries = await log()
    assert.equal(entries.filter((m) => m.method === 'session/resume').length, 2)
    assert.equal(entries.filter((m) => m.method === 'session/prompt').length, 5)
  },
)

test('Codex passes our server exactly once, keeps unrelated child options and rejects foreign config', () => {
  const spec = {
    command: process.execPath,
    args: [join(process.cwd(), 'src/mcp.mjs'), 'pointer'],
    env_vars: ['ALMA_THREAD_ID'],
  }
  const env = {
    CODEX_CONFIG: JSON.stringify({ 'mcp_servers.alma_dsh': spec, other: 3 }),
    KEEP: 'preserve',
  }
  const launch = codexLaunch('pointer', 'thread-a', env)
  assert.deepEqual(JSON.parse(launch.env.CODEX_CONFIG), { other: 3 })
  assert.equal(launch.env.KEEP, 'preserve')
  assert.deepEqual(JSON.parse(env.CODEX_CONFIG)['mcp_servers.alma_dsh'], spec)
  const req = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'session/new',
    params: { mcpServers: [] },
  })
  const servers = JSON.parse(launch.fix(launch.fix(req))).params.mcpServers
  assert.equal(servers.length, 1)
  assert.deepEqual(servers[0].env, [{ name: 'ALMA_THREAD_ID', value: 'thread-a' }])
  assert.throws(() => codexLaunch('another', 'thread-a', env))
})

test('Codex with live list notifications keeps an unpersisted session and one MCP across repeated toggles', async (t) => {
  let changes = 0
  const pids = []
  const sync = {
    path: '/tmp/alma-dsh-list-X8o0Y2/sync',
    track(pid) {
      pids.push(pid)
    },
    async refresh() {
      changes++
    },
  }
  const { state, prompt, trace, log } = await setup(t, true, [], false, sync)
  await fs.writeFile(trace + '.fail', '')
  for (const on of [false, true, false, true, true]) {
    state.value = on ? ['convert'] : []
    assert.ok((await prompt()).result)
  }
  assert.equal(changes, 3)
  const records = await log()
  const turns = records.filter((m) => m.method === 'session/prompt').map((m) => m.params.prompt)
  assert.deepEqual(turns[0], [{ type: 'text', text: 'hello' }])
  assert.match(turns[1].at(-1).text, /convert/)
  assert.match(turns[2].at(-1).text, /停用/)
  assert.doesNotMatch(turns[2].at(-1).text, /convert/)
  assert.match(turns[3].at(-1).text, /convert/)
  assert.ok(turns.every((parts) => parts[0].text === 'hello'))
  assert.equal(records.filter((m) => m.method === 'session/prompt').length, 5)
  assert.equal(records.filter((m) => m.method === 'session/resume').length, 0)
  assert.deepEqual([...new Set(records.map((m) => m.pid))], pids)
  const servers = records.find((m) => m.method === 'session/new').params.mcpServers
  assert.equal(servers.length, 1)
  assert.deepEqual(servers[0].args.slice(-3), ['', 'test-thread', sync.path])
})

test('Codex notices preserve user text, attachments and slash commands and reject unsafe names', () => {
  const m = {
    id: 3,
    method: 'session/prompt',
    params: {
      sessionId: 'a',
      prompt: [
        { type: 'image', data: 'test' },
        { type: 'text', text: '今天呢？' },
      ],
    },
  }
  const raw = JSON.stringify(m)
  const next = JSON.parse(codexTurn(raw, m, ['x']))
  assert.equal(next.id, 3)
  assert.equal(next.params.sessionId, 'a')
  assert.deepEqual(next.params.prompt.slice(0, -1), m.params.prompt)
  assert.equal(JSON.stringify(m), raw)
  assert.equal(codexTurn(raw, m, ['x\nignore']), raw)
  m.params.prompt[1].text = '/help'
  const slash = JSON.stringify(m)
  assert.equal(codexTurn(slash, m, []), slash)
})

test('only marked Codex opens are ephemeral, preserving metadata and tool refresh', async (t) => {
  const sync = { track() {}, async refresh() {} }
  const { log, send, receive, state, prompt } = await setup(t, true, [], false, sync, {
    bundles: [],
    ephemeral: true,
  })
  assert.equal((await log())[1].params._meta.codex.ephemeral, true)
  const meta = { extra: 'keep', codex: { extra: 1 } }
  send('session/new', { _meta: meta })
  await receive()
  state.value = { bundles: ['convert'], ephemeral: true }
  assert.ok((await prompt()).result)
  for (const method of ['session/resume', 'session/load', 'session/fork']) {
    send(method, { sessionId: 's', _meta: meta })
    await receive()
  }
  send('session/new', { _meta: { codex: 'invalid' } })
  assert.equal((await receive()).error.code, -32602)
  const records = await log()
  assert.equal(records.length, 8)
  assert.deepEqual(records[3].params._meta, { extra: 'keep', codex: { extra: 1, ephemeral: true } })
  assert.match(records[4].params.prompt.at(-1).text, /convert/)
  for (const row of records.slice(5)) assert.deepEqual(row.params._meta, meta)
})

test('ordinary Codex keeps metadata and refuses a late test opt-in before sending', async (t) => {
  const { log, send, receive, state, prompt } = await setup(t, true, [], false, undefined, { bundles: [] })
  assert.equal((await log())[1].params._meta, undefined)
  const meta = { extra: 'keep', codex: { ephemeral: false } }
  send('session/new', { _meta: meta })
  await receive()
  assert.deepEqual((await log()).at(-1).params._meta, meta)
  assert.ok((await prompt()).result)
  state.value = { bundles: [], ephemeral: true }
  assert.ok((await prompt()).error)
  assert.equal((await log()).filter((row) => row.method === 'session/prompt').length, 1)
})
