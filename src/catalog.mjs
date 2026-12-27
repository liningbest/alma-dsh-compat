import labels from '../ui/en.json' with { type: 'json' }
import summaries from '../ui/plugins-en.json' with { type: 'json' }
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import path from 'node:path'
export class Catalog {
  constructor(base) {
    this.base = base
  }
  get data() {
    if (!this.cache) {
      const d = JSON.parse(gunzipSync(readFileSync(path.join(this.base, 'catalog.json.gz'))))
      const examples = JSON.parse(readFileSync(path.join(this.base, 'examples.json')))
      for (const r of d.rows) r.example = examples[r.sha]
      const counts = new Map()
      for (const r of d.rows)
        for (const label of r.purposes || []) counts.set(label, (counts.get(label) || 0) + 1)
      // Keep both languages searchable without changing stored filter keys.
      const aliases = new Map()
      const translated = (value) => (Object.hasOwn(labels, value) ? labels[value] : '')
      for (const row of d.rows) {
        const pkg = row.pkg || row.name
        const text = [...(row.purposes || []), ...(row.types || []), row.category, row.example].map(
          translated,
        )
        if (Object.hasOwn(summaries, pkg)) text.push(summaries[pkg])
        aliases.set(row, text.join(' ').toLowerCase())
      }
      this.aliases = aliases
      const first = ['设计', '产品', '开发', '数据分析', '办公', '写作', '营销运营', '科研学习']
      const rank = (label) => (first.includes(label) ? first.indexOf(label) : first.length)
      d.purposes = [...counts].sort(([a, n], [b, m]) => rank(a) - rank(b) || m - n)
      d.order = d.rows
        .slice()
        .sort(
          (a, b) =>
            Number(!!b.example) - Number(!!a.example) ||
            Number(!!b.mode) - Number(!!a.mode) ||
            b.downloads - a.downloads,
        )
      this.cache = d
    }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.cache = null
      this.aliases = null
    }, 90000)
    this.timer.unref()
    return this.cache
  }
  // A catalog ID belongs to one snapshot. Recover missing or moved npm rows
  // only when both the package name and original repository match uniquely.
  listing(record) {
    const matches = (row) =>
      row && row.source === record.source && row.pkg === record.name && row.url === record.url
    const rows = this.data.rows
    const row = rows[record.id - 1]
    if (matches(row)) return row
    if (record.source !== 'npm' || !record.url) return
    const candidates = rows.filter(matches)
    if (candidates.length === 1) return candidates[0]
  }
  item(id) {
    const r = this.data.rows[Number(id) - 1]
    if (!r?.mode || !r.sha) throw Error('该条目未通过兼容初筛')
    return r
  }
  list({ q = '', mode = '', type = '', purpose = '', page = 0 } = {}) {
    const d = this.data
    const words = String(q).toLowerCase().trim().split(/\s+/)
    const items = d.order.filter(
      (r) =>
        (!purpose || r.purposes?.includes(purpose)) &&
        (!type || r.types?.includes(type)) &&
        (!mode || (mode === 'tested' && r.example) || mode === r.mode || (mode === 'other' && !r.mode)) &&
        words.every(
          (w) =>
            !w ||
            this.aliases.get(r).includes(w) ||
            [r.name, r.pkg, r.description, r.category, ...(r.purposes || []), ...(r.types || []), r.url, r.example]
              .join(' ')
              .toLowerCase()
              .includes(w),
        ),
    )
    const index = Math.min(Math.max(0, Math.floor(+page || 0)), Math.max(0, Math.ceil(items.length / 18) - 1))
    return {
      rows: items.slice(index * 18, index * 18 + 18),
      page: index,
      total: items.length,
      date: d.date,
      count: d.rows.length,
      purposes: d.purposes,
    }
  }
}
