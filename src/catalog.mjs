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
    }, 90000)
    this.timer.unref()
    return this.cache
  }
  item(id) {
    const r = this.data.rows[Number(id) - 1]
    if (!r?.mode || !r.sha) throw Error('该条目未通过兼容初筛')
    return r
  }
  list({ q = '', mode = '', page = 0 } = {}) {
    const d = this.data
    const words = String(q).toLowerCase().trim().split(/\s+/)
    const items = d.order.filter(
      (r) =>
        (!mode || (mode === 'tested' && r.example) || mode === r.mode || (mode === 'other' && !r.mode)) &&
        words.every(
          (w) =>
            !w || [r.name, r.description, r.category, r.url, r.example].join(' ').toLowerCase().includes(w),
        ),
    )
    const index = Math.min(
      Math.max(0, Math.floor(+page || 0)),
      Math.max(0, Math.ceil(items.length / 18) - 1),
    )
    return {
      rows: items.slice(index * 18, index * 18 + 18),
      page: index,
      total: items.length,
      date: d.date,
      count: d.rows.length,
    }
  }
}
