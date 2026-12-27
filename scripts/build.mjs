import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { origin } from '../src/archive.mjs'
import { gzipSync, gunzipSync } from 'node:zlib'
const dir = 'dist/alma-dsh-compat'
fs.rmSync(dir, { recursive: true, force: true })
fs.mkdirSync(dir, { recursive: true })
for (const file of [
  'manifest.json',
  'src/worker.mjs',
  'src/mcp.mjs',
  'src/acp.mjs',
  'src/catalog-sync.mjs',
  'src/temp-owner.mjs',
  'src/send.mjs',
  'src/session-profile.mjs',
  'src/session-refresh.mjs',
  'src/selection-notice.mjs',
  'src/live-bundles.mjs',
  'src/timing-state.mjs',
  'src/sdk-tools.mjs',
])
  fs.copyFileSync(file, path.join(dir, path.basename(file)))
// Keep the original market snapshot intact. A backend approval applies to
// exactly one listing and archive, never to the next published version.
const catalog = JSON.parse(gunzipSync(fs.readFileSync('data/catalog.json.gz')))
for (const approval of JSON.parse(fs.readFileSync('data/backend-registrations.json'))) {
  const { id, url, version, tools, skills, wasRegistered, ...fields } = approval
  const row = catalog.rows[id - 1]
  if (
    row?.id !== id ||
    row.url !== url ||
    row.version !== version ||
    row.mode ||
    !['native', 'convert'].includes(fields.mode) ||
    !/^[a-f0-9]{64}$/.test(fields.sha) ||
    !(tools + skills > 0)
  )
    throw Error('Invalid backend approval ' + id)
  Object.assign(row, fields, {
    review: '注册通过',
    risk:
      fields.mode === 'convert'
        ? '部分兼容，仅验证后端注册，不提供原网页面板'
        : '仅验证后端注册，原客户端与附加服务可能不可用',
  })
  origin(row)
  delete row.reason
}
fs.writeFileSync(dir + '/catalog.json.gz', gzipSync(JSON.stringify(catalog)))
await build({
  entryPoints: ['src/checkpoint.mjs'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: dir + '/checkpoint.mjs',
  minify: true,
})
const files = {}
const libs = JSON.parse(fs.readFileSync('test/fixtures.json')).libs
let notice =
  'Market metadata: awesome-dsh-plugin.com / CC0. Third-party packages retain their respective licenses.\n'
for (const [name, version] of Object.entries(libs)) {
  const folder = 'node_modules/' + name
  if (JSON.parse(fs.readFileSync(folder + '/package.json')).version !== version) throw Error(name)
  for (const file of fs.readdirSync(folder, { recursive: true })) {
    if (!/^(?:package\.json|util\.js|LICENSE.*|(?:lib|locale|dist)\/.*\.(?:[cm]?js|json))$/.test(file))
      continue
    const content = fs.readFileSync(path.join(folder, file), 'utf8')
    files[name + '/' + file] = content
    if (file.startsWith('LICENSE')) notice += '\n' + name + ' ' + version + '\n' + content
  }
}
fs.writeFileSync(dir + '/runtime.gz', gzipSync(JSON.stringify(files)))
const res = await build({
  entryPoints: ['src/main.mjs'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: dir + '/main.mjs',
  metafile: true,
  minify: true,
  banner: { js: "import {createRequire as __cr} from 'node:module'; const require=__cr(import.meta.url);" },
})
for (const n of new Set(
  Object.keys(res.metafile.inputs)
    .filter((n) => n.startsWith('node_modules/'))
    .map((n) => n.split('/')[1]),
)) {
  const base = 'node_modules/' + n
  const lic = fs.readdirSync(base).find((n) => /^licen[sc]e/i.test(n))
  if (lic) notice += '\n' + n + '\n' + fs.readFileSync(base + '/' + lic, 'utf8')
}
notice += '\n' + fs.readFileSync('node_modules/acorn/LICENSE', 'utf8')
fs.writeFileSync(dir + '/NOTICE.txt', notice)
const translations = [
  ['messages', 'en'],
  ['skillSummaries', 'skills-en'],
  ['pluginSummaries', 'plugins-en'],
]
  .map(
    ([key, file]) =>
      'const ' +
      key +
      ' = ' +
      JSON.stringify(JSON.parse(fs.readFileSync('ui/' + file + '.json', 'utf8'))).replaceAll('<', '\\u003c'),
  )
  .join('\n')
const html = fs
  .readFileSync('ui/index.html', 'utf8')
  .replace('/*CSS*/', () => fs.readFileSync('ui/style.css', 'utf8'))
  .replace('/*JS*/', () =>
    [translations, fs.readFileSync('ui/locale.js', 'utf8'), fs.readFileSync('ui/app.js', 'utf8')].join('\n'),
  )
fs.writeFileSync(dir + '/panel.html', html)
console.log('Built ' + dir)
const examples = JSON.parse(fs.readFileSync('test/fixtures.json')).samples
const details = [
  'CSV 表格读取',
  '7 个研究技能',
  '文风检查 · 常驻规则需 Agent',
  '加班费计算 · 无侧栏',
  '单位换算 · 无原界面',
  '建议列表 · 仅文本',
  '会话时间感知',
  '模型请求脱敏 · 历史保留原文',
  '回答耗时统计',
]
fs.writeFileSync(
  dir + '/examples.json',
  JSON.stringify(Object.fromEntries(examples.map((r, i) => [r.sha256, details[i]]))),
)
