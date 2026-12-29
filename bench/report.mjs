import { execFileSync } from 'node:child_process'
import { cpus, release, type } from 'node:os'

// 数怎么算、怎么写成 JSON、怎么打成表、怎么和基线比。

export const SCHEMA = 'mochi-bench/1'
const round = n => Number(n.toPrecision(4))
const at = (sorted, p) => sorted[Math.ceil(sorted.length * p) - 1]

/** 一项的说明 def 加上量出来的 { samples 或 value, n, params } → 结果里的一条 */
export function result(id, def, { samples, value, n = samples?.length ?? 1, params = {} }) {
  const speed = def.floor === undefined
  const head = { id, title: def.title, kind: speed ? 'speed' : 'quality', unit: def.unit ?? '%', better: speed ? 'lower' : 'higher', n }
  if (samples?.length === 0) throw new Error(id + ' 一次都没量到')
  if (!samples) return { ...head, value: round(value), ...!speed && { floor: def.floor }, params }
  const sorted = [...samples].sort((a, b) => a - b)
  return { ...head, p50: round(at(sorted, 0.5)), p95: round(at(sorted, 0.95)), min: round(sorted[0]), params }
}

const git = (...args) => { try { return execFileSync('git', ['-C', import.meta.dirname, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' } }
export const report = (mode, results) => ({
  schema: SCHEMA, repo: 'fish-live', commit: git('rev-parse', 'HEAD') || 'unknown', dirty: git('status', '--porcelain') !== '', date: new Date().toISOString(),
  env: { runtime: 'node ' + process.version, cpu: cpus()[0]?.model.trim() ?? 'unknown', cores: cpus().length, os: `${type()} ${release()}` },
  mode, results,
})

/** 样子对不对。返回哪里不对，都对就是空的 */
export function problems(r) {
  const out = []
  const need = (ok, what) => { if (!ok) out.push(what) }
  need(r.schema === SCHEMA && r.repo === 'fish-live' && typeof r.commit === 'string' && typeof r.dirty === 'boolean' && !Number.isNaN(Date.parse(r.date)), '抬头')
  need(['runtime', 'cpu', 'os'].every(k => typeof r.env?.[k] === 'string') && r.env.cores > 0, 'env')
  need(['smoke', 'default', 'full'].includes(r.mode), 'mode')
  need(r.results?.length > 0, 'results')
  const seen = new Set()
  for (const x of r.results ?? []) {
    const wrong = what => out.push(`${x.id}：${what}`)
    const numbers = x.value === undefined ? [x.p50, x.p95, x.min] : [x.value]
    if (!/^[a-z]+\.[a-z_]+$/.test(x.id) || !x.title || !x.unit) wrong('id、title、unit')
    if (!(x.kind === 'speed' && x.better === 'lower' || x.kind === 'quality' && x.better === 'higher' && Number.isFinite(x.floor) && x.value !== undefined)) wrong('kind、better、floor')
    if (!numbers.every(Number.isFinite)) wrong('数')
    if (!(x.n > 0) || Object.prototype.toString.call(x.params) !== '[object Object]') { wrong('n、params'); continue }
    if (seen.has(keyOf(x))) wrong('重复')
    seen.add(keyOf(x))
  }
  return out
}

export const keyOf = ({ id, params }) => id + ' ' + JSON.stringify(Object.entries(params).sort())
const main = r => r.value ?? r.p50

/**
 * 和基线比。noiseOf(id) 是这一项平常会抖多少：慢了三成、又超过这个数才算慢了；质量只要掉了就算。
 * 返回 { warn: 要先说的, lines: Map(结果 → 写在表里的话), slower, worse, gone }，slower、worse 是有几项，gone 是基线里有、这次没有的
 */
export function compare(r, base, noiseOf, margin = 0.3) {
  const old = new Map(base.results.map(x => [keyOf(x), x]))
  // --smoke 的量小得多，和平常跑的不能比快慢
  const [was, is] = [base, r].map(x => ({ ...x.env, smoke: x.mode === 'smoke' }))
  const other = ['runtime', 'cpu', 'cores', 'os', 'smoke'].filter(k => is[k] !== was[k])
  const out = { warn: other.length ? `和基线不是同一个环境（${other.map(k => `${k}：${was[k]} → ${is[k]}`).join('；')}），快慢只能参考，不算数。` : undefined, lines: new Map(), slower: 0, worse: 0 }
  for (const x of r.results) {
    const before = old.get(keyOf(x))
    if (!before) { out.lines.set(x, '基线里没有'); continue }
    old.delete(keyOf(x))
    const [a, b] = [main(before), main(x)]
    const change = `${a} → ${b}`
    if (x.kind === 'quality') {
      if (b < a) out.worse++
      out.lines.set(x, b < a ? '变差了 ' + change : b > a ? '变好了 ' + change : '一样')
      continue
    }
    const slow = b > a * (1 + margin) && b - a > noiseOf(x.id)
    if (slow && !other.length) out.slower++
    out.lines.set(x, (slow ? '慢了 ' : a > b * (1 + margin) && a - b > noiseOf(x.id) ? '快了 ' : '差不多 ') + change)
  }
  out.gone = [...old.values()]
  return out
}

const wide = s => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(c) ? 2 : 1), 0)
const pad = (s, n, left) => left ? ' '.repeat(Math.max(0, n - wide(s))) + s : s + ' '.repeat(Math.max(0, n - wide(s)))
export function table(results, notes) {
  const rows = results.map(x => {
    const extra = Object.entries(x.params).map(([k, v]) => `${k}=${v}`).join(' ')
    const numbers = x.value === undefined ? [x.p50, x.p95, x.min] : [x.value, '', '']
    const state = x.kind === 'quality' && x.value < x.floor ? `低于底线 ${x.floor}` : ''
    return [x.id, x.title + (extra && `（${extra}）`), ...numbers.map(String), x.unit, String(x.n), [state, notes?.get(x)].filter(Boolean).join('；')]
  })
  const all = [['id', '量的是什么', 'p50/值', 'p95', '最小', '单位', '次数', notes ? '和基线比' : ''], ...rows]
  const widths = all[0].map((_, i) => Math.max(...all.map(r => wide(r[i]))))
  return all.map(r => r.map((s, i) => pad(s, widths[i], i > 1 && i < 5 || i === 6)).join('  ').trimEnd()).join('\n')
}
