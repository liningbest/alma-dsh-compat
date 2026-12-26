import { Center } from '../src/center.mjs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'alma-market-'))
const center = new Center({
  globalStoragePath: storage,
  extensionPath: path.resolve('dist/alma-dsh-compat'),
  logger: console,
})
try {
  await center.start()
  const page = await center.request({ action: 'list', mode: 'tested' })
  assert.equal(page.total, 9)
  for (const { id, mode, name } of [...page.rows, center.catalog.item(55)]) {
    const draft = await center.request({ action: 'inspect', id })
    assert.equal(mode, draft.mode)
    await center.request({ action: 'install', token: draft.slot, mode, trust: true, enabled: false })
    console.log('Checked', draft.source, name, draft.version, draft.mode)
  }
  const { version } = await center.request({ action: 'latest', name: 'dsh-unitverse' })
  console.log('npm latest dsh-unitverse', version)
  assert.equal(center.live.size, 0)
} finally {
  await center.close()
  await fs.rm(storage, { recursive: true, force: true })
}
