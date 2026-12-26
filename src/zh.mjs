export const bundled = {
  alchemy: '炼丹炉，组合处理通过 @ 引用的文件、片段和会话',
  'alma-guide': 'Alma 使用指南，了解界面和功能',
  'artifact-sidebar': '成果侧栏，控制会话右侧的作品展示',
  board: '项目看板，管理开发任务和进度',
  bots: '个人机器人协作，咨询其他机器人',
  browser: '浏览器操作，点击网页、填写表单',
  'computer-use': '电脑操作，控制 Mac 桌面的鼠标与键盘',
  'daily-report': '工作日报，按项目或主题整理一天的工作',
  discord: 'Discord 频道管理与消息发送',
  'file-manager': '文件管理，查找和整理本机文件',
  'google-drive': '谷歌云端硬盘，查找和阅读云端文件',
  herdr: '委派编程，让 Codex 等助手执行开发任务',
  'image-gen': '图片生成和编辑',
  lead: '多会话协调，指挥聊天和编程助手共同工作',
  legion: '智能体团队，管理常用成员和分组',
  'memory-management': '记忆管理，搜索和维护记忆与对话历史',
  'music-gen': '歌曲生成，制作带歌词和人声的原创歌曲',
  'music-listener': '音乐分析，识别风格、情绪与节奏',
  notebook: 'Jupyter 笔记本编辑，修改单元格',
  'personal-agent': '个人助手，管理主会话和后台工作',
  'plan-mode': '规划模式，在执行多步任务前制定计划',
  'plan-weave': '长期任务规划，将任务拆解并记录依赖与进度',
  'plugin-creator': '插件开发，创建、安装和调试 Alma 插件',
  poppy: '企业服务对接，使用支持 Poppy 协议的企业服务',
  presentations: '演示文稿，制作和修改可编辑的 PowerPoint',
  'programmatic-tools': '批量工具调用，用代码组织多个工具',
  reactions: '消息表情，用表情符号回应消息',
  references: '双链引用，理解关联的文件、项目等对象',
  'relay-setup': '中继服务配置，部署与检查连接',
  scheduler: '定时任务，设置周期执行与心跳',
  screenshot: '屏幕截图，截取 Mac 屏幕画面',
  'self-management': 'Alma 设置管理，读取和修改应用设置',
  'self-reflection': '每日反思，整理个人成长记录',
  selfie: '自拍生成，保持角色外观一致',
  'send-file': '发送文件，向会话发送照片、音视频或文档',
  'skill-hub': '技能市场，在 skills.sh 查找和管理技能',
  'skill-search': '技能搜索，查找并安装新技能',
  'system-info': '系统信息，查看系统版本、硬盘、内存和进程',
  tasks: '任务跟踪，创建和监控多步任务',
  team: '团队频道，查看共享讨论并起草回复',
  telegram: 'Telegram 机器人，收发消息和媒体',
  'theme-creator': '主题制作，设计和调整 Alma 外观',
  'thread-management': '会话管理，查找、切换、归档或删除对话',
  todo: '待办清单，在工作区用 Markdown 记录任务',
  travel: '虚拟旅行，探索目的地和当地文化',
  'twitter-cli': 'X 账号操作，登录 Twitter 或 X 搜索内容',
  'twitter-media': 'X 媒体提取，从链接提取图文和视频',
  'video-reader': '视频阅读，理解画面和音频内容',
  voice: '语音合成，将文本转成语音消息',
  'web-fetch': '读取网页，提取指定链接或接口的内容',
  'web-search': '网络搜索，通过关键词查找资料',
  'xiaohongshu-cli': '小红书，使用账号和内容功能',
}
export const known = {
  'brooks-audit': '架构审计，梳理模块、分层和循环依赖',
  'brooks-debt': '技术债评估，给维护和重构工作排序',
  'brooks-health': '代码质量总览，综合评估架构、变更、技术债与测试',
  'brooks-review': '代码审查，检查 PR、差异、函数或粘贴的代码',
  'brooks-test': '测试质量审查，检查脆弱用例、重复测试和遗漏缺陷',
  'brooks-verify': '形式化验证，用 Lean 4 证明程序性质或给出反例',
}
Object.assign(known, {
  'citation-audit': '引用核查，检查文献引用是否准确且有依据',
  'claim-evidence-audit': '证据核查，逐条检查结论与证据是否匹配',
  'data-management-plan': '研究数据管理，规划数据保存、共享与归档',
  'literature-review': '文献综述，整理研究进展与分歧',
  'manuscript-preflight': '投稿前检查，核对稿件完整性',
  'reproducibility-audit': '可复现性审查，检查研究步骤和材料',
  'reviewer-response': '审稿意见回复，整理逐条回应',
  convert: '单位换算，指定数值、原单位与目标单位',
  table_ingest: '表格读取，提取列名和数据预览',
  calculate_overtime: '加班费计算，指定时薪、时长和倍率',
  suggest_actions: '提供下一步行动建议',
})
const hints = [
  [/translat/i, '翻译文本'],
  [/summari[zs]|summary/i, '提取摘要'],
  [/diagnos|debug/i, '排查问题'],
  [/review|audit|check/i, '检查与审查'],
  [/search|lookup/i, '搜索资料'],
  [/image|photo/i, '图像处理'],
  [/report/i, '生成报告'],
  [/markdown/i, '处理 Markdown 文档'],
  [/convert/i, '格式转换'],
  [/write|writing/i, '撰写内容'],
  [/analy/i, '分析内容'],
  [/test/i, '测试检查'],
]
export function summary(item, plugin) {
  const name = item.name.replace(/^dsh-[a-f0-9]{8}-/, '')
  if (Object.hasOwn(known, name)) return known[name]
  const raw = String(item.description || '')
  if (/[\u4e00-\u9fff]/.test(raw)) return raw.slice(0, 120)
  const topic = hints.find(([re]) => re.test(name + ' ' + raw))?.[1]
  const context = String(plugin.description || '')
    .split(/[。\n]/)[0]
    .slice(0, 60)
  return (
    [topic, /[\u4e00-\u9fff]/.test(context) ? context : ''].filter(Boolean).join(' · ') ||
    '来自 ' + plugin.name + ' 的扩展能力'
  )
}
