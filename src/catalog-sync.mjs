// A private channel between our ACP relay and its own stdio MCP process.
// No prompt, tool argument, result or authorization is sent over it.
import { ownTemp } from './temp-owner.mjs'
import { createConnection, createServer } from 'node:net'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

export function relaySync(root) {
  const dir = mkdtempSync('/tmp/alma-dsh-list-')
  const path = join(dir, 'sync')
  return {
    path,
    track: ownTemp(dir, root),
    close: () => rmSync(dir, { recursive: true, force: true }),
    async refresh() {
      if (!existsSync(path)) return
      await new Promise((resolve) => {
        const socket = createConnection(path)
        const timer = setTimeout(() => socket.destroy(), 2200)
        socket.on('error', () => socket.destroy())
        socket.resume()
        socket.on('close', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    },
  }
}

const fingerprint = (tools) => createHash('sha256').update(JSON.stringify(tools)).digest('hex')
export function listSync(path, read, notify, timeout = 1400) {
  let previous, waiting
  const server = createServer(async (socket) => {
    socket.on('error', () => socket.destroy())
    if (waiting || !previous) return socket.end()
    try {
      const { tools } = await read()
      if (socket.destroyed || waiting || !Array.isArray(tools) || fingerprint(tools) === previous)
        return socket.end()
      const timer = setTimeout(() => socket.end(), timeout)
      waiting = socket
      socket.on('close', () => {
        clearTimeout(timer)
        if (waiting === socket) waiting = undefined
      })
      notify()
    } catch {
      socket.end()
    }
  })
  server.on('error', () => {})
  server.listen(path)
  server.unref()
  return {
    listed(tools) {
      if (!Array.isArray(tools)) return
      previous = fingerprint(tools)
      // The response has already been written to the stdio client.
      waiting?.end()
    },
    close() {
      waiting?.destroy()
      server.close()
    },
  }
}
