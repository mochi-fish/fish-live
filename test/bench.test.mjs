import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { compare, problems } from '../bench/report.mjs'

const bench = path => fileURLToPath(new URL('../bench/' + path, import.meta.url))
const run = (...args) => new Promise(done => execFile(process.execPath, [bench('run.mjs'), ...args], (err, out, log) => done({ code: err?.code ?? 0, out, log })))

test('评测：每一项都跑得通，质量不低于底线，都有说明', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'out.json')
  const { code, out, log } = await run('--smoke', '--json', file)
  assert.equal(code, 0, out + log)
  const report = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(problems(report), [])
  assert.equal(report.mode, 'smoke')
  const readme = readFileSync(bench('README.md'), 'utf8')
  const ran = new Set(report.results.map(r => r.id))
  for (const name of readdirSync(bench('cases'))) {
    for (const id of Object.keys((await import('../bench/cases/' + name)).cases)) {
      assert.ok(ran.has(id), id + ' 没跑')
      assert.ok(readme.includes('`' + id + '`'), id + ' 在 README 里没有说明')
    }
  }
})

test('评测：参数写错就说清楚，不开跑', async () => {
  const here = fileURLToPath(import.meta.url)
  for (const args of [['--fast'], ['--smoke', '--full'], ['--write-baseline', '--only', 'words'], ['--strict-speed'], ['--compare', here + '.none'], ['--compare', bench('../package.json')], ['--json', here + '/x.json']]) {
    const { code, log } = await run(...args)
    assert.equal(code, 2, args.join(' ')) // 1 是质量变差，别混了
    assert.match(log, /用法：/)
  }
  assert.equal((await run('--only', 'nosuch')).code, 2)
})

test('评测：和基线比，快慢看幅度，质量掉一点都算', () => {
  const env = { runtime: 'node v22', cpu: 'x', cores: 4, os: 'Linux' }
  const speed = (p50, params = {}) => ({ id: 'a.speed', kind: 'speed', p50, params })
  const quality = value => ({ id: 'a.quality', kind: 'quality', value, params: {} })
  const versus = (now, was, other, mode) => {
    const { worse, slower, warn, lines, gone } = compare({ env, results: [now] }, { env: { ...env, ...other }, mode, results: [was] }, () => 10)
    return { worse, slower, warn: warn !== undefined, text: lines.get(now), ...gone.length && { gone: gone.length } }
  }
  assert.deepEqual(versus(speed(200), speed(100)), { worse: 0, slower: 1, warn: false, text: '慢了 100 → 200' })
  assert.equal(versus(speed(120), speed(100)).text, '差不多 100 → 120') // 不到三成
  assert.equal(versus(speed(9), speed(1)).text, '差不多 1 → 9') // 差得太少，看不出来
  assert.equal(versus(speed(100), speed(200)).text, '快了 200 → 100')
  assert.deepEqual(versus(speed(200), speed(100), { cpu: 'y' }), { worse: 0, slower: 0, warn: true, text: '慢了 100 → 200' })
  assert.deepEqual(versus(speed(200), speed(100), {}, 'smoke'), { worse: 0, slower: 0, warn: true, text: '慢了 100 → 200' })
  assert.deepEqual(versus(speed(200, { n: 1 }), speed(100, { n: 2 })), { worse: 0, slower: 0, warn: false, text: '基线里没有', gone: 1 })
  assert.equal(versus(quality(89), quality(90)).worse, 1)
  assert.equal(versus(quality(89), quality(90), { cpu: 'y' }).worse, 1)
  assert.equal(versus(quality(91), quality(90)).worse, 0)
})
