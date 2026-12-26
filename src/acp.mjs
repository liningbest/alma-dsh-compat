// Local ACP stdin relay. Only augment client requests that establish a session.
// Only intercept denials for our own injected MCP. Alma handles all approvals.
import { sessionPolicy, requestBridge } from './session-profile.mjs'
import { managedSession } from './session-refresh.mjs'
import { spawn } from 'node:child_process'
import { Transform } from 'node:stream'
import { relaySync } from './catalog-sync.mjs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'

const methods = new Set(['session/new', 'session/load', 'session/resume', 'session/fork'])
export function inject(line, server, filter = false, observeRequest) {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return line
  }
  if (msg?.jsonrpc === '2.0' && msg.method === 'session/prompt' && msg.id != null) observeRequest?.(msg)
  if (
    !msg ||
    msg.jsonrpc !== '2.0' ||
    !methods.has(msg.method) ||
    !msg.params ||
    typeof msg.params !== 'object' ||
    Array.isArray(msg.params)
  )
    return line
  const servers = msg.params.mcpServers ?? []
  if (!Array.isArray(servers)) return line
  // DSH rejects the bare "node" executable advertised by Alma's own SDK proxy.
  // Preserve the proxy code, environment, permission flow and all user MCPs.
  let changed = false
  for (const proxy of servers) {
    if (
      proxy?.name === 'acp-ai-sdk-tools' &&
      (proxy.command === 'node' || (filter && proxy.command === process.execPath)) &&
      proxy.args?.[0] === '-e' &&
      Array.isArray(proxy.env) &&
      proxy.env.some((item) => item?.name === 'ACP_TOOL_PROXY_PORT' && /^\d+$/.test(item.value))
    ) {
      proxy.command = process.execPath
      if (filter) proxy.args = [fileURLToPath(new URL('./sdk-tools.mjs', import.meta.url)), ...proxy.args]
      changed = true
    }
  }
  const add = !!server && !servers.some((s) => s?.name === server.name)
  if (msg.id != null) observeRequest?.(msg, add)
  if (add) {
    msg.params.mcpServers = [...servers, server]
    changed = true
  }
  if (!changed) return line
  return JSON.stringify(msg)
}

export function relay(server, active, observeRequest, sync) {
  let rest = ''
  return new Transform({
    decodeStrings: false,
    transform(chunk, _, done) {
      rest += chunk
      const rows = rest.split('\n')
      rest = rows.pop()
      const pump = async () => {
        for (const line of rows) {
          let refresh = false
          const value = active()
            ? inject(line, server, false, (msg, add) => {
                observeRequest?.(msg, add)
                refresh = msg.method === 'session/prompt'
              })
            : line
          if (sync && refresh) await sync.refresh()
          this.push(value + '\n')
        }
      }
      pump().then(() => done(), done)
    },
    flush(done) {
      if (rest) this.push(active() ? inject(rest, server, false, observeRequest) : rest)
      done()
    },
  })
}
function permissionTool(call, peers) {
  const input = call?.rawInput
  if (!input || typeof input !== 'object' || Array.isArray(input)) return
  if ('ServerName' in input || 'ToolName' in input)
    return input.ServerName === 'alma_dsh' && typeof input.ToolName === 'string' && input.ToolName
  // Some agents only send a display summary and a qualified action title.
  // Never parse the summary or infer ownership from an unqualified tool name.
  if (
    typeof input.toolSummary !== 'string' ||
    Object.keys(input).length !== 1 ||
    typeof call.title !== 'string'
  )
    return
  const match = /^Run mcp_alma_dsh_([a-zA-Z0-9_-]{1,38})$/.exec(call.title)
  if (!match || peers.some((name) => call.title.startsWith('Run mcp_' + name + '_'))) return
  return match[1]
}
// Only associate an ACP session with this server after a successful open.
// A client may already have an unrelated MCP with the very same name.
export function permissionGate(check, reply) {
  const pending = new Map()
  const owned = new Map()
  const turns = new Map()
  function observeRequest(msg, add) {
    const session = msg.params?.sessionId
    if (msg.method === 'session/prompt') {
      if (owned.has(session)) turns.set(session, { id: msg.id })
      return
    }
    const peers = (msg.params?.mcpServers ?? []).map((server) => server?.name).filter(Boolean)
    pending.set(msg.id, { add, session, peers })
  }
  // Some agents end a rejected turn with only a collapsed tool event.
  // Label the local notice explicitly and never replace a model answer.
  function finishTurn(msg) {
    for (const [sessionId, turn] of turns) {
      if (turn.id !== msg.id) continue
      turns.delete(sessionId)
      if (!turn.blocked || turn.answered || msg.error || !msg.result?.stopReason) return
      const name = /^[a-zA-Z0-9_.-]{1,100}$/.test(turn.blocked) ? '「' + turn.blocked + '」' : ''
      const text =
        '【DSH 插件中心】本次未执行工具' + name + '。请检查「工具与技能」中的勾选状态和插件共享权限。'
      const update = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
      output.push(
        JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } }) + '\n',
      )
      return
    }
  }
  async function forward(line) {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return true
    }
    if (msg?.jsonrpc !== '2.0') return true
    const turn = turns.get(msg.params?.sessionId)
    if (
      turn &&
      msg.method === 'session/update' &&
      msg.params.update?.sessionUpdate === 'agent_message_chunk' &&
      msg.params.update.content?.text?.trim?.()
    )
      turn.answered = true
    if (msg.id == null) return true
    if (!msg.method && turns.size) finishTurn(msg)
    if (!msg.method && pending.has(msg.id)) {
      const { add, session, peers } = pending.get(msg.id)
      pending.delete(msg.id)
      const id = msg.result?.sessionId ?? session
      if (!msg.error && typeof id === 'string') {
        if (add) owned.set(id, peers)
        else owned.delete(id)
      }
      return true
    }
    if (msg.method !== 'session/request_permission' || !owned.has(msg.params?.sessionId)) return true
    const name = permissionTool(msg.params.toolCall, owned.get(msg.params.sessionId))
    if (!name) return true
    try {
      if ((await check(name)) === true) return true
    } catch {
      /* A disconnected bridge cannot grant an owned tool. */
    }
    if (turn) turn.blocked = name
    const options = msg.params.options
    const once =
      Array.isArray(options) &&
      options.find((o) => o?.kind === 'reject_once' && typeof o.optionId === 'string' && o.optionId)
    const outcome = once ? { outcome: 'selected', optionId: once.optionId } : { outcome: 'cancelled' }
    reply(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { outcome } }) + '\n')
    return false
  }
  let rest = ''
  async function pump(stream, chunk, last = false) {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    for (const line of lines) if (await forward(line)) stream.push(line + '\n')
    if (last && rest && (await forward(rest))) stream.push(rest)
  }
  const output = new Transform({
    decodeStrings: false,
    transform(chunk, _, done) {
      pump(this, chunk).then(() => done(), done)
    },
    flush(done) {
      pump(this, '', true).then(() => done(), done)
    },
  })
  return { observeRequest, output }
}

// Move only our managed MCP into the ACP open request, for the child
// process only. Codex rejects duplicate env and ACP declarations on resume.
export function codexLaunch(pointer, thread, env = process.env, sync) {
  const key = 'mcp_servers.alma_dsh'
  const config = JSON.parse(env.CODEX_CONFIG || '{}')
  const spec = config[key]
  const entry = fileURLToPath(new URL('./mcp.mjs', import.meta.url))
  if (
    !thread ||
    spec?.command !== process.execPath ||
    JSON.stringify(spec.args) !== JSON.stringify([entry, pointer]) ||
    JSON.stringify(spec.env_vars) !== '["ALMA_THREAD_ID"]' ||
    Object.keys(spec).length !== 3 ||
    config.mcp_servers?.alma_dsh ||
    Object.keys(config).some((k) => k.startsWith(key + '.'))
  )
    throw Error('Codex MCP 配置已变更，请重新检测接入')
  delete config[key]
  const childEnv = { ...env }
  if (Object.keys(config).length) childEnv.CODEX_CONFIG = JSON.stringify(config)
  else delete childEnv.CODEX_CONFIG
  const server = {
    name: 'alma_dsh',
    command: spec.command,
    args: sync ? [...spec.args, '', thread, sync.path] : spec.args,
    env: [{ name: 'ALMA_THREAD_ID', value: thread }],
  }
  return { sync, env: childEnv, fix: (line) => inject(line, server) }
}
async function main() {
  const [pointer, route, command, original, ...args] = process.argv.slice(2)
  if (!command || !original || !route || !pointer) throw Error('Missing ACP launcher arguments')
  const thread = process.env.ALMA_THREAD_ID
  const codex = route === '--codex-refresh'
  if (codex || route === '--proxy-only') {
    const policy = await sessionPolicy(pointer, thread, codex)
    if (policy) {
      if (!codex && (args.length !== 2 || args[0] !== '--profile' || args[1] !== 'acp'))
        throw Error('专用 DSH 参数已变更')
      const sync = codex ? relaySync(dirname(pointer)) : undefined
      try {
        return await managedSession({
          command,
          args,
          codex,
          policy,
          ...(codex
            ? codexLaunch(pointer, thread, process.env, sync)
            : { fix: (line) => inject(line, null, true) }),
        })
      } finally {
        sync?.close()
      }
    }
  }
  const server = {
    name: 'alma_dsh',
    command: process.execPath,
    args: [join(dirname(fileURLToPath(import.meta.url)), 'mcp.mjs'), pointer, route, thread || ''],
    env: [],
  }
  const sync =
    thread && route !== '--proxy-only' && basename(command) === 'agy'
      ? relaySync(dirname(pointer))
      : undefined
  if (sync) server.args.push(sync.path)
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], shell: false })
  sync?.track?.(child.pid)
  let timer
  const stop = (signal = 'SIGTERM') => {
    if (child.exitCode !== null || child.signalCode || timer) return
    child.kill(signal)
    timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    timer.unref()
  }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => stop(sig))
  child.on('error', (e) => console.error('ACP launch failed:', e.code))
  child.on('close', (code, signal) => {
    sync?.close()
    clearTimeout(timer)
    process.stdin.destroy()
    process.exitCode = code ?? (signal ? 1 : 0)
  })
  process.stdout.on('error', () => stop())
  const gate =
    route === '--proxy-only'
      ? null
      : permissionGate(
          async (name) =>
            (
              await requestBridge(pointer, {
                method: 'permission/check',
                params: { name },
                route,
                threadId: thread,
              })
            )?.allowed,
          (line) => {
            if (child.stdin.writable) child.stdin.write(line)
          },
        )
  if (gate) {
    gate.output.on('error', () => stop())
    child.stdout.setEncoding('utf8').pipe(gate.output).pipe(process.stdout)
  } else child.stdout.pipe(process.stdout)
  child.stdin.on('error', () => stop())
  process.stdin.setEncoding('utf8')
  process.stdin
    .pipe(
      relay(
        route === '--proxy-only' ? null : server,
        () => route === '--proxy-only' || existsSync(pointer),
        gate?.observeRequest,
        sync,
      ),
    )
    .pipe(child.stdin)
  process.stdin.on('end', () => setTimeout(() => stop(), 2000).unref())
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch((e) => {
    console.error('DSH ACP:', e.message)
    process.exitCode = 1
  })
