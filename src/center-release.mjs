// Only official, stable Release assets. The panel never supplies a URL, digest or path.
import fs from 'node:fs/promises'
import { renameSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { crc32 } from 'node:zlib'
import { fromBufferPromise } from 'yauzl'
import { download, hash } from './archive.mjs'
import { versionState } from './updates.mjs'

const id = 'alma-dsh-compat'
const repo = 'liningbest/' + id
const maxZip = 16 * 1024 * 1024
const invalid = '插件中心安装包校验失败'
const pattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
export const stableVersion = (v) => typeof v === 'string' && pattern.test(v)
// Local release candidates may upgrade to the corresponding final release.
export const installedVersion = (v) =>
  typeof v === 'string' && stableVersion(v.replace(/-rc\.[1-9]\d{0,5}$/, ''))
const filename = (version) => id + '-' + version + '.zip'
const releaseURL = (version) => 'https://github.com/' + repo + '/releases/download/v' + version + '/'
const required = new Set([
  'main.mjs',
  'manifest.json',
  'panel.html',
  'runtime.gz',
  'catalog.json.gz',
  'examples.json',
  'NOTICE.txt',
  'worker.mjs',
  'acp.mjs',
  'mcp.mjs',
  'checkpoint.mjs',
  'send.mjs',
  'session-refresh.mjs',
  'session-profile.mjs',
  'catalog-sync.mjs',
  'temp-owner.mjs',
  'live-bundles.mjs',
  'sdk-tools.mjs',
  'selection-notice.mjs',
  'timing-state.mjs',
])
const allowed = (name) => required.has(name) || /^[a-z][a-z0-9-]{0,64}\.mjs$/.test(name)
const ensure = (ok) => {
  if (!ok) throw Error(invalid)
}

// Shared networks can exhaust GitHub's anonymous API allowance. Resolve the
// canonical latest Release tag (never main), then read that tag's pinned hash.
async function taggedRelease(signal) {
  const base = 'https://github.com/' + repo + '/releases/'
  const response = await fetch(base + 'latest', { redirect: 'manual', signal })
  await response.body?.cancel()
  const location = response.headers.get('location')
  const prefix = base + 'tag/v'
  ensure(response.status === 302 && location?.startsWith(prefix))
  const version = location.slice(prefix.length)
  ensure(stableVersion(version))
  const url = 'https://raw.githubusercontent.com/' + repo + '/v' + version + '/STABLE.json'
  const record = JSON.parse(await download(url, 64 * 1024, signal))
  ensure(
    record.version === version &&
      record.tag === 'v' + version &&
      record.archive === 'release/' + filename(version) &&
      /^[a-f0-9]{64}$/.test(record.sha256),
  )
  return { version, sha: record.sha256 }
}

export async function latestRelease(signal) {
  let body
  try {
    body = await download('https://api.github.com/repos/' + repo + '/releases/latest', 512 * 1024, signal)
  } catch (error) {
    // A malformed successful response must fail closed, never switch sources.
    if (!/^下载失败 HTTP (403|429|5\d\d)$/.test(error.message)) throw error
    return taggedRelease(signal)
  }
  const data = JSON.parse(body)
  const version = data.tag_name?.slice(1)
  ensure(
    data.draft === false &&
      data.prerelease === false &&
      stableVersion(version) &&
      data.tag_name === 'v' + version,
  )
  const name = filename(version)
  const asset = (file) =>
    data.assets.find(
      (a) =>
        a.name === file && a.state === 'uploaded' && a.browser_download_url === releaseURL(version) + file,
    )
  const zip = asset(name)
  ensure(
    zip && asset(name + '.sha256') && Number.isSafeInteger(zip.size) && zip.size > 0 && zip.size <= maxZip,
  )
  ensure(/^sha256:[0-9a-f]{64}$/.test(zip.digest))
  return { version, size: zip.size, sha: zip.digest.slice(7) }
}

export async function releaseBytes(release, signal) {
  const name = filename(release.version)
  const url = releaseURL(release.version) + name
  const checksum = await download(url + '.sha256', 512, signal)
  ensure(checksum.toString().trim() === release.sha + '  ' + name)
  const bytes = await download(url, release.size ?? maxZip, signal)
  ensure((release.size === undefined || bytes.length === release.size) && hash(bytes) === release.sha)
  return bytes
}

const readManifest = async (dir) => JSON.parse(await fs.readFile(join(dir, 'manifest.json'), 'utf8'))

async function extract(bytes, dir, current, version) {
  const zip = await fromBufferPromise(bytes, { strictFileNames: true })
  const files = new Set()
  let total = 0
  try {
    ensure(zip.entryCount <= 80)
    for await (const e of zip.eachEntry()) {
      const kind = (e.externalFileAttributes >>> 16) & 0o170000
      if (e.fileName === id + '/' && (!kind || kind === 0o040000)) continue
      const name = e.fileName.slice(id.length + 1)
      ensure(e.fileName.startsWith(id + '/') && allowed(name) && !files.has(name))
      ensure((!kind || kind === 0o100000) && !e.isEncrypted() && e.uncompressedSize > 0)
      total += e.uncompressedSize
      ensure(total <= 40 * 1024 * 1024)
      const stream = await zip.openReadStreamPromise(e)
      const chunks = []
      for await (const chunk of stream) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      ensure(body.length === e.uncompressedSize && crc32(body) === e.crc32)
      await fs.writeFile(join(dir, name), body, { flag: 'wx', mode: 0o600 })
      files.add(name)
    }
  } finally {
    zip.close()
  }
  for (const name of required) ensure(files.has(name))
  const next = await readManifest(dir)
  ensure(next.id === id && next.version === version && next.main === 'main.mjs' && next.type === current.type)
  if (
    next.engines?.alma !== current.engines?.alma ||
    !Array.isArray(next.permissions) ||
    next.permissions.some((p) => !current.permissions.includes(p))
  )
    throw Error('新版权限或运行要求有变化，请手动核对并安装')
}

export async function installation(dir) {
  if (basename(dir) !== id || !(await fs.lstat(dir)).isDirectory()) throw Error('不支持在此目录自动更新')
  const entries = await fs.readdir(dir, { withFileTypes: true })
  if (entries.some((e) => !e.isFile() || (!allowed(e.name) && e.name !== '.DS_Store')))
    throw Error('检测到额外文件或链接，请备份后手动更新')
  const current = await readManifest(dir)
  ensure(current.id === id && installedVersion(current.version) && current.main === 'main.mjs')
  return current
}

// Both renames stay on one volume. Alma scans only immediate children of plugins/,
// so it never registers a staging directory or an old copy as a second plugin.
export function swap(dir, next, backup) {
  renameSync(dir, backup)
  try {
    renameSync(next, dir)
  } catch (error) {
    renameSync(backup, dir)
    throw error
  }
}

export async function replaceRelease(center, version, bytes, signal) {
  const dir = center.alma.extensionPath
  const current = await installation(dir)
  ensure(
    current.version === center.self.current &&
      stableVersion(version) &&
      versionState(current.version, version) === '有新版',
  )
  const work = await fs.mkdtemp(join(dirname(dir), '.dsh-update-'))
  const next = join(work, 'new'),
    backup = join(work, 'previous')
  try {
    await fs.mkdir(next, { mode: 0o700 })
    await extract(bytes, next, current, version)
    await center.enqueue(async () => {
      const disk = await installation(dir)
      if (center.closing || signal.aborted || disk.version !== current.version)
        throw Error('插件中心状态已变化，请重新检查')
      swap(dir, next, backup)
    })
    return backup
  } catch (error) {
    // Never remove a backup, including when the OS refused a rollback.
    await fs.rm(next, { recursive: true, force: true }).catch(() => {})
    await fs.rmdir(work).catch(() => {})
    throw error
  }
}
