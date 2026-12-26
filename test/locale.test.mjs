import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import fs from 'node:fs/promises'
import { Center } from '../src/center.mjs'
import { Catalog } from '../src/catalog.mjs'
import { bundled } from '../src/zh.mjs'
import { resolveLocale } from '../src/locale.mjs'
import messages from '../ui/en.json' with { type: 'json' }
import skillSummaries from '../ui/skills-en.json' with { type: 'json' }

const extensionPath = resolve('dist/alma-dsh-compat')
test('language precedence and regional variants', () => {
  for (const lang of ['zh', 'zh_Hans', 'ZH-CN', 'zh-Hant-TW', 'yue-HK'])
    assert.equal(resolveLocale('auto', lang, 'en'), 'zh')
  for (const lang of ['en', 'en-GB', 'fr', 'ja-JP']) assert.equal(resolveLocale('auto', lang, 'zh'), 'en')
  for (const lang of [null, '', 'system', 'auto', 'default'])
    assert.equal(resolveLocale('auto', lang, 'zh-CN'), 'zh')
  assert.equal(resolveLocale('zh', 'en'), 'zh')
  assert.equal(resolveLocale('en', 'zh'), 'en')
})
test('preference migration, manual override, restart and return to follow', async (t) => {
  const globalStoragePath = await fs.mkdtemp(join(tmpdir(), 'locale-'))
  t.after(() => fs.rm(globalStoragePath, { recursive: true, force: true }))
  const config = { chinese: false, notes: { one: '我的备注' } }
  const settings = join(globalStoragePath, 'center-v1', 'language.json')
  await fs.mkdir(join(globalStoragePath, 'center-v1'))
  await fs.writeFile(settings, JSON.stringify(config))
  for (const restart of [false, true]) {
    const c = new Center({ extensionPath, globalStoragePath, logger: console }, 'zh-CN')
    await c.start()
    try {
      assert.equal(c.display.mode, restart ? 'en' : 'auto')
      assert.equal(c.locale, restart ? 'en' : 'zh')
      await assert.rejects(c.request({ action: 'locale', mode: 'en' }))
      await assert.rejects(c.request({ action: 'locale', mode: 'xx', confirm: true }))
      const mode = restart ? 'auto' : 'en'
      await c.request({ action: 'locale', mode, confirm: true })
      assert.deepEqual(JSON.parse(await fs.readFile(settings)), { ...config, mode })
      if (restart) {
        assert.equal(c.locale, 'zh')
        assert.equal(c.skillPrefs().chinese, false)
        await c.setLocale('auto', 'en-US')
        assert.equal(c.locale, 'en')
        assert.deepEqual(JSON.parse(await fs.readFile(settings)), { ...config, mode })
      }
    } finally {
      await c.close()
    }
  }
})
test('panel strings, skill dictionary and market filters have English labels and search', async () => {
  const catalog = new Catalog(extensionPath)
  assert.deepEqual(Object.keys(skillSummaries).sort(), Object.keys(bundled).sort())
  const labels = new Set(catalog.data.rows.flatMap((r) => [...r.purposes, ...r.types, r.example]))
  const source = await fs.readFile('ui/app.js', 'utf8')
  for (const [, s] of source.matchAll(/\bt\('([^']+)'\)/g)) labels.add(s)
  for (const label of labels)
    if (/[\u4e00-\u9fff]/.test(label)) {
      assert(Object.hasOwn(messages, label), label)
      assert.doesNotMatch(messages[label], /[\u4e00-\u9fff]/)
    }
  assert(catalog.list({ q: 'table-ingest data analysis headers' }).total > 0)
})
