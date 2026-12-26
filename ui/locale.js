let locale = 'zh'
function t(text) {
  return locale === 'en' && Object.hasOwn(messages, text) ? messages[text] : text
}
// Only localize our own diagnostics. Keep arbitrary package names, paths,
// user notes and provider labels intact.
function diagnostic(text) {
  if (locale !== 'en' || !text) return text
  if (Object.hasOwn(messages, text)) return messages[text]
  if (text.includes(' · ')) return text.split(' · ').map(diagnostic).join(' · ')
  const parts = text.match(/^作者要求 Node (.+)，Alma 为 (.+)$/)
  if (parts) return 'Requires Node ' + parts[1] + '. Alma uses ' + parts[2]
  for (const key of [
    '下载失败 HTTP ',
    '目录声明：',
    '缺依赖 ',
    '技能已被外部修改，未覆盖 ',
    '与其他插件工具重名：',
    '缺少名称或名称重复：',
    '未加载依赖以下服务的功能：',
    '需 DSH Agent 处理事件 ',
  ]) {
    if (text.startsWith(key)) return t(key) + text.slice(key.length)
  }
  for (const key of [' 未实现', '，请手动配置', '，已停止更新']) {
    if (text.endsWith(key)) return t(text.slice(0, -key.length)) + t(key)
  }
  return text
}
function description(row) {
  const name = row.pkg || row.name
  return locale === 'en' && Object.hasOwn(pluginSummaries, name) ? pluginSummaries[name] : row.description
}
function skillDescription(item) {
  if (locale === 'en' || model.language.chinese === false) return item.description || item.id
  return model.language.notes?.[item.id] || item.zh
}
const toolSummaries = {
  convert: 'Convert a value from one unit of measurement to another.',
  table_ingest:
    'Read a DOCX, XLSX or CSV file. Preview the selected table and headers before using the extracted data.',
  calculate_overtime: 'Calculate overtime pay from an hourly rate, duration and multiplier.',
  suggest_actions: 'Suggest possible next steps.',
}
function toolDescription(item) {
  if (locale === 'zh') return item.zh
  return Object.hasOwn(toolSummaries, item.id) ? toolSummaries[item.id] : item.description || item.id
}
