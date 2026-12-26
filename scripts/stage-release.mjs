// Alma downloads the main branch archive and loads manifest.json from its root.
// Copy only the verified payload. Do not rebuild the ZIP while preparing GitHub.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'

const stable = JSON.parse(fs.readFileSync('STABLE.json'))
const manifest = JSON.parse(fs.readFileSync('manifest.json'))
assert.equal(stable.version, manifest.version)
assert.equal(stable.tag, 'v' + stable.version)
const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
assert.equal(hash(stable.archive), stable.sha256)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alma-release-'))
try {
  execFileSync('unzip', ['-q', path.resolve(stable.archive), '-d', dir])
  const root = path.join(dir, manifest.id)
  const names = fs.readdirSync(root).sort()
  assert.deepEqual(names, fs.readdirSync('dist/' + manifest.id).sort())
  for (const name of names) {
    assert.match(
      name,
      /^(?:[a-z0-9-]+\.mjs|manifest\.json|examples\.json|catalog\.json\.gz|runtime\.gz|panel\.html|NOTICE\.txt)$/,
    )
    const src = path.join(root, name)
    assert(fs.lstatSync(src).isFile())
    assert.equal(hash('dist/' + manifest.id + '/' + name), hash(src), name)
    if (name === 'manifest.json' || process.argv.includes('--check'))
      assert.equal(hash(name), hash(src), name)
  }
  if (!process.argv.includes('--check')) {
    for (const name of names) if (name !== 'manifest.json') fs.copyFileSync(path.join(root, name), name)
  }
  console.log('Verified', names.length, 'plugin files for', stable.tag)
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
