import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Center } from '../src/center.mjs'
import { hash } from '../src/archive.mjs'
import { latestRelease, swap } from '../src/center-release.mjs'

const id = 'alma-dsh-compat'
const version = '1.12.0'
const name = id + '-' + version + '.zip'
const url = 'https://github.com/liningbest/' + id + '/releases/download/v' + version + '/'
const latest = 'https://api.github.com/repos/liningbest/' + id + '/releases/latest'
const install = { action: 'installCenter', confirm: true, refresh: false, version }

async function fixture(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'dsh-center-update-'))
  const extensionPath = join(dir, 'plugins', id)
  const globalStoragePath = join(dir, 'storage')
  const target = join(dir, 'build', id)
  await fs.cp('dist/' + id, extensionPath, { recursive: true })
  const file = join(extensionPath, 'manifest.json')
  const manifest = JSON.parse(await fs.readFile(file))
  await fs.writeFile(file, JSON.stringify({ ...manifest, version: '1.9.0' }))
  await fs.cp(extensionPath, target, { recursive: true })
  const notifications = []
  const alma = {
    extensionPath,
    globalStoragePath,
    logger: console,
    ui: { showNotification: (m) => notifications.push(m) },
  }
  const c = new Center(alma)
  const http = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('offline')
  })
  t.after(async () => {
    await c.close()
    await fs.rm(dir, { recursive: true, force: true })
  })
  await c.start()
  const state = { dir, extensionPath, target, manifest, c, notifications, http, file }
  state.pack = async (overrides = {}) => {
    await fs.writeFile(join(target, 'manifest.json'), JSON.stringify({ ...manifest, version, ...overrides }))
    const archive = join(dir, 'release.zip')
    await fs.rm(archive, { force: true })
    execFileSync('zip', ['-qry', archive, id], { cwd: dirname(target) })
    const bytes = await fs.readFile(archive)
    state.body = bytes
    state.sum = hash(bytes) + '  ' + name + '\n'
    state.release = {
      tag_name: 'v' + version,
      draft: false,
      prerelease: false,
      assets: [name, name + '.sha256'].map((name) => ({
        name,
        browser_download_url: url + name,
        state: 'uploaded',
        size: bytes.length,
        digest: 'sha256:' + hash(bytes),
      })),
    }
    http.mock.mockImplementation(async (path) => {
      if (path === latest) return Response.json(state.release)
      if (path === url + name) return new Response(state.body)
      if (path === url + name + '.sha256') return new Response(state.sum)
      throw Error('Unexpected URL')
    })
  }
  state.run = async (m = { action: 'checkCenter' }, automatic = false) => {
    if (automatic) c.self.run(m, true)
    else await c.request(m)
    await c.self.job
    return c.self.state()
  }
  await state.pack()
  return state
}

test('center checks persist independently, alert once and respect opt-out and offline checks', async (t) => {
  const f = await fixture(t)
  const { c, notifications } = f
  assert.equal(c.self.state().automatic, true)
  assert.equal(c.updates.state().days, 0)
  assert.equal((await f.run(undefined, true)).available, true)
  assert.equal(notifications.length, 1)
  await f.run(undefined, true)
  assert.equal(notifications.length, 1)
  await assert.rejects(c.request({ action: 'scheduleCenter', automatic: false }))
  await c.request({ action: 'scheduleCenter', automatic: false, confirm: true })
  assert.equal(c.self.timer, undefined)
  await c.close()
  const next = new Center(c.alma)
  await next.start()
  t.after(() => next.close())
  assert.equal(next.self.timer, undefined)
  assert.equal(next.self.state().available, true)
  f.http.mock.mockImplementation(async () => {
    throw Error('offline')
  })
  await next.request({ action: 'checkCenter' })
  await next.self.job
  assert.match(next.self.error, /无法检查/)
  assert.equal(next.self.state().latest, version)
  assert.equal(next.self.timer, undefined)
})

test('center ignores drafts, prereleases, redirected asset names and releases without digests', async (t) => {
  const f = await fixture(t)
  const data = f.release
  for (const change of [
    { draft: true },
    { prerelease: true },
    { tag_name: 'v1.12.0-rc.1' },
    { tag_name: 'v01.12.0' },
    { assets: [] },
  ]) {
    f.release = { ...data, ...change }
    await assert.rejects(latestRelease())
  }
  f.release = data
  data.assets[0].digest = ''
  await assert.rejects(latestRelease())
  data.assets[0].digest = 'sha256:' + hash(f.body)
  data.assets[0].browser_download_url = 'https://example.com/' + name
  await assert.rejects(latestRelease())
  assert(f.http.mock.calls.every((call) => call.arguments[0] === latest))
})

test('center update requires consent and exact version, deduplicates, backs up and survives restart', async (t) => {
  const f = await fixture(t)
  const { c, file, extensionPath } = f
  await assert.rejects(c.request(install))
  await f.run()
  for (const change of [{ confirm: false }, { version: '1.12.1' }, { refresh: undefined }])
    await assert.rejects(c.request({ ...install, ...change }))
  await c.request({ action: 'locale', confirm: true, mode: 'en' })
  await c.request({ action: 'period', confirm: true, days: 7 })
  const original = await fs.readFile(file)
  const m = { ...install, url: 'https://example.com/', path: f.dir }
  await Promise.all([c.request(m), c.request(m)])
  await c.self.job
  const state = c.self.state()
  assert.equal(state.pending, version, state.error)
  assert.equal(state.available, false)
  assert.equal(state.reloading, false)
  assert.equal(f.http.mock.calls.filter((call) => call.arguments[0] === url + name).length, 1)
  assert.deepEqual(await fs.readFile(join(state.backup, 'manifest.json')), original)
  for (const path of await fs.readdir(f.target))
    assert.deepEqual(await fs.readFile(join(extensionPath, path)), await fs.readFile(join(f.target, path)))
  await c.close()
  const next = new Center(c.alma)
  await next.start()
  t.after(() => next.close())
  assert.equal(next.locale, 'en')
  assert.equal(next.updates.state().days, 7)
  assert.equal(next.self.state().current, version)
  assert.equal(next.self.state().available, false)
  await assert.rejects(next.request(install))
})

test('center rejects bad hashes, undeclared files, privilege increases and links without replacing old files', async (t) => {
  const f = await fixture(t)
  const original = await fs.readFile(f.file)
  const reject = async () => {
    const result = await f.run(install)
    assert.ok(result.error)
    assert.equal(result.pending, undefined)
    assert.deepEqual(await fs.readFile(f.file), original)
    assert.deepEqual(await fs.readdir(dirname(f.extensionPath)), [id])
  }
  await f.run()
  f.sum = '0'.repeat(64) + '  ' + name
  await reject()
  f.sum = hash(f.body) + '  ' + name
  f.body[123] ^= 1
  await reject()
  for (const bad of [
    { id: 'not-the-center' },
    { version: '1.8.0' },
    { permissions: [...f.manifest.permissions, 'extra'] },
    { engines: { alma: '>=99' } },
  ]) {
    await f.pack(bad)
    await reject()
  }
  const extra = join(f.target, 'personal.txt')
  await fs.writeFile(extra, 'keep')
  await f.pack()
  await reject()
  await fs.unlink(extra)
  await fs.symlink('main.mjs', join(f.target, 'other.mjs'))
  await f.pack()
  await reject()
  await fs.unlink(join(f.target, 'other.mjs'))
  await f.pack()
  await fs.writeFile(join(f.extensionPath, 'notes.txt'), 'keep')
  await reject()
  assert.equal(await fs.readFile(join(f.extensionPath, 'notes.txt'), 'utf8'), 'keep')
})

test('a failed second rename restores the entire old directory, and failed activation restores backup', async (t) => {
  const f = await fixture(t)
  const original = await fs.readFile(f.file)
  assert.throws(() => swap(f.extensionPath, join(f.dir, 'absent'), join(f.dir, 'backup')))
  assert.deepEqual(await fs.readFile(f.file), original)
  await f.run()
  assert.equal((await f.run(install)).pending, version)
  let refreshes = 0
  await f.c.self.reload(async (path) => {
    if (path === 'plugins/refresh') refreshes++
    else return { version, sourcePath: f.extensionPath, status: 'error', error: 'activation failed' }
  })
  assert.equal(refreshes, 2)
  const state = f.c.self.state()
  assert.equal(state.pending, undefined)
  assert.equal(state.backup, undefined)
  assert.equal(state.available, true)
  assert.match(state.error, /已恢复旧版/)
  assert.ok(f.c.self.timer)
  assert.equal((await f.run()).error, undefined)
  assert.deepEqual(await fs.readFile(f.file), original)
  assert.equal((await f.run(install)).pending, version)
  assert.equal(JSON.parse(await fs.readFile(f.file)).version, version)
})

test('closing cancels a download, and a stale check cannot downgrade a newer on-disk version', async (t) => {
  const f = await fixture(t)
  await f.run()
  const before = JSON.parse(await fs.readFile(f.file))
  await fs.writeFile(f.file, JSON.stringify({ ...before, version: '2.0.0' }))
  assert.ok((await f.run(install)).error)
  const { promise, resolve } = Promise.withResolvers()
  f.http.mock.mockImplementation(async (url, { signal }) => {
    resolve()
    return new Promise((ok, no) => signal.addEventListener('abort', () => no(signal.reason), { once: true }))
  })
  await f.c.request(install)
  await promise
  await f.c.close()
  await f.c.self.job
  assert.equal(JSON.parse(await fs.readFile(f.file)).version, '2.0.0')
  assert.equal(f.c.self.state().pending, undefined)
})

test('local release candidates can take a final release but never downgrade to an earlier stable version', async (t) => {
  const f = await fixture(t)
  const c = f.c
  await c.close()
  for (const [current, available] of [
    ['1.12.0-rc.1', true],
    ['1.13.0-rc.1', false],
    ['1.12.0', false],
  ]) {
    await fs.writeFile(f.file, JSON.stringify({ ...f.manifest, version: current }))
    const next = new Center(c.alma)
    await next.start()
    try {
      await next.request({ action: 'checkCenter' })
      await next.self.job
      assert.equal(next.self.state().available, available)
    } finally {
      await next.close()
    }
  }
})

test('rate limited GitHub checks use the exact stable tag and still enforce both hashes', async (t) => {
  const f = await fixture(t)
  const root = 'https://github.com/liningbest/' + id + '/releases/'
  const tag = 'v' + version
  const expected = root + 'tag/' + tag
  let location = expected
  const record = { version, tag, archive: 'release/' + name, sha256: hash(f.body) }
  f.http.mock.mockImplementation(async (path) => {
    if (path === latest) return new Response('limited', { status: 403 })
    if (path === root + 'latest') return new Response(null, { status: 302, headers: { location } })
    if (path === 'https://raw.githubusercontent.com/liningbest/' + id + '/' + tag + '/STABLE.json')
      return Response.json(record)
    if (path === url + name) return new Response(f.body)
    if (path === url + name + '.sha256') return new Response(f.sum)
    throw Error('unrecognized source')
  })
  for (const bad of [
    expected + '-beta',
    root + 'tag/main',
    expected + '/more',
    'https://example.com/releases/tag/' + tag,
  ]) {
    location = bad
    await assert.rejects(latestRelease())
  }
  location = expected
  record.tag = 'v0.1.0'
  await assert.rejects(latestRelease())
  record.tag = tag
  assert.equal((await f.run()).available, true)
  record.sha256 = '0'.repeat(64)
  assert.match((await f.run(install)).error, /校验失败/)
  record.sha256 = hash(f.body)
  assert.equal((await f.run(install)).pending, version)
})
