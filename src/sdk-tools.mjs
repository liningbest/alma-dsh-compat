// Relay the original local SDK proxy and its permission flow. Selection markers
// have no executable implementation and must not compete with real DSH tools.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'

export function withoutMarkers(line) {
  let m
  try {
    m = JSON.parse(line)
  } catch {
    return line
  }
  const tools = m?.result?.tools
  if (m?.jsonrpc !== '2.0' || m.method || !Array.isArray(tools)) return line
  const keep = tools.filter((t) => !/^dsh-pick__(?:tool|plugin)_/.test(t?.name))
  if (keep.length === tools.length) return line
  m.result.tools = keep
  return JSON.stringify(m)
}
async function main() {
  const child = spawn(process.execPath, process.argv.slice(2), { stdio: ['pipe', 'pipe', 'inherit'] })
  const stop = () => child.kill()
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, stop)
  process.stdout.on('error', stop)
  child.stdin.on('error', stop)
  child.on('error', () => {
    process.exitCode = 1
  })
  child.on('close', (code) => {
    process.stdin.destroy()
    process.exitCode = code ?? 1
  })
  process.stdin.pipe(child.stdin)
  for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
    if (!process.stdout.write(withoutMarkers(line) + '\n')) await once(process.stdout, 'drain')
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main()
