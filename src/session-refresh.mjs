// One ACP process per Alma thread. Keep client request IDs and server-initiated
// requests intact. Never replay a prompt, an approval or conversation history.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { prepareProfile } from './session-profile.mjs'

const opens = new Set(['session/new', 'session/resume', 'session/load', 'session/fork'])
const changes = new Set(['session/set_model', 'session/set_mode', 'session/set_config_option'])
const encode = (obj) => JSON.stringify(obj) + '\n'
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const parse = (line) => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}
// Keep tool availability next to the new request in Codex's own context.
// A cached definition or prior reply is never evidence of permission.
export function codexTurn(line, m, names) {
  const parts = m?.params?.prompt
  if (
    !Array.isArray(parts) ||
    !Array.isArray(names) ||
    !parts.some((x) => x?.type === 'text' && typeof x.text === 'string' && x.text.trim()) ||
    parts.some(
      (x) => x?.type === 'text' && typeof x.text === 'string' && x.text.trimStart().startsWith('/'),
    ) ||
    !names.every((n) => typeof n === 'string' && /^[a-zA-Z0-9_-]{1,38}$/.test(n))
  )
    return line
  const text =
    '[Alma · 本轮工具权限] ' +
    (names.length
      ? '本轮 MCP 服务 alma_dsh 仅允许 ' +
        names.join('、') +
        '。清单已更新，以当前可用工具为准。仅在需要时使用已选工具。'
      : '本轮 MCP 服务 alma_dsh 的所有工具都已停用。') +
    '禁止试调或探测该服务中未选的工具。历史调用不代表本轮授权。正常回答用户问题，无需说明此提示。'
  return JSON.stringify({ ...m, params: { ...m.params, prompt: [...parts, { type: 'text', text }] } })
}
export async function managedSession({
  command,
  args,
  codex,
  sync,
  policy,
  fix,
  input = process.stdin,
  output = process.stdout,
  env = process.env,
  timeout = 30000,
}) {
  const relay = (line) => output.write(line + '\n')
  const fail = (id, message, code = -32603) =>
    output.write(encode({ jsonrpc: '2.0', id, error: { code, message } }))
  const pending = new Map(),
    local = new Map(),
    settings = new Map()
  let init,
    session,
    active,
    peer,
    closing = false,
    refreshing,
    dirty = false
  // Older bridges and Codex provide a plain array. Only the dedicated DSH
  // bridge can opt into the private control channel and advertise live slots.
  const portable = (plan) => !codex && Array.isArray(plan.slots)
  const fixed = (plan) => (portable(plan) ? plan.bundles.filter((b) => !b.live) : plan)
  // The lifetime of a Codex thread is decided once, before its first open.
  // Later tool changes must neither change it nor enter the tool list.
  const initial = await policy()
  const ephemeral = codex && initial.ephemeral === true
  const tools = (plan) => {
    // A delayed marker must not send a test prompt into a persistent session.
    if (codex && plan.ephemeral === true && !ephemeral) throw Error('Test session opened without marker')
    return codex && !Array.isArray(plan) ? plan.bundles : plan
  }
  let selection = tools(initial)
  let nativeOnly = false,
    restore = false,
    reset = false
  const makeProfile = (plan, resume = false, native = false) =>
    prepareProfile(env.DSH_HOME, native ? plan.bundles : fixed(plan), resume, !native && portable(plan))
  async function switchBindings(plan) {
    const ref = peer
    const active = await ref.profile.specs(plan.bundles, restore)
    const channel = ref.child.stdio[3]
    if (!channel.writable) return false
    const id = randomUUID()
    let timer
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(Error('DSH control timeout')), timeout)
        ref.change = { id, resolve, reject }
        channel.write(encode({ id, active, slots: plan.slots }))
      })
    } catch (error) {
      nativeOnly = true
      throw error
    } finally {
      clearTimeout(timer)
      ref.change = null
    }
  }
  function start(profile) {
    const child = spawn(command, profile ? ['--profile', profile.name] : args, {
      env,
      stdio: profile?.live ? ['pipe', 'pipe', 'inherit', 'pipe'] : ['pipe', 'pipe', 'inherit'],
    })
    profile?.track?.(child.pid)
    sync?.track(child.pid)
    const ref = { child, profile }
    peer = ref
    if (profile?.live) {
      const channel = child.stdio[3]
      const lost = () => ref.change?.reject(Error('DSH control closed'))
      channel.on('error', lost)
      channel.on('close', lost)
      createInterface({ input: channel, crlfDelay: Infinity }).on('line', (line) => {
        const msg = parse(line)
        if (ref.change && msg?.id === ref.change.id) ref.change.resolve(msg.ok === true)
      })
    }
    child.on('error', () => {})
    child.stdin.on('error', () => {})
    ref.closed = new Promise((done) =>
      child.once('close', (code) => {
        profile?.cleanup()
        for (const [id, w] of local)
          if (w.ref === ref) {
            local.delete(id)
            w.reject(Error('Agent exited'))
          }
        if (peer === ref && !ref.retiring && !closing) {
          peer = null
          if (!refreshing) {
            input.destroy()
            process.exitCode = code ?? 1
          } else dirty = true
        }
        done()
      }),
    )
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      const m = parse(line)
      if (!m || ref.retiring) return
      if (!m.method && m.id != null) {
        const w = local.get(m.id)
        if (w && w.ref === ref) {
          local.delete(m.id)
          if (m.error) w.reject(Error('ACP refresh failed'))
          else w.resolve(m.result)
          return
        }
        const request = pending.get(m.id)
        pending.delete(m.id)
        if (active === m.id) active = undefined
        if (request && !m.error) {
          if (request.method === 'initialize') init = request.params
          if (opens.has(request.method)) {
            if (ref.profile?.live) {
              if (session) reset = true
              restore = request.method !== 'session/new'
            }
            session = {
              ...request.params,
              sessionId: m.result?.sessionId ?? request.params.sessionId,
            }
            settings.clear()
          }
          if (changes.has(request.method))
            settings.set(request.method + '-' + (request.params.configId || ''), request)
        }
      }
      relay(line)
    })
  }
  function send(line) {
    if (!peer || peer.retiring || !peer.child.stdin.writable) throw Error('Agent stopped')
    peer.child.stdin.write(line + '\n')
  }
  async function stop(ref) {
    if (!ref) return
    if (!ref.retiring) {
      ref.retiring = true
      ref.child.stdin.end()
      const term = setTimeout(() => ref.child.kill('SIGTERM'), 1800)
      const kill = setTimeout(() => ref.child.kill('SIGKILL'), 4500)
      ref.closed.then(() => {
        clearTimeout(term)
        clearTimeout(kill)
      })
    }
    await ref.closed
  }
  async function rpc(method, params) {
    const id = randomUUID()
    let timer
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(Error('timeout')), timeout)
        local.set(id, { resolve, reject, ref: peer })
        send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
      })
    } finally {
      clearTimeout(timer)
      local.delete(id)
    }
  }
  async function reload(plan, params) {
    const profile = await makeProfile(plan, true, nativeOnly && portable(plan))
    restore = true
    try {
      await stop(peer)
      if (closing) throw Error('closed')
      start(profile)
    } catch (e) {
      profile.cleanup()
      throw e
    }
    await rpc('initialize', init)
    await resume(params)
  }
  async function resume(params) {
    const resumed = await rpc('session/resume', params)
    if (resumed?.sessionId && resumed.sessionId !== params.sessionId) throw Error('Session mismatch')
    for (const { method, params } of settings.values()) await rpc(method, params)
  }
  async function refresh(next, id) {
    if (!id || !session || !init || session.sessionId !== id || pending.size)
      throw Error('Session unavailable')
    const canSwitch =
      !dirty &&
      !reset &&
      peer?.profile?.live &&
      portable(next) &&
      portable(selection) &&
      same(fixed(next), fixed(selection))
    dirty = true
    if (canSwitch && (await switchBindings(next))) {
      selection = next
      dirty = false
      return
    }
    const params = { ...session, mcpServers: [...(session.mcpServers || [])] }
    if (codex) {
      // Reuse the single MCP registration from the accepted session open.
      if (!params.mcpServers.length) throw Error('Missing Codex MCP configuration')
      // A session may have no persistent rollout. A resume request can
      // fail even for a healthy client. Notify its own live MCP instead.
      // Keep execution gated by the current selection even on a missed read.
      if (sync) await sync.refresh()
      else await resume(params)
    } else {
      // No user prompt reaches a partially active profile. A negative
      // acknowledgement switches this relay to native loading for its lifetime.
      if (canSwitch) nativeOnly = true
      await reload(next, params)
      if (peer.profile.live && !(await switchBindings(next))) {
        nativeOnly = true
        await reload(next, params)
      }
    }
    selection = next
    reset = false
    dirty = false
  }
  let codexChanged = false
  async function prompt(m, line) {
    const task = { id: m.id, cancelled: false }
    refreshing = task
    try {
      const next = tools(await policy())
      if (closing) return
      if (peer?.profile?.live && session?.sessionId !== m.params.sessionId) throw Error('Session mismatch')
      if (!task.cancelled && (dirty || reset || !same(next, selection))) {
        await refresh(next, m.params.sessionId)
        if (codex && sync) codexChanged = true
        if (!same(next, tools(await policy()))) throw Error('Selection changed again')
      }
      if (closing) return
      if (task.cancelled) return fail(m.id, '已取消', -32800)
      send(codexChanged && codex && sync ? codexTurn(line, m, next) : line)
      active = m.id
    } catch {
      if (!closing)
        fail(
          m.id,
          task.cancelled
            ? '已取消'
            : '未能在原会话刷新工具，本条消息未发送。请确认插件中心已连接、Agent 空闲后重试。',
        )
    } finally {
      refreshing = null
    }
  }
  start(codex ? null : await makeProfile(selection))
  if (peer.profile?.live) selection = { ...selection, bundles: fixed(selection) }
  const cleanup = () => peer?.profile?.cleanup()
  const close = () => {
    closing = true
    input.destroy()
    void stop(peer)
  }
  process.once('exit', cleanup)
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(sig, close)
  output.on('error', close)
  try {
    for await (const raw of createInterface({ input, crlfDelay: Infinity })) {
      if (closing) break
      let line = fix(raw)
      const m = parse(line)
      if (ephemeral && m?.method === 'session/new' && m.id != null && m.jsonrpc === '2.0') {
        const meta = m.params?._meta
        const record = (v) => v && typeof v === 'object' && !Array.isArray(v)
        if (
          !record(m.params) ||
          (meta != null && !record(meta)) ||
          (meta?.codex != null && !record(meta.codex))
        ) {
          fail(m.id, '测试会话元数据无效，未创建 Codex 会话', -32602)
          continue
        }
        m.params._meta = { ...meta, codex: { ...meta?.codex, ephemeral: true } }
        line = JSON.stringify(m)
      }
      if (m?.method === 'session/prompt') {
        if (refreshing || active != null) fail(m.id, '请等待当前一轮结束')
        else void prompt(m, line)
        continue
      }
      if (
        refreshing &&
        (m?.method === 'session/cancel' ||
          (m?.method === '$/cancelRequest' && m.params?.id === refreshing.id))
      ) {
        refreshing.cancelled = true
        continue
      }
      if (m?.method && m.id != null) {
        if (!peer || peer.retiring) {
          fail(m.id, 'Agent 尚未就绪，请重试')
          continue
        }
        if (refreshing) {
          fail(m.id, '工具正在刷新，请稍后重试')
          continue
        }
        if (m.method === 'initialize' || opens.has(m.method) || changes.has(m.method)) pending.set(m.id, m)
      }
      if (peer && !peer.retiring) send(line)
    }
  } finally {
    closing = true
    await stop(peer)
    process.off('exit', cleanup)
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.off(sig, close)
    output.off('error', close)
  }
}
