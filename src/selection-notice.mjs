// Loaded by Cordis only in the temporary profile of the dedicated DSH process.
// The pre-step notice is attributed to this bundle, separate from user input.
import { createUserMessage } from '@deepseek-ai/dsh-llm'
export const name = 'alma-dsh-selection-notice'
export const inject = ['tools', 'agents']
// Alma also renders its proxy catalog into the first text block, independently
// of MCP tools/list. Only edit the recognized generated prefix before user text.
const start =
  'You are a function calling AI model. You are provided with function signatures within <tools></tools>'
const catalog = 'Here are the available tools: <tools> '
const end = ' </tools>\nUse the following pydantic model json schema for each tool call'
const footer = '\n<tool_call>\n{"name": "<function-name>", "arguments": <args-dict>}\n</tool_call>'
const marker = /^dsh-pick__(?:plugin|tool)_[A-Za-z0-9_-]+$/
export function cleanCatalog(text) {
  if (!text.startsWith('System: You are running inside Alma,') || !text.includes('dsh-pick__')) return text
  const boundary = text.indexOf('[Context: <reminder>Authoritative Local DateTime:')
  if (boundary < 0 || text.indexOf('[Message sent-at:') < boundary) return text
  const prefix = text.slice(0, boundary)
  const begin = prefix.indexOf(start)
  const open = prefix.indexOf(catalog, begin)
  const close = prefix.indexOf(end, open)
  if (
    begin < 0 ||
    open < begin ||
    close < open ||
    prefix.indexOf(footer, close) !== prefix.trimEnd().length - footer.length ||
    !prefix.trimEnd().endsWith(footer)
  )
    return text
  const lines = prefix.slice(open + catalog.length, close).split('\n')
  let keep
  try {
    keep = lines.filter((line) => {
      const entry = JSON.parse(line)
      return entry.type !== 'function' || !marker.test(entry.function?.name)
    })
  } catch {
    return text
  }
  if (keep.length === lines.length) return text
  if (!keep.length) return text.slice(0, begin) + text.slice(boundary)
  return text.slice(0, open + catalog.length) + keep.join('\n') + text.slice(close)
}

function prepare(messages) {
  const mentioned = new Set()
  const cleaned = messages.map((message) => {
    if (message.source?.kind !== 'user' || !Array.isArray(message.content)) return message
    const content = message.content.map((part) => {
      if (part.type !== 'text') return part
      const text = cleanCatalog(part.text)
      const stamp = text.indexOf('[Message sent-at:')
      const body = stamp < 0 ? text : text.slice(text.indexOf('\n', stamp) + 1)
      for (const token of body.matchAll(/[A-Za-z0-9_-]+/g))
        if (token[0].length <= 128) mentioned.add(token[0])
      return text === part.text ? part : { ...part, text }
    })
    return content.some((p, i) => p !== message.content[i]) ? { ...message, content } : message
  })
  return { cleaned, mentioned }
}

export function toolDelta(previous, current, mentioned = new Set(), initial = []) {
  const names = (entries) =>
    new Set(
      entries
        .map((x) => x.name)
        .filter(
          (n) =>
            typeof n === 'string' &&
            /^[A-Za-z0-9_-]{1,128}$/.test(n) &&
            !n.startsWith('mcp__') &&
            !marker.test(n),
        ),
    )
  const after = names(current)
  const before = names(previous ?? [])
  const added = [...after].filter(
    (n) => mentioned.has(n) || (previous ? !before.has(n) : initial.includes(n)),
  )
  const removed = [...before].filter((n) => !after.has(n))
  if (previous && !added.length && !removed.length) return
  const intro =
    'DSH native functions are provided separately from the Alma proxy tools. ' +
    (!previous ? 'Current native functions: ' + [...after].join(', ') + '. ' : '')
  const info = added.map((name) => {
    const schema = current.find((t) => t.name === name).parameters
    const properties = Object.fromEntries(
      Object.entries(schema?.properties ?? {})
        .filter(([key]) => /^[a-zA-Z0-9_-]{1,80}$/.test(key))
        .slice(0, 40)
        .map(([key, v]) => [
          key,
          {
            type: ['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'].includes(v?.type)
              ? v.type
              : undefined,
          },
        ]),
    )
    const required = Array.isArray(schema?.required)
      ? schema.required.filter((k) => Object.hasOwn(properties, k))
      : []
    const parameters = { type: 'object', properties, ...(required.length ? { required } : {}) }
    return { type: 'function', function: { name, parameters } }
  })
  const granted = added.length
    ? 'Confirmed available in this turn: <tools> ' +
      (JSON.stringify(info).length < 5000 ? JSON.stringify(info) : added.join(', ')) +
      ' </tools>. For a requested and authorized invocation, use the native function directly with its declared arguments. The picker entries are UI controls. '
    : ''
  const revoked = removed.length ? 'No longer available in DSH: ' + removed.join(', ') + '. ' : ''
  return (
    intro +
    granted +
    revoked +
    'Use the current native function list. Never present a previous result as a fresh call.'
  )
}
export function apply(ctx) {
  trackChanges(ctx)
}
export function trackChanges(ctx) {
  let checked = new WeakSet()
  let active = []
  ctx.on(
    'agent/pre-step',
    async ({ agent, signal, step }, next) => {
      const decision = await next()
      if (decision.kind !== 'enter' || signal.aborted || step !== 1) return decision
      const { cleaned, mentioned } = prepare(decision.messages)
      // Avoid per-turn reminders for incidental words such as "read" or "edit".
      if (checked.has(agent) && ![...mentioned].some((n) => active.includes(n) || n.includes('_')))
        return { ...decision, messages: cleaned }
      const current = ctx.tools.getAll(agent)
      const previous = checked.has(agent) ? current : agent.session.requestHeader()?.tools
      const text = toolDelta(previous, current, mentioned, active)
      checked.add(agent)
      if (!text) return { ...decision, messages: cleaned }
      const notice = createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: name, form: 'notice', summary: 'Alma 插件工具变更' },
      })
      return { ...decision, messages: [...cleaned, notice] }
    },
    { prepend: true },
  )
  return (tools = []) => {
    active = tools
    checked = new WeakSet()
  }
}
