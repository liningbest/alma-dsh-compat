import { validThread } from './session-workers.mjs'
import { addTurnNote, selected } from './api-calls.mjs'

// Compare only the current request to positive routing metadata. Never include
// third-party prose in our note, or retain messages across turns.
const common = new Set(
  'the and for to of or it at a an in as is be by on from with this that any how what can do you my please use using not 使用 不要 文件'.split(
    ' ',
  ),
)
// Count words rather than overlapping pairs (e.g. 设计风 matches both
// 设计风格 and 设计风图表). Cache metadata only, never a user's text.
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const vocabulary = new WeakMap()
function terms(text) {
  const result = new Set()
  for (const { segment, isWordLike } of segmenter.segment(text.toLowerCase())) {
    if (isWordLike && segment.length > 1 && !common.has(segment)) result.add(segment)
  }
  return result
}
function score(item, request, prose) {
  if (!vocabulary.has(item)) {
    const text = (item.zh + ' ' + item.description)
      .slice(0, 2048)
      .split(/do not (?:use|trigger)|不适用|不要用于/i)[0]
    const topic = text.split(/[，。·,]/, 1)[0].trim()
    vocabulary.set(item, { words: terms(text), topic })
  }
  let matches = 0
  const { words, topic } = vocabulary.get(item)
  for (const word of words) if (request.has(word)) matches++
  // Rank a matched task phrase above broad summaries containing the same words.
  return matches >= 2 && topic.length >= 4 && prose.includes(topic) ? matches + 2 : matches
}

export async function discover(center, input, output) {
  if (
    !output ||
    output.cancel ||
    !validThread(input?.threadId) ||
    !input.providerId ||
    !input.model ||
    center.links.has(input.providerId) ||
    !center.live.size
  )
    return
  const parts = input.parts
  if (!Array.isArray(parts)) return
  const text = parts
    .filter((p) => p?.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim()
    .slice(0, 4096)
  if (
    !text ||
    text.startsWith('/') ||
    /(?:不要|不准|禁止|无需|别)(?:调用|使用|加载|用)?(?:任何)?(?:工具|技能|插件)|(?:without|no|do not use) (?:any )?(?:tools?|skills?|plugins?)\b/i.test(
      text,
    )
  )
    return
  const prose = text.replace(/```[\s\S]*?(?:```|$)/g, ' ')
  const request = terms(prose)
  const extensions = new Set([...prose.toLowerCase().matchAll(/\.([a-z][a-z0-9]{1,7})\b/g)].map((m) => m[1]))
  const skills = [],
    tools = []
  for (const { guide } of center.live.values()) {
    if (!guide) continue
    for (const item of guide.skills) {
      const rank = score(item, request, prose)
      if (!item.manual && rank >= 2 && /^dsh-[a-f0-9]{8}-[a-z0-9-]+$/.test(item.id))
        skills.push({ id: item.id, rank })
    }
    if (!extensions.size) continue
    for (const item of guide.tools) {
      // A documentation link or domain ending in .md does not imply file support.
      if (!item.required?.some((key) => /^(?:file|file_?path|path|filename)$/i.test(key))) continue
      const words = new Set(item.description.toLowerCase().match(/[a-z][a-z0-9]+/g))
      if (/^[\w-]{1,38}$/.test(item.id) && [...extensions].some((ext) => words.has(ext)))
        tools.push('plugin--alma-dsh-compat--' + item.id)
    }
  }
  if (!skills.length && !tools.length) return
  try {
    const api = await center.apiCalls.getApi()
    const row = center.apiCalls.effective(await api('threads/' + encodeURIComponent(input.threadId)))
    if (
      row?.id !== input.threadId ||
      row.metadata?.isolated ||
      row.model !== input.providerId + ':' + input.model
    )
      return
    const provider = (await api('providers')).find((p) => p.id === input.providerId)
    if (!provider?.enabled || provider.type === 'acp') return
    const notes = []
    if (skills.length && selected(row, 'Skill')) {
      const enabled = new Set(
        (await api('skills')).skills
          .filter(
            (s) =>
              s.source === 'personal' &&
              s.enabled &&
              !s.manualOnly &&
              (row.skillIds == null || (Array.isArray(row.skillIds) && row.skillIds.includes(s.id))),
          )
          .map((s) => s.name),
      )
      const picks = skills
        .filter((s) => enabled.has(s.id))
        .sort((a, b) => b.rank - a.rank)
        .slice(0, 3)
        .map((s) => s.id)
      if (picks.length)
        notes.push(
          'For a matching task, first call Skill with the best matching available skill, even for a short snippet. Check exclusions and skip already loaded skills. Candidates in order: ' +
            picks.join(', '),
        )
    }
    const files = tools.filter((id) => selected(row, id))
    if (files.length)
      notes.push(
        'For supported file reads, prefer the matching dedicated tool before shell commands: ' +
          files.slice(0, 3).join(', '),
      )
    if (notes.length && !output.cancel)
      addTurnNote(
        input,
        output,
        '[DSH] ' +
          notes.join('\n') +
          '\nUse only if relevant, permitted by the user, and available this turn.',
      )
  } catch {
    // Leave discovery to Alma when selection cannot be verified.
  }
}
