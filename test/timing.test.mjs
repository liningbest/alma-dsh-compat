import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { prepareProfile } from '../src/session-profile.mjs'
import { restoreTiming } from '../src/timing-state.mjs'

const row = (turn, sessionId = 'a') => ({
  turn,
  sessionId,
  startedAt: 5,
  endedAt: 125,
  elapsedMs: 120,
  llmMs: 80,
  ttftMs: 30,
  decodeMs: 50,
  toolMs: 10,
  otherMs: 30,
  model: 'm',
  toolBreakdown: { example: 10 },
  tokens: 20,
})
const empty = () => ({ turns: new Map(), maxTurns: 8, lastTurn: 0 })
test('only complete records for this session count, once per turn', () => {
  const fold = empty()
  const records = [
    null,
    row(0),
    row(1),
    row(1),
    row(2, 'another'),
    { ...row(3), elapsedMs: -5 },
    { ...row(4), endedAt: null },
    { ...row(5), tokens: NaN },
    row(6, 'unknown'),
  ]
  restoreTiming(fold, 'unknown', records)
  assert.equal(fold.turns.size, 0)
  restoreTiming(fold, 'a', records)
  restoreTiming(fold, 'a', records)
  assert.deepEqual([...fold.turns.keys()], [1])
  assert.equal(fold.lastTurn, 1)
  assert.equal(fold.turns.get(1).stored, true)
  assert.equal(fold.turns.get(1).toolBreakdown.example, 10)
})
test('old records respect the memory cap without overwriting live turns', () => {
  const fold = empty()
  fold.turns.set(11, { live: true })
  fold.lastTurn = 11
  restoreTiming(fold, 'a', [row(11), ...Array.from({ length: 10 }, (_, i) => row(i + 1))])
  assert.deepEqual([...fold.turns.keys()], [11, 10, 9, 8, 7, 6, 5, 4])
  assert.equal(fold.turns.get(11).live, true)
})
async function setup(t) {
  const home = await fs.mkdtemp(join(tmpdir(), 'timing-test-'))
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  await fs.mkdir(join(home, 'profiles/acp'), { recursive: true })
  await fs.writeFile(join(home, 'profiles/acp/cordis.patch.yml'), '[]')
  const bundle = { name: 'dsh-answer-timing', version: '1.0.1', path: join(home, 'package') }
  const open = async () => {
    const p = await prepareProfile(home, [bundle], true)
    t.after(p.cleanup)
    return join(home, 'profiles', p.name, 'node_modules', bundle.name)
  }
  return { home, bundle, open }
}
test('unrecognized timing builds keep their original load path', async (t) => {
  const { bundle, open } = await setup(t)
  await fs.mkdir(bundle.path)
  await fs.writeFile(join(bundle.path, 'index.js'), 'other')
  assert.equal(await fs.readlink(await open()), bundle.path)
})
test(
  'real dsh-answer-timing survives reload, skips unmeasured turns and does not write summaries twice',
  { skip: !process.env.TGZ_CACHE },
  async (t) => {
    const { home, bundle, open } = await setup(t)
    const fixture = JSON.parse(await fs.readFile(new URL('fixtures.json', import.meta.url))).samples.find(
      (x) => x.name === bundle.name,
    )
    const tgz = await fs.readFile(join(process.env.TGZ_CACHE, fixture.id + '.tgz'))
    assert.equal(createHash('sha256').update(tgz).digest('hex'), fixture.sha256)
    execFileSync('tar', ['-xzf', '-', '-C', home], { input: tgz })
    await fs.symlink(resolve('node_modules'), join(home, 'node_modules'), 'dir')
    const original = await fs.readFile(join(bundle.path, 'index.js'), 'utf8')
    const session = { id: 'test-session' }
    const dataDir = join(home, 'timing')
    const ledger = join(dataDir, 'turns.jsonl')
    async function load() {
      const path = await open()
      assert.ok((await fs.lstat(path)).isDirectory())
      const { apply } = await import(pathToFileURL(join(path, 'index.js')))
      let tool
      const hooks = {}
      apply(
        {
          tools: {
            register(t) {
              tool = t
            },
          },
          on(key, fn) {
            hooks[key] = fn
          },
        },
        { dataDir },
      )
      const event = (type, turn, time) =>
        hooks['session/event'](session, { type, time, data: { turn, step: 1 } })
      return { event, report: (args = { scope: 'session' }) => tool.execute(args, { session }) }
    }
    const now = Date.now()
    for (const n of [1, 3, 5]) {
      const { event, report } = await load()
      if (n > 1) event('assistant/message', 1, now + 9000)
      event('step/start', n, now + n * 1000)
      event('assistant/message', n, now + n * 1000 + 100)
      const result = await report()
      const count = (n + 1) / 2
      assert.ok(result.includes('本会话 ' + count + ' 轮 ' + ((count - 1) * 200 + 100) + 'ms'), result)
      if (n > 1) {
        assert.match(await report({ scope: 'turn', turn: 1, detail: true }), /200ms.*历史汇总/)
        assert.match(await report({ scope: 'turn', turn: 2 }), /没有 turn 2/)
      }
      event('turn/end', n, now + n * 1000 + 200)
    }
    assert.deepEqual(
      (await fs.readFile(ledger, 'utf8'))
        .trim()
        .split('\n')
        .map((x) => JSON.parse(x).turn),
      [1, 3, 5],
    )
    assert.equal(await fs.readFile(join(bundle.path, 'index.js'), 'utf8'), original)
  },
)
