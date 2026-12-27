const $ = (id) => document.getElementById(id)
const node = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text !== undefined) el.textContent = text
  if (cls) el.className = cls
  return el
}
const paragraph = (text) => node('p', text)
const row = (...items) => {
  const el = node('div', undefined, 'actions')
  el.append(...items)
  return el
}
let label, hints
function translateLabels() {
  label = {
    native: t('原生兼容'),
    convert: t('转换兼容'),
    agent: 'DSH Agent',
    other: t('仅收录'),
    tested: t('已实测'),
  }
  hints = {
    native: t('在普通会话中注册工具和按需技能。'),
    convert: t('只加载后端，结果转为文本或数据。原界面和按钮不会迁移。'),
    agent: t('写入独立 ACP 配置。仅在专用 DSH Agent 中运行。开启原生工具联动后，勾选变更在下一轮生效。'),
  }
}
const dialog = $('dialog'),
  detail = $('detail'),
  pending = new Map()
let tab = 'market',
  mode = '',
  page = 0,
  model,
  seq = 0,
  draft,
  loading = false
let timer, toast
function report(message) {
  if (dialog.open) {
    detail.querySelector('.error')?.remove()
    const p = node('p', message, 'error')
    detail.append(p)
    p.scrollIntoView({ block: 'nearest' })
    return
  }
  clearTimeout(toast)
  $('status').textContent = message
  $('status').hidden = false
  toast = setTimeout(() => ($('status').hidden = true), 4700)
}
function send(action, args = {}) {
  return new Promise((resolve, reject) => {
    const requestId = Date.now() + '-' + Math.random()
    const timeout = setTimeout(() => {
      pending.delete(requestId)
      reject(Error(t('请求超时，请刷新检查结果')))
    }, 65000)
    pending.set(requestId, (m) => {
      clearTimeout(timeout)
      pending.delete(requestId)
      if (m.error) reject(Error(diagnostic(m.error)))
      else resolve(m.data)
    })
    window.alma.postMessage({ ...args, action, requestId })
  })
}
function button(title, fn, cls) {
  const b = node('button', title, cls)
  b.onclick = async () => {
    if (loading) return
    b.disabled = true
    try {
      await fn()
    } catch (e) {
      report(e.message)
    } finally {
      b.disabled = false
    }
  }
  return b
}
function show(title, ...els) {
  $('title').textContent = title
  detail.replaceChildren(...els)
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
function close() {
  if (loading) return
  if (draft) send('cancel', { token: draft }).catch(() => {})
  draft = null
  dialog.close()
}
$('close').onclick = close
dialog.oncancel = (e) => {
  e.preventDefault()
  close()
}
function choice(modes, selected) {
  const select = node('select'),
    help = paragraph(hints[selected])
  for (const key of modes) {
    const o = node('option', label[key])
    o.value = key
    select.append(o)
  }
  select.value = selected
  select.setAttribute('aria-label', t('运行方式'))
  select.onchange = () => (help.textContent = hints[select.value])
  return [select, help]
}
async function change(action, data, message) {
  loading = true
  try {
    const result = await send(action, data)
    draft = null
    dialog.close()
    report(
      message +
        (result.stale ? t(' · 技能索引可能需等 30 秒刷新') : '') +
        (result.agent ? t(' · 请重启专用 Agent') : ''),
    )
    if (data.enabled && (action === 'install' || action === 'configure')) {
      recent = result.changed
      tab = 'installed'
      $('query').value = ''
      page = 0
      window.scrollTo(0, 0)
    }
    await refresh()
  } finally {
    loading = false
  }
}
let recent,
  dictionary = {}
function commandExample(r, item, skill) {
  if (locale === 'en' && skill)
    return (
      'Use the ' +
      item.id +
      ' skill to ' +
      (item.id.endsWith('brooks-review')
        ? 'review the following code and suggest improvements.'
        : 'help me with the following task.')
    )
  if (skill)
    return (
      t('请使用 ') +
      item.id +
      t(' 技能，') +
      (item.id.endsWith('brooks-review') ? t('审查以下代码并给出改进建议。') : t('帮我处理以下内容。'))
    )
  const name = item.id
  const prompts = {
    convert: t('把 37 英里（mi）换成公里（km）。'),
    table_ingest: t('读取我提供的 CSV 文件，列出表头并预览前两行。'),
    calculate_overtime: t('按时薪 80 元、周末工作 2.5 小时、2 倍工资计算加班费。'),
  }
  const tool =
    session?.kind === 'normal'
      ? 'plugin--alma-dsh-compat--' + name
      : ['codex', 'other', 'agent'].includes(session?.kind)
        ? t('alma_dsh 的 ') + name
        : name
  return (
    t('请调用 ') +
    tool +
    (locale === 'en' ? ' to ' : '，') +
    (Object.hasOwn(prompts, name)
      ? prompts[name]
      : t('完成以下任务。') +
        (item.required.length ? t('请先向我确认参数 ') + item.required.join(t('、')) + t('。') : ''))
  )
}
function copySample(text) {
  const box = node('div', undefined, 'sample')
  const content = node('code', text)
  const copy = button(
    t('复制示例'),
    async () => {
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        const range = document.createRange()
        range.selectNodeContents(content)
        const sel = window.getSelection()
        sel.removeAllRanges()
        sel.addRange(range)
        if (!document.execCommand('copy')) {
          copy.textContent = t('请按 ⌘C 或 Ctrl+C')
          return
        }
      }
      copy.textContent = t('已复制')
    },
    'link',
  )
  box.append(content, copy)
  return box
}
function languageControl() {
  const on = model.language.chinese !== false
  const el = node('section')
  el.append(
    node('h3', t('技能说明')),
    paragraph(
      on ? t('中文摘要在前，保留原始说明和技能正文。') : t('托管技能使用原文，已保存的中文说明可随时恢复。'),
    ),
    button(on ? t('恢复原文') : t('开启中文摘要'), () =>
      confirmAction(t('切换技能说明'), t('只更新本中心生成且未被手动修改的技能文件。'), () =>
        send('language', { confirm: true, chinese: !on }),
      ),
    ),
  )
  return el
}
function editNote(item) {
  const input = node('input')
  input.maxLength = 180
  input.placeholder = item.zh
  input.value = model.language.notes?.[item.id] || ''
  show(
    t('编辑中文说明'),
    paragraph(item.description),
    input,
    paragraph(t('留空恢复默认摘要。英文触发条件和技能正文会保留。')),
    button(
      t('保存说明'),
      () => change('language', { skill: item.id, text: input.value, confirm: true }, t('已保存中文说明')),
      'primary',
    ),
  )
}
function useButton(r, item, skill) {
  const status = session
  const target = skill ? { skill: item.id } : { tool: item.id }
  return button(t('在本会话使用'), async () => {
    if (!status?.id) throw Error(t('请进入聊天会话，在「已安装」中重新检测'))
    const fields = { id: status.id, model: status.model, confirm: true, name: r.name, ...target }
    show(
      t('确认使用'),
      paragraph(t('会话 · ') + (status.title || status.model)),
      paragraph(t('仅添加 ') + item.id + t('，保留已有选择。不会发送消息或更改共享权限。')),
      button(
        t('确认添加'),
        async () => {
          const res = await send('use', fields)
          await refresh()
          show(
            res.auto
              ? t('本会话已使用自动或全部工具')
              : res.already
                ? t('已在本会话选中')
                : t('已加入本会话'),
            paragraph(t('复制并补充示例后，在聊天框发送。可在「工具与技能」中取消勾选。')),
            copySample(r.mode === 'agent' ? agentExample(r) : commandExample(r, item, skill)),
            button(t('完成'), close, 'primary'),
          )
        },
        'primary',
      ),
      button(t('取消'), close),
    )
  })
}
function agentExample(r) {
  return r.name === 'dsh-answer-timing'
    ? t('请使用 timing_report 汇报本次会话的回答耗时。')
    : r.name === 'dsh-message-datetime'
      ? t('请根据消息时间告诉我今天的日期。')
      : t('请确认本会话能否使用 ') + r.name + t(' 提供的功能。')
}
function instructions(r) {
  const box = node('section', undefined, 'usage')
  box.append(node('h3', r.name + t(' · 使用指南')))
  if (!r.enabled || r.error) {
    box.append(paragraph(diagnostic(r.error) || t('请先启用插件。')))
    return box
  }
  const acp = session && ['agent', 'codex', 'other'].includes(session.kind)
  if (r.mode === 'agent') {
    box.append(
      paragraph(t('仅在「DSH 插件中心 · ACP」会话中运行。事件插件可能在聊天时自动生效。')),
      copySample(agentExample(r)),
    )
    if (session?.kind === 'agent') box.append(useButton(r, { id: r.name }, false))
    return box
  }
  if (r.mode === 'convert') box.append(paragraph(t('仅使用后端能力，不显示 DSH 原客户端页面。')))
  for (const w of r.guide?.warnings || []) box.append(node('p', diagnostic(w), 'error'))
  if (r.tools.length && acp && !authorized(r, session.current)) {
    box.append(
      paragraph(t('当前 Agent 尚未获得共享授权。请先选择提供方，授权后新建该 Agent 会话。')),
      shareButton(r),
    )
  }
  if (!session?.id) box.append(paragraph(t('进入聊天后，在「已安装」点「重新检测」即可选择会话能力。')))
  for (const kind of ['tools', 'skills']) {
    const skill = kind === 'skills'
    for (const item of r.guide?.[kind] || []) {
      const part = node('div', undefined, 'ability')
      const summary = skill ? skillDescription(item) : toolDescription(item)
      part.append(node('strong', (skill ? t('技能 · ') : t('工具 · ')) + item.id), paragraph(summary))
      if (item.description && item.description !== summary) {
        const desc = node('details')
        desc.append(node('summary', t('原始说明')), paragraph(item.description))
        part.append(desc)
      }
      if (item.required?.length) part.append(node('small', t('必填参数 · ') + item.required.join(t('、'))))
      part.append(copySample(commandExample(r, item, skill)))
      const controls = row()
      if (session?.id && (skill || !acp || authorized(r, session.current)))
        controls.append(useButton(r, item, skill))
      if (skill && locale === 'zh') controls.append(button(t('编辑中文说明'), () => editNote(item), 'link'))
      part.append(controls)
      box.append(part)
    }
  }
  if (r.skills.length && acp)
    box.append(paragraph(t('技能加入 Alma 选择列表后，外部 Agent 是否读取取决于其技能支持。')))
  return box
}
function skillDirectory(main) {
  const q = $('query').value.trim().toLowerCase()
  const matches = (...parts) => parts.join(' ').toLowerCase().includes(q)
  if (locale === 'zh') main.append(languageControl())
  const groups = [
    [
      t('插件技能'),
      model.installed.flatMap((r) =>
        (r.guide?.skills || []).map((item) => [item.id, skillDescription(item), r]),
      ),
    ],
    [t('Alma 内置技能 · 中文速查'), Object.entries(locale === 'en' ? skillSummaries : dictionary)],
  ]
  for (const [title, entries] of groups) {
    const items = entries.filter(([name, desc]) => matches(name, desc))
    main.append(node('h3', title + ' · ' + items.length))
    if (title.startsWith('Alma'))
      main.append(paragraph(t('只提供中文对照。请在 Alma「工具与技能」中按英文名选择，内置文件保持原样。')))
    for (const [name, desc, plugin] of items) {
      const el = node('article')
      el.append(node('strong', desc), node('small', name))
      if (plugin) el.append(button(t('使用指南'), () => show(plugin.name, instructions(plugin)), 'link'))
      else el.append(copySample(t('请使用 ') + name + t(' 技能，帮我完成以下任务。')))
      main.append(el)
    }
  }
}

function details(r) {
  const items = [paragraph(description(r))]
  if (r.purposes?.length) items.push(paragraph(t('用途分类 · ') + r.purposes.map(t).join(' / ')))
  if (r.types?.length) items.push(paragraph(t('能力类型 · ') + r.types.map(t).join(' / ')))
  if (r.issue) items.push(paragraph(t('上次扫描 · ') + diagnostic(r.issue)))
  if (r.url && /^https:\/\/github\.com\//.test(r.url)) {
    const a = node('a', r.url.replace('https://github.com/', ''))
    a.href = r.url
    a.target = '_blank'
    a.rel = 'noreferrer'
    items.push(a)
  }
  if (r.version) items.push(paragraph(t('版本 ') + r.version + ' · ' + (r.source || t('目录记录'))))
  if (r.sha) items.push(node('small', 'SHA-256 ' + r.sha))
  return items
}
function replacementNotice(d, select) {
  const prev = d.replacement
  const box = node('div', undefined, 'replacement')
  const draw = () => {
    const mode = select.value
    box.replaceChildren(node('strong', t('更新前请确认 · ') + d.previous + ' → ' + d.version))
    if (prev.shared.length) {
      const names = prev.shared.map(
        (id) => session?.providers?.find((p) => p.id === id)?.name || (id === 'codex-acp' ? 'Codex' : id),
      )
      box.append(
        node(
          'p',
          t('将取消与 ') +
            names.join(t('、')) +
            t(' 的 ACP 共享。使用新版工具前，请在「共享给 Agent」中重新授权。'),
          'danger',
        ),
      )
    }
    if (prev.future) box.append(paragraph(t('将关闭自动接入新增 ACP Agent。')))
    if (prev.mode !== mode)
      box.append(
        paragraph(t('运行方式将从「') + label[prev.mode] + t('」切换为「') + label[mode] + t('」。')),
      )
    if (prev.mode === 'agent' || mode === 'agent')
      box.append(paragraph(t('请重启专用 DSH Agent 以应用挂载变化。')))
    if (prev.envCount)
      box.append(paragraph(t('保留 ') + prev.envCount + t(' 个环境变量名，请确认新版仍需使用。')))
    if (prev.defaultsChanged) box.append(paragraph(t('插件包的默认配置已变化，更新后使用新版配置。')))
    if (prev.globalMemory && mode !== 'agent') box.append(paragraph(t('全局共享内存将恢复为按会话隔离。')))
    box.append(
      paragraph(
        prev.mode === 'agent' ? t('新版不会沿用旧版的运行状态。') : t('旧版插件内存将清除，聊天记录保留。'),
      ),
    )
    if (!prev.enabled) box.append(paragraph(t('当前已停用。选择「仅更新」可保持停用。')))
  }
  select.addEventListener('change', draw)
  draw()
  return box
}
async function inspect(input) {
  loading = true
  show(t('正在检查插件'), paragraph(t('读取包、核对版本和运行入口。此阶段不会运行插件代码。')))
  try {
    const d = await send('inspect', input)
    draft = d.slot
    const [select, hint] = choice(d.modes, d.mode)
    const box = node('input')
    box.type = 'checkbox'
    const agree = node('label')
    agree.append(box, t(' 我信任该来源，允许在本机运行插件代码'))
    const install = (enabled) =>
      change(
        'install',
        { token: d.slot, mode: select.value, trust: box.checked, enabled },
        input.update
          ? t('已更新至 ') + d.version + (enabled ? '' : t('，已停用'))
          : enabled
            ? select.value === 'agent'
              ? t('已挂载，请新建专用 Agent 会话')
              : t('已启用，使用指南已展开')
            : t('已安装，暂未启用'),
      )
    const yes = button(
      input.update ? t('更新并启用') : d.previous ? t('替换并启用') : t('安装并启用'),
      () => install(true),
      'primary',
    )
    const no = button(
      input.update ? (d.replacement.enabled ? t('更新并停用') : t('仅更新')) : t('仅安装'),
      () => install(false),
    )
    no.disabled = yes.disabled = true
    box.onchange = () => (no.disabled = yes.disabled = !box.checked)
    show(
      d.name,
      ...(d.replacement ? [replacementNotice(d, select)] : []),
      ...details(d),
      select,
      hint,
      ...d.warnings.map((w) => paragraph(diagnostic(w))),
      paragraph(t('插件可读写本机文件、访问网络。不会执行安装脚本。工作线程不提供权限隔离。')),
      agree,
      input.update && !d.replacement.enabled ? row(no, yes) : row(yes, no),
    )
  } catch (e) {
    show(t('检查失败'), paragraph(e.message), button(t('返回'), close))
  } finally {
    loading = false
  }
}
$('import').onclick = () => {
  const field = node('input')
  field.placeholder = '/Users/…/plugin.tgz'
  field.setAttribute('aria-label', t('本地路径'))
  show(
    t('从本地导入'),
    paragraph(
      t('粘贴 DSH 插件文件夹、.tgz 或 .tar.gz 的绝对路径。目录导入会跳过 node_modules 和 .env 文件。'),
    ),
    field,
    row(button(t('检查插件'), () => inspect({ path: field.value.trim() }), 'primary')),
  )
  field.focus()
}
function more(r) {
  const items = details(r)
  if (!r.mode) items.push(paragraph(t('暂不支持 · ') + (diagnostic(r.reason) || t('等待验证'))))
  else {
    items.push(
      paragraph(hints[r.mode]),
      paragraph(r.example ? t('已实测 · ') + t(r.example) : t('静态初筛候选，运行结果待验证')),
    )
    if (r.methods || r.events) items.push(node('code', [r.methods, r.events].filter(Boolean).join('\n')))
    items.push(button(t('检查安装包'), () => inspect({ id: r.id }), 'primary'))
  }
  show(r.name, ...items)
}
function manage(r) {
  const [select, help] = choice(r.modes, r.mode)
  const items = details(r),
    env = node('input')
  env.value = (r.env || []).join(', ')
  env.placeholder = t('例如 IMAGE_API_KEY')
  if (r.error) items.push(node('p', diagnostic(r.error), 'error'))
  if (r.tools.length)
    items.push(
      paragraph(t('在普通会话中启用以下工具，或在「已安装」中共享给 Agent。')),
      node('code', r.tools.join('\n')),
    )
  if (r.skills.length) items.push(paragraph(t('可按需调用的技能')), node('code', r.skills.join('\n')))
  const envLabel = node('label', t('允许读取的环境变量名（逗号分隔，不填密钥）'))
  const memory = node('select')
  memory.append(
    new Option(t('按 Agent 和会话隔离（默认）'), 'session'),
    new Option(t('全局共享内存'), 'global'),
  )
  memory.value = r.globalMemory ? 'global' : 'session'
  const memoryLabel = node('label', t('工具内存'))
  const memoryHint = paragraph('')
  const toggle = () => {
    env.hidden =
      envLabel.hidden =
      memory.hidden =
      memoryLabel.hidden =
      memoryHint.hidden =
        select.value === 'agent'
    memoryHint.textContent =
      memory.value === 'global'
        ? t('所有获授权的会话和 Agent 都能读写同一份插件状态。仅用于允许共享的缓存。')
        : t(
            '普通 API 模型和 ACP 均可按会话保留内存。重新勾选会沿用原实例，空闲 30 分钟后或容量不足时释放。无法确认会话时使用一次性实例。',
          )
  }
  memory.addEventListener('change', toggle)
  select.addEventListener('change', toggle)
  toggle()
  const controls = row(
    button(
      t('保存并启用'),
      () =>
        change(
          'configure',
          {
            name: r.name,
            enabled: true,
            mode: select.value,
            globalMemory: memory.value === 'global',
            env: env.value.split(/[,，\s]+/).filter(Boolean),
          },
          t('配置已生效'),
        ),
      'primary',
    ),
  )
  if (r.source === 'npm')
    controls.append(
      button(t('检查更新'), async () => {
        const latest = await send('latest', { name: r.name })
        detail.querySelector('.single-update')?.remove()
        if (latest.status !== '有新版') {
          detail.append(
            node(
              'p',
              latest.status === '已是最新'
                ? t('已是 npm 最新版本')
                : t(latest.status) + ' · npm ' + latest.version,
              'single-update',
            ),
          )
          return
        }
        detail.append(
          button(t('更新至 ') + latest.version, () => inspect({ update: r.name }), 'single-update primary'),
        )
      }),
    )
  controls.append(
    button(
      t('卸载'),
      () =>
        show(
          t('卸载插件'),
          paragraph(t('移除 ') + r.name + t(' 的工具、托管技能和安装文件。保留历史消息和生成的文件。')),
          row(
            button(t('确认卸载'), () => change('remove', { name: r.name }, t('已卸载')), 'danger'),
            button(t('取消'), close),
          ),
        ),
      'danger',
    ),
  )
  show(r.name, ...items, select, help, memoryLabel, memory, memoryHint, envLabel, env, controls)
}
function resultFor(r) {
  return model.updates.items.find(
    (x) => x.name === r.name && x.version === r.version && x.source === r.source,
  )
}
function showUpdates(state) {
  if (!model) return
  model.updates = state
  updateCount()
  if (tab === 'installed') render()
}
function updateCount() {
  const available = model.installed.filter((r) => resultFor(r)?.status === '有新版').length
  $('count').textContent = model.installed.length + (available ? ' · ' + available + t(' 可更新') : '')
}
function updateBar() {
  const box = node('div', undefined, 'updatebar')
  const { running, days, last, error } = model.updates
  const check = button(running ? t('正在检查…') : t('检查全部更新'), async () =>
    showUpdates(await send('checkAll')),
  )
  check.disabled = running
  const period = node('select')
  period.id = 'period'
  period.setAttribute('aria-label', t('定期检查更新'))
  for (const [title, value] of [
    [t('关闭'), 0],
    [t('每天'), 1],
    [t('每周'), 7],
  ])
    period.append(new Option(title, value))
  period.value = String(days)
  period.onchange = async () => {
    period.disabled = true
    try {
      showUpdates(await send('period', { days: Number(period.value), confirm: true }))
    } catch (e) {
      report(e.message)
      period.value = String(days)
    } finally {
      period.disabled = false
    }
  }
  box.append(row(check, node('label', t('自动检查')), period))
  period.previousSibling.htmlFor = 'period'
  box.append(
    node(
      'small',
      (last ? t('上次检查 ') + new Date(last).toLocaleString(locale, { hour12: false }) + ' · ' : '') +
        t('仅查询 npm，不自动安装'),
    ),
  )
  if (days && session?.notifications === false)
    box.append(
      node(
        'small',
        t(
          '当前仅在此处提醒。要接收通知，请在 Alma「设置 → Plugins → DSH 插件中心」中启用 notifications 权限。',
        ),
        'problem',
      ),
    )
  if (error) box.append(node('small', diagnostic(error), 'error'))
  const results = model.installed.map((r) => [r, resultFor(r)]).filter(([, v]) => v)
  const counts = new Map()
  for (const [, v] of results) counts.set(v.status, (counts.get(v.status) || 0) + 1)
  const brief = [...counts].map(([k, n]) => t(k) + (locale === 'en' ? ' (' + n + ')' : ' ' + n)).join(' · ')
  if (brief) box.append(node('small', brief))
  for (const [r, v] of results) {
    if (v.status === '已是最新') continue
    const line = row(
      node('span', r.name + ' · ' + r.version + (v.next ? ' → ' + v.next : '') + ' · ' + t(v.status)),
    )
    if (v.status === '有新版') line.append(button(t('更新'), () => inspect({ update: r.name }), 'link'))
    box.append(line)
  }
  return box
}

function card(r, installed) {
  const el = node('article'),
    head = node('div', undefined, 'row')
  el.dataset.name = r.name
  const color = r.mode || 'other'
  const glyph = node('div', { native: '✦', convert: '⇄', agent: '⌘', other: '◇' }[color], 'glyph ' + color)
  const info = node('div', undefined, 'info')
  info.append(
    node('h3', r.name),
    node('small', [r.version, t(r.category) || r.source].filter(Boolean).join(' · ')),
  )
  head.append(glyph, info)
  if (installed && resultFor(r))
    info.append(
      node(
        'small',
        t(resultFor(r).status) +
          (resultFor(r).next && resultFor(r).next !== r.version ? ' · ' + resultFor(r).next : ''),
        'package-status',
      ),
    )
  if (installed) head.append(button(t('管理'), () => manage(r), 'link'))
  else head.append(button(t('详情'), () => more(r), 'link'))
  el.append(head, paragraph(t(r.example) || description(r) || t('查看来源和兼容信息')))
  const tags = node('span')
  const tagsLine = node('div', undefined, 'types')
  for (const tag of r.purposes || []) tagsLine.append(node('span', t(tag), 'purpose'))
  if (r.types?.length) tagsLine.append(node('small', r.types.map(t).join(' · ')))
  el.insertBefore(tagsLine, head.nextSibling)
  if (r.risk?.startsWith('部分兼容')) el.append(node('small', diagnostic(r.risk), 'problem'))
  if (r.issue) el.append(node('small', t('上次扫描 · ') + diagnostic(r.issue), 'problem'))

  tags.append(node('span', label[color], 'badge ' + color))
  if (installed) {
    tags.append(
      node(
        'small',
        r.error ? t('加载失败') : r.enabled ? (r.mode === 'agent' ? t('已挂载') : t('已启用')) : t('已停用'),
        r.error ? 'danger' : r.enabled ? 'good' : '',
      ),
    )
    if (r.tools.length) {
      const info = node('div', undefined, 'sharing')
      info.append(node('small', r.tools.join(' · ')))
      if (session?.providers) info.append(shareButton(r))
      el.append(info)
    }
    if (r.enabled && !r.error)
      el.append(button(t('使用指南'), () => show(t('使用指南'), instructions(r)), 'link'))
    if (r.guide?.warnings?.length) el.append(node('small', t('部分兼容 · 查看使用指南'), 'problem'))
    if (r.error) el.append(node('p', diagnostic(r.error), 'error'))
    el.append(
      row(
        tags,
        button(r.enabled && !r.error ? t('停用') : r.error ? t('重试') : t('启用'), () =>
          change(
            'configure',
            { name: r.name, enabled: !r.enabled || !!r.error, mode: r.mode },
            r.enabled && !r.error ? t('已停用') : t('已启用'),
          ),
        ),
      ),
    )
  } else {
    if (r.mode)
      tags.append(node('small', r.example ? t('已实测') : r.review ? t('上次') + t(r.review) : t('待验证')))
    const active = model.installed.find((v) => v.name === (r.pkg || r.name))
    const action = active
      ? button(t('已安装'), () => manage(active))
      : r.mode
        ? button(t('安装'), () => inspect({ id: r.id }), 'primary')
        : null
    el.append(row(tags, ...(action ? [action] : [])))
  }
  return el
}
let session
function confirmAction(title, text, submit) {
  show(
    title,
    paragraph(text),
    row(
      button(
        t('确认'),
        async () => {
          await submit()
          close()
          await refresh()
        },
        'primary',
      ),
      button(t('取消'), close),
    ),
  )
}
async function detect() {
  const ticket = seq
  try {
    const state = await send('context')
    if (ticket === seq) {
      for (const r of model.installed) {
        const grant = state.grants?.find((row) => row.name === r.name)
        if (grant) Object.assign(r, grant)
      }
      session = state
      render()
    }
  } catch {
    if (ticket === seq) {
      session = { kind: 'offline' }
      render()
    }
  }
}
function authorized(r, id) {
  return id === 'codex-acp' ? !!r.share : r.agents?.includes(id) === true
}
function badgeFor(p, r) {
  if (!p.enabled) return t('未启用')
  if (p.issue) return diagnostic(p.issue)
  if (!p.connected) return t('待接入')
  const tools = r?.tools
  const called = p.called.filter((n) => !tools || tools.includes(n))
  if (called.length) return t('已调用 · ') + called.join(t('、'))
  if (p.listed?.some((n) => !tools || tools.includes(n))) return t('已发现工具')
  return t('已配置 · 待调用')
}
function toggleProvider(p) {
  const on = !p.connected
  confirmAction(
    (on ? t('接入 ') : t('断开 ')) + p.name,
    on
      ? (p.id === 'codex-acp'
          ? t('在 Codex 提供方添加本地 MCP 配置，原生工具联动开启时使用本地转接程序。')
          : t('在此提供方的启动命令前加入本地 ACP 转接程序，保留原命令与参数。')) +
          t('仅传递选中的插件，需新建会话。')
      : t('移除本中心的接入配置并停止该 Agent 调用工具。已选择的插件会在重新连接时恢复。'),
    () => send('bridge', { provider: p.id, enabled: on, confirm: true }),
  )
}
function agentRow(p, r) {
  const el = node('div', undefined, 'provider')
  const info = node('div')
  info.append(node('strong', p.name), node('small', badgeFor(p, r)))
  if (!p.enabled || p.issue) info.className = 'muted'
  el.append(info)
  if (!r && (p.connected || (!p.issue && p.enabled)))
    el.append(button(p.connected ? t('断开') : t('接入'), () => toggleProvider(p)))
  return el
}
function shareButton(r) {
  const providers = session?.providers || []
  const count = providers.filter((p) => authorized(r, p.id) && p.connected).length
  return button(t('共享给 Agent') + (count ? ' · ' + count : ''), () => {
    const items = providers.map((p) => {
      const field = node('label', undefined, 'share-choice'),
        check = node('input')
      check.type = 'checkbox'
      check.checked = authorized(r, p.id) && p.connected
      check.disabled = (!p.enabled || !!p.issue) && !check.checked
      const old = check.checked
      field.append(check, agentRow(p, r))
      return { p, check, field, old }
    })
    const future = node('input'),
      label = node('label')
    future.type = 'checkbox'
    future.checked = !!r.future
    label.append(future, t(' 自动接入以后新增的本机 ACP Agent'))
    show(
      t('共享给 Agent'),
      paragraph(r.name + ' · ' + r.tools.join(t('、'))),
      ...items.map((x) => x.field),
      label,
      paragraph(
        t(
          '勾选后将在所选提供方接入本地 MCP，必要时调整启动命令。工具可访问 Alma 有权限的资源。自动接入仅在打开面板或重新检测时处理新增的可用命令。',
        ),
      ),
      row(
        button(
          t('保存共享'),
          async () => {
            try {
              for (const { p, check, old } of items) {
                if (old === check.checked) continue
                if (check.checked && !p.connected)
                  await send('bridge', { provider: p.id, enabled: true, confirm: true })
                await send('share', { name: r.name, provider: p.id, enabled: check.checked, confirm: true })
              }
              if (future.checked !== !!r.future)
                await send('future', { name: r.name, enabled: future.checked, confirm: true })
              close()
              report(t('已保存。请为新共享的工具新建 Agent 会话。'))
            } finally {
              await refresh()
            }
          },
          'primary',
        ),
        button(t('取消'), close),
      ),
    )
  })
}
function guide() {
  const box = node('section', undefined, 'guide')
  const status = session
  box.append(
    row(node('strong', status?.id ? t('当前会话') : t('默认模型')), button(t('重新检测'), detect, 'link')),
  )
  if (!status || status.kind === 'offline') {
    box.append(
      paragraph(
        status ? t('暂时无法读取模型。请在普通会话的工具列表勾选所需工具。') : t('正在检测会话和模型…'),
      ),
    )
    return box
  }
  const names = model.installed.flatMap((r) => r.tools)
  const agent = status.providers.find((p) => p.id === status.current)
  const shared = model.installed
    .filter((r) => r.running && agent?.connected && authorized(r, agent.id))
    .flatMap((r) => r.tools)
  const missing = names.filter((n) => !status.tools.includes('plugin--alma-dsh-compat--' + n))
  box.append(node('small', [status.title, status.modelLabel].filter(Boolean).join(' · ')))
  if (status.canUndo)
    box.append(
      button(
        t('撤销上次添加'),
        () =>
          confirmAction(t('撤销会话选择'), t('仅在当前选择未变化时，恢复上次添加前的列表。'), () =>
            send('undoUse', { id: status.id, model: status.model, confirm: true }),
          ),
        'link',
      ),
    )
  if (status.kind === 'normal') {
    if (status.id && names.length) {
      box.append(
        paragraph(
          missing.length ? t('会话还未选用 ') + missing.join(t('、')) : t('已选用 ') + names.join(t('、')),
        ),
      )
      if (missing.length)
        box.append(
          button(
            t('在本会话启用'),
            () =>
              confirmAction(
                t('添加会话工具'),
                t('为「') +
                  (status.title || status.model) +
                  t('」添加 ') +
                  missing.join(t('、')) +
                  t('，保留现有选择。请确认当前会话，首次选择会使用显式工具列表。'),
                () => send('enableTools', { id: status.id, model: status.model, confirm: true }),
              ),
            'primary',
          ),
        )
    } else
      box.append(
        paragraph(
          names.length
            ? t('进入普通会话后重新检测，即可一键选用工具。')
            : t('启用工具插件后，在此添加到会话。'),
        ),
      )
  } else if (status.kind === 'agent') {
    box.append(
      paragraph(
        status.selection?.ok
          ? t('本会话使用专用 DSH Agent。更改勾选后，下条消息会在原会话刷新插件。')
          : t('本会话使用专用 DSH Agent。挂载变更后请重启 Agent 并新建会话。'),
      ),
    )
  } else if (agent) {
    box.append(
      paragraph(
        badgeFor(agent) +
          (shared.length ? t('。已共享 ') + shared.join(t('、')) : t('。请在插件卡片选择「共享给 Agent」。')),
      ),
    )
  } else {
    box.append(paragraph(t('未识别当前提供方，请检查模型设置。')))
  }
  if (names.length && status.models?.length) {
    box.append(
      button(t('新建工具会话'), () => {
        const select = node('select')
        select.setAttribute('aria-label', t('普通 API 模型'))
        for (const entry of status.models) {
          const option = node('option', entry.label)
          option.value = entry.value
          option.selected = entry.value === status.model
          select.append(option)
        }
        show(
          t('新建工具会话'),
          paragraph(
            t('预选 ') + names.join(t('、')) + t('。请选择支持工具调用的 API 模型，创建后在侧边栏打开会话。'),
          ),
          select,
          row(
            button(
              t('创建'),
              async () => {
                const result = await send('newChat', { model: select.value, confirm: true })
                close()
                report(t('已创建「') + result.title + t('」，请在侧边栏打开'))
              },
              'primary',
            ),
            button(t('取消'), close),
          ),
        )
      }),
    )
    if (status.kind === 'normal' && status.id)
      box.append(paragraph(t('旧会话可能缓存工具清单。若工具不可见，请新建工具会话。')))
  }
  if (status.providers.length) {
    const n = status.providers.filter((p) => p.connected).length
    if (tab === 'agent') {
      box.append(node('strong', t('ACP 接入 · ') + n + t(' 个已配置')))
      for (const p of status.providers) box.append(agentRow(p))
      box.append(paragraph(t('新建会话后调用一次工具，点「重新检测」核对结果。卸载插件中心前请先断开连接。')))
    } else box.append(node('small', t('已接入 ') + n + t(' 个 Agent · 在「运行环境」管理连接')))
  }
  if (model.installed.some((r) => r.mode === 'agent' && r.enabled))
    box.append(
      paragraph(
        status.agentReady
          ? t('事件插件请使用「DSH 插件中心 · ACP」新会话。')
          : t('事件插件需要在「运行环境」添加专用 Agent。'),
      ),
    )
  return box
}

let advancedOpen = false
function selectionSettings(state) {
  const box = node('section', undefined, 'selection')
  const on = state?.configured
  const title = state?.conflict
    ? t('同名服务冲突')
    : !state
      ? t('状态未知')
      : state.ok
        ? t('已开启')
        : on
          ? t('需要检查')
          : t('已关闭')
  const heading = row(node('strong', t('ACP 原生工具联动')), node('small', title))
  const change = (enabled) =>
    confirmAction(
      enabled ? t('开启 ACP 原生工具联动') : t('关闭并恢复原配置'),
      enabled
        ? t(
            '添加本地选择器 dsh-pick。Codex 和专用 DSH 通过插件转接原启动命令，保留模型配置。首次接入后请新建会话。',
          )
        : t(
            '移除选择器并还原联动设置。已共享的工具将恢复为按 Agent 授权，不再受会话勾选限制。保留共享和历史记录。',
          ),
      () => send('selection', { enabled, confirm: true }),
    )
  if (state && (!state.conflict || on))
    heading.append(button(on ? t('关闭并恢复') : t('开启'), () => change(!on)))
  box.append(
    heading,
    paragraph(
      t(
        '自动模式沿用 Agent 共享范围。自定义时，打开「工具与技能 → MCP 服务器」，选中 dsh-pick，再逐项勾选。全不选会停用本会话的 DSH 工具。',
      ),
    ),
  )
  if (on) {
    if (!state.ok && !state.conflict) box.append(button(t('重新接入'), () => change(true)))
    if (!state.pickerReady && !state.conflict)
      box.append(
        paragraph(
          t('选择器列表尚未同步，请在 Alma 的 MCP 设置检查 dsh-pick 并重新连接，然后点「重新检测」。'),
        ),
      )
    if (state.items.length) box.append(paragraph(t('可选项目 · ') + state.items.join(t('、'))))
    box.append(
      paragraph(
        t(
          'tool_ 对应共享工具，plugin_ 对应专用 DSH 插件。更改勾选后直接发下一条消息。Codex 会刷新工具。专用 DSH 会暂停并保留支持切换的插件实例。遇到需要重载的插件时，恢复原会话可能多等几秒，内存状态可能重置。已开始的操作不会中断。',
        ),
      ),
    )
  }
  box.append(paragraph(t('不限制 Agent 自带工具。卸载或移动插件中心前请先关闭并恢复。')))
  return box
}
function memorySettings(on) {
  const box = node('section', undefined, 'selection')
  const heading = row(node('strong', t('重启后恢复会话内存')), node('small', on ? t('已开启') : t('已关闭')))
  const hint = t(
    '仅限普通会话的隔离工具和支持动态切换的 DSH 插件。可恢复部分变量和集合，跳过隐身会话及全局共享实例。快照可能包含插件处理过的内容，在本机加密保存，30 天过期。',
  )
  heading.append(
    button(on ? t('关闭并清除') : t('开启'), () =>
      confirmAction(
        on ? t('关闭并清除会话快照') : t('开启重启恢复'),
        on
          ? t('删除本机所有会话快照及密钥。不会删除 Alma 聊天记录。')
          : hint + t(' 仅对可信插件开启。切换设置后，已有实例可能重新初始化。'),
        () => send('resumeMemory', { enabled: !on, confirm: true }),
      ),
    ),
  )
  box.append(heading, paragraph(hint))
  return box
}
function advancedSettings(mode) {
  const box = node('details', undefined, 'advanced')
  box.open = advancedOpen
  box.ontoggle = () => {
    if (box.isConnected) advancedOpen = box.open
  }
  const installed = mode === 'on' || mode === 'offline'
  const labels = { on: t('已开启'), off: t('已关闭'), offline: t('未就绪'), conflict: t('同名服务冲突') }
  const line = row(node('strong', t('ACP 首轮兼容')), node('small', labels[mode] || t('状态未知')))
  if (mode === 'off' || installed) {
    line.append(
      button(installed ? t('关闭') : t('开启'), () =>
        confirmAction(
          installed ? t('关闭 ACP 首轮兼容') : t('开启 ACP 首轮兼容'),
          installed
            ? t(
                '移除 dsh-acp 服务。若原生工具联动已关闭，同时还原专用 Agent 的启动命令。保留会话和工具共享设置。',
              )
            : t(
                '在 Alma 登记本机只读 MCP 服务 dsh-acp。通过本机发送接口时，已接入的 ACP 会话在首轮临时加入状态工具。该服务只返回版本。已挂载的专用 DSH Agent 会通过转接程序校正宿主代理路径。',
              ),
          () => send('firstTurn', { confirm: true, enabled: !installed }),
        ),
      ),
    )
  }
  const hint = {
    off: t(
      '默认关闭。桌面聊天无需开启。通过本机 REST API 发送消息时，若首轮误报 AI_NoSuchToolError，可开启此项。',
    ),
    on: t('本机 REST API 首轮发送时会临时加入只读状态工具。卸载插件中心前请先关闭此项。'),
    offline: t('请检查 Alma 的 dsh-acp 服务连接，或关闭此项还原启动命令。'),
    conflict: t('Alma 中已有其他同名的 dsh-acp 服务，未更改其配置。'),
  }
  box.append(
    node('summary', t('高级兼容性设置')),
    line,
    paragraph(hint[mode] || t('无法读取设置，请点「重新检测」重试。')),
  )
  return box
}

// Updates for the center itself are independent of installed npm packages.
let centerDialog = false
let refreshCenter = true
function centerAction(text, fn, cls) {
  const b = button(text, fn, cls)
  b.disabled = !!model.centerUpdate.busy
  return b
}
function centerBar() {
  const el = $('center-update')
  const s = model.centerUpdate
  el.hidden = !s
  if (!s) return
  el.classList.toggle('available', !!(s.available || s.pending))
  const title = s.pending
    ? s.reloading
      ? t('正在刷新插件…')
      : t('已安装，重启 Alma 后生效')
    : s.available
      ? t('插件中心有新版')
      : t('插件中心')
  const current = node('span', title + ' v' + (s.pending || (s.available ? s.latest : s.current)))
  const action =
    s.busy === 'install'
      ? t('正在更新…')
      : s.busy
        ? t('正在检查…')
        : s.pending
          ? t('查看详情')
          : s.available
            ? t('立即更新')
            : t('检查更新')
  const open = centerAction(
    action,
    async () => {
      refreshCenter = true
      centerDialog = true
      centerDetails()
      if (!s.available && !s.pending) await send('checkCenter')
    },
    s.available ? 'primary' : 'link',
  )
  el.replaceChildren(current, open)
}
function centerDetails() {
  const s = model.centerUpdate
  const content = [paragraph(t('当前版本') + '  v' + s.current)]
  if (s.pending) {
    content.push(
      paragraph('v' + s.pending + ' · ' + (s.reloading ? t('正在刷新插件…') : t('已安装，重启 Alma 后生效'))),
      paragraph(t('旧版备份')),
      node('code', s.backup),
    )
  } else {
    if (s.busy) {
      content.push(paragraph(s.busy === 'install' ? t('正在下载并校验安装包…') : t('正在检查…')))
    } else {
      if (s.error) content.push(node('p', diagnostic(s.error), 'error'))
      if (s.latest && !s.error)
        content.push(
          paragraph(
            (s.available ? t('有新版') : s.latest === s.current ? t('已是最新') : t('本地版本更高')) +
              ' · v' +
              s.latest,
          ),
        )
      if (s.last) content.push(node('small', t('上次检查') + '  ' + new Date(s.last).toLocaleString(locale)))
      const link = node('a', t('查看发布说明'))
      link.href =
        'https://github.com/liningbest/alma-dsh-compat/releases/' +
        (s.available ? 'tag/v' + s.latest : 'latest')
      link.target = '_blank'
      link.rel = 'noreferrer'
      content.push(row(link))
    }
    const auto = node('input')
    auto.type = 'checkbox'
    auto.checked = s.automatic
    auto.disabled = !!s.busy
    auto.onchange = async () => {
      auto.disabled = true
      try {
        await send('scheduleCenter', { automatic: auto.checked, confirm: true })
      } catch (e) {
        auto.checked = s.automatic
        auto.disabled = false
        report(e.message)
      }
    }
    const label = node('label')
    label.append(auto, ' ', t('每天从 GitHub 检查插件中心更新'))
    content.push(label)
    const actions = row()
    if (s.available && !s.busy) {
      content.push(paragraph(t('下载后将校验 SHA-256 并备份旧版。已安装的子插件和设置会保留。')))
      const refresh = node('input')
      refresh.type = 'checkbox'
      refresh.checked = refreshCenter
      refresh.onchange = () => (refreshCenter = refresh.checked)
      const reload = node('label')
      reload.append(refresh, ' ', t('更新后立即刷新 Alma 的所有插件'))
      content.push(reload, node('small', t('刷新可能中断正在运行的工具。取消勾选可在下次重启 Alma 时生效。')))
      actions.append(
        centerAction(
          t('一键更新') + ' v' + s.latest,
          () => send('installCenter', { version: s.latest, refresh: refresh.checked, confirm: true }),
          'primary',
        ),
      )
    }
    if (!s.busy)
      actions.append(
        centerAction(t('重新检查'), () => send('checkCenter')),
        button(t('取消'), close),
      )
    content.push(actions)
  }
  show(t('插件中心更新'), ...content)
}
function centerChanged(s) {
  if (!model) return
  model.centerUpdate = s
  centerBar()
  if (dialog.open && centerDialog) centerDetails()
}

function render() {
  centerBar()
  const main = $('items')
  main.replaceChildren()
  updateCount()
  for (const b of document.querySelectorAll('[data-tab]')) b.className = b.dataset.tab === tab ? 'active' : ''
  $('filters').hidden = tab === 'agent'
  $('chips').hidden = tab !== 'market'
  $('chips').style.display = tab === 'market' ? '' : 'none'
  $('facets').hidden = tab !== 'market'
  if (tab === 'skills') {
    skillDirectory(main)
    return
  }
  if (tab === 'installed' && model.installed.length) main.append(updateBar())
  if (tab === 'installed' && recent) {
    const active = model.installed.find((r) => r.name === recent)
    if (active) {
      const usage = instructions(active)
      usage.prepend(
        button(
          t('收起指南'),
          () => {
            recent = null
            render()
          },
          'link',
        ),
      )
      main.append(usage)
    }
  }
  if (tab !== 'market') main.append(guide())
  if (tab === 'agent') {
    const a = model.agent,
      s = node('section'),
      u = node('section')
    s.append(
      node('h3', t('普通会话')),
      paragraph(
        'Alma · Node ' +
          model.node +
          t(
            '。原生和转换工具可由普通 API 模型或已连接的 ACP Agent 调用。技能通过 Skill 按需加载。首次读取桌面、文稿或下载目录文件，请留意 macOS 授权窗口。',
          ),
      ),
    )
    u.append(
      node('h3', t('专用 DSH Agent')),
      paragraph(
        a.executable ? t('已检测到 dsh。') : t('未在 Alma 的 PATH 中找到 dsh，请先安装或使用完整路径。'),
      ),
      paragraph(
        t('可在这里添加独立 ACP 提供方，或手动填写下方命令、参数和环境变量。首次使用请配置模型凭据。'),
      ),
      node('code', a.executable || 'dsh'),
      node('code', '--profile acp'),
      node('code', 'DSH_HOME=' + a.home),
      paragraph(
        session?.selection?.ok
          ? t('工具选择在下一轮生效。若更改提供方或凭据，请重启 Agent。')
          : t('更改后重启专用 Agent 并新建会话。已挂载仅表示写入配置，实际加载由 DSH 完成。'),
      ),
      paragraph(t('自定义模型配置文件（首次挂载后创建）')),
      node('code', a.profile + '/cordis.patch.yml'),
    )
    if (a.executable)
      u.insertBefore(
        row(
          button(
            t('在 Alma 添加专用 Agent'),
            () =>
              show(
                t('添加 DSH 插件中心 · ACP'),
                paragraph(
                  t(
                    '将在 Alma 新增一个独立的 ACP 提供方。只在使用时启动本机 dsh，不会复制现有凭据或覆盖其他提供方。',
                  ),
                ),
                node('code', a.executable + ' --profile acp'),
                paragraph(
                  t(
                    '首次使用需为该提供方配置模型凭据。卸载插件后，如不再使用，可在 Alma 设置中移除此提供方。',
                  ),
                ),
                row(
                  button(
                    t('确认添加'),
                    async () => {
                      const v = await send('connect', { confirm: true })
                      close()
                      report(
                        v.created
                          ? t('已添加，请在 Alma 中选择专用 Agent')
                          : t('已有专用 Agent，无需重复添加'),
                      )
                    },
                    'primary',
                  ),
                  button(t('取消'), close),
                ),
              ),
            'primary',
          ),
        ),
        u.children[2],
      )
    main.append(
      selectionSettings(session?.selection),
      s,
      u,
      memorySettings(model.resumeMemory),
      advancedSettings(session?.firstTurn),
    )
    return
  }
  let rows = model.rows
  if (tab === 'installed')
    rows = model.installed.filter((r) =>
      (r.name + ' ' + description(r) + ' ' + r.description)
        .toLowerCase()
        .includes($('query').value.toLowerCase().trim()),
    )
  const meta = node('div', undefined, 'meta')
  meta.append(
    node(
      'span',
      tab === 'market'
        ? model.total.toLocaleString(locale) + t(' 个插件')
        : t('已安装 ') + rows.length + t(' 个插件'),
    ),
  )
  if (tab === 'market') meta.append(node('small', t('目录快照 · ') + model.date))
  main.append(meta)
  const grid = node('div', undefined, 'grid')
  for (const r of rows) grid.append(card(r, tab === 'installed'))
  main.append(grid)
  if (tab === 'installed' && rows.length) {
    const n = rows.filter((r) => r.running).length
    meta.append(node('small', n + t(' 个在 Alma 中运行')))
  }
  if (!rows.length)
    main.append(
      paragraph(
        tab === 'installed' && !model.installed.length
          ? t('暂无插件。前往插件市场，或从本地导入。')
          : t('没有匹配项，请更换关键词或筛选条件。'),
      ),
    )
  if (tab === 'market' && model.total > 18) {
    const bar = node('div', undefined, 'meta')
    const step = (n) => {
      page += n
      window.scrollTo(0, 0)
      return refresh()
    }
    const prev = button(t('上一页'), () => step(-1)),
      next = button(t('下一页'), () => step(1))
    prev.disabled = !model.page
    next.disabled = (model.page + 1) * 18 >= model.total
    bar.append(prev, node('small', model.page + 1 + ' / ' + Math.ceil(model.total / 18)), next)
    main.append(bar)
  }
}
async function refresh() {
  const id = ++seq
  try {
    const res = await send('list', {
      q: $('query').value,
      mode,
      page,
      type: $('type').value,
      purpose: $('purpose').value,
    })
    if (tab === 'skills' && !Object.keys(dictionary).length) dictionary = await send('dictionary')
    if (seq !== id) return
    model = res
    applyDisplay(res.display)
    page = res.page
    session = undefined
    render()
    if (tab === 'agent' || tab === 'installed' || tab === 'skills') await detect()
  } catch (e) {
    report(e.message)
  }
}
function reset() {
  page = 0
  window.scrollTo(0, 0)
  refresh()
}
let lastLocale
function applyDisplay(display) {
  if (!display) return
  locale = display.locale
  $('locale').value = display.mode
  $('skill-warning').hidden = !display.skillWarning
  $('skill-warning').textContent = t('托管技能的原生说明未完成同步。请检查手动修改过的技能。')
  if (lastLocale === locale) return
  lastLocale = locale
  translateLabels()
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
  document.title = document.querySelector('h1').textContent = t('DSH 插件中心')
  $('locale').setAttribute('aria-label', t('语言'))
  $('locale').options[0].textContent = t('跟随 Alma')
  $('import').textContent = t('＋ 本地导入')
  $('close').setAttribute('aria-label', t('关闭'))
  $('query').placeholder = t('搜索名称、用途或功能')
  $('query').setAttribute('aria-label', $('query').placeholder)
  for (const [id, title] of Object.entries({
    market: '插件市场',
    installed: '已安装',
    skills: '技能',
    agent: '运行环境',
  })) {
    const b = document.querySelector('[data-tab="' + id + '"]')
    const target = id === 'installed' ? b.firstElementChild : b
    target.textContent = t(title)
  }
  $('status').hidden = true
  const purpose = $('purpose').value,
    type = $('type').value
  $('purpose').setAttribute('aria-label', t('用途分类'))
  $('type').setAttribute('aria-label', t('能力类型'))
  $('purpose').replaceChildren(new Option(t('全部用途'), ''))
  $('type').replaceChildren(new Option(t('全部能力'), ''))
  for (const [name, n] of model.purposes || []) $('purpose').append(new Option(t(name) + ' · ' + n, name))
  $('chips').replaceChildren()
  for (const [k, title] of Object.entries({
    '': t('全部'),
    tested: t('已实测'),
    native: t('原生'),
    convert: t('转换'),
    agent: 'Agent',
    other: t('仅收录'),
  })) {
    const b = button(
      title,
      () => {
        mode = k
        for (const el of $('chips').children) el.classList.toggle('active', el === b)
        reset()
      },
      k === mode ? 'active' : '',
    )
    $('chips').append(b)
  }
  for (const title of ['工具', '技能', '命令', '提示词', '事件', '界面', '其他'])
    $('type').append(new Option(t(title), title))
  $('purpose').value = purpose
  $('type').value = type
}
function switchDisplay(display) {
  if (!model) return
  model.display = display
  if (dialog.open) return
  applyDisplay(display)
  render()
}
dialog.addEventListener('close', () => {
  centerDialog = false
  if (model?.display?.locale !== locale && model) switchDisplay(model.display)
})
$('locale').onchange = async () => {
  const field = $('locale')
  field.disabled = true
  try {
    switchDisplay(await send('locale', { mode: field.value, confirm: true }))
  } catch (e) {
    field.value = model.display.mode
    report(e.message || t('无法切换语言'))
  } finally {
    field.disabled = false
  }
}
$('purpose').onchange = $('type').onchange = reset
for (const b of document.querySelectorAll('[data-tab]'))
  b.onclick = () => {
    if (b.dataset.tab !== tab) advancedOpen = false
    recent = null
    tab = b.dataset.tab
    $('query').value = ''
    reset()
  }
$('query').oninput = () => {
  clearTimeout(timer)
  timer = setTimeout(reset, 180)
}
window.alma.onMessage((m) => {
  if (m?.centerUpdate) centerChanged(m.centerUpdate)
  else if (m?.display) switchDisplay(m.display)
  else if (m?.updates) showUpdates(m.updates)
  else if (m?.refresh) refresh()
  else pending.get(m?.requestId)?.(m)
})
refresh()
