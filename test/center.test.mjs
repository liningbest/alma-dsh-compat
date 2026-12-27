import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { gzipSync } from 'node:zlib'
import { pack } from 'tar-stream'
import { Center } from '../src/center.mjs'
import { unpack, inside, checkName } from '../src/archive.mjs'
import { Catalog } from '../src/catalog.mjs'
const ext = resolve('dist/alma-dsh-compat')
async function temp(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'dsh-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}
async function sample(t, name, code) {
  const dir = await temp(t)
  await fs.writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name,
      version: '1.0.0',
      main: 'main.mjs',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }),
  )
  await fs.writeFile(join(dir, 'main.mjs'), code)
  await fs.writeFile(join(dir, 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: name, name }] }]))
  return dir
}
async function setup(t) {
  const storage = await temp(t)
  const tools = new Map()
  const c = new Center({
    extensionPath: ext,
    globalStoragePath: storage,
    logger: console,
    tools: {
      register(name, definition) {
        tools.set(name, definition)
        return { dispose: () => tools.delete(name) }
      },
    },
  })
  await c.start()
  t.after(() => c.close())
  const stage = (path) => c.request({ action: 'inspect', path })
  const install = (d, mode = 'native', trust = true) =>
    c.request({ action: 'install', token: d.slot, mode, trust, enabled: true })
  return { c, tools, stage, install }
}
const plugin =
  'export function apply(ctx){ctx.tools.register({name:"math",parameters:{type:"object"},execute:({x})=>x+1})}'
test('market separates scan and actual sample coverage', () => {
  const c = new Catalog(ext)
  assert.equal(c.list().total, 17549)
  for (const [mode, total] of Object.entries({
    tested: 9,
    native: 1041,
    convert: 276,
    agent: 369,
    other: 15863,
  }))
    assert.equal(c.list({ mode }).total, total)
  assert.equal(c.list({ q: 'dsh-table-ingest', mode: 'tested' }).rows[0].id, 10072)
  assert.throws(() => c.item(16845))
})

test('backend approvals are searchable, version-specific and separate from full sample tests', async () => {
  const c = new Catalog(ext)
  const approvals = JSON.parse(await fs.readFile('data/backend-registrations.json', 'utf8'))
  assert.equal(approvals.length, 145)
  assert.equal(new Set(approvals.map((r) => r.pkg)).size, approvals.length)
  for (const approval of approvals) {
    const row = c.item(approval.id)
    for (const key of ['pkg', 'version', 'url', 'sha', 'mode', 'source', 'methods'])
      assert.equal(row[key], approval[key])
    assert.equal(row.reason, undefined)
    assert.equal(row.example, undefined)
    assert.equal(row.review, '注册通过')
    assert.match(row.risk, /仅验证后端注册/)
  }
  assert.equal(c.list({ q: '@local/dsh-bookshelf' }).rows[0].pkg, '@local/dsh-bookshelf')
})

test('converted bundles retain chat tools but never run DSH panel handlers', async (t) => {
  const { c, stage, install, tools } = await setup(t)
  const draft = await stage(
    await sample(
      t,
      'mixed-panel',
      `
    export const inject = ['tools', 'webServer']
    export function apply(ctx) {
      ctx.effect(() => ctx.webServer.register({
        kind: 'prefix', path: '/demo', handler() { throw Error('do not serve') }
      }))
      ctx.webServer.register({ kind: 'exact', path: '/icon', resource() { throw Error('do not read') } })
      ctx.tools.register({name:'list_styles', execute:()=>['blue','green']})
    }
  `,
    ),
  )
  assert.equal(draft.mode, 'convert')
  await install(draft, 'convert')
  assert.deepEqual(await tools.get('list_styles').execute({}), ['blue', 'green'])
  const warnings = c.live.get(draft.name).guide.warnings
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /已跳过 DSH 网页路由/)
  await c.request({ action: 'configure', name: draft.name, mode: 'convert', enabled: false })
  assert.equal(tools.size, 0)
})

test('optional web injections stay inactive and an unsupported web service cannot produce a false success', async (t) => {
  const { stage, install, tools } = await setup(t)
  const optional = await stage(
    await sample(
      t,
      'optional-panel',
      `
    export function apply(ctx) {
      ctx.inject(['webServer'], () => { throw Error('UI-only startup') })
      ctx.tools.register({name: 'probe', execute:()=>!!ctx.get('webServer')})
    }
  `,
    ),
  )
  await install(optional, 'convert')
  assert.equal(await tools.get('probe').execute({}), false)
  for (const [name, code] of [
    ['no-tools', "ctx.webServer.register({kind:'exact',path:'/only',handler(){}})"],
    ['no-ws', 'ctx.webServer.registerUpgrade({})'],
    ['invalid-route', "ctx.webServer.register({path:'/only'})"],
  ]) {
    const draft = await stage(
      await sample(
        t,
        name,
        `
      export const inject=['webServer']
      export function apply(ctx) { ${code} }
    `,
      ),
    )
    await assert.rejects(install(draft, 'convert'), /网页路由|registerUpgrade/)
  }
  assert.equal(tools.size, 1)
})

test('directory-aware commands and tools resolve the same verified directory and respect cancellation', async (t) => {
  const { c, stage, install, tools } = await setup(t)
  const draft = await stage(
    await sample(
      t,
      'directory-aware',
      `
    export const inject=['tools','workingDirectory','commands']
    export function apply(ctx) {
      async function where({agent, signal}) {
        const cwd = await ctx.workingDirectory.ensure(agent, signal)
        return [cwd, ctx.workingDirectory.get(agent.session), agent.session.header.cwd]
      }
      ctx.commands.register({name:'pwd',handler:where})
      ctx.tools.register({name:'read_cwd', execute:(_, exec)=>where(exec)})
      ctx.tools.register({name:'aborted', execute:(_, exec)=>ctx.workingDirectory.ensure(exec.agent,AbortSignal.abort())})
    }
  `,
    ),
  )
  await install(draft)
  const [a, b] = await Promise.all(['cmd_pwd', 'read_cwd'].map((id) => tools.get(id).execute({})))
  assert.deepEqual(a, b)
  assert.deepEqual(a, [a[0], a[0], a[0]])
  assert(a[0].startsWith(join(c.root, 'work') + '/'))
  await assert.rejects(tools.get('aborted').execute({}), /aborted/i)
})

test('reject traversal, symlinks and bundled dependencies', async (t) => {
  const dir = await temp(t)
  for (const s of ['../bad', '/tmp/file', 'a/../b', 'C:\\foo']) assert.throws(() => inside(dir, s))
  for (const n of ['@foo/../../x', 'file:abc', '@foo', 'CONSTRUCTOR']) assert.throws(() => checkName(n))
  for (const h of [
    { name: 'p/../x' },
    { name: 'p/node_modules/a.js' },
    { name: 'p/x', type: 'symlink', linkname: '/tmp' },
  ]) {
    const tar = pack()
    tar.entry(h, Buffer.alloc(0))
    tar.finalize()
    const chunks = []
    for await (const chunk of tar) chunks.push(chunk)
    await assert.rejects(unpack(gzipSync(Buffer.concat(chunks)), dir))
  }
})
test('no module execution before explicit trust or after a cancelled draft', async (t) => {
  const { stage, install, c } = await setup(t)
  const d = await stage(await sample(t, 'demo', 'throw Error("executed")'))
  await assert.rejects(install(d, 'native', false), /信任/)
  await c.request({ action: 'cancel', token: d.slot })
  await assert.rejects(install(d), /过期/)
})
test('failed update rolls back and duplicate names never overwrite an active tool', async (t) => {
  const { c, stage, install, tools } = await setup(t)
  await install(await stage(await sample(t, 'demo', plugin)))
  assert.equal(await tools.get('math').execute({ x: 1 }), 2)
  await assert.rejects(
    install(await stage(await sample(t, 'demo', 'export function apply(){throw Error("broken")}'))),
    /broken/,
  )
  await assert.rejects(install(await stage(await sample(t, 'another', plugin))), /重名/)
  assert.equal(await tools.get('math').execute({ x: 9 }), 10)
  await c.request({ action: 'remove', name: 'demo' })
  assert.equal(tools.size, 0)
})
test('agent configuration is reversible and preserves user model settings', async (t) => {
  const { c, stage, install, tools } = await setup(t)
  await install(await stage(await sample(t, 'demo', plugin)), 'agent')
  const f = join(c.profile, 'cordis.patch.yml')
  await fs.writeFile(f, '# owned by the user\n[]')
  assert.equal(tools.size, 0)
  await c.request({ action: 'configure', mode: 'native', name: 'demo', enabled: true })
  assert.equal(tools.size, 1)
  assert.equal(await fs.readFile(f, 'utf8'), '# owned by the user\n[]')
  assert.deepEqual(JSON.parse(await fs.readFile(join(c.profile, 'package.json'))).dependencies, {})
})

test('desktop API discovery only accepts a unique pid file from our native parent', async (t) => {
  const { endpoint } = await import('../src/host.mjs')
  const root = await temp(t)
  const storage = join(root, 'plugin-global-storage', 'alma-dsh-compat')
  await fs.writeFile(join(root, 'native-server-23001.pid'), '4321\n')
  await fs.writeFile(join(root, 'native-server-99999.pid'), '1234\n')
  await fs.writeFile(join(root, 'native-server-23999.pid'), '1234\n/path\n123\n')
  assert.equal(await endpoint(storage, 1234), 'http://127.0.0.1:23999')
  await fs.writeFile(join(root, 'native-server-23002.pid'), '1234\n')
  await assert.rejects(endpoint(storage, 1234), /多个匹配/)
})

test(
  'MCP stdio uses live workers and revokes cached tools on disable, update and disconnect',
  { timeout: 15000 },
  async (t) => {
    const { spawn } = await import('node:child_process')
    const { createInterface } = await import('node:readline')
    const { pointer } = await import('../src/bridge.mjs')
    const { c, stage, install } = await setup(t)
    const folder = await sample(t, 'demo', plugin)
    await install(await stage(folder))
    await c.setBridge(true)
    const child = spawn(process.execPath, [join(ext, 'mcp.mjs'), pointer(c)], {
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    t.after(() => child.kill())
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    let id = 0
    async function invoke(method, params = {}) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id: ++id }) + '\n')
      const msg = JSON.parse((await lines.next()).value)
      assert.equal(msg.id, id)
      return msg.result
    }
    const call = () => invoke('tools/call', { name: 'math', arguments: { x: 4 } })
    const share = (enabled) => c.request({ action: 'share', name: 'demo', enabled, confirm: true })
    assert.equal(
      (await invoke('initialize', { protocolVersion: '2025-03-26' })).protocolVersion,
      '2025-03-26',
    )
    assert.deepEqual(await invoke('tools/list'), { tools: [] })
    await assert.rejects(c.request({ action: 'share', name: 'demo', enabled: true }))
    await share(true)
    assert.equal((await invoke('tools/list')).tools[0].name, 'math')
    assert.equal((await call()).content[0].text, '5')
    await share(false)
    assert.equal((await call()).isError, true)
    await share(true)
    await c.request({ action: 'configure', name: 'demo', mode: 'native', enabled: false })
    assert.equal((await call()).isError, true)
    await c.request({ action: 'configure', name: 'demo', mode: 'native', enabled: true })
    assert.equal((await call()).content[0].text, '5')
    await install(await stage(folder))
    assert.equal((await call()).isError, true)
    await share(true)
    await c.setBridge(false)
    assert.deepEqual(await invoke('tools/list'), { tools: [] })
    assert.equal((await call()).isError, true)
    await c.setBridge(true)
    assert.equal((await call()).content[0].text, '5')
  },
)
test('Codex override is idempotent, scoped, preserves existing settings and rejects conflicts', async (t) => {
  const { configureBridge } = await import('../src/access.mjs')
  const { c } = await setup(t)
  const provider = {
    id: 'codex-acp',
    type: 'acp',
    acpCommand: 'codex-acp',
    enabled: true,
    acpMcpServerIds: ['original'],
    acpEnv: { LANG: 'zh', CODEX_CONFIG: '{"foo":1}' },
  }
  const original = structuredClone(provider)
  let updates = 0
  async function api(path, body, method) {
    if (path === 'providers') return [structuredClone(provider)]
    assert.equal(path, 'providers/codex-acp')
    assert.equal(method, 'PUT')
    assert.deepEqual(Object.keys(body), ['acpEnv'])
    updates++
    return Object.assign(provider, body)
  }
  await configureBridge(c, true, api)
  await configureBridge(c, true, api)
  assert.equal(updates, 1)
  assert.equal(JSON.parse(provider.acpEnv.CODEX_CONFIG)['mcp_servers.alma_dsh'].command, process.execPath)
  await configureBridge(c, false, api)
  assert.deepEqual(provider, original)
  for (const raw of [
    'not-json',
    '{"mcp_servers.alma_dsh":{}}',
    '{"mcp_servers":{"alma_dsh":{"command":"user"}}}',
  ]) {
    provider.acpEnv.CODEX_CONFIG = raw
    await assert.rejects(configureBridge(c, true, api))
    assert.equal(provider.acpEnv.CODEX_CONFIG, raw)
  }
})
test('ordinary tool activation keeps existing selections and refuses stale or ACP destinations', async (t) => {
  const { enableTools, context } = await import('../src/access.mjs')
  const { c, stage, install } = await setup(t)
  await install(await stage(await sample(t, 'demo', plugin)))
  let current = { id: 'abc', model: 'normal:model', tools: ['Search'] }
  c.alma.chat = { getActiveThread: async () => current }
  const api = async (path, data) => {
    if (path === 'settings') return {}
    if (path === 'providers')
      return [
        { type: 'custom', id: 'normal', enabled: true, models: ['model'] },
        { id: 'codex-acp', type: 'acp', acpCommand: 'codex-acp', enabled: true },
      ]
    if (path === 'threads/abc') return Object.assign(current, data)
    if (path === 'threads') return { id: 'new' }
    if (path === 'threads/new') return data
    throw Error(path)
  }
  const input = { id: current.id, model: current.model }
  await enableTools(c, input, api)
  await enableTools(c, input, api)
  assert.deepEqual(current.tools, ['Search', 'plugin--alma-dsh-compat--math'])
  await assert.rejects(enableTools(c, { ...input, id: 'stale' }, api))
  current.model = 'codex-acp:model'
  assert.equal((await context(c, api)).kind, 'codex')
  await assert.rejects(enableTools(c, { id: current.id, model: current.model }, api))
  assert.equal((await enableTools(c, { action: 'newChat', model: 'normal:model' }, api)).id, 'new')
})
test(
  'macOS file prompts give a bounded actionable error before plugin execution',
  { skip: process.platform !== 'darwin' },
  async () => {
    const { withFileCheck } = await import('../src/runtime.mjs')
    const { homedir } = await import('node:os')
    const args = { file: join(homedir(), 'Desktop', 'demo.csv') }
    let calls = 0
    const run = () => ++calls
    await assert.rejects(
      withFileCheck(args, null, run, () => new Promise(() => {}), 10),
      /超时.*macOS/,
    )
    await assert.rejects(
      withFileCheck(args, null, run, async () => {
        throw Object.assign(Error(), { code: 'EPERM' })
      }),
      /拒绝.*macOS/,
    )
    assert.equal(calls, 0)
    assert.equal(await withFileCheck(args, null, run, async () => {}), 1)
  },
)

test('ACP relay limits changes to session setup and keeps existing tools, unicode and approvals intact', async () => {
  const { inject, relay } = await import('../src/acp.mjs')
  const server = { name: 'alma_dsh', command: '/node', args: [], env: [] }
  const original = { name: 'existing', type: 'http', url: 'https://example.com' }
  const line = (method, servers = [original]) =>
    JSON.stringify({ id: 1, jsonrpc: '2.0', method, params: { cwd: '/示例', mcpServers: servers } })
  for (const verb of ['new', 'load', 'resume', 'fork']) {
    const msg = line('session/' + verb)
    const updated = inject(msg, server)
    assert.deepEqual(JSON.parse(updated).params.mcpServers, [original, server])
    assert.equal(inject(updated, server), updated)
  }
  for (const raw of [
    line('session/request_permission'),
    line('session/prompt'),
    line('initialize'),
    line('session/new', [{ name: 'alma_dsh' }]),
    'bad frame',
    '{"id":3,"result":{}}',
  ])
    assert.equal(inject(raw, server), raw)
  const r = relay(server, () => true)
  const chunks = []
  r.on('data', (bytes) => chunks.push(bytes))
  const data = line('session/new') + '\n' + line('session/cancel') + '\n'
  r.write(data.slice(0, 21))
  r.end(data.slice(21))
  await new Promise((ok) => r.on('end', ok))
  assert.equal(
    Buffer.concat(chunks).toString(),
    inject(line('session/new'), server) + '\n' + line('session/cancel') + '\n',
  )
})

function agentsFixture() {
  const make = (id) => ({
    id,
    type: 'acp',
    name: id,
    enabled: true,
    acpCommand: process.execPath,
    acpArgs: ['agent.js', 'two words'],
    acpEnv: { LANG: 'zh' },
    acpMcpServerIds: ['original'],
  })
  const rows = [make('one'), make('two')]
  const api = async (path, data, method) => {
    if (path === 'providers') return structuredClone(rows)
    assert.equal(method, 'PUT')
    assert.deepEqual(Object.keys(data), ['acpCommand', 'acpArgs'])
    const p = rows.find((r) => 'providers/' + r.id === path)
    return structuredClone(Object.assign(p, data))
  }
  return { rows, api, make }
}
test('two ACP providers have separate grants, survive reload and disconnect independently', async (t) => {
  const { configureAgent, restoreLinks } = await import('../src/agents.mjs')
  const { dispatch } = await import('../src/bridge.mjs')
  const { c, stage, install } = await setup(t)
  const { rows, api } = agentsFixture()
  const original = structuredClone(rows)
  await install(await stage(await sample(t, 'demo', plugin)))
  await c.ensureBridge()
  for (const p of rows) await configureAgent(c, p, true, api)
  const [one, two] = rows.map((p) => p.acpArgs[2])
  assert.notEqual(one, two)
  const invoke = (route) =>
    dispatch(c, { route, method: 'tools/call', params: { name: 'math', arguments: { x: 1 } } })
  await c.share({ name: 'demo', provider: 'one', enabled: true, confirm: true })
  assert.equal((await invoke(one)).content[0].text, '2')
  for (const key of [two, 'bad', undefined]) assert.equal((await invoke(key)).isError, true)
  assert.deepEqual(c.observed.get('one').called, ['math'])
  c.links.clear()
  await restoreLinks(c)
  await configureAgent(c, rows[0], true, api)
  assert.equal(rows[0].acpArgs[2], one)
  await c.share({ name: 'demo', provider: 'two', enabled: true, confirm: true })
  await configureAgent(c, rows[0], false, api)
  assert.deepEqual(rows[0], original[0])
  assert.equal((await invoke(one)).isError, true)
  assert.equal((await invoke(two)).content[0].text, '2')
  rows[1].acpArgs.push('--changed')
  await assert.rejects(configureAgent(c, rows[1], false, api), /变动/)
  assert.equal(rows[1].acpArgs.at(-1), '--changed')
})
test('auto-connect is opt-in and only applies to newly added enabled local ACP agents', async (t) => {
  const { discover } = await import('../src/access.mjs')
  const { configureAgent } = await import('../src/agents.mjs')
  const { c, stage, install } = await setup(t)
  const { api, rows, make } = agentsFixture()
  const old = structuredClone(rows)
  await install(await stage(await sample(t, 'demo', plugin)))
  await discover(c, await api('providers'), api)
  assert.deepEqual(rows, old)
  const r = c.get('demo')
  await c.saveRecord(r, { ...r, future: rows.map((p) => p.id) })
  rows.push(
    make('new'),
    { ...make('disabled'), enabled: false },
    { ...make('unknown'), acpCommand: '/not-installed/agent' },
  )
  await discover(c, await api('providers'), api)
  assert.deepEqual(rows.slice(0, 2), old)
  assert.deepEqual([...c.links.keys()], ['new'])
  assert.deepEqual(c.get('demo').agents, ['new'])
  await configureAgent(c, rows[2], false, api)
  await discover(c, await api('providers'), api)
  assert.equal(c.links.size, 0)
})

const stateful = `
let count = 0
export function apply(ctx) {
  const id = crypto.randomUUID()
  for (const name of ['increment','other']) ctx.tools.register({
    name, execute({crash}) {
      if(crash) process.exit(3)
      return {id,count:++count}
    }
  })
}`
for (const mode of ['native', 'convert'])
  test(mode + ' workers isolate threads, Agent switches, grants and faults', async (t) => {
    const { c, stage, install, tools } = await setup(t)
    const { dispatch } = await import('../src/bridge.mjs')
    const dir = await sample(t, 'count', stateful)
    if (mode === 'convert') await fs.writeFile(join(dir, 'client.js'), '')
    await install(await stage(dir), mode)
    c.codexEnabled = true
    c.links.set('new-agent', { token: 'new' })
    c.selection = { ready: true }
    const share = (enabled, provider) =>
      c.request({ action: 'share', name: 'count', enabled, confirm: true, provider })
    await share(true)
    await share(true, 'new-agent')
    let selected = true
    async function call(threadId, route, name = 'increment', args = {}) {
      const result = await dispatch(
        c,
        { threadId, route, method: 'tools/call', params: { name, arguments: args } },
        undefined,
        async () => ({
          id: threadId,
          model: (route ? 'new-agent' : 'codex-acp') + ':model',
          tools: selected ? '__auto__' : [],
        }),
      )
      if (result.isError) throw Error(result.content[0].text)
      return JSON.parse(result.content[0].text)
    }
    assert.equal(c.pool.entries.size, 0)
    const [a, b, a2, d] = await Promise.all([
      call('a'),
      call('b'),
      call('a', undefined, 'other'),
      call('a', 'new'),
    ])
    assert.equal(a.id, a2.id)
    assert.deepEqual([a.count, a2.count].sort(), [1, 2])
    assert.equal(new Set([a.id, b.id, d.id]).size, 3)
    assert.equal(b.count, 1)
    assert.equal(d.count, 1)
    selected = false
    await assert.rejects(call('a'), /未在本会话/)
    selected = true
    assert.deepEqual(await call('a'), { id: a.id, count: 3 })
    await assert.rejects(call('b', undefined, 'increment', { crash: true }), /退出/)
    assert.equal((await call('b')).count, 1)
    assert.deepEqual(await call('a'), { id: a.id, count: 4 })
    await share(false)
    await share(true)
    assert.equal((await call('a')).count, 1)
    assert.deepEqual(await call('a', 'new'), { id: d.id, count: 2 })
    await c.pool.release((e) => e.thread === 'a')
    assert.equal((await call('a', 'new')).count, 1)
    const sdk = (id) => tools.get('increment').execute({}, { threadId: id })
    assert.equal((await sdk('a')).count, 1)
    assert.equal((await sdk('a')).count, 2)
    assert.notEqual((await sdk('')).id, (await sdk('')).id)
    const configure = (globalMemory) =>
      c.request({ action: 'configure', name: 'count', enabled: true, mode, globalMemory })
    await configure(true)
    assert.equal(c.pool.entries.size, 0)
    assert.equal((await call('a')).id, (await call('b', 'new')).id)
    assert.equal((await sdk('')).count, 3)
    await configure(false)
    assert.notEqual((await call('a')).id, (await call('b')).id)
    await c.request({ action: 'remove', name: 'count' })
    assert.equal(c.pool.entries.size, 0)
    c.selection = null
  })
test('session cache bounds, concurrent pinning, expiration and late startup cancellation', async (t) => {
  const { SessionWorkers } = await import('../src/session-workers.mjs')
  const pool = new SessionWorkers({ limit: 2, idleMs: 30 })
  const stopped = []
  let counter = 0
  const open = () => ({
    id: ++counter,
    async stop() {
      stopped.push(this.id)
    },
  })
  const run = (id, fn = (w) => w.id) => pool.run('p', 'a', id, open, fn)
  const a = Promise.withResolvers(),
    b = Promise.withResolvers()
  const slow = run('a', () => a.promise),
    slow2 = run('b', () => b.promise)
  await assert.rejects(run('c'), /并发/)
  b.resolve()
  await slow2
  assert.equal(await run('c'), 3)
  assert.deepEqual(stopped, [2])
  await new Promise((resolve) => setTimeout(resolve, 70))
  assert.deepEqual(stopped, [2, 3])
  assert.equal(await run('a'), 1)
  a.resolve()
  await slow
  await pool.release(() => true)
  assert.deepEqual(stopped, [2, 3, 1])
  const ready = Promise.withResolvers()
  const late = pool.run(
    'p',
    'a',
    'late',
    () => ({ ...open(), ready: ready.promise }),
    () => assert.fail(),
  )
  await pool.release(() => true)
  ready.resolve()
  await assert.rejects(late, /会话已结束/)
})

test('only an Alma plugin refresh qualifies for in-process handoff', async () => {
  const { refreshing } = await import('../src/reload.mjs')
  const frame = (name) => '    at Manager.' + name + ' (file:///Alma/lib/server.mjs:204:150)'
  const stack = (...names) => ['Error', frame('deactivatePlugin'), ...names.map(frame)].join('\n')
  assert.ok(refreshing(stack('deactivateAllPlugins', 'refresh')))
  for (const e of [
    undefined,
    '',
    stack('disablePlugin'),
    stack('uninstallPlugin'),
    stack('deactivateAllPlugins', 'shutdown'),
    stack('refresh'),
  ])
    assert.equal(refreshing(e), false)
})

test('refresh hands off live instances and socket while suspending new bridge calls', async (t) => {
  const { park, resume } = await import('../src/reload.mjs')
  const { dispatch, pointer } = await import('../src/bridge.mjs')
  const { c, tools, stage, install } = await setup(t)
  await install(
    await stage(
      await sample(
        t,
        'refreshable',
        `let n=0;export function apply(ctx){ctx.tools.register({name:"count",parameters:{type:"object"},execute:()=>++n})}`,
      ),
    ),
  )
  await c.setBridge(true)
  await c.request({
    action: 'share',
    name: 'refreshable',
    provider: 'codex-acp',
    enabled: true,
    confirm: true,
  })
  const file = await fs.readFile(pointer(c), 'utf8')
  const sdk = async (id) => tools.get('count').execute({}, { threadId: id })
  const invoke = async () =>
    (await dispatch(c, { threadId: 'b', method: 'tools/call', params: { name: 'count' } })).content[0].text
  assert.equal(await sdk('a'), 1)
  assert.equal(await invoke(), '1')
  for (const n of [2, 3]) {
    await park(c)
    assert.equal(tools.size, 0)
    const wait = invoke()
    assert.equal(await resume({ ...c.alma }), c)
    assert.equal(await wait, String(n))
    assert.equal(await sdk('a'), n)
    assert.equal(await fs.readFile(pointer(c), 'utf8'), file)
    assert.equal(await resume(c.alma), undefined)
  }
  assert.equal(await sdk('b'), 1)
  await c.request({
    action: 'configure',
    name: 'refreshable',
    mode: 'native',
    enabled: true,
    globalMemory: true,
  })
  assert.equal(await sdk('a'), 1)
  await park(c)
  assert.equal(await resume(c.alma), c)
  assert.equal(await sdk('b'), 2)
})

test('stale handoff cannot revive a changed package or revoked grants and expires if unclaimed', async (t) => {
  const { park, resume } = await import('../src/reload.mjs')
  for (const mode of ['package', 'grant', 'expiry']) {
    const { c, tools, stage, install } = await setup(t)
    await install(await stage(await sample(t, 'demo', plugin)))
    await tools.get('math').execute({ x: 2 }, { threadId: 'a' })
    assert.equal(c.pool.entries.size, 1)
    await park(c, mode === 'expiry' ? 10 : 5000)
    if (mode === 'package') await fs.appendFile(join(c.folder(c.get('demo')), 'main.mjs'), '\n// changed')
    if (mode === 'grant') await fs.writeFile(c.registry, '[]')
    if (mode === 'expiry') await new Promise((ok) => setTimeout(ok, 60))
    assert.equal(await resume(c.alma), undefined)
    assert.equal(await c.refreshGate, false)
    assert.equal(c.pool.entries.size, 0)
    assert.equal(tools.size, 0)
  }
})

test('Antigravity request notes reflect the current custom selection, never history or unshared names', async (t) => {
  const { createHash } = await import('node:crypto')
  const hooks = new Map()
  const center = new Center({
    extensionPath: ext,
    globalStoragePath: await temp(t),
    events: {
      on(name, handler) {
        hooks.set(name, handler)
        return { dispose: () => hooks.delete(name) }
      },
    },
  })
  const p = {
    id: 'test-ag',
    enabled: true,
    type: 'acp',
    acpCommand: process.execPath,
    acpArgs: ['relay', 'pointer', 'test-token', '/opt/bin/agy'],
  }
  const stamp = createHash('sha256').update(JSON.stringify([p.acpCommand, p.acpArgs])).digest('hex')
  center.links.set(p.id, { stamp, token: 'test-token' })
  center.selection = { ready: true }
  const row = { id: 'a', model: p.id + ':m', tools: ['Glob'] }
  const parts = Object.freeze([{type: 'text', text:'回程呢？'}])
  let reads=0
  center.apiCalls.getApi = async () => async (path) => {
    reads++
    if (path==='providers') return [p]
    assert.equal(path,'threads/a')
    return row
  }
  for (const name of ['convert', 'private_tool']) {
    center.installed.set(name, { enabled:true, slot:name, mode:'convert', agents:name==='convert'?[p.id]:[] })
    center.live.set(name,{slot:name, definitions:[{name}]})
  }
  const reg=center.apiCalls.watch('convert')
  t.after(()=>reg.dispose())
  const send=async(overrides={})=>{
    const out={}
    await hooks.get('chat.message.willSend')({threadId: 'a',providerId:p.id,model:'m',parts,...overrides},out)
    return out.parts
  }
  for (const enabled of [true,false,true,false,true]) {
    row.tools=['Read','dsh-pick__tool_private_tool',...(enabled?['dsh-pick__tool_convert']:[])]
    const next=await send()
    assert.deepEqual(next.slice(0,-1),parts)
    assert.equal(next.at(-1).text.includes('convert'),enabled)
    assert.equal(next.at(-1).text.includes('停用。'),!enabled)
    assert.doesNotMatch(next.at(-1).text,/private_tool/)
  }
  assert.equal(await send({model:'other'}),undefined)
  assert.equal(await send({parts:[{type:'text',text:'/help'}]}),undefined)
  row.tools='__auto__'
  assert.equal(await send(),undefined)
  row.tools=[]
  p.acpArgs[3]='/opt/bin/another'
  assert.equal(await send(),undefined)
  center.links.set('dsh',{proxyOnly:true})
  center.links.set('codex-acp',{stamp})
  reads=0
  for(const id of ['codex-acp','dsh','unlinked'])assert.equal(await send({providerId:id}),undefined)
  assert.equal(reads,0)
})

test('npm updates preserve catalog association and describe revoked shares without copying trust', async (t) => {
  const { c, stage, install, tools } = await setup(t)
  const row = c.catalog.item(10072)
  const name = row.pkg
  const orig = await sample(t, name, plugin)
  await install(await stage(orig))
  const old = c.get(name)
  // 0.8.0 could lose its catalog id on update. Recover only the same origin.
  Object.assign(old, {
    source: 'npm',
    url: row.url,
    share: true,
    agents: ['another-acp'],
    future: [],
    globalMemory: true,
    env: ['TABLE_TEST'],
    description: 'English',
  })
  const before = (await c.state()).installed[0]
  assert.equal(before.id, row.id)
  assert.equal(before.description, row.description)
  assert.deepEqual(before.purposes, row.purposes)
  assert.equal(c.catalog.listing({ ...old, id: row.id, url: 'https://github.com/other/pkg' }), undefined)
  assert.equal(c.catalog.listing({ ...old, id: row.id, source: 'local' }), undefined)
  const tar = pack()
  tar.entry(
    { name: 'package/package.json' },
    JSON.stringify({ name, version: '1.1.0', main: 'main.mjs', description: 'new English' }),
  )
  tar.entry({ name: 'package/main.mjs' }, plugin.replace('x+1', 'x+2'))
  tar.finalize()
  const bytes = []
  for await (const x of tar) bytes.push(x)
  const buf = gzipSync(Buffer.concat(bytes))
  const { createHash } = await import('node:crypto')
  const integrity = 'sha512-' + createHash('sha512').update(buf).digest('base64')
  const meta = { name, version: '1.1.0', dist: { integrity } }
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.ok(url.startsWith('https://registry.npmjs.org/' + name + '/'))
    return url.endsWith('/latest') ? Response.json(meta) : new Response(buf)
  })
  const inspect = () => c.request({ action: 'inspect', update: name })
  meta.version = '0.9.0'
  await assert.rejects(inspect(), /本地版本更高/)
  meta.version = '1.1.0'
  meta.dist.integrity = 'sha512-failed'
  await assert.rejects(inspect(), /完整性/)
  meta.dist.integrity = integrity
  const d = await inspect()
  assert.equal(d.id, row.id)
  assert.equal(d.description, row.description)
  assert.notEqual(d.sha, row.sha)
  assert.deepEqual(d.replacement.shared, ['codex-acp', 'another-acp'])
  assert.equal(d.replacement.future, true)
  assert.equal(d.replacement.globalMemory, true)
  assert.equal(d.replacement.envCount, 1)
  assert.equal(d.config, undefined)
  await assert.rejects(install(d, 'native', false), /信任/)
  assert.equal(c.get(name), old)
  await install(d)
  const current = c.get(name)
  assert.equal(current.version, meta.version)
  assert.equal(current.id, row.id)
  assert.equal(current.description, row.description)
  assert.deepEqual(current.env, old.env)
  for (const field of ['share', 'agents', 'future', 'globalMemory']) assert.equal(current[field], undefined)
  assert.equal(await tools.get('math').execute({ x: 3 }), 5)
  const state = (await c.state()).updates
  assert.equal(state.items[0].status, '已是最新')
  assert.equal(state.items[0].version, meta.version)
  assert.equal(state.last, 0)
})
