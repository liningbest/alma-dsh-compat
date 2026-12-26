import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { MemoryStore, lifetime } from '../src/memory-store.mjs'
import { inventory } from '../src/live-bundles.mjs'

function temp(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'alma-cold-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const store = new MemoryStore(root)
  store.set(true)
  const entry = join(root, 'entry.mjs')
  fs.writeFileSync(
    entry,
    `let total=0
const map=new Map(), list=[], tags=new Set()
const state={sum:0}
let apiKey='',scratch=null
export function apply(ctx){
 const instance=crypto.randomUUID()
 let count=0,events=0
 ctx.on('session/event',(_s,event)=>{if(event.type==='turn/start') events++})
 ctx.tools.register({name:'tool',execute(x){
   const old=[apiKey,scratch]
   apiKey='do-not-save'
   scratch={fn(){}}
   list.push(x)
   state.sum+=x
   map.set(x,x);tags.add(x)
   return {instance,total:++total,count:++count,events,sum:state.sum,list:[...list],map:map.size,tags:tags.size,old}
 }})
}`,
  )
  const open = async (snapshot) => {
    let tool
    const fns = new Set()
    const select = inventory({
      tools: {
        register(t) {
          tool = t
          return () => {
            tool = null
          }
        },
      },
      on(type, f) {
        fns.add(f)
        return () => fns.delete(f)
      },
    })
    const spec = {
      slot: 'slot',
      entry,
      snapshot,
      helper: pathToFileURL(resolve('dist/alma-dsh-compat/checkpoint.mjs')).href,
    }
    const change = (on) => select({ slots: ['slot'], active: on ? [spec] : [] })
    await change(true)
    return {
      change,
      call: (n) => tool.execute(n),
      event: (type) => {
        for (const f of fns) f({}, { type })
      },
    }
  }
  return { store, root, entry, open }
}

test('restart preserves module data and apply bindings, excluding functions and credential-like fields', async (t) => {
  const { store, root, open } = temp(t)
  const dir = store.scope('slot', 'agent', 'A')
  const a = await open(dir)
  a.event('turn/start')
  const first = a.call(5)
  a.event('turn/start')
  a.event('turn/end')
  await a.change(false)
  assert.equal(fs.statSync(join(dir, 'state')).mode & 0o777, 0o600)
  assert.equal(fs.readFileSync(join(dir, 'state')).includes(first.instance), false)
  const next = new MemoryStore(root)
  next.start()
  const b = await open(next.scope('slot', 'agent', 'A'))
  assert.deepEqual(b.call(3), {
    instance: first.instance,
    total: 2,
    count: 2,
    events: 2,
    sum: 8,
    list: [5, 3],
    map: 2,
    tags: 2,
    old: ['', null],
  })
  assert.equal((await open(next.scope('slot', 'another', 'A'))).call(9).count, 1)
  assert.equal((await open(next.scope('slot', 'agent', 'B'))).call(7).count, 1)
})

test('missing, changed, expired, invalid and cross-scope snapshots never replace a fresh instance', async (t) => {
  const { store, entry, open } = temp(t)
  const dir = store.scope('slot', 'agent', 'A')
  const state = join(dir, 'state')
  const b = store.scope('slot', 'agent', 'B')
  const x = await open(dir)
  x.call(1)
  fs.copyFileSync(state, join(b, 'state'))
  assert.equal((await open(b)).call(2).count, 1)
  fs.writeFileSync(state, 'broken')
  assert.equal((await open(dir)).call(2).count, 1)
  const expired = new Date(Date.now() - lifetime - 1000)
  fs.utimesSync(state, expired, expired)
  assert.equal((await open(dir)).call(2).count, 1)
  fs.appendFileSync(entry, '\n// changed')
  assert.equal((await open(dir)).call(3).count, 1)
  store.forgetThread('A')
  x.call(7)
  assert.ok(!fs.existsSync(dir))
  assert.ok(fs.existsSync(b))
  store.forget('slot', 'agent')
  assert.ok(!fs.existsSync(b))
  store.set(false)
  assert.equal(store.scope('slot', null, 'A'), undefined)
  assert.ok(!fs.existsSync(store.root))
})

test('privacy flag must be explicit and snapshots require enabled recovery and a confirmed thread', async (t) => {
  const { store } = temp(t)
  const { selectionFor } = await import('../src/selection.mjs')
  for (const isIncognito of [true, undefined, false]) {
    const privacy = {}
    await selectionFor(
      { selection: { ready: true } },
      'A',
      'agent',
      async () => ({ id: 'A', model: 'agent:a', tools: [], isIncognito }),
      privacy,
    )
    assert.equal(privacy.persistent, isIncognito === false)
  }
  assert.equal(store.scope('slot', 'provider', ''), undefined)
  assert.equal(store.scope('slot', 'provider', 'a/b'), undefined)
})
