import { endpoint } from './host.mjs'

export const modes = ['auto', 'zh', 'en']
export function resolveLocale(mode, client, system = Intl.DateTimeFormat().resolvedOptions().locale) {
  if (mode === 'en' || mode === 'zh') return mode
  const code = String(client ?? '')
    .trim()
    .toLowerCase()
  const locale = ['', 'system', 'default', 'auto'].includes(code) ? system : code
  return /^(zh|cmn|yue)([-_]|$)/i.test(locale) ? 'zh' : 'en'
}
// Alma 0.4.3089 always returns "en" from its plugin i18n API. Subscribe to
// this host's settings stream. Never store the settings payload or send it to the panel.
export async function clientLanguage(base) {
  if (!base) return
  try {
    const res = await fetch(base + '/api/settings', { redirect: 'error', signal: AbortSignal.timeout(1500) })
    if (res.ok) return (await res.json())?.general?.language ?? 'auto'
  } catch {
    /* The local service may still be starting. */
  }
}
export async function localeHost(alma) {
  return endpoint(alma.globalStoragePath).catch(() => undefined)
}
export function watchLanguage(base, onChange) {
  if (!base) return { dispose() {} }
  let ws,
    timer,
    closed = false,
    delay = 1000
  const retry = () => {
    if (closed) return
    timer = setTimeout(connect, delay)
    timer.unref()
    delay = Math.min(30000, delay * 2)
  }
  function connect() {
    if (closed) return
    try {
      const socket = (ws = new WebSocket(base.replace(/^http:/, 'ws:') + '/ws/settings'))
      let received = false
      socket.onopen = async () => {
        delay = 1000
        const value = await clientLanguage(base)
        if (!closed && socket === ws && !received && typeof value === 'string') onChange(value)
      }
      socket.onmessage = ({ data }) => {
        if (closed || socket !== ws) return
        let event
        try {
          event = JSON.parse(data)
        } catch {
          return
        }
        if (event?.type !== 'settings_updated') return
        const language = event.data?.general?.language
        if (typeof language === 'string') {
          received = true
          onChange(language)
        }
      }
      // WebSocket emits close after an error. Reconnect only from onclose.
      socket.onerror = () => {}
      socket.onclose = () => {
        if (socket === ws) {
          ws = null
          retry()
        }
      }
    } catch {
      retry()
    }
  }
  connect()
  return {
    dispose() {
      closed = true
      clearTimeout(timer)
      ws?.close()
    },
  }
}
