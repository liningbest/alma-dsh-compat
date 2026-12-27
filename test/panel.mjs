import { chromium } from 'playwright-core'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
const [port, op, folder, ...args] = process.argv.slice(2)
const id = 'alma-dsh-compat:center'
const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws/plugins')
const pending = new Map()
let deliver
let receive
const panel = new Promise((ok) => {
  receive = ok
})
const timeout = setTimeout(() => {
  console.error('Panel timeout')
  process.exit(2)
}, 45000)
socket.addEventListener('message', ({ data }) => {
  const frame = JSON.parse(data)
  if (frame.type === 'plugin_panels_update') {
    const p = frame.data.panels.find((p) => p.id === id)
    if (p) receive(p.html)
  }
  if (frame.type === 'plugin_panel_message' && frame.data.id === id) {
    const r = frame.data.message
    pending.get(r.requestId)?.(r)
    deliver?.(r)
  }
})
function send(m) {
  socket.send(JSON.stringify({ type: 'plugin_panel_message', data: { id, message: m } }))
}
async function rpc(action, fields = {}) {
  const requestId = crypto.randomUUID()
  const result = new Promise((ok, no) =>
    pending.set(requestId, (r) => {
      pending.delete(requestId)
      r.error ? no(Error(r.error)) : ok(r.data)
    }),
  )
  send({ requestId, action, ...fields })
  return result
}
let browser
try {
  await once(socket, 'open')
  const html = await panel
  const list = () => rpc('list', { mode: 'tested' })
  if (op === 'ui' || op === 'preview') {
    browser = await chromium.launch({
      executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      headless: true,
    })
    const p = await browser.newPage({ viewport: { width: 432, height: 820 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.exposeFunction('dispatch', send)
    await p.evaluate(() => {
      window.alma = {
        postMessage: (m) => window.dispatch(m),
        onMessage: (f) => {
          window.receive = f
        },
      }
    })
    deliver = (m) => p.evaluate((r) => window.receive(r), m)
    await p.setContent(html)
    await p.locator('article').first().waitFor()
    if (op === 'preview') {
      await p.locator('[data-tab=installed]').click()
      await p.getByText('已安装 9 个插件').waitFor()
      await p.screenshot({ path: folder + '/installed.png' })
      await p.locator('[data-tab=agent]').click()
      await p.getByText('专用 DSH Agent', { exact: true }).waitFor()
      await p.screenshot({ path: folder + '/agent.png' })
      assert.deepEqual(errors, [])
      deliver = null
    } else {
      await p.screenshot({ path: folder + '/market.png' })
      // The URL acceptance suite also reopens offline. The published baseline
      // predates the center updater, so keep historical ZIP tests usable.
      if ((await list()).centerUpdate) {
        await p.locator('#center-update button').click()
        await p.locator('dialog .error').filter({ hasText: '无法检查插件中心版本' }).waitFor()
        const schedule = p.locator('dialog input[type=checkbox]')
        assert(await schedule.isChecked())
        await schedule.uncheck()
        await p.waitForFunction(() => !document.querySelector('dialog input')?.disabled)
        assert.equal((await list()).centerUpdate.automatic, false)
        await p.locator('#close').click()
      }
      for (const purpose of ['设计', '产品']) {
        await p.locator('#purpose').selectOption(purpose)
        await p.locator('article .purpose').first().filter({ hasText: purpose }).waitFor()
        await p.screenshot({ path: folder + '/' + purpose + '.png' })
      }
      await p.locator('#purpose').selectOption('')
      await p.locator('#type').selectOption('技能')
      await p.locator('article .types').first().filter({ hasText: '技能' }).waitFor()
      await p.locator('#type').selectOption('')
      await p.getByText('已实测', { exact: true }).first().click()
      await p.getByText('9 个插件', { exact: true }).waitFor()
      await p.locator('#query').fill('dsh-table-ingest')
      await p.getByText('1 个插件', { exact: true }).waitFor()
      await p.locator('article .link').first().click()
      await p.locator('#close').click()
      await p.locator('#import').click()
      await p.locator('dialog input').fill(folder + '/10072.tgz')
      await p.getByText('检查插件', { exact: true }).click()
      await p.locator('dialog input[type=checkbox]').check()
      await p.screenshot({ path: folder + '/install.png' })
      await p.getByText('安装并启用', { exact: true }).click()
      await p.locator('dialog').waitFor({ state: 'hidden' })
      await p.locator('main .usage').filter({ hasText: 'table_ingest' }).waitFor()
      await p.locator('main .usage .sample').first().waitFor()
      await p.screenshot({ path: folder + '/guide.png' })
      await p.locator('[data-tab=skills]').click()
      await p.locator('#type').waitFor({ state: 'hidden' })
      await p.locator('#query').fill('截图')
      await p.locator('article').filter({ hasText: 'screenshot' }).first().waitFor()
      await p.getByText('Alma 内置技能 · 中文速查 · 1', { exact: true }).waitFor()
      await p.screenshot({ path: folder + '/dictionary.png' })
      await p.locator('#locale').selectOption('en')
      await p.locator('html[lang=en]').waitFor({ state: 'attached' })
      assert.equal(await p.locator('#query').inputValue(), '截图')
      await p.locator('#query').fill('screenshot')
      await p.getByText('Capture your Mac screen', { exact: true }).waitFor()
      await p.getByText('Alma built-in skills · 1', { exact: true }).waitFor()
      await p.setViewportSize({ width: 320, height: 700 })
      assert(await p.locator('header h1').evaluate((el) => el.scrollWidth <= el.clientWidth))
      await p.setViewportSize({ width: 432, height: 820 })
      await p.locator('#locale').selectOption('auto')
      await p.locator('html[lang=zh-CN]').waitFor({ state: 'attached' })
      await p.getByText('Alma 内置技能 · 中文速查 · 1', { exact: true }).waitFor()
      await p.locator('[data-tab=installed]').click()
      await p.locator('article').getByText('已启用', { exact: true }).waitFor()
      await p.locator('#period').selectOption('7')
      await p.waitForFunction(
        () => document.getElementById('period')?.value === '7' && !document.getElementById('period').disabled,
      )
      assert.equal((await list()).updates.days, 7)
      await p.locator('#period').selectOption('0')
      await p.waitForFunction(
        () => document.getElementById('period')?.value === '0' && !document.getElementById('period').disabled,
      )
      await p.getByText('检查全部更新', { exact: true }).click()
      // The pinned local archive matches an npm record. The isolated Alma server blocks outbound traffic.
      await p.locator('.updatebar').getByText('检查失败 1', { exact: true }).waitFor()
      assert.equal((await list()).updates.items[0].source, 'npm')
      assert.equal((await list()).updates.days, 0)
      await p.getByText('停用', { exact: true }).click()
      await p.locator('article').getByText('已停用', { exact: true }).waitFor()
      await p.getByText('启用', { exact: true }).click()
      await p.locator('article').getByText('已启用', { exact: true }).waitFor()
      await p.setViewportSize({ width: 320, height: 700 })
      await p.locator('[data-tab=agent]').click()
      await p.getByText('专用 DSH Agent', { exact: true }).waitFor()
      const settings = p.locator('details.advanced')
      assert.equal(await settings.getAttribute('open'), null)
      await settings.getByText('高级兼容性设置', { exact: true }).click()
      await settings.getByText('ACP 首轮兼容', { exact: true }).waitFor()
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.deepEqual(errors, [])
      deliver = null
    }
  }
  if (op === 'install') {
    for (const sample of JSON.parse(fs.readFileSync(new URL('fixtures.json', import.meta.url))).samples) {
      if (sample.id === 10072) continue
      const preview = await rpc('inspect', { path: folder + '/' + sample.id + '.tgz' })
      assert.equal(preview.sha, sample.sha256)
      assert.equal(preview.name, sample.name)
      await rpc('install', { token: preview.slot, mode: preview.mode, enabled: true, trust: true })
    }
  }
  if (op === 'resumeMemory') await rpc(op, { enabled: args[0] === 'on', confirm: true })
  if (op === 'counter') {
    const preview = await rpc('inspect', { path: folder + '/checker' })
    assert.equal(preview.name, 'temp-isolation-counter')
    await rpc('install', { token: preview.slot, mode: 'native', enabled: true, trust: true })
  }
  if (op === 'configure') {
    const [name, mode, enabled] = args
    await rpc('configure', { name, mode, enabled: enabled === 'true' })
  }
  if (op === 'connect') {
    const a = await rpc('connect', { confirm: true })
    const b = await rpc('connect', { confirm: true })
    assert.equal(a.provider, b.provider)
    assert.equal(b.created, false)
    fs.writeFileSync(folder + '/provider', a.provider)
  }
  if (op === 'remove') for (const name of args) await rpc('remove', { name })
  const state = await list()
  assert.equal(state.total, 9)
  fs.writeFileSync(folder + '/state.json', JSON.stringify(state, null, 2))
  console.log(
    op,
    state.installed.length,
    state.installed.filter((r) => r.error).map((r) => [r.name, r.error]),
  )
} finally {
  await browser?.close()
  socket.close()
  clearTimeout(timeout)
}
