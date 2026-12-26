// Executed in a tool worker or the dedicated DSH runtime, never in the UI.
// Track simple data bindings from the entry module and its apply closure.
// Neither source text nor execution history is written to the checkpoint.
import { parse } from 'acorn'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createCipheriv, createDecipheriv, randomBytes, createHash, randomUUID } from 'node:crypto'
import { serialize, deserialize } from 'node:v8'
import { types } from 'node:util'
import fs from 'node:fs'
import { join } from 'node:path'
import { lifetime } from './memory-store.mjs'

const max = 256 * 1024
const sensitive =
  /password|secret|token|credential|privatekey|apikey|cookie|authorization|nonce|authkey|sessionkey|bearer|passphrase/i
const privateName = (name) => sensitive.test(name.replace(/[_-]/g, ''))
function plain(x, budget = { nodes: 0, bytes: 0, seen: new Set() }, depth = 0) {
  if (++budget.nodes > 5000 || depth > 24) return false
  if (x == null || typeof x === 'number' || typeof x === 'boolean') return true
  if (typeof x === 'string' || typeof x === 'bigint')
    return (budget.bytes += Buffer.byteLength(String(x))) <= max
  if (typeof x !== 'object' || types.isProxy(x)) return false
  if (budget.seen.has(x)) return true
  budget.seen.add(x)
  const proto = Object.getPrototypeOf(x)
  const child = (v) => plain(v, budget, depth + 1)
  if (proto === Map.prototype || proto === Set.prototype) {
    if (Reflect.ownKeys(x).length) return false
    if (proto === Map.prototype) {
      for (const [k, v] of x)
        if ((typeof k === 'string' && privateName(k)) || !child(k) || !child(v)) return false
    } else for (const v of x) if (!child(v)) return false
    return true
  }
  if (proto !== Object.prototype && proto !== Array.prototype) return false
  if (Array.isArray(x) && x.length > 5000) return false
  for (const k of Reflect.ownKeys(x)) {
    if (Array.isArray(x) && k === 'length') continue
    if (typeof k !== 'string' || privateName(k) || !child(k)) return false
    const d = Object.getOwnPropertyDescriptor(x, k)
    if (!d.enumerable || !d.writable || !d.configurable || !('value' in d) || !child(d.value)) return false
  }
  return true
}
function eligible(node, source) {
  if (!node) return false
  if (node.type === 'Literal') return !node.regex
  if (node.type === 'ArrayExpression') return node.elements.every((x) => eligible(x, source))
  if (node.type === 'ObjectExpression')
    return node.properties.every(
      (p) =>
        p.type === 'Property' && !p.computed && !p.method && p.kind === 'init' && eligible(p.value, source),
    )
  if (node.type === 'NewExpression')
    return ['Map', 'Set'].includes(node.callee.name) && node.arguments.length === 0
  if (node.type === 'UnaryExpression')
    return ['-', '+', '!'].includes(node.operator) && node.argument.type === 'Literal'
  return (
    node.type === 'CallExpression' &&
    /^(?:globalThis\.)?(?:crypto\.)?randomUUID\(\)(?:\.slice\(\d+,\s*\d+\))?$/.test(
      source.slice(node.start, node.end),
    )
  )
}
export function instrument(source, ref) {
  const ast = parse(source, { sourceType: 'module', ecmaVersion: 'latest', allowHashBang: true })
  const edits = []
  function scan(body, scope) {
    for (const item of body) {
      const stmt = item.declaration ?? item
      if (scope === 'module') {
        const fn =
          stmt.type === 'FunctionDeclaration' && stmt.id?.name === 'apply'
            ? stmt
            : stmt.type === 'VariableDeclaration'
              ? stmt.declarations.find((d) => d.id.name === 'apply')?.init
              : stmt.type === 'ObjectExpression'
                ? stmt.properties.find((p) => p.key?.name === 'apply')?.value
                : null
        if (fn?.body?.type === 'BlockStatement') scan(fn.body.body, 'apply')
      }
      if (stmt.type !== 'VariableDeclaration') continue
      for (const d of stmt.declarations) {
        const name = d.id.name,
          init = d.init
        if (!name || privateName(name) || !eligible(init, source)) continue
        if (stmt.kind === 'const' && ['Literal', 'UnaryExpression'].includes(init.type)) continue
        const key = JSON.stringify(scope + ':' + name)
        edits.push([
          init.start,
          init.end,
          ref + '(' + key + ',()=>' + name + ',(' + source.slice(init.start, init.end) + '))',
        ])
      }
    }
  }
  scan(ast.body, 'module')
  for (const [a, b, text] of edits.sort((x, y) => y[0] - x[0]))
    source = source.slice(0, a) + text + source.slice(b)
  return source
}

export function checkpoint(entry, folder, url) {
  if (!folder) return
  const target = pathToFileURL(fs.realpathSync(entry)).href + (url ? new URL(url).search : '')
  const file = join(folder, 'state'),
    secret = join(folder, 'key')
  const bindings = new Map()
  let key,
    aad,
    prior = new Map(),
    last,
    hook
  const ref = '__alma_memory_' + randomBytes(12).toString('hex')
  try {
    key = fs.readFileSync(secret)
    if (key.length !== 32) return
    hook = registerHooks({
      load(url, context, next) {
        const result = next(url, context)
        if (url !== target || result.format !== 'module' || result.source == null) return result
        try {
          const source = Buffer.from(result.source).toString()
          if (source.length > 1024 * 1024) return result
          aad = createHash('sha256').update(folder).update(source).digest()
          try {
            const stat = fs.statSync(file)
            if (stat.size <= max + 28 && Date.now() - stat.mtimeMs <= lifetime) {
              const bytes = fs.readFileSync(file)
              const decrypt = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
              decrypt.setAAD(aad)
              decrypt.setAuthTag(bytes.subarray(12, 28))
              const data = deserialize(Buffer.concat([decrypt.update(bytes.subarray(28)), decrypt.final()]))
              if (data instanceof Map) prior = data
            }
          } catch {
            /* Missing, incompatible or damaged state starts fresh. */
          }
          return { ...result, source: instrument(source, 'globalThis.' + ref) }
        } catch {
          return result
        }
      },
    })
    globalThis[ref] = (id, get, initial) => {
      bindings.set(id, get)
      return prior.has(id) ? prior.get(id) : initial
    }
  } catch {
    hook?.deregister()
    return
  }
  return {
    finish() {
      hook.deregister()
      delete globalThis[ref]
      prior.clear()
    },
    save() {
      if (!bindings.size || !aad) return
      const tmp = file + '.' + randomUUID()
      try {
        const values = new Map()
        const budget = { nodes: 0, bytes: 0 }
        for (const [id, get] of bindings) {
          const value = get()
          budget.seen = new Set()
          if (plain(value, budget)) values.set(id, value)
        }
        const data = serialize(values)
        if (data.length > max || last?.equals(data) || !fs.readFileSync(secret).equals(key)) return
        const nonce = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', key, nonce)
        cipher.setAAD(aad)
        const body = Buffer.concat([cipher.update(data), cipher.final()])
        fs.writeFileSync(tmp, Buffer.concat([nonce, cipher.getAuthTag(), body]), { flag: 'wx', mode: 0o600 })
        fs.renameSync(tmp, file)
        last = data
      } catch {
        try {
          fs.rmSync(tmp, { force: true })
        } catch {}
      }
    },
  }
}
