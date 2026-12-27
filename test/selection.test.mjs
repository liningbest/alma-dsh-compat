import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import {
  catalog,
  publish,
  inspectSelection,
  setSelection,
  loadSelection,
  selectionFor,
  marker,
} from '../src/selection.mjs'
import { prepareProfile } from '../src/session-profile.mjs'
import { dispatch } from '../src/bridge.mjs'
import { configureBridge } from '../src/access.mjs'
import { statusKey } from '../src/first-turn.mjs'
const cx = 'codex-acp'
const pick = 'dsh-pick__tool_convert'
const timing = 'dsh-pick__plugin_timing'
async function fixture(t) {
  const root = await fs.mkdtemp(join(tmpdir(), 'selection-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  let calls = 0
  const bin = join(root, 'codex-acp')
  await fs.symlink(process.execPath, bin)
  const c = {
    root,
    agent: join(root, 'agent'),
    alma: { extensionPath: root },
    codexEnabled: true,
    observed: new Map(),
    links: new Map([['other', { token: 'route' }]]),
    errors: new Map(),
    ensureBridge: async () => {},
    syncBridge: async () => {},
    folder: (r) => join(root, r.name),
    installed: new Map([
      ['units', { name: 'units', enabled: true, share: true, agents: ['other'], slot: '1' }],
      ['timing', { name: 'timing', enabled: true, mode: 'agent', version: '1', slot: '2' }],
      ['extra', { name: 'extra', enabled: true, mode: 'agent', version: '1', slot: '3' }],
    ]),
    live: new Map([
      [
        'units',
        { slot: '1', tools: ['convert'], definitions: [{ name: 'convert', execute: async () => ++calls }] },
      ],
    ]),
  }
  const data = {
    providers: [
      {
        id: cx,
        type: 'acp',
        enabled: true,
        acpCommand: bin,
        acpArgs: [],
        acpEnv: { CODEX_CONFIG: '{"keep":1}', KEEP: 'old' },
      },
      {
        id: 'ds',
        type: 'acp',
        enabled: true,
        acpCommand: process.execPath,
        acpArgs: ['--profile', 'acp'],
        acpEnv: { DSH_HOME: c.agent },
      },
    ],
    servers: [],
    settings: { chat: {} },
    a: { id: 'a', model: cx + ':1', tools: [pick] },
    b: { id: 'b', model: 'other:one', tools: ['Read', 'Glob'] },
    d: { id: 'd', model: 'ds:test', tools: [timing] },
  }
  async function api(path, body, method) {
    if (path === 'providers') return structuredClone(data.providers)
    if (path.startsWith('providers/') && method === 'PUT')
      return Object.assign(
        data.providers.find((p) => p.id === path.split('/')[1]),
        body,
      )
    if (path === 'mcp-servers/dsh-pick' && method === 'DELETE') data.servers = []
    if (path === 'mcp-servers' && body) data.servers.push({ ...body, enabled: true })
    if (path.startsWith('mcp-servers')) return data.servers
    if (path === 'mcp-client/tools')
      return { tools: catalog(c).map((r) => ({ serverName: 'dsh-pick', id: 'dsh-pick__' + r.name })) }
    if (path === 'settings') return data.settings
    if (path.startsWith('threads/')) return data[path.split('/')[1]]
    throw Error(path)
  }
  await configureBridge(c, true, api)
  const toggle = (on) => setSelection(c, api, on, (scoped) => configureBridge(c, true, api, scoped, true))
  const run = (threadId, route, method = 'tools/call', custom = api) =>
    dispatch(c, { method, threadId, route, params: { name: 'convert' } }, null, custom)
  return { c, api, data, toggle, run, calls: () => calls }
}
test('separate ACP conversations intersect provider grants and reject stale calls', async (t) => {
  const { c, run, data, toggle, calls } = await fixture(t)
  await toggle(true)
  const [a, b] = await Promise.all([run('a', undefined, 'tools/list'), run('b', 'route', 'tools/list')])
  assert.deepEqual(
    a.tools.map((x) => x.name),
    ['convert'],
  )
  assert.deepEqual(b.tools, [])
  assert.equal((await run('a')).content[0].text, '1')
  data.a.tools = ['Read', 'Glob']
  assert.equal((await run('a')).isError, true)
  data.b.tools = [pick]
  assert.equal((await run('b', 'route')).content[0].text, '2')
  c.installed.get('units').agents = []
  assert.equal((await run('b', 'route')).isError, true)
  c.installed.get('units').agents = ['other']
  assert.equal((await run('a', 'route')).isError, true)
  assert.equal(
    (
      await run('b', 'route', 'tools/call', async () => {
        c.links.delete('other')
        return data.b
      })
    ).isError,
    true,
  )
  assert.equal(calls(), 2)
})
test('automatic, explicit, disabled, isolated and missing thread states', async (t) => {
  const { c, api, run, data, toggle } = await fixture(t)
  await toggle(true)
  for (const [tools, ok] of [
    [null, true],
    ['__auto__', true],
    ['__all__', true],
    [[], false],
    ['__none__', false],
    [[timing], false],
    [['plugin--alma-dsh-compat--convert'], true],
    [[statusKey], false],
  ]) {
    data.a.tools = tools
    assert.equal((await run('a', undefined, 'tools/list')).tools.length, Number(ok))
  }
  c.stagedAuto = new Set(['a'])
  assert.equal(await selectionFor(c, 'a', cx, api), '__auto__')
  data.a.tools = null
  data.settings.chat.defaultToolSelection = 'none'
  assert.equal((await run('a')).isError, true)
  data.a.tools = [pick]
  for (const id of [undefined, '', '../a', 'missing', 'b']) assert.equal((await run(id)).isError, true)
  assert.equal(
    (
      await run('a', undefined, 'tools/call', async () => {
        throw Error('offline')
      })
    ).isError,
    true,
  )
  data.a.metadata = { isolated: true }
  assert.equal((await run('a')).isError, true)
  c.selection.ready = false
  assert.equal((await run('b', 'route')).isError, true)
})
test('selection survives reload and restores owned ACP settings without clearing other fields', async (t) => {
  const { c, api, toggle, data } = await fixture(t)
  const orig = structuredClone(data.providers)
  await toggle(true)
  await toggle(true)
  assert.equal(data.servers.length, 1)
  assert.equal(data.providers[1].acpArgs[2], '--proxy-only')
  assert.deepEqual(JSON.parse(data.providers[0].acpEnv.CODEX_CONFIG)['mcp_servers.alma_dsh'].env_vars, [
    'ALMA_THREAD_ID',
  ])
  c.selection = null
  await loadSelection(c)
  assert.equal((await inspectSelection(c, api, data.providers)).ok, true)
  data.providers[0].acpEnv.KEEP = 'updated'
  orig[0].acpEnv.KEEP = 'updated'
  await toggle(false)
  await toggle(false)
  assert.deepEqual(data.providers, orig)
  assert.equal(data.servers.length, 0)
  assert.equal(c.links.size, 1)
  for (const f of ['picker.json', 'selection.json'])
    await assert.rejects(fs.stat(join(c.root, f)), { code: 'ENOENT' })
})
test('conflicts and a late failure preserve the previous configuration', async (t) => {
  const { c, api, toggle, data } = await fixture(t)
  data.servers.push({ name: 'dsh-pick', config: { command: 'external' } })
  const orig = structuredClone(data)
  await assert.rejects(toggle(true), /未覆盖/)
  assert.deepEqual(data, orig)
  data.servers = []
  await assert.rejects(
    setSelection(c, api, true, async () => {
      throw Error('fail')
    }),
    /fail/,
  )
  assert.deepEqual(data.providers, orig.providers)
  assert.equal(data.servers.length, 0)
  assert.equal(c.links.size, 1)
  assert.ok(!c.selection)
  await assert.rejects(fs.stat(join(c.root, 'picker.json')), { code: 'ENOENT' })
})
test('dedicated DSH profile isolates bundle selection and preserves the source profile', async (t) => {
  const { c, api, toggle, data } = await fixture(t)
  await toggle(true)
  const read = () => dispatch(c, { method: 'profile', threadId: 'd' }, null, api)
  const { bundles } = await read()
  assert.deepEqual(
    bundles.map((b) => b.name),
    ['timing'],
  )
  const dir = join(c.agent, 'profiles', 'acp')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(join(dir, 'cordis.patch.yml'), 'original')
  const p = await prepareProfile(c.agent, bundles)
  const profile = join(c.agent, 'profiles', p.name)
  assert.deepEqual(JSON.parse(await fs.readFile(join(profile, 'package.json'))).dependencies, { timing: '1' })
  assert.equal(await fs.readlink(join(profile, 'node_modules/timing')), bundles[0].path)
  data.d.tools = [pick]
  assert.deepEqual((await read()).bundles, [])
  p.cleanup()
  assert.equal(await fs.readFile(join(dir, 'cordis.patch.yml'), 'utf8'), 'original')
  await assert.rejects(fs.stat(profile), { code: 'ENOENT' })
})
test('MCP picker contains no executable tools and tracks changes', { timeout: 5000 }, async (t) => {
  const { c, toggle } = await fixture(t)
  await toggle(true)
  assert.ok(marker('@scope/name', true).length <= 50)
  const child = spawn(process.execPath, ['src/mcp.mjs', '--picker', join(c.root, 'picker.json')])
  t.after(() => child.kill())
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  async function request(method) {
    child.stdin.write(JSON.stringify({ id: 1, method, params: { name: 'tool_convert' } }) + '\n')
    return JSON.parse((await lines.next()).value).result
  }
  assert.ok((await request('initialize')).capabilities.tools.listChanged)
  assert.equal((await request('tools/list')).tools.length, 3)
  assert.equal((await request('tools/call')).isError, true)
  c.errors.set('timing', 'broken')
  await publish(c)
  assert.deepEqual(
    (await request('tools/list')).tools.map((x) => x.name),
    ['plugin_extra', 'tool_convert'],
  )
})
test('preflight uses live selection and provider grants without executing or bypassing a later revocation', async (t) => {
  const { c, data, run, toggle, calls } = await fixture(t)
  await toggle(true)
  const check = (id = 'b', route = 'route') => run(id, route, 'permission/check')
  assert.deepEqual(await check(), { allowed: false })
  data.b.tools = [pick]
  assert.deepEqual(await check(), { allowed: true })
  assert.deepEqual(await check('a'), { allowed: false })
  assert.deepEqual(await check('b', 'stale'), { allowed: false })
  data.b.tools = []
  assert.equal((await run('b', 'route')).isError, true)
  data.b.tools = [pick]
  c.installed.get('units').agents = []
  assert.deepEqual(await check(), { allowed: false })
  assert.equal(calls(), 0)
})

test('Codex test opt-in requires incognito and the exact current Alma ID', async (t) => {
  const { data, toggle, run } = await fixture(t)
  await toggle(true)
  const read = () => run('a', undefined, 'codexSelection')
  const normal = { bundles: ['convert'] }
  data.a.title = 'Alma workspace and preview guidelines'
  data.a.metadata = { almaDshCodexTest: 'ephemeral:a' }
  for (const flag of [undefined, false, 'true']) {
    data.a.isIncognito = flag
    assert.deepEqual(await read(), normal)
  }
  data.a.isIncognito = true
  for (const tag of [undefined, true, 'ephemeral:b', 'ephemeral:a ']) {
    data.a.metadata.almaDshCodexTest = tag
    assert.deepEqual(await read(), normal)
  }
  data.a.metadata.almaDshCodexTest = 'ephemeral:a'
  assert.deepEqual(await read(), { ...normal, ephemeral: true })
  assert.equal((await run('a')).content[0].text, '1')
  data.a.tools = []
  assert.deepEqual(await read(), { bundles: [], ephemeral: true })
  data.a.model = 'other:1'
  assert.deepEqual(await read(), { bundles: [] })
})
