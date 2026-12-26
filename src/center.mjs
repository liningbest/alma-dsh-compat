import { buildId, packageId } from './reload.mjs'
import { reapTemps } from './temp-owner.mjs'
import { MemoryStore } from './memory-store.mjs'
import { ApiCalls } from './api-calls.mjs'
import { SessionWorkers } from './session-workers.mjs'
import { restoreLinks, codexId, linked } from './agents.mjs'
import { loadSelection, publish, selected } from './selection.mjs'
import { access } from './access.mjs'
import { listen, exposed } from './bridge.mjs'
import { connect, refreshSkills, host } from './host.mjs'
import fs from 'node:fs/promises'
import { join, dirname, delimiter, isAbsolute, basename } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID, createHash } from 'node:crypto'
import { Catalog } from './catalog.mjs'
import { hash, local, download, unpack, origin, inspect, checkName } from './archive.mjs'
import { mount, key, atomic, clearSkills, prepare } from './runtime.mjs'

const remove = (p) => fs.rm(p, { recursive: true, force: true })
const describe = (e) => String(e?.message || e).slice(0, 650)
const json = (x) => JSON.stringify(x, null, 2)
export class Center {
  constructor(alma) {
    this.alma = alma
    this.root = join(alma.globalStoragePath, 'center-v1')
    this.agent = join(this.root, 'agent')
    this.profile = join(this.agent, 'profiles', 'acp')
    this.registry = join(this.root, 'installed.json')
    this.catalog = new Catalog(alma.extensionPath)
    this.installed = new Map()
    this.live = new Map()
    this.links = new Map()
    this.observed = new Map()
    this.codexEnabled = false
    this.errors = new Map()
    this.pool = new SessionWorkers()
    this.memory = this.pool.memory = new MemoryStore(this.root)
    this.apiCalls = new ApiCalls(alma.events, alma.events?.on ? () => host(this.alma) : undefined, (id) =>
      this.links.has(id),
    )
    this.apiCalls.agentSelection = (id, provider, tools) => {
      const link = this.links.get(id)
      if (!this.selection?.ready || !link || link.proxyOnly || id === codexId || this.closing) return
      if (!provider) return true
      if (!linked(this, provider) || basename(provider.acpArgs?.[3] ?? '') !== 'agy') return
      const shared = [...exposed(this, id).keys()]
      if (shared.length) return shared.filter((name) => selected(tools, name))
    }
    this.claimed = new Set()
    this.drafts = new Map()
    this.queue = Promise.resolve()
  }
  folder(r) {
    return join(this.root, 'packages', key(checkName(r.name)), r.slot)
  }
  async start() {
    this.build = await buildId(this.alma).catch(() => null)
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 })
    try {
      this.memory.start()
    } catch {
      this.alma.logger.warn('快照目录不可用')
    }
    await reapTemps(this.root)
    await remove(join(this.root, 'staging'))
    const records = await fs.readFile(this.registry, 'utf8').then(JSON.parse, (e) => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    for (const r of records) {
      checkName(r.name)
      if (!/^[\da-f-]{36}$/.test(r.slot)) throw Error('无效的安装记录')
      this.installed.set(r.name, r)
    }
    if (records.length) await this.ensureRuntime()
    await restoreLinks(this)
    await loadSelection(this)
    this.codexEnabled =
      (await fs.readFile(join(this.root, 'codex.enabled'), 'utf8').catch(() => null)) === '1'
    if (this.codexEnabled || this.links.size) {
      try {
        await this.ensureBridge()
      } catch (e) {
        this.alma.logger.warn(describe(e))
      }
    }
    for (const r of records) {
      try {
        await clearSkills(this.root, r.name)
        if (r.enabled) await this.startOne(r)
      } catch (e) {
        this.errors.set(r.name, describe(e))
      }
    }
    if ([...this.live.values()].some((v) => v.skills.length)) await refreshSkills(this.alma)
    if (records.some((r) => r.mode === 'agent')) await this.syncAgent()
    await publish(this)
  }
  async setBridge(on) {
    await atomic(join(this.root, 'codex.enabled'), on ? '1' : '0')
    this.codexEnabled = on
    if (!on) {
      this.memory.forgetProvider(codexId)
      this.observed.delete(codexId)
      await this.pool.release((e) => e.provider === codexId)
    }
    await this.syncBridge()
  }
  async syncBridge() {
    if (this.codexEnabled || this.links.size) await this.ensureBridge()
    else {
      await this.stopBridge?.()
      this.stopBridge = null
    }
  }
  async ensureBridge() {
    if (!this.stopBridge) this.stopBridge = await listen(this)
  }
  async ensureRuntime() {
    if (!this.prepared) {
      await prepare(this.alma.extensionPath, this.root)
      this.prepared = true
    }
  }
  async syncAgent() {
    const rows = [...this.installed.values()].filter(
      (r) => r.enabled && r.mode === 'agent' && !this.errors.has(r.name),
    )
    const bundles = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-acp-app']
    const pkg = { name: 'dsh-profile-acp', private: true, dependencies: {}, dsh: { profile: { bundles } } }
    for (const r of rows) {
      pkg.dependencies[r.name] = r.version
      bundles.push(r.name)
    }
    await fs.mkdir(this.profile, { recursive: true })
    await fs
      .writeFile(join(this.profile, 'cordis.patch.yml'), '[]\n', { flag: 'wx', mode: 0o600 })
      .catch((e) => {
        if (e.code !== 'EEXIST') throw e
      })
    await atomic(join(this.profile, 'package.json'), json(pkg))
  }
  async link(r, enable) {
    const link = join(this.profile, 'node_modules', checkName(r.name))
    const stat = await fs.lstat(link).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (stat) {
      if (!stat.isSymbolicLink()) throw Error('独立 ACP 目录已有同名文件，未覆盖')
      await fs.unlink(link)
    }
    if (enable) {
      await fs.mkdir(dirname(link), { recursive: true })
      await fs.symlink(this.folder(r), link, 'dir')
    }
  }
  async startOne(r) {
    const folder = this.folder(r)
    await fs.access(join(folder, 'package.json'))
    if (r.mode === 'agent') {
      await this.link(r, true)
      return
    }
    const digest = await packageId(folder, r.entry)
    const live = await mount(
      this.alma,
      this.root,
      r,
      folder,
      this.claimed,
      (e) => {
        this.enqueue(async () => {
          if (this.live.get(r.name) !== live) return
          await this.stopOne(r)
          this.errors.set(r.name, describe(e))
          await publish(this)
          this.notify?.()
        }).catch((e) => this.alma.logger.error(describe(e)))
      },
      this.pool,
      this.apiCalls,
    )
    live.digest = digest
    this.live.set(r.name, live)
  }
  async stopOne(r) {
    if (r.mode === 'agent') await this.link(r, false)
    const live = this.live.get(r.name)
    this.live.delete(r.name)
    if (live)
      for (const [id, state] of this.observed) {
        if (state.listed.some((n) => live.tools.includes(n))) this.observed.delete(id)
      }
    if (live) await live.stop()
    this.errors.delete(r.name)
  }
  async change(old, next) {
    const agent = [old, next].some((r) => r?.mode === 'agent')
    const hadSkills = this.live.get(old?.name)?.skills.length
    if (old) await this.stopOne(old)
    const name = old?.name || next.name
    try {
      if (next?.enabled) await this.startOne(next)
      if (next) this.installed.set(name, next)
      else this.installed.delete(name)
      if (agent) await this.syncAgent()
      await publish(this)
      await atomic(this.registry, json([...this.installed.values()]))
    } catch (e) {
      if (next) await this.stopOne(next).catch(() => {})
      if (old) {
        this.installed.set(name, old)
        if (old.enabled) await this.startOne(old).catch((err) => this.errors.set(name, describe(err)))
      } else this.installed.delete(name)
      if (agent) await this.syncAgent()
      await publish(this)
      throw e
    }
    if (old) this.memory.forget(old.slot)
    if (old && old.slot !== next?.slot)
      await remove(this.folder(old)).catch((e) => this.alma.logger.warn(describe(e)))
    const stale = !!(hadSkills || this.live.get(name)?.skills.length) && !(await refreshSkills(this.alma))
    return { changed: name, agent, stale }
  }
  async inspectRequest(m) {
    if (this.drafts.size >= 5) await this.cancel(this.drafts.keys().next().value)
    const token = randomUUID(),
      dir = join(this.root, 'staging', token)
    await fs.mkdir(dir, { recursive: true })
    try {
      let record, digest
      if (m.path) {
        digest = await local(m.path, dir)
        record = this.catalog.data.rows.find((x) => x.mode && x.sha === digest)
      } else {
        if (m.update) {
          const current = this.get(m.update)
          if (current.source !== 'npm') throw Error('请从原来源重新导入')
          const latest = await this.latest(current)
          if (latest.version === current.version) throw Error('已是最新版本')
          record = {
            source: 'npm',
            pkg: current.name,
            version: latest.version,
            integrity: latest.dist.integrity,
            url: current.url,
          }
        } else record = this.catalog.item(m.id)
        const { url, sub } = origin(record)
        const buf = await download(url)
        digest = hash(buf)
        if (record.integrity) {
          if ('sha512-' + createHash('sha512').update(buf).digest('base64') !== record.integrity)
            throw Error('npm 完整性校验失败')
        } else if (digest !== record.sha) throw Error('与扫描版本的 SHA-256 不符，已停止安装')
        await unpack(buf, dir, sub)
      }
      const r = await inspect(dir, record)
      if (record?.integrity) r.warnings.unshift('新版本未经过市场静态扫描，请复核代码')
      const old = this.installed.get(r.name)
      const draft = { ...r, sha: digest, slot: token }
      const timer = setTimeout(() => this.enqueue(() => this.cancel(token)).catch(() => {}), 300000)
      timer.unref()
      this.drafts.set(token, { draft, dir, timer, old })
      const { config, ...details } = draft
      return {
        ...details,
        previous: old?.version,
        mode: old && r.modes.includes(old.mode) ? old.mode : r.mode,
      }
    } catch (e) {
      await remove(dir)
      throw e
    }
  }
  async cancel(token) {
    const item = this.drafts.get(token)
    if (item) {
      clearTimeout(item.timer)
      this.drafts.delete(token)
      await remove(item.dir)
    }
  }
  async latest(r) {
    const url = 'https://registry.npmjs.org/' + encodeURIComponent(checkName(r.name)) + '/latest'
    const meta = JSON.parse(await download(url, 1024 * 1024))
    if (meta.name !== r.name || !meta.dist?.integrity?.startsWith('sha512-')) throw Error('无法核验 npm 版本')
    return meta
  }
  get(name) {
    const r = this.installed.get(name)
    if (!r) throw Error('插件未安装')
    return r
  }
  async state() {
    const installed = [...this.installed.values()].map(({ config, slot, ...r }) => {
      const live = this.live.get(r.name)
      return {
        ...r,
        tools: live?.tools || [],
        skills: live?.skills || [],
        error: this.errors.get(r.name),
        running: !!live,
      }
    })
    let executable
    const locations = [
      ...(process.env.PATH || '').split(delimiter),
      join(homedir(), '.local/bin'),
      join(homedir(), '.local/share/vite-plus/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ]
    for (const dir of new Set(locations.filter(isAbsolute))) {
      const file = join(dir, 'dsh')
      if (
        await fs.access(file, 1).then(
          () => true,
          () => false,
        )
      ) {
        executable = file
        break
      }
    }
    return {
      installed,
      resumeMemory: !!this.memory.base,
      agent: { home: this.agent, executable, profile: this.profile },
      node: process.versions.node,
    }
  }
  enqueue(fn) {
    const result = this.queue.then(fn)
    this.queue = result.catch(() => {})
    return result
  }
  async saveRecord(old, next) {
    await atomic(this.registry, json([...this.installed.values()].map((r) => (r === old ? next : r))))
    this.installed.set(old.name, next)
  }
  async share(m) {
    const old = this.get(m.name)
    if (m.confirm !== true || typeof m.enabled !== 'boolean' || old.mode === 'agent')
      throw Error('请确认工具共享范围')
    if (m.enabled) {
      if (!this.live.get(m.name)?.tools.length) throw Error('插件没有已启用的工具')
    }
    const id = m.provider ?? codexId
    if (typeof id !== 'string' || (m.enabled && id !== codexId && !this.links.has(id)))
      throw Error('请先接入该 Agent')
    const agents = new Set(old.agents || [])
    if (id !== codexId) m.enabled ? agents.add(id) : agents.delete(id)
    const next = {
      ...old,
      future: old.future ? [...new Set([...old.future, id])] : undefined,
      agents: [...agents],
      share: id === codexId ? m.enabled : old.share,
    }
    this.observed.delete(id)
    await this.saveRecord(old, next)
    if (!m.enabled) {
      await this.live.get(m.name)?.revoke(id)
      this.memory.forget(old.slot, id)
    }
    return { changed: m.name }
  }
  request(m) {
    return this.enqueue(async () => {
      if (this.closing) throw Error('插件中心已关闭')
      switch (m.action) {
        case 'resumeMemory':
          if (m.confirm !== true || typeof m.enabled !== 'boolean') throw Error('请确认重启恢复设置')
          this.memory.set(m.enabled)
          return { changed: true }
        case 'list':
          return { ...this.catalog.list(m), ...(await this.state()) }
        case 'context':
        case 'selection':
        case 'firstTurn':
        case 'newChat':
        case 'enableTools':
        case 'bridge':
          return access(this, m)
        case 'share':
          return this.share(m)
        case 'future':
          return access(this, m)
        case 'connect': {
          if (!m.confirm) throw Error('请先确认创建独立提供方')
          const result = await connect(this.alma, (await this.state()).agent)
          if (this.selection) await access(this, { action: 'selection', enabled: true, confirm: true })
          return result
        }
        case 'inspect':
          return this.inspectRequest(m)
        case 'cancel':
          return this.cancel(m.token)
        case 'install': {
          const item = this.drafts.get(m.token)
          if (!item || item.old !== this.installed.get(item.draft.name))
            throw Error('安装确认已过期，请重新检查')
          if (typeof m.enabled !== 'boolean' || !item.draft.modes.includes(m.mode) || m.trust !== true)
            throw Error('请确认信任插件及运行方式')
          const r = { ...item.draft, mode: m.mode, enabled: m.enabled === true, env: item.old?.env || [] }
          await this.ensureRuntime()
          const dest = this.folder(r)
          await fs.mkdir(dirname(dest), { recursive: true })
          await fs.rename(item.dir, dest)
          await this.cancel(m.token)
          try {
            return await this.change(item.old, r)
          } catch (e) {
            await remove(dest)
            throw e
          }
        }
        case 'latest': {
          const r = this.get(m.name)
          if (r.source !== 'npm') throw Error('仅支持 npm 更新')
          return { version: (await this.latest(r)).version }
        }
        case 'configure': {
          const old = this.get(m.name)
          if (!old.modes.includes(m.mode) || typeof m.enabled !== 'boolean') throw Error('运行方式不受支持')
          const env = m.env ?? old.env ?? []
          if (
            !Array.isArray(env) ||
            !env.every((n) => typeof n === 'string' && /^[A-Z_][A-Z0-9_]{0,99}$/.test(n))
          )
            throw Error('仅允许填写环境变量名称')
          return this.change(old, {
            ...old,
            mode: m.mode,
            globalMemory: m.mode !== 'agent' && (m.globalMemory ?? old.globalMemory) === true,
            enabled: m.enabled,
            env,
            future: old.mode === m.mode && json(old.env || []) === json(env) ? old.future : undefined,
            agents: old.mode === m.mode && json(old.env || []) === json(env) ? old.agents : [],
            share: old.share && old.mode === m.mode && json(old.env || []) === json(env),
          })
        }
        case 'remove':
          return this.change(this.get(m.name), null)
        default:
          throw Error('未知操作')
      }
    })
  }
  close() {
    this.closing = true
    return this.enqueue(async () => {
      await this.stopBridge?.()
      clearTimeout(this.catalog.timer)
      for (const token of this.drafts.keys()) await this.cancel(token)
      const rows = [...this.installed.values()]
      const hadSkills = [...this.live.values()].some((r) => r.skills.length)
      await Promise.allSettled(rows.map((r) => this.stopOne(r)))
      this.installed.clear()
      if (hadSkills) await refreshSkills(this.alma)
      if (rows.some((r) => r.mode === 'agent')) await this.syncAgent()
    })
  }
}
