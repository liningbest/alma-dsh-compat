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
  const center = previous ?? new Center(alma)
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
        alma.events.on('thread.deleted', ({ threadId }) => {
          center.memory.forgetThread(threadId)
          center.apiCalls.denied.delete(threadId)
          return center.pool.release((entry) => entry.thread === threadId)
        }),
      )
    const panel = alma.ui.createPanel({
      id: 'center',
      title: 'DSH 插件中心',
      icon,
      html: readFileSync(join(alma.extensionPath, 'panel.html'), 'utf8'),
    })
    handles.push(panel)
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
    handles.push(alma.commands.register('open', { title: '打开 DSH 插件中心', handler: () => panel.show() }))
    handles.push(
      alma.ui.createToolbarButton({
        id: 'center',
        icon,
        tooltip: 'DSH 插件中心',
        onClick: () => panel.toggle(),
      }),
    )
    if (previous) alma.logger.info('插件刷新完成，已沿用运行中的实例')
    return { dispose: () => dispose(refreshing(new Error().stack)) }
  } catch (e) {
    await dispose()
    throw e
  }
}
