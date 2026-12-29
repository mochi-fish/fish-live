#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { sweep, temp } from './fakes.mjs'
import { compare, report, result, table } from './report.mjs'

// 用法见 README.md。退出码：0 正常；1 质量变差或低于底线（加了 --strict-speed，变慢也算）；2 参数不对，或者有哪组没跑成。

const USAGE = '用法：node bench/run.mjs [--smoke | --full] [--only <id 开头>] [--json <文件>] [--compare <基线.json>] [--strict-speed] [--write-baseline]'
const BASELINE = new URL('./baseline.json', import.meta.url)
let args
try {
  const flag = { type: 'boolean', default: false }
  const text = { type: 'string' }
  args = parseArgs({ options: { smoke: flag, full: flag, 'strict-speed': flag, 'write-baseline': flag, only: text, json: text, compare: text } }).values
  if (args.smoke && args.full) throw new Error('--smoke 和 --full 只能选一个')
  if (args['write-baseline'] && (args.only || args.smoke)) throw new Error('基线要整个跑一遍，不能和 --only、--smoke 一起用')
} catch (err) {
  console.error(err.message + '\n' + USAGE)
  process.exit(2)
}
const base = args.compare && JSON.parse(readFileSync(args.compare, 'utf8'))
const mode = args.smoke ? 'smoke' : args.full ? 'full' : 'default'

// 真的家目录和钥匙都不碰
const home = temp()
Object.assign(process.env, { HOME: home, USERPROFILE: home, DSH_HOME: home })
delete process.env.FISH_LIVE_TTS_KEY
process.on('exit', sweep)
process.once('SIGINT', () => process.exit(130))

// 一组一组来，免得互相抢 CPU。只求跑通的时候，光在等的两组一起跑
const GROUPS = mode === 'smoke' ? [['reply', 'voice'], ['danmaku'], ['show'], ['words'], ['archive'], ['start']] : [['reply'], ['voice'], ['danmaku'], ['show'], ['words'], ['archive'], ['start']]
const results = []
const misses = new Map()
const noise = {}
let failed = false
for (const group of GROUPS) {
  await Promise.all(group.map(async name => {
    const { cases, run } = await import(`./cases/${name}.mjs`)
    if (args.only && !Object.keys(cases).some(id => id.startsWith(args.only))) return
    const began = performance.now()
    try {
      for (const { id, misses: missed, ...measured } of await run(mode)) {
        if (args.only && !id.startsWith(args.only)) continue
        const x = result(id, cases[id], measured)
        results.push(x)
        noise[id] = cases[id].noise
        if (missed?.length) misses.set(x, missed)
      }
      console.error(`${name}：${((performance.now() - began) / 1000).toFixed(1)} 秒`)
    } catch (err) {
      failed = true
      console.error(`${name} 没跑成：${err.stack}`)
    }
  }))
}

const out = report(mode, results)
const versus = base && compare(out, base, id => noise[id])
if (versus?.warn) console.log('注意：' + versus.warn + '\n')
console.log(table(results, versus?.lines))
for (const [x, list] of misses) console.log(`\n${x.id} 没对的 ${list.length} 个：\n` + list.slice(0, 10).map(s => '  ' + s.replaceAll('\n', '⏎')).join('\n'))
if (versus) console.log(`\n和基线比：质量变差 ${versus.worse} 项，变慢 ${versus.slower} 项。`)
const json = JSON.stringify(out, undefined, 1) + '\n'
if (args.json) writeFileSync(args.json, json)
if (args['write-baseline'] && !failed) { writeFileSync(BASELINE, json); console.log('\n基线写好了：bench/baseline.json') }
const low = results.some(x => x.kind === 'quality' && x.value < x.floor)
process.exit(failed ? 2 : low || versus?.worse || args['strict-speed'] && versus?.slower ? 1 : 0)
