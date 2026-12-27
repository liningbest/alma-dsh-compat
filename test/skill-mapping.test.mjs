import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { key, skillRoot, mount, localize, clearSkills } from '../src/runtime.mjs'
import { hash } from '../src/archive.mjs'
import { discover } from '../src/discovery.mjs'
import { SessionWorkers } from '../src/session-workers.mjs'

async function sandbox(t) {
  const old = process.env.HOME
  const dir = await fs.mkdtemp(join(tmpdir(), 'mapped-'))
  process.env.HOME = dir
  t.after(async () => {
    process.env.HOME = old
    await fs.rm(dir, { force: true, recursive: true })
  })
  assert.equal(skillRoot(), join(dir, '.config/alma/skills'))
  return dir
}
async function write(path, data) {
  await fs.mkdir(join(path, '..'), { recursive: true })
  await fs.writeFile(path, data)
}
const read = (path) => fs.readFile(path, 'utf8')

test('mapped provider keeps local files, binary data, shared resources and nested imports across locale changes', async (t) => {
  const home = await sandbox(t)
  const pkg = join(home, 'pkg')
  await write(
    join(pkg, 'index.mjs'),
    `
    import {fileURLToPath} from 'node:url'
    export function apply(ctx) {
      ctx.skills.registerProvider(()=>({
        list:()=>[{name:'tester',resourceBase:{kind:'directory',path:fileURLToPath(new URL('./skills/suite/',import.meta.url))},whenToUse:'Test quality'}],
        get:()=>({description:'Audit tests',content:'Read local.md and ../_shared/plan.md and ../_shared'})
      }))
      ctx.skills.register({name:'score',content:'Scoring',invocation:{modelInvocable:false}})
      ctx.skills.register({name:'hidden',content:'secret',invocation:{modelInvocable:false,userInvocable:false}})
      ctx.skills.register({name:'outside',content:'No files',resourceBase:{kind:'directory',path:process.env.HOME}})
    }`,
  )
  const src = join(pkg, 'skills')
  await write(join(src, 'suite/local.md'), 'guide')
  await write(join(src, 'suite/data/img.bin'), Buffer.from([0, 255, 23]))
  await write(join(src, 'suite/scripts/check.mjs'), "export { score } from '../../score/run.mjs'")
  await write(join(src, 'score/run.mjs'), 'export const score = 42')
  await write(join(src, '_shared/plan.md'), '../other/lib.md')
  await write(join(src, 'other/lib.md'), 'reference')
  await write(join(src, 'unused/private.md'), 'unreferenced')
  await write(join(home, 'private.md'), 'external')
  await fs.symlink(home, join(src, 'suite/escape'))
  await fs.symlink(join(home, 'private.md'), join(src, 'suite/link'))
  const name = 'example'
  const start = () =>
    mount(
      { extensionPath: resolve('dist/alma-dsh-compat') },
      home,
      { name, entry: 'index.mjs' },
      pkg,
      new Set(),
      assert.fail,
      new SessionWorkers(),
    )
  const live = await start()
  try {
    assert.equal(live.skills.length, 3)
    const folder = (suffix) =>
      join(
        skillRoot(),
        live.skills.find((id) => id.endsWith('-' + suffix)),
      )
    const dir = folder('tester')
    const body = await read(join(dir, 'SKILL.md'))
    assert.match(body, /Test quality/)
    assert.match(await read(join(folder('score'), 'SKILL.md')), /disable-model-invocation: true/)
    assert.deepEqual(await fs.readdir(folder('outside')), ['SKILL.md'])
    const shared = body.match(/(\.\.\/dsh-[\w-]+)\/plan.md/)[1]
    assert(body.endsWith('and ' + shared))
    assert.equal(await read(resolve(dir, shared, await read(resolve(dir, shared, 'plan.md')))), 'reference')
    assert.equal((await fs.readdir(skillRoot())).length, 5)
    assert.deepEqual(await fs.readFile(join(dir, 'data/img.bin')), Buffer.from([0, 255, 23]))
    assert.equal((await import(pathToFileURL(join(dir, 'scripts/check.mjs')))).score, 42)
    assert.equal(
      await read(join(src, 'suite/scripts/check.mjs')),
      "export { score } from '../../score/run.mjs'",
    )
    for (const file of ['link', 'escape']) await assert.rejects(fs.lstat(join(dir, file)), { code: 'ENOENT' })
    await localize(home, new Map([[name, live]]), { chinese: false })
    assert.equal(await read(join(dir, 'local.md')), 'guide')
  } finally {
    await live.stop()
  }
  assert.deepEqual(await fs.readdir(skillRoot()), [])
  const next = await start()
  const edited = join(
    skillRoot(),
    next.skills.find((id) => id.endsWith('-tester')),
    'local.md',
  )
  await fs.writeFile(edited, 'user edit')
  await next.stop()
  assert.equal(await read(edited), 'user edit')
  await assert.rejects(start(), /EEXIST/)
  assert.equal(await read(edited), 'user edit')
})

test('legacy index cleanup does not follow a replaced resource directory', async (t) => {
  const home = await sandbox(t)
  const name = 'legacy'
  const id = 'dsh-' + key(name).slice(0, 8) + '-skill'
  const file = join(skillRoot(), id, 'SKILL.md')
  await write(file, 'legacy')
  const index = join(home, 'mapped', key(name) + '.json')
  await write(index, JSON.stringify([[id, hash('legacy')]]))
  await clearSkills(home, name)
  await assert.rejects(fs.stat(file), { code: 'ENOENT' })
  await write(file, 'legacy')
  await write(join(home, 'external/guide.md'), 'same')
  await fs.symlink(join(home, 'external'), join(skillRoot(), id, 'docs'))
  await write(index, JSON.stringify([[id, hash('legacy'), [['docs/guide.md', hash('same')]]]]))
  await clearSkills(home, name)
  assert.equal(await read(join(home, 'external/guide.md')), 'same')
})

test('discovery respects tool, thread, skill and provider choices without rewriting saved text', async () => {
  const id = 'dsh-00000000-example'
  const skill = { id: 'a', name: id, enabled: true, source: 'personal' }
  const guide = {
    skills: [{ id, zh: '测试质量审查', description: 'Audit tests. Do NOT trigger for architecture reviews' }],
    tools: [
      { id: 'read_sheet', description: 'Parse CSV files', required: ['file'] },
      { id: 'branding', description: 'From getdesign.md', required: ['action'] },
    ],
  }
  const provider = { id: 'p', type: 'custom', enabled: true }
  const row = { id: 'chat', tools: ['Skill'], model: 'p:m', skillIds: null }
  const api = async (path) =>
    ({
      'threads/chat': row,
      providers: [provider],
      skills: { skills: [skill, ...guide.skills.slice(1).map((s) => ({ ...skill, name: s.id }))] },
    })[path]
  const center = {
    live: new Map([['test', { guide }]]),
    links: new Map(),
    apiCalls: { getApi: async () => api, effective: (r) => r },
  }
  async function note(text = '请做测试质量审查') {
    const input = { threadId: 'chat', providerId: 'p', model: 'm', parts: [{ type: 'text', text }] }
    const output = {}
    await discover(center, input, output)
    assert.deepEqual(input.parts, [{ type: 'text', text }])
    return output.parts?.at(-1).text || ''
  }
  assert((await note()).includes(id))
  for (const msg of [
    '你好',
    '/ask 测试质量审查',
    '不要用工具，测试质量审查',
    'architecture reviews',
    'the and for this',
    '```测试质量审查```',
  ])
    assert.equal(await note(msg), '')
  guide.skills.push({ id: 'dsh-00000000-diagram', zh: '编辑设计风图表', description: 'Create diagrams' })
  guide.skills.push({
    id: 'dsh-00000000-docx',
    zh: '使用 Word 转 md，保留公式',
    description: 'Word conversion',
  })
  assert.equal(await note('在品牌设计风格库中检索 Linear'), '')
  assert.equal(await note('使用规则检测检查 AGENTS.md 文件'), '')
  guide.skills.push(
    { id: 'dsh-00000000-overview', zh: '代码质量总览，变更与测试', description: 'PR dashboard' },
    { id: 'dsh-00000000-review', zh: '代码审查，检查 PR', description: 'Review diffs' },
  )
  assert.match(await note('PR 代码审查，列出变更和测试'), /in order: dsh-00000000-review/)
  guide.skills.splice(1)
  row.skillIds = []
  assert.equal(await note(), '')
  row.skillIds = ['other']
  assert.equal(await note(), '')
  row.skillIds = ['a']
  skill.enabled = false
  assert.equal(await note(), '')
  skill.enabled = true
  guide.skills[0].manual = true
  assert.equal(await note(), '')
  guide.skills[0].manual = false
  provider.type = 'acp'
  assert.equal(await note(), '')
  provider.type = 'custom'
  row.metadata = { isolated: true }
  assert.equal(await note(), '')
  row.metadata = {}
  row.tools = []
  assert.equal(await note(), '')
  assert.equal(await note('整理表格 x.csv'), '')
  row.tools = ['plugin--alma-dsh-compat--read_sheet']
  assert.match(await note('整理表格 x.csv'), /read_sheet/)
  row.tools = '__auto__'
  assert.doesNotMatch(await note('检查 AGENTS.md'), /branding/)
  assert((await note()).includes(id))
})
