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
const label = {
  native: '原生兼容',
  convert: '转换兼容',
  agent: 'DSH Agent',
  other: '仅收录',
  tested: '已实测',
}
const hints = {
  native: '在普通会话中注册工具和按需技能。',
  convert: '只加载后端，结果转为文本或数据。原界面和按钮不会迁移。',
  agent: '写入独立 ACP 配置。仅在专用 DSH Agent 中运行。开启原生工具联动后，勾选变更在下一轮生效。',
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
      reject(Error('请求超时，请刷新检查结果'))
    }, 65000)
    pending.set(requestId, (m) => {
      clearTimeout(timeout)
      pending.delete(requestId)
      if (m.error) reject(Error(m.error))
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
  select.setAttribute('aria-label', '运行方式')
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
        (result.stale ? ' · 技能索引可能需等 30 秒刷新' : '') +
        (result.agent ? ' · 请重启专用 Agent' : ''),
    )
    if (data.enabled && (action === 'install' || action === 'configure')) {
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
function details(r) {
  const items = [paragraph(r.description)]
  if (r.url && /^https:\/\/github\.com\//.test(r.url)) {
    const a = node('a', r.url.replace('https://github.com/', ''))
    a.href = r.url
    a.target = '_blank'
    a.rel = 'noreferrer'
    items.push(a)
  }
  if (r.version) items.push(paragraph('版本 ' + r.version + ' · ' + (r.source || '目录记录')))
  if (r.sha) items.push(node('small', 'SHA-256 ' + r.sha))
  return items
}
async function inspect(input) {
  loading = true
  show('正在检查插件', paragraph('读取包、核对版本和运行入口。此阶段不会运行插件代码。'))
  try {
    const d = await send('inspect', input)
    draft = d.slot
    const [select, hint] = choice(d.modes, d.mode)
    const box = node('input')
    box.type = 'checkbox'
    const agree = node('label')
    agree.append(box, ' 我信任该来源，允许在本机运行插件代码')
    const install = (enabled) =>
      change(
        'install',
        { token: d.slot, mode: select.value, trust: box.checked, enabled },
        enabled
          ? select.value === 'agent'
            ? '已挂载，请新建专用 Agent 会话'
            : '已启用，请在管理中查看工具和技能'
          : '已安装，暂未启用',
      )
    const yes = button(d.previous ? '替换并启用' : '安装并启用', () => install(true), 'primary')
    const no = button('仅安装', () => install(false))
    no.disabled = yes.disabled = true
    box.onchange = () => (no.disabled = yes.disabled = !box.checked)
    show(
      d.name,
      ...details(d),
      ...(d.previous ? [paragraph('将替换已安装版本 ' + d.previous)] : []),
      select,
      hint,
      ...d.warnings.map(paragraph),
      paragraph('插件可读写本机文件、访问网络。不会执行安装脚本。工作线程不提供权限隔离。'),
      agree,
      row(yes, no),
    )
  } catch (e) {
    show('检查失败', paragraph(e.message), button('返回', close))
  } finally {
    loading = false
  }
}
$('import').onclick = () => {
  const field = node('input')
  field.placeholder = '/Users/…/plugin.tgz'
  field.setAttribute('aria-label', '本地路径')
  show(
    '从本地导入',
    paragraph('粘贴 DSH 插件文件夹、.tgz 或 .tar.gz 的绝对路径。目录导入会跳过 node_modules 和 .env 文件。'),
    field,
    row(button('检查插件', () => inspect({ path: field.value.trim() }), 'primary')),
  )
  field.focus()
}
function more(r) {
  const items = details(r)
  if (!r.mode) items.push(paragraph('暂不支持 · ' + (r.reason || '等待验证')))
  else {
    items.push(
      paragraph(hints[r.mode]),
      paragraph(r.example ? '已实测 · ' + r.example : '静态初筛候选，运行结果待验证'),
    )
    if (r.methods || r.events) items.push(node('code', [r.methods, r.events].filter(Boolean).join('\n')))
    items.push(button('检查安装包', () => inspect({ id: r.id }), 'primary'))
  }
  show(r.name, ...items)
}
function manage(r) {
  const [select, help] = choice(r.modes, r.mode)
  const items = details(r),
    env = node('input')
  env.value = (r.env || []).join(', ')
  env.placeholder = '例如 IMAGE_API_KEY'
  if (r.error) items.push(node('p', r.error, 'error'))
  if (r.tools.length)
    items.push(
      paragraph('在普通会话中启用以下工具，或在「已安装」中共享给 Agent。'),
      node('code', r.tools.join('\n')),
    )
  if (r.skills.length) items.push(paragraph('可按需调用的技能'), node('code', r.skills.join('\n')))
  const envLabel = node('label', '允许读取的环境变量名（逗号分隔，不填密钥）')
  const memory = node('select')
  memory.append(new Option('按 Agent 和会话隔离（默认）', 'session'), new Option('全局共享内存', 'global'))
  memory.value = r.globalMemory ? 'global' : 'session'
  const memoryLabel = node('label', '工具内存')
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
        ? '所有获授权的会话和 Agent 都能读写同一份插件状态。仅用于允许共享的缓存。'
        : '普通 API 模型和 ACP 均可按会话保留内存。重新勾选会沿用原实例，空闲 30 分钟后或容量不足时释放。无法确认会话时使用一次性实例。'
  }
  memory.addEventListener('change', toggle)
  select.addEventListener('change', toggle)
  toggle()
  const controls = row(
    button(
      '保存并启用',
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
          '配置已生效',
        ),
      'primary',
    ),
  )
  if (r.source === 'npm')
    controls.append(
      button('检查更新', async () => {
        const latest = await send('latest', { name: r.name })
        if (latest.version === r.version) {
          detail.append(paragraph('已是 npm 最新版本'))
          return
        }
        detail.append(button('检查替换版本 ' + latest.version, () => inspect({ update: r.name })))
      }),
    )
  controls.append(
    button(
      '卸载',
      () =>
        show(
          '卸载插件',
          paragraph('移除 ' + r.name + ' 的工具、托管技能和安装文件。保留历史消息和生成的文件。'),
          row(
            button('确认卸载', () => change('remove', { name: r.name }, '已卸载'), 'danger'),
            button('取消', close),
          ),
        ),
      'danger',
    ),
  )
  show(r.name, ...items, select, help, memoryLabel, memory, memoryHint, envLabel, env, controls)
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
    node('small', [r.version, r.category || r.source].filter(Boolean).join(' · ')),
  )
  head.append(glyph, info)
  if (installed) head.append(button('管理', () => manage(r), 'link'))
  else head.append(button('详情', () => more(r), 'link'))
  el.append(head, paragraph(r.example || r.description || '查看来源和兼容信息'))
  const tags = node('span')
  tags.append(node('span', label[color], 'badge ' + color))
  if (installed) {
    tags.append(
      node(
        'small',
        r.error ? '加载失败' : r.enabled ? (r.mode === 'agent' ? '已挂载' : '已启用') : '已停用',
        r.error ? 'danger' : r.enabled ? 'good' : '',
      ),
    )
    if (r.tools.length) {
      const info = node('div', undefined, 'sharing')
      info.append(node('small', r.tools.join(' · ')))
      if (session?.providers) info.append(shareButton(r))
      el.append(info)
    }
    if (r.error) el.append(node('p', r.error, 'error'))
    el.append(
      row(
        tags,
        button(r.enabled && !r.error ? '停用' : r.error ? '重试' : '启用', () =>
          change(
            'configure',
            { name: r.name, enabled: !r.enabled || !!r.error, mode: r.mode },
            r.enabled && !r.error ? '已停用' : '已启用',
          ),
        ),
      ),
    )
  } else {
    if (r.mode) tags.append(node('small', r.example ? '已实测' : '待验证'))
    const active = model.installed.find((v) => v.name === (r.pkg || r.name))
    const action = active
      ? button('已安装', () => manage(active))
      : r.mode
        ? button('安装', () => inspect({ id: r.id }), 'primary')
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
        '确认',
        async () => {
          await submit()
          close()
          await refresh()
        },
        'primary',
      ),
      button('取消', close),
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
  if (!p.enabled) return '未启用'
  if (p.issue) return p.issue
  if (!p.connected) return '待接入'
  const tools = r?.tools
  const called = p.called.filter((n) => !tools || tools.includes(n))
  if (called.length) return '已调用 · ' + called.join('、')
  if (p.listed?.some((n) => !tools || tools.includes(n))) return '已发现工具'
  return '已配置 · 待调用'
}
function toggleProvider(p) {
  const on = !p.connected
  confirmAction(
    (on ? '接入 ' : '断开 ') + p.name,
    on
      ? (p.id === 'codex-acp'
          ? '在 Codex 提供方添加本地 MCP 配置，原生工具联动开启时使用本地转接程序。'
          : '在此提供方的启动命令前加入本地 ACP 转接程序，保留原命令与参数。') +
          '仅传递选中的插件，需新建会话。'
      : '移除本中心的接入配置并停止该 Agent 调用工具。已选择的插件会在重新连接时恢复。',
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
    el.append(button(p.connected ? '断开' : '接入', () => toggleProvider(p)))
  return el
}
function shareButton(r) {
  const providers = session?.providers || []
  const count = providers.filter((p) => authorized(r, p.id) && p.connected).length
  return button('共享给 Agent' + (count ? ' · ' + count : ''), () => {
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
    label.append(future, ' 自动接入以后新增的本机 ACP Agent')
    show(
      '共享给 Agent',
      paragraph(r.name + ' · ' + r.tools.join('、')),
      ...items.map((x) => x.field),
      label,
      paragraph(
        '勾选后将在所选提供方接入本地 MCP，必要时调整启动命令。工具可访问 Alma 有权限的资源。自动接入仅在打开面板或重新检测时处理新增的可用命令。',
      ),
      row(
        button(
          '保存共享',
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
              report('已保存。请为新共享的工具新建 Agent 会话。')
            } finally {
              await refresh()
            }
          },
          'primary',
        ),
        button('取消', close),
      ),
    )
  })
}
function guide() {
  const box = node('section', undefined, 'guide')
  const status = session
  box.append(row(node('strong', status?.id ? '当前会话' : '默认模型'), button('重新检测', detect, 'link')))
  if (!status || status.kind === 'offline') {
    box.append(
      paragraph(status ? '暂时无法读取模型。请在普通会话的工具列表勾选所需工具。' : '正在检测会话和模型…'),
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
  if (status.kind === 'normal') {
    if (status.id && names.length) {
      box.append(
        paragraph(missing.length ? '会话还未选用 ' + missing.join('、') : '已选用 ' + names.join('、')),
      )
      if (missing.length)
        box.append(
          button(
            '在本会话启用',
            () =>
              confirmAction(
                '添加会话工具',
                '为「' +
                  (status.title || status.model) +
                  '」添加 ' +
                  missing.join('、') +
                  '，保留现有选择。请确认当前会话，首次选择会使用显式工具列表。',
                () => send('enableTools', { id: status.id, model: status.model, confirm: true }),
              ),
            'primary',
          ),
        )
    } else
      box.append(
        paragraph(
          names.length ? '进入普通会话后重新检测，即可一键选用工具。' : '启用工具插件后，在此添加到会话。',
        ),
      )
  } else if (status.kind === 'agent') {
    box.append(
      paragraph(
        status.selection?.ok
          ? '本会话使用专用 DSH Agent。更改勾选后，下条消息会在原会话刷新插件。'
          : '本会话使用专用 DSH Agent。挂载变更后请重启 Agent 并新建会话。',
      ),
    )
  } else if (agent) {
    box.append(
      paragraph(
        badgeFor(agent) +
          (shared.length ? '。已共享 ' + shared.join('、') : '。请在插件卡片选择「共享给 Agent」。'),
      ),
    )
  } else {
    box.append(paragraph('未识别当前提供方，请检查模型设置。'))
  }
  if (names.length && status.models?.length) {
    box.append(
      button('新建工具会话', () => {
        const select = node('select')
        select.setAttribute('aria-label', '普通 API 模型')
        for (const entry of status.models) {
          const option = node('option', entry.label)
          option.value = entry.value
          option.selected = entry.value === status.model
          select.append(option)
        }
        show(
          '新建工具会话',
          paragraph('预选 ' + names.join('、') + '。请选择支持工具调用的 API 模型，创建后在侧边栏打开会话。'),
          select,
          row(
            button(
              '创建',
              async () => {
                const result = await send('newChat', { model: select.value, confirm: true })
                close()
                report('已创建「' + result.title + '」，请在侧边栏打开')
              },
              'primary',
            ),
            button('取消', close),
          ),
        )
      }),
    )
    if (status.kind === 'normal' && status.id)
      box.append(paragraph('旧会话可能缓存工具清单。若工具不可见，请新建工具会话。'))
  }
  if (status.providers.length) {
    const n = status.providers.filter((p) => p.connected).length
    if (tab === 'agent') {
      box.append(node('strong', 'ACP 接入 · ' + n + ' 个已配置'))
      for (const p of status.providers) box.append(agentRow(p))
      box.append(paragraph('新建会话后调用一次工具，点「重新检测」核对结果。卸载插件中心前请先断开连接。'))
    } else box.append(node('small', '已接入 ' + n + ' 个 Agent · 在「运行环境」管理连接'))
  }
  if (model.installed.some((r) => r.mode === 'agent' && r.enabled))
    box.append(
      paragraph(
        status.agentReady
          ? '事件插件请使用「DSH 插件中心 · ACP」新会话。'
          : '事件插件需要在「运行环境」添加专用 Agent。',
      ),
    )
  return box
}

let advancedOpen = false
function selectionSettings(state) {
  const box = node('section', undefined, 'selection')
  const on = state?.configured
  const title = state?.conflict
    ? '同名服务冲突'
    : !state
      ? '状态未知'
      : state.ok
        ? '已开启'
        : on
          ? '需要检查'
          : '已关闭'
  const heading = row(node('strong', 'ACP 原生工具联动'), node('small', title))
  const change = (enabled) =>
    confirmAction(
      enabled ? '开启 ACP 原生工具联动' : '关闭并恢复原配置',
      enabled
        ? '添加本地选择器 dsh-pick。Codex 和专用 DSH 通过插件转接原启动命令，保留模型配置。首次接入后请新建会话。'
        : '移除选择器并还原联动设置。已共享的工具将恢复为按 Agent 授权，不再受会话勾选限制。保留共享和历史记录。',
      () => send('selection', { enabled, confirm: true }),
    )
  if (state && (!state.conflict || on)) heading.append(button(on ? '关闭并恢复' : '开启', () => change(!on)))
  box.append(
    heading,
    paragraph(
      '自动模式沿用 Agent 共享范围。自定义时，打开「工具与技能 → MCP 服务器」，选中 dsh-pick，再逐项勾选。全不选会停用本会话的 DSH 工具。',
    ),
  )
  if (on) {
    if (!state.ok && !state.conflict) box.append(button('重新接入', () => change(true)))
    if (!state.pickerReady && !state.conflict)
      box.append(
        paragraph('选择器列表尚未同步，请在 Alma 的 MCP 设置检查 dsh-pick 并重新连接，然后点「重新检测」。'),
      )
    if (state.items.length) box.append(paragraph('可选项目 · ' + state.items.join('、')))
    box.append(
      paragraph(
        'tool_ 对应共享工具，plugin_ 对应专用 DSH 插件。更改勾选后直接发下一条消息。Codex 会刷新工具。专用 DSH 会暂停并保留支持切换的插件实例。遇到需要重载的插件时，恢复原会话可能多等几秒，内存状态可能重置。已开始的操作不会中断。',
      ),
    )
  }
  box.append(paragraph('不限制 Agent 自带工具。卸载或移动插件中心前请先关闭并恢复。'))
  return box
}
function memorySettings(on) {
  const box = node('section', undefined, 'selection')
  const heading = row(node('strong', '重启后恢复会话内存'), node('small', on ? '已开启' : '已关闭'))
  const hint =
    '仅限普通会话的隔离工具和支持动态切换的 DSH 插件。可恢复部分变量和集合，跳过隐身会话及全局共享实例。快照可能包含插件处理过的内容，在本机加密保存，30 天过期。'
  heading.append(
    button(on ? '关闭并清除' : '开启', () =>
      confirmAction(
        on ? '关闭并清除会话快照' : '开启重启恢复',
        on
          ? '删除本机所有会话快照及密钥。不会删除 Alma 聊天记录。'
          : hint + ' 仅对可信插件开启。切换设置后，已有实例可能重新初始化。',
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
  const labels = { on: '已开启', off: '已关闭', offline: '未就绪', conflict: '同名服务冲突' }
  const line = row(node('strong', 'ACP 首轮兼容'), node('small', labels[mode] || '状态未知'))
  if (mode === 'off' || installed) {
    line.append(
      button(installed ? '关闭' : '开启', () =>
        confirmAction(
          installed ? '关闭 ACP 首轮兼容' : '开启 ACP 首轮兼容',
          installed
            ? '移除 dsh-acp 服务。若原生工具联动已关闭，同时还原专用 Agent 的启动命令。保留会话和工具共享设置。'
            : '在 Alma 登记本机只读 MCP 服务 dsh-acp。通过本机发送接口时，已接入的 ACP 会话在首轮临时加入状态工具。该服务只返回版本。已挂载的专用 DSH Agent 会通过转接程序校正宿主代理路径。',
          () => send('firstTurn', { confirm: true, enabled: !installed }),
        ),
      ),
    )
  }
  const hint = {
    off: '默认关闭。桌面聊天无需开启。通过本机 REST API 发送消息时，若首轮误报 AI_NoSuchToolError，可开启此项。',
    on: '本机 REST API 首轮发送时会临时加入只读状态工具。卸载插件中心前请先关闭此项。',
    offline: '请检查 Alma 的 dsh-acp 服务连接，或关闭此项还原启动命令。',
    conflict: 'Alma 中已有其他同名的 dsh-acp 服务，未更改其配置。',
  }
  box.append(
    node('summary', '高级兼容性设置'),
    line,
    paragraph(hint[mode] || '无法读取设置，请点「重新检测」重试。'),
  )
  return box
}

function render() {
  const main = $('items')
  main.replaceChildren()
  $('count').textContent = model.installed.length
  for (const b of document.querySelectorAll('[data-tab]')) b.className = b.dataset.tab === tab ? 'active' : ''
  $('filters').hidden = tab === 'agent'
  $('chips').hidden = tab !== 'market'
  $('chips').style.display = tab === 'market' ? '' : 'none'
  if (tab !== 'market') main.append(guide())
  if (tab === 'agent') {
    const a = model.agent,
      s = node('section'),
      u = node('section')
    s.append(
      node('h3', '普通会话'),
      paragraph(
        'Alma · Node ' +
          model.node +
          '。原生和转换工具可由普通 API 模型或已连接的 ACP Agent 调用。技能通过 Skill 按需加载。首次读取桌面、文稿或下载目录文件，请留意 macOS 授权窗口。',
      ),
    )
    u.append(
      node('h3', '专用 DSH Agent'),
      paragraph(a.executable ? '已检测到 dsh。' : '未在 Alma 的 PATH 中找到 dsh，请先安装或使用完整路径。'),
      paragraph('可在这里添加独立 ACP 提供方，或手动填写下方命令、参数和环境变量。首次使用请配置模型凭据。'),
      node('code', a.executable || 'dsh'),
      node('code', '--profile acp'),
      node('code', 'DSH_HOME=' + a.home),
      paragraph(
        session?.selection?.ok
          ? '工具选择在下一轮生效。若更改提供方或凭据，请重启 Agent。'
          : '更改后重启专用 Agent 并新建会话。已挂载仅表示写入配置，实际加载由 DSH 完成。',
      ),
      paragraph('自定义模型配置文件（首次挂载后创建）'),
      node('code', a.profile + '/cordis.patch.yml'),
    )
    if (a.executable)
      u.insertBefore(
        row(
          button(
            '在 Alma 添加专用 Agent',
            () =>
              show(
                '添加 DSH 插件中心 · ACP',
                paragraph(
                  '将在 Alma 新增一个独立的 ACP 提供方。只在使用时启动本机 dsh，不会复制现有凭据或覆盖其他提供方。',
                ),
                node('code', a.executable + ' --profile acp'),
                paragraph(
                  '首次使用需为该提供方配置模型凭据。卸载插件后，如不再使用，可在 Alma 设置中移除此提供方。',
                ),
                row(
                  button(
                    '确认添加',
                    async () => {
                      const v = await send('connect', { confirm: true })
                      close()
                      report(
                        v.created ? '已添加，请在 Alma 中选择专用 Agent' : '已有专用 Agent，无需重复添加',
                      )
                    },
                    'primary',
                  ),
                  button('取消', close),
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
      (r.name + ' ' + r.description).toLowerCase().includes($('query').value.toLowerCase().trim()),
    )
  const meta = node('div', undefined, 'meta')
  meta.append(
    node(
      'span',
      tab === 'market' ? model.total.toLocaleString() + ' 个插件' : '已安装 ' + rows.length + ' 个插件',
    ),
  )
  if (tab === 'market') meta.append(node('small', '目录快照 · ' + model.date))
  main.append(meta)
  const grid = node('div', undefined, 'grid')
  for (const r of rows) grid.append(card(r, tab === 'installed'))
  main.append(grid)
  if (tab === 'installed' && rows.length) {
    const n = rows.filter((r) => r.running).length
    meta.append(node('small', n + ' 个在 Alma 中运行'))
  }
  if (!rows.length)
    main.append(
      paragraph(
        tab === 'installed' && !model.installed.length
          ? '暂无插件。前往插件市场，或从本地导入。'
          : '没有匹配项，请更换关键词或筛选条件。',
      ),
    )
  if (tab === 'market' && model.total > 18) {
    const bar = node('div', undefined, 'meta')
    const step = (n) => {
      page += n
      window.scrollTo(0, 0)
      return refresh()
    }
    const prev = button('上一页', () => step(-1)),
      next = button('下一页', () => step(1))
    prev.disabled = !model.page
    next.disabled = (model.page + 1) * 18 >= model.total
    bar.append(prev, node('small', model.page + 1 + ' / ' + Math.ceil(model.total / 18)), next)
    main.append(bar)
  }
}
async function refresh() {
  const id = ++seq
  try {
    const res = await send('list', { q: $('query').value, mode, page })
    if (seq !== id) return
    model = res
    page = res.page
    session = undefined
    render()
    if (tab !== 'market') await detect()
  } catch (e) {
    report(e.message)
  }
}
function reset() {
  page = 0
  window.scrollTo(0, 0)
  refresh()
}
for (const [k, title] of Object.entries({
  '': '全部',
  tested: '已实测',
  native: '原生',
  convert: '转换',
  agent: 'Agent',
  other: '仅收录',
})) {
  const b = button(
    title,
    () => {
      mode = k
      for (const el of $('chips').children) el.classList.toggle('active', el === b)
      reset()
    },
    k ? '' : 'active',
  )
  $('chips').append(b)
}
for (const b of document.querySelectorAll('[data-tab]'))
  b.onclick = () => {
    if (b.dataset.tab !== tab) advancedOpen = false
    tab = b.dataset.tab
    $('query').value = ''
    reset()
  }
$('query').oninput = () => {
  clearTimeout(timer)
  timer = setTimeout(reset, 180)
}
window.alma.onMessage((m) => {
  if (m?.refresh) refresh()
  else pending.get(m?.requestId)?.(m)
})
refresh()
