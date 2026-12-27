import { validThread } from './session-workers.mjs'

const prefix = 'plugin--alma-dsh-compat--'
export function selected(row, tool) {
  return (
    row.tools === '__auto__' ||
    row.tools === '__all__' ||
    (Array.isArray(row.tools) && row.tools.includes(tool))
  )
}

export function addTurnNote(input, output, text) {
  const parts = output.parts ?? input.parts
  if (
    !Array.isArray(parts) ||
    output.content !== undefined ||
    !parts.some((x) => x?.type === 'text' && typeof x.text === 'string' && x.text.trim()) ||
    parts.some((x) => x?.type === 'text' && typeof x.text === 'string' && x.text.trimStart().startsWith('/'))
  )
    return
  // This extra content block is sent to the model, not written to the
  // stored user message. Never edit or replace the existing parts.
  output.parts = [...parts, { type: 'text', text }]
}

// Alma 0.4.3082 supplies the thread on tool.willExecute but passes an empty
// threadId to the registered SDK callback. Bind a single execution by object
// identity. Never store a last/active thread, or trust a model-supplied field.
export class ApiCalls {
  constructor(events, getApi, isLinked) {
    this.isLinked = isLinked
    this.getApi = getApi
    this.events = events
    this.tools = new Map()
    this.calls = new WeakMap()
    this.denied = new Map()
    this.staged = new Map()
    // Only remember successful selection checks in this process. No messages,
    // arguments, model output or tool history need to be read from disk.
    this.used = new Map()
  }

  effective(row) {
    const item = this.staged.get(row?.id)
    if (item?.invalid) throw Error('会话选择备份损坏，未执行插件')
    return item && JSON.stringify(item.staged) === JSON.stringify(row.tools)
      ? { ...row, tools: item.original }
      : row
  }

  // A rejected invocation can create a recovery hint. Never store prompts,
  // arguments or tool output. A hint cannot grant permission to execute.
  remember(thread, model, tool, owner) {
    if (!owner || owner !== this.tools.get(tool) || typeof model !== 'string') return
    const previous = this.denied.get(thread)
    const tools = previous?.model === model ? previous.tools : new Map()
    tools.set(tool, owner)
    this.denied.delete(thread)
    this.denied.set(thread, { model, tools })
    if (this.denied.size > 128) this.denied.delete(this.denied.keys().next().value)
  }

  // Antigravity caches earlier lazy tool names even when tools/list
  // already reflects a change. Use a separate block on the outbound turn.
  async remindAgent(input, output) {
    const { threadId, providerId, model } = input
    if (!output || !validThread(threadId) || !providerId || !model) return
    try {
      const api = await this.getApi()
      const row = await api('threads/' + encodeURIComponent(threadId))
      if (
        row?.id !== threadId ||
        row.metadata?.isolated ||
        row.model !== providerId + ':' + model ||
        !Array.isArray(row.tools)
      )
        return
      const provider = (await api('providers')).find((p) => p.id === providerId)
      if (!provider?.enabled || provider.type !== 'acp') return
      const names = this.agentSelection(providerId, provider, row.tools)
      if (
        !Array.isArray(names) ||
        !names.every((n) => typeof n === 'string' && /^[a-zA-Z0-9_-]{1,38}$/.test(n))
      )
        return
      const note = names.length
        ? '本轮 MCP 服务 alma_dsh 仅勾选了 ' +
          names.join('、') +
          '。之前的停用和失败记录不适用于本轮。如用户明确要求已选工具，请根据最新清单使用，仍须按正常流程授权。'
        : '本轮 MCP 服务 alma_dsh 的所有工具均已停用。禁止试调或查询该服务，即使上轮曾成功使用。请正常回答用户问题。'
      addTurnNote(
        input,
        output,
        '[Alma · 本轮工具权限] ' + note + ' 不得使用该服务中未选的工具。无需说明本提示。',
      )
    } catch {
      // The existing MCP filters and permission gate remain authoritative.
    }
  }

  async remind(input, output, turn = false) {
    const thread = input?.threadId
    const record = this.denied.get(thread)
    if (
      !output ||
      !validThread(thread) ||
      !input.providerId ||
      !input.model ||
      this.isLinked?.(input.providerId)
    )
      return
    const model = input.providerId + ':' + input.model
    const current = record?.model === model ? record : null
    if (!current && !this.isLinked) return
    try {
      const api = await this.getApi()
      const row = this.effective(await api('threads/' + encodeURIComponent(thread)))
      if (row?.id !== thread || row.metadata?.isolated || row.model !== model) return
      const provider = (await api('providers')).find((p) => p.id === input.providerId)
      if (!provider?.enabled || provider.type === 'acp' || this.denied.get(thread) !== record) return
      const prompt = output.systemPrompt ?? input.systemPrompt ?? ''
      const explicit = Array.isArray(row.tools)
      const names = [...this.tools.keys()].filter(
        (tool) => selected(row, tool) && /^[\w-]{1,38}$/.test(tool.slice(prefix.length)),
      )
      const reselected = names.filter((tool) => current?.tools.get(tool) === this.tools.get(tool))
      if (!explicit && !reselected.length) return
      if (!this.isLinked && !current) return
      if (turn) {
        if (!explicit || this.used.get(thread) !== model) return
        const text =
          '[Alma · 本轮工具权限] ' +
          (names.length
            ? '本轮 DSH 仅允许 ' +
              names.join('、') +
              '。旧的停用状态已失效。如果用户明确要求使用已选且当前提供的工具，请实际调用。禁止调用其他以 plugin--alma-dsh-compat-- 开头的函数。'
            : '本轮所有以 plugin--alma-dsh-compat-- 开头的函数均已停用，禁止尝试调用。') +
          '历史调用不代表当前可用。请正常回答用户，不必提及此提示。'
        addTurnNote(input, output, text)
        return
      }
      const note =
        explicit && names.length === 0
          ? '本轮未勾选本中心的任何工具。'
          : (reselected.length ? '本轮已重新勾选 ' + reselected.join('、') + '。' : '') +
            (explicit ? '本轮仅勾选 ' + names.join('、') + '。' : '')
      output.systemPrompt =
        prompt +
        '\n[DSH 插件中心] ' +
        note +
        '权限范围仅限前缀 plugin--alma-dsh-compat-- 的函数。仅可使用本轮勾选且实际提供的函数。历史调用不代表授权，不得试调已取消的函数。'
    } catch {
      // If the selection cannot be verified, leave the host prompt intact.
    }
  }

  unbind() {
    this.turnHook?.dispose()
    this.turnHook = undefined
    this.used.clear()
    this.promptHook?.dispose()
    this.promptHook = undefined
    this.hook?.dispose()
    this.hook = undefined
    this.calls = new WeakMap()
  }

  bind(events) {
    this.events = events
    if (!events?.on) return
    if (this.getApi)
      this.promptHook ??= this.events.on('chat.system.transform', (input, output) => {
        if (this.isLinked || this.denied.has(input?.threadId)) return this.remind(input, output)
      })
    if (this.isLinked && this.getApi)
      this.turnHook ??= this.events.on('chat.message.willSend', (input, output) => {
        if (this.agentSelection?.(input?.providerId)) return this.remindAgent(input, output)
        if (this.used.has(input?.threadId)) return this.remind(input, output, true)
      })
    this.hook ??= this.events.on(
      'tool.willExecute',
      (input, output) => {
        const owner = this.tools.get(input?.tool)
        if (!owner || !output || output.cancel) return
        const thread = input.context?.threadId
        const args = output.args ?? input.args
        if (!validThread(thread) || !args || typeof args !== 'object' || Array.isArray(args)) return
        // Respect earlier transformations. A fresh object also handles concurrent
        // calls that use the very same empty object. No extra fields cross the SDK.
        const scoped = { ...args }
        this.calls.set(scoped, { owner, thread })
        output.args = scoped
      },
      { priority: -100 },
    )
  }

  watch(id) {
    if (!this.events?.on) return
    const tool = prefix + id
    const registration = Symbol(tool)
    this.bind(this.events)
    this.tools.set(tool, registration)
    return {
      dispose: () => {
        if (this.tools.get(tool) !== registration) return
        this.tools.delete(tool)
        for (const [thread, record] of this.denied) {
          record.tools.delete(tool)
          if (!record.tools.size) this.denied.delete(thread)
        }
        if (!this.tools.size) {
          this.unbind()
        }
      },
    }
  }

  // Repeat only read-only preflight on a local API timeout. Never replay a tool.
  async selection(thread, tool, retry = true) {
    try {
      const api = await this.getApi()
      const row = this.effective(await api('threads/' + encodeURIComponent(thread)))
      if (row?.id !== thread || row.metadata?.isolated) throw Error('无法确认工具所属会话，未执行插件')
      const allowed =
        row.tools == null ? (await api('settings')).chat?.defaultToolSelection !== 'none' : selected(row, tool)
      return { row, allowed }
    } catch (error) {
      if (retry && error?.name === 'TimeoutError') return this.selection(thread, tool, false)
      throw error
    }
  }

  async resolve(id, args, direct, privacy) {
    const thread = this.thread(id, args, direct)
    if (!thread && this.staged.size) throw Error('同步工具清单期间无法确认会话，未执行插件')
    // An API model can retain an earlier list after a mid-chat selection change.
    // Validate the saved selection for this invocation, even for global caches.
    if (thread && this.getApi) {
      const tool = prefix + id
      const owner = this.tools.get(tool)
      const { row, allowed } = await this.selection(thread, tool)
      if (privacy) privacy.persistent = row.isIncognito === false
      if (!allowed) {
        this.remember(thread, row.model, tool, owner)
        throw Error('本轮未勾选此工具，未执行插件。本轮请勿重试。后续轮次重新勾选后可按新请求调用。')
      }
      if (owner && typeof row.model === 'string') {
        this.used.delete(thread)
        this.used.set(thread, row.model)
        if (this.used.size > 128) this.used.delete(this.used.keys().next().value)
      }
      const record = this.denied.get(thread)
      if (record?.tools.get(tool) === owner && owner) {
        record.tools.delete(tool)
        if (!record.tools.size) this.denied.delete(thread)
      }
    }
    return thread
  }

  thread(id, args, direct) {
    const call = this.calls.get(args)
    this.calls.delete(args)
    if (call && call.owner !== this.tools.get(prefix + id)) return
    if (direct && (!validThread(direct) || (call && call.thread !== direct))) return
    return direct || call?.thread
  }
}
