import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { listSync, relaySync } from '../src/catalog-sync.mjs'
import { ApiCalls } from '../src/api-calls.mjs'
import { bindApiCatalog } from '../src/api-catalog.mjs'
import { selectedCatalog } from '../src/send.mjs'

test('stdio announces only changes, waits for tools/list and retries a missed notification', async (t) => {
  const relay = relaySync()
  let tools = [],
    changes = 0
  const server = listSync(
    relay.path,
    async () => ({ tools }),
    () => {
      changes++
      if (changes !== 1) setImmediate(() => server.listed(tools))
    },
    45,
  )
  t.after(() => {
    server.close()
    relay.close()
  })
  server.listed([])
  await relay.refresh()
  assert.equal(changes, 0)
  tools = [{ name: 'check' }]
  await relay.refresh()
  await delay(10)
  await relay.refresh()
  await relay.refresh()
  assert.equal(changes, 2)
  tools = []
  await relay.refresh()
  assert.equal(changes, 3)
})

const prefix = 'plugin--alma-dsh-compat--'
const tool = prefix + 'counter'
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-declare-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const row = { id: 'a', model: 'p:m', isIncognito: false, tools: ['Read'] }
  const events = { on: () => ({ dispose() {} }) }
  const api = async (path, body) => {
    assert.equal(path, 'threads/a')
    if (body) row.tools = body.tools
    return structuredClone(row)
  }
  const c = {
    root,
    alma: { events, logger: { warn: () => {} } },
    live: new Map([['pkg', { slot: 'slot', definitions: [{ name: 'counter' }, { name: 'unseen' }] }]]),
    apiCalls: new ApiCalls(events, async () => api),
  }
  c.apiCalls.watch('counter')
  c.apiCalls.watch('unseen')
  const open = () => {
    const h = bindApiCatalog(c, async () => api)
    t.after(() => h.dispose())
  }
  return { root, row, c, open }
}
test('recover pending catalog rollback after shutdown without overwriting a newer selection', async (t) => {
  for (const changed of [true, false]) {
    const { root, row, open } = setup(t)
    const dir = join(root, 'catalog-rollback')
    mkdirSync(dir)
    const staged = ['Read', tool]
    row.tools = changed ? ['Glob'] : staged
    const file = join(dir, 'a.json')
    writeFileSync(file, JSON.stringify({ original: ['Read'], staged }))
    open()
    await delay(10)
    assert.deepEqual(row.tools, changed ? ['Glob'] : ['Read'])
    assert.ok(!existsSync(file))
  }
})

test('per-turn tools need neither past invocations nor snapshots, even after a model switch', () => {
  const row = { tools: ['Read', 'Glob'], model: 'a:m' }
  const peers = [
    { id: 'notes__read', serverName: 'notes' },
    { id: 'other__read', serverName: 'other' },
  ]
  assert.deepEqual(selectedCatalog(row, peers), { tools: row.tools, enabledMCPServerIds: [] })
  row.tools = [tool, 'notes__read']
  const request = selectedCatalog(row, peers)
  row.tools.length = 0
  row.model = 'b:n'
  assert.deepEqual(request, { tools: [tool, 'notes__read'], enabledMCPServerIds: ['notes'] })
  assert.deepEqual(selectedCatalog(row, peers), { tools: [], enabledMCPServerIds: [] })
  assert.throws(() => selectedCatalog({ tools: '__auto__' }))
})

test('orphan cleanup verifies installation, directory identity, symlinks, and live owner/child', async (t) => {
  const { ownTemp, reapTemps } = await import('../src/temp-owner.mjs')
  const { spawnSync } = await import('node:child_process')
  const fs = await import('node:fs')
  const root = mkdtempSync(join(tmpdir(), 'dsh-reap-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const profiles = join(root, 'agent', 'profiles')
  mkdirSync(profiles, { recursive: true })
  const external = mkdtempSync(join(root, 'other-'))
  const cases = [root, root, profiles, root, root, root, root].map((base, n) =>
    mkdtempSync(join(base, n === 2 ? 'alma-' : n === 3 ? 'alma-dsh-list-' : 'alma-dsh-')),
  )
  const [unknown, live, dead, unused, moved, other, child] = cases
  ownTemp(live, root)
  fs.symlinkSync(external, join(dead, 'linked'))
  fs.symlinkSync(external, join(root, 'alma-dsh-zzzzzz'))
  const script =
    "import {ownTemp} from './src/temp-owner.mjs'; const [root,dead,unused,moved,other,child,external]=process.argv.slice(1);for(const d of [dead,unused,moved])ownTemp(d,root);ownTemp(other,external);ownTemp(child,root)(process.ppid);process.kill(process.pid,'SIGKILL')"
  const result = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    script,
    root,
    dead,
    unused,
    moved,
    other,
    child,
    external,
  ])
  assert.equal(result.signal, 'SIGKILL')
  const marker = '.alma-dsh-owner-v1'
  fs.copyFileSync(join(unused, marker), join(moved, marker))
  assert.equal(await reapTemps(root, root), 2)
  assert.equal(await reapTemps(root, root), 0)
  for (const d of [unknown, live, moved, other, external, child]) assert.ok(existsSync(d))
  for (const d of [dead, unused]) assert.ok(!existsSync(d))
})
