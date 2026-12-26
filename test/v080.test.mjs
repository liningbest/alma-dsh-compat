import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import fs from 'node:fs/promises'
import { choose, undoFor } from '../src/use.mjs'
import { Center } from '../src/center.mjs'
import { Catalog } from '../src/catalog.mjs'

const ext = resolve('dist/alma-dsh-compat')
async function temp(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'dsh080-'))
  t.after(() => fs.rm(dir, { force: true, recursive: true }))
  return dir
}
test('market type filter works with route and search; every row has types', () => {
  const c = new Catalog(ext)
  assert(c.data.rows.every((r) => r.types?.length && r.purposes?.length))
  assert(c.list({ purpose: '设计', q: 'dsh-design-studio' }).total > 0)
  assert(c.list({ purpose: '产品', q: 'dsh-product-workbench' }).total > 0)
  assert(
    c
      .list({ purpose: '设计', type: '工具' })
      .rows.every((r) => r.purposes.includes('设计') && r.types.includes('工具')),
  )
  assert(c.list({ type: '工具', mode: 'tested', q: 'table-ingest' }).total === 1)
  assert(c.list({ type: '技能', q: 'dsh-research-skills' }).total > 0)
  assert(c.list({ type: '命令' }).total > 0)
})
test('isolated skill translation, inject, workspace, partial prompt and immutable files', async (t) => {
  const base = await temp(t),
    pkg = join(base, 'source')
  await fs.mkdir(pkg)
  const old = process.env.HOME
  process.env.HOME = base
  assert.equal(homedir(), base)
  t.after(() => {
    process.env.HOME = old
  })
  await fs.writeFile(
    join(pkg, 'package.json'),
    JSON.stringify({ name: 'test080', version: '1.0.0', type: 'module' }),
  )
  await fs.writeFile(
    join(pkg, 'index.js'),
    `
import {parse} from 'yaml'
import '@deepseek-ai/dsh-skill'
export function apply(ctx){
ctx.systemPrompt.section({text:()=> 'never static'})
ctx.inject(['tools','workingDirectory'],async scope=>{
await Promise.resolve()
scope.tools.register({name:'where',execute(){return scope.workingDirectory.get()}})
})
ctx.inject(['missingService'],()=>{throw Error('not optional')})
ctx.skills.registerProvider(()=>({
 async list({signal}){if(!signal)throw Error();return {complete:true,candidates:[{name:'brooks-review'}]}},
 async get(k,{signal}){return {...k,description:'Review code',content:parse('title: stable').title}}
}))
}`,
  )
  let def
  const center = new Center({
    extensionPath: ext,
    globalStoragePath: base,
    tools: {
      register(id, tool) {
        def = tool
        return { dispose() {} }
      },
    },
    logger: { warn() {}, error() {} },
  })
  await center.start()
  try {
    const draft = await center.request({ action: 'inspect', path: pkg })
    await center.request({ action: 'install', token: draft.slot, mode: 'native', enabled: true, trust: true })
    const r = (await center.state()).installed[0]
    assert.equal(r.guide.warnings.length, 2)
    assert.equal(r.guide.skills.length, 1)
    assert.equal(r.guide.tools[0].id, 'where')
    assert((await def.execute({})).startsWith(base + '/center-v1/work/'))
    const file = join(base, '.config/alma/skills', r.skills[0], 'SKILL.md')
    const txt = () => fs.readFile(file, 'utf8')
    const first = await txt()
    assert.match(first, /代码审查.*Review code/)
    assert(first.endsWith('stable'))
    await center.request({ action: 'language', confirm: true, chinese: false })
    assert.match(await txt(), /description: "Review code"/)
    await center.request({ action: 'language', confirm: true, chinese: true })
    assert.equal(await txt(), first)
    await center.request({ action: 'language', confirm: true, skill: r.skills[0], text: '我的说明' })
    assert.match(await txt(), /我的说明/)
    const custom = await txt()
    const change = (mode) => center.request({ action: 'locale', mode, confirm: true })
    await change('en')
    assert.match(await txt(), /description: "Review code"/)
    assert((await txt()).endsWith('stable'))
    await change('auto')
    assert.equal(await txt(), custom)
    await fs.appendFile(file, ' edited')
    assert.equal((await change('en')).skillWarning, true)
    assert.equal(await txt(), custom + ' edited')
    await assert.rejects(center.request({ action: 'language', confirm: true, chinese: false }), /外部修改/)
    await center.close()
    assert((await txt()).endsWith(' edited'))
  } finally {
    if (!center.closing) await center.close()
  }
})
async function session(t) {
  const thread = { id: 'test-08', model: 'demo:local', tools: ['Read', 'Glob'], skillIds: ['old'] }
  const c = {
    root: await temp(t),
    alma: { chat: { getActiveThread: async () => thread } },
    get: () => ({ enabled: true, mode: 'native' }),
    live: new Map([['one', { skills: ['helper'], tools: ['foo', 'bar'] }]]),
    errors: new Map(),
  }
  const api = async (path, body) =>
    path === 'skills'
      ? { skills: [{ name: 'helper', id: '123', source: 'personal' }] }
      : structuredClone(Object.assign(thread, body))
  const state = { kind: 'normal', model: thread.model, id: thread.id }
  const act = (opts) =>
    choose(c, { ...state, action: 'use', confirm: true, name: 'one', tool: 'foo', ...opts }, state, api)
  return { thread, act, c, state }
}
test('immediate use is scoped and reversible with optimistic conflict checks', async (t) => {
  const { thread, act, c } = await session(t)
  await act()
  assert.deepEqual(thread.tools, ['Read', 'Glob', 'plugin--alma-dsh-compat--foo'])
  assert((await act()).already)
  assert((await undoFor(c, thread.id)).next.length === 3)
  await act({ action: 'undoUse' })
  assert.deepEqual(thread.tools, ['Read', 'Glob'])
  await act({ skill: 'helper' })
  assert.deepEqual(thread.skillIds, ['old', '123'])
  thread.skillIds.push('manual')
  await assert.rejects(act({ action: 'undoUse' }), /未覆盖/)
  await assert.rejects(act({ confirm: false }), /重新检测/)
  await assert.rejects(act({ id: 'another' }), /重新检测/)
})
test('ACP choice never grants providers implicitly; auto preserves all', async (t) => {
  const { thread, act, state, c } = await session(t)
  thread.tools = '__auto__'
  assert((await act()).auto)
  state.kind = 'other'
  state.current = 'ag'
  state.providers = []
  await assert.rejects(act(), /授权/)
  assert.equal(thread.tools, '__auto__')
  state.kind = 'agent'
  state.selection = { ok: true }
  c.get = () => ({ name: 'one', enabled: true, mode: 'agent' })
  thread.tools = []
  await act()
  assert.deepEqual(thread.tools, ['dsh-pick__plugin_one'])
})

import { UpdateChecks, versionState } from '../src/updates.mjs'
test('daily checks run without a panel, persist, skip local packages and do not repeat reminders', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1800000000000 })
  const notifications = [],
    calls = []
  const c = {
    root: await temp(t),
    installed: new Map(),
    enqueue: (fn) => fn(),
    alma: { ui: { showNotification: (msg) => notifications.push(msg) } },
    async latest({ name }) {
      calls.push(name)
      if (name === 'offline') throw Error('offline')
      return { version: '1.1.0' }
    },
  }
  for (const [name, source] of [
    ['a', 'npm'],
    ['offline', 'npm'],
    ['file', 'local'],
  ])
    c.installed.set(name, { name, source, version: '1.0.0', config: { secret: 'private-test' } })
  const a = new UpdateChecks(c)
  await a.start()
  assert.equal(a.state().days, 0)
  await assert.rejects(a.configure(2))
  await a.configure(1)
  t.mock.timers.tick(15000)
  assert.ok(a.job)
  assert.equal(a.run(), a.job)
  await a.job
  assert.deepEqual(calls, ['a', 'offline'])
  assert.deepEqual(
    a.state().items.map((x) => x.status),
    ['有新版', '检查失败', '需手动核对'],
  )
  assert.equal(notifications.length, 1)
  assert.equal(c.installed.get('a').version, '1.0.0')
  assert.equal((await fs.readFile(a.file, 'utf8')).includes('private-test'), false)
  a.close()
  const b = new UpdateChecks(c)
  await b.start()
  assert.deepEqual(a.state(), b.state())
  t.mock.timers.tick(86400000 - 1)
  assert.equal(calls.length, 2)
  t.mock.timers.tick(1)
  await b.job
  assert.equal(calls.length, 4)
  assert.equal(notifications.length, 1)
  await b.configure(7)
  t.mock.timers.tick(86400000)
  assert.equal(calls.length, 4)
  t.mock.timers.tick(6 * 86400000)
  await b.job
  assert.equal(calls.length, 6)
  await b.configure(0)
  t.mock.timers.tick(8 * 86400000)
  assert.equal(calls.length, 6)
  b.close()
})
test('check versions and cancel a scheduled request on disable', async (t) => {
  assert.equal(versionState('1.9.0', '1.10.0'), '有新版')
  assert.equal(versionState('2.0.0', '1.10.0'), '本地版本更高')
  assert.equal(versionState('1.0.0-rc.2', '1.0.0-rc.10'), '有新版')
  assert.equal(versionState('1.0.0', '1.0.0-rc.1'), '本地版本更高')
  assert.equal(versionState('1.0.0+old', '1.0.0+new'), '已是最新')
  const c = {
    root: await temp(t),
    installed: new Map([['demo', { name: 'demo', source: 'npm', version: '1.0.0' }]]),
    enqueue: (fn) => fn(),
    latest: (_, signal) => new Promise((_, fail) => signal.addEventListener('abort', () => fail(Error()))),
  }
  const a = new UpdateChecks(c)
  await a.configure(1)
  const p = a.run(true)
  await a.configure(0)
  await p
  assert.equal(a.state().last, 0)
  assert.equal(a.state().running, false)
  a.close()
})

test('a late version scan cannot replace an already installed update, even with the panel closed', async (t) => {
  const manifest = JSON.parse(await fs.readFile(join(ext, 'manifest.json'), 'utf8'))
  assert(manifest.permissions.includes('notifications'))
  const root = await temp(t)
  const gate = Promise.withResolvers()
  const notices = []
  const a = { name: 'a', source: 'npm', version: '1.0.0' }
  const b = { ...a, name: 'b' }
  const c = {
    root,
    installed: new Map([
      ['a', a],
      ['b', b],
    ]),
    enqueue: (fn) => fn(),
    latest: () => gate.promise,
    alma: { ui: { showNotification: (msg) => notices.push(msg) } },
  }
  const checks = new UpdateChecks(c)
  checks.notify = () => {
    throw Error('detached')
  }
  await checks.configure(1)
  const job = checks.run(true)
  const upgraded = { ...a, version: '2.0.0' }
  c.installed.set('a', upgraded)
  await checks.completed(upgraded)
  gate.resolve({ version: '2.0.0' })
  await job
  checks.close()
  const saved = new UpdateChecks(c)
  await saved.start()
  saved.close()
  assert.equal(saved.state().items.find((x) => x.name === 'a').status, '已是最新')
  assert.equal(saved.state().items.find((x) => x.name === 'b').status, '有新版')
  assert.equal(notices.length, 1)
  assert.match(notices[0], /1 个插件/)
})
