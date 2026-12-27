import { discover } from './discovery.mjs'
import { localeHost, clientLanguage, watchLanguage } from './locale.mjs'
import fs from 'node:fs/promises'
import { undoFile } from './use.mjs'
import { bindApiCatalog } from './api-catalog.mjs'
import { park, refreshing, resume } from './reload.mjs'
import { bindFirstTurn } from './first-turn.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Center } from './center.mjs'
const icon =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 2 22 7 12 12 2 7Z M2 12l10 5 10-5M2 17l10 5 10-5"/></svg>'
export async function activate(alma) {
  const previous = await resume(alma)
  const base = await localeHost(alma)
  const center = previous ?? new Center(alma, (await clientLanguage(base)) ?? 'auto')
  const title = () => (center.locale === 'zh' ? 'DSH 插件中心' : 'DSH Plugin Center')
  const handles = []
  let closing
  const dispose = (handoff = false) =>
    (closing ??= (async () => {
      for (const h of handles.reverse()) h.dispose()
      if (handoff) {
        try {
          await park(center)
          return
        } catch (e) {
          alma.logger.warn('无法交接插件实例，正在关闭')
        }
      }
      await center.close()
    })())
  try {
    if (!previous) await center.start()
    if (alma.events?.on)
      handles.push(
        bindFirstTurn(center),
        bindApiCatalog(center),
        alma.events.on('chat.message.willSend', (input, output) => discover(center, input, output)),
        alma.events.on('thread.deleted', ({ threadId }) => {
          if (threadId) void fs.rm(undoFile(center, threadId), { force: true }).catch(() => {})
          center.privateUndo?.delete(threadId)
          center.memory.forgetThread(threadId)
          center.apiCalls.denied.delete(threadId)
          return center.pool.release((entry) => entry.thread === threadId)
        }),
      )
    const panel = alma.ui.createPanel({
      id: 'center',
      title: title(),
      icon,
      html: readFileSync(join(alma.extensionPath, 'panel.html'), 'utf8'),
    })
    handles.push(panel)
    center.self.notify = (centerUpdate) => panel.postMessage({ centerUpdate })
    center.updates.notify = (updates) => panel.postMessage({ updates })
    center.notify = () => panel.postMessage({ refresh: true })
    handles.push(
      panel.onMessage(async (m) => {
        if (!m || typeof m.requestId !== 'string' || m.requestId.length > 100) return
        try {
          const data = await center.request(m)
          panel.postMessage({ requestId: m.requestId, data })
          if (data?.changed) center.notify()
        } catch (e) {
          panel.postMessage({ requestId: m.requestId, error: String(e.message || e).slice(0, 550) })
        }
      }),
    )
    const button = alma.ui.createToolbarButton({
      id: 'center',
      icon,
      tooltip: title(),
      onClick: () => panel.toggle(),
    })
    const command = () =>
      alma.commands.register('open', {
        title: center.locale === 'zh' ? '打开 DSH 插件中心' : 'Open DSH Plugin Center',
        handler: () => panel.show(),
      })
    let open = command()
    handles.push(button, {
      dispose() {
        open.dispose()
        center.onLocale = undefined
      },
    })
    center.onLocale = (display) => {
      if (panel.title !== title()) {
        panel.title = title()
        button.tooltip = title()
        open.dispose()
        open = command()
      }
      panel.postMessage({ display })
    }
    handles.push(
      watchLanguage(base, (value) => {
        void center
          .enqueue(async () => {
            if (center.closing || value === center.clientLanguage) return
            if (center.language.mode && center.language.mode !== 'auto') {
              center.clientLanguage = value
              return
            }
            await center.setLocale('auto', value)
          })
          .catch(() => alma.logger.warn('Unable to apply the Alma language setting'))
      }),
    )
    if (previous) alma.logger.info('插件刷新完成，已沿用运行中的实例')
    return { dispose: () => dispose(refreshing(new Error().stack)) }
  } catch (e) {
    await dispose()
    throw e
  }
}
