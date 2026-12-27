import { extract } from 'tar-stream'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs/promises'
import { parse } from 'yaml'

export const hash = (b) => createHash('sha256').update(b).digest('hex')
const limit = 28 * 1024 * 1024
export function checkName(n) {
  if (
    typeof n !== 'string' ||
    n.length > 214 ||
    !/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(n) ||
    /^(node_modules|__proto__|constructor)$/i.test(n)
  )
    throw Error('包名不合规')
  return n
}
export function inside(base, rel) {
  const dst = path.resolve(base, rel)
  if (
    typeof rel !== 'string' ||
    /[\\:\0]/.test(rel) ||
    rel.split('/').includes('..') ||
    !dst.startsWith(path.resolve(base) + path.sep)
  )
    throw Error('包内路径越界')
  return dst
}
export async function download(url, max = limit, signal) {
  const timeout = AbortSignal.timeout(35000)
  const res = await fetch(url, { signal: signal ? AbortSignal.any([timeout, signal]) : timeout })
  if (!res.ok) throw Error('下载失败 HTTP ' + res.status)
  let n = 0
  const chunks = []
  for await (const chunk of res.body) {
    if ((n += chunk.length) > max) throw Error('下载内容过大')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export function origin(r) {
  if (r.source === 'npm') {
    const name = checkName(r.pkg)
    if (!/^[0-9][\w.+-]*$/.test(r.version)) throw Error('版本号不合规')
    return {
      url: 'https://registry.npmjs.org/' + name + '/-/' + name.split('/').pop() + '-' + r.version + '.tgz',
    }
  }
  if (
    r.source === 'release' &&
    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/(?:latest\/)?download\//.test(r.archive)
  )
    return { url: r.archive }
  if (r.source === 'git') {
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)(?:\/tree\/([\w.-]+)(?:\/(.*))?)?\/?$/.exec(
      r.url,
    )
    if (match)
      return {
        url: 'https://codeload.github.com/' + match[1] + '/tar.gz/' + (match[2] || 'HEAD'),
        sub: match[3],
      }
  }
  throw Error('该来源需下载后从本地导入')
}
export async function unpack(buf, dir, sub = '') {
  if (buf.length > limit) throw Error('压缩包超过 28 MiB')
  const tar = extract()
  const body = gunzipSync(buf, { maxOutputLength: 100 * 1024 * 1024 })
  tar.end(body)
  let count = 0
  for await (const entry of tar) {
    const { type, name } = entry.header
    if (++count > 10000) throw Error('文件数量过多')
    if (type === 'directory') {
      entry.resume()
      continue
    }
    if (type !== 'file') throw Error('不支持链接或特殊文件')
    if (!name.includes('/') || name.startsWith('/') || name.split('/').includes('..'))
      throw Error('无效归档路径')
    const raw = name.slice(name.indexOf('/') + 1)
    if (sub && !raw.startsWith(sub + '/')) {
      entry.resume()
      continue
    }
    const rel = sub ? raw.slice(sub.length + 1) : raw
    if (/(^|\/)(node_modules|\.git)(\/|$)/i.test(rel)) throw Error('归档夹带依赖或 Git 目录')
    const file = inside(dir, rel)
    const data = []
    for await (const chunk of entry) data.push(chunk)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, Buffer.concat(data), { flag: 'wx' })
  }
}
export async function local(file, dir) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw Error('请填写本地插件目录或 .tgz 的绝对路径')
  const info = await fs.lstat(file)
  if (info.isFile() && info.size <= limit && /\.(tgz|tar\.gz)$/i.test(file)) {
    const b = await fs.readFile(file)
    await unpack(b, dir)
    return hash(b)
  }
  if (!info.isDirectory() || !file.split(path.sep).filter(Boolean).length)
    throw Error('请选择插件目录或小于 28 MiB 的 .tgz')
  const root = await fs.realpath(file)
  if (dir.startsWith(root + '/')) throw Error('请选择具体的插件目录')
  await fs.access(path.join(root, 'package.json'))
  let n = 0,
    size = 0
  const dig = createHash('sha256')
  async function copy(src, rel = '') {
    for (const f of (await fs.readdir(src)).sort()) {
      if (['.git', 'node_modules', '.DS_Store', '.env'].includes(f) || f.startsWith('.env.')) continue
      const name = path.join(rel, f),
        from = path.join(src, f),
        dst = inside(dir, name)
      const stat = await fs.lstat(from)
      if (++n > 10000 || (size += stat.size) > 100 * 1024 * 1024) throw Error('目录超过大小限制')
      if (stat.isDirectory()) {
        await fs.mkdir(dst)
        await copy(from, name)
      } else if (stat.isFile()) {
        const data = await fs.readFile(from)
        dig.update(JSON.stringify([name, hash(data)]))
        await fs.writeFile(dst, data, { flag: 'wx' })
      } else throw Error('不支持符号链接或特殊文件')
    }
  }
  await copy(root)
  return dig.digest('hex')
}
function target(x) {
  if (!x || typeof x === 'string') return x
  return target(x['.'] || x.import || x.node || x.default || x.require)
}
// Only simple, single-module bundles with reversible registrations qualify.
// This is a compatibility check for trusted plugins, not a sandbox.
export function canSuspend(rows, name, code) {
  code = code.replace(/^[ \t]*\/\/.*$/gm, '')
  const parameter = code.match(
    /\b(?:function\s+apply|(?:const|let)\s+apply\s*=\s*(?:async\s*)?)\s*\(\s*([A-Za-z_]\w*)\b/,
  )?.[1]
  if (!parameter) return false
  code = code.replace(new RegExp('\\b' + parameter + '\\b', 'g'), 'ctx')
  if (!Array.isArray(rows) || rows.length !== 1 || Object.keys(rows[0] ?? {}).some((k) => k !== 'insert'))
    return false
  const items = rows[0]?.insert
  if (
    !Array.isArray(items) ||
    items.length !== 1 ||
    items[0]?.name !== name ||
    Object.keys(items[0]).some((k) => !['id', 'name', 'config'].includes(k))
  )
    return false
  if (!/\bctx\.(tools\.register|on)\s*\(/.test(code)) return false
  if (
    /\b(setTimeout|setInterval|setImmediate|Worker|spawn|execFile|watchFile|watch|createServer|addEventListener|WebSocket)\b|\bprocess\.(on|once)\s*\(/.test(
      code,
    )
  )
    return false
  if (/\bctx\s*\.\s*(?!(?:on\s*\(|logger\b|tools\s*\.\s*register\s*\())/.test(code)) return false
  return [...code.matchAll(/\bctx\.on\s*\(\s*/g)].every((match) =>
    /^["'`](?:agent|session|tools|llm|subagent)\//.test(code.slice(match.index + match[0].length)),
  )
}
export async function inspect(dir, record) {
  const m = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'))
  checkName(m.name)
  if (typeof m.version !== 'string' || !m.version) throw Error('包缺少版本')
  if (record && (record.pkg !== m.name || (record.source === 'npm' && record.version !== m.version)))
    throw Error('包名或版本与来源不一致')
  const patch = m.dsh?.bundle?.patch || 'cordis.patch.yml'
  const hasPatch = await fs.stat(inside(dir, patch)).then(
    (s) => s.isFile() && s.size < 262144,
    () => false,
  )
  const rows = hasPatch ? parse(await fs.readFile(inside(dir, patch), 'utf8'), { maxAliasCount: 12 }) : []
  const item = rows?.flatMap?.((r) => r?.insert || []).find((r) => r.name === m.name)
  const entry = target(m.exports) || m.main || 'index.js'
  const file = inside(dir, entry)
  const js =
    /\.[cm]?js$/.test(entry) &&
    (await fs.stat(file).then(
      (s) => s.isFile() && s.size < 8000000,
      () => false,
    ))
  const code = js ? await fs.readFile(file, 'utf8') : ''
  const client = !!(
    m.dsh?.client ||
    m.dsh?.frontend ||
    /\bwebServer\b/.test(code) ||
    Object.keys({ ...m.devDependencies, ...m.dependencies, ...m.peerDependencies }).some((v) =>
      v.includes('dsh-client-'),
    ) ||
    (await fs.stat(path.join(dir, 'client.js')).catch(() => false))
  )
  const event = /\.on\(\s*['"`]*(?:session|agent|tools|llm|subagent)\//.test(code)
  const mode = record?.mode || (event ? 'agent' : client ? 'convert' : 'native')
  const modes = []
  if (js && mode !== 'agent' && !event) modes.push(mode)
  if (hasPatch && m.dsh?.bundle?.patch && item) modes.push('agent')
  if (!modes.length) throw Error('缺少可执行 JS 入口或可用于 ACP 的 DSH bundle')
  if (m.name === '@deepseek-ai/dsh-base' || m.name === '@deepseek-ai/dsh-acp-app')
    throw Error('不能替换 Agent 的基础模块')
  if (
    !record &&
    !hasPatch &&
    !m.dsh &&
    !/\.(tools|skills|systemPrompt|commands)\.(register|section)/.test(code)
  )
    throw Error('未识别 DSH 插件接口')
  const warnings = [
    record?.risk,
    record?.cap?.length ? '目录声明：' + record.cap.join('、') : '',
    m.engines?.node ? '作者要求 Node ' + m.engines.node + '，Alma 为 ' + process.versions.node : '',
    ['preinstall', 'install', 'postinstall'].some((k) => m.scripts?.[k]) ? '安装脚本将跳过' : '',
    Object.keys(m.dependencies || {}).filter((k) => !k.startsWith('@deepseek-ai/')).length
      ? '含额外依赖，可能需要自行构建'
      : '',
    mode === 'convert' ? '仅提取后端能力，不加载 DSH 界面' : '',
    /systemPrompt/.test(code) ? '普通模式将提示词转成按需技能，不会常驻' : '',
  ].filter(Boolean)
  return {
    name: m.name,
    version: m.version,
    entry,
    modes,
    mode: modes[0],
    warnings,
    config: item?.config || {},
    source: record?.source || 'local',
    id: record?.id,
    description: record?.description || String(m.description || '').slice(0, 240),
    url: record?.url,
    patchId: item?.id,
    usesDirectory: /\bworkingDirectory\b|\bheader\??\.cwd\b/.test(code),
    suspendable: js && !client && canSuspend(rows, m.name, code),
  }
}
