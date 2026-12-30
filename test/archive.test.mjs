import assert from 'node:assert/strict'
import fs, { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import promises from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArchive } from '../archive.mjs'

// 播过很多场以后翻旧事：翻得快、不卡住正在播的，场记在外面变了也看得到

function shelf(t) {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'shows'))
  const path = day => join(dir, 'shows', day + '.jsonl')
  const row = (day, entry) => JSON.stringify({ at: day + 'T12:00:00.000Z', ...entry }) + '\n'
  return {
    dir, path, row,
    /** 写一场：她念过的几句，前后夹着弹幕和她心里想的 */
    put(day, said, { rehearsal = false, more = [] } = {}) {
      const rows = [{ type: 'start', rehearsal }, ...said.flatMap(text => [{ type: 'event', kind: 'chat', user: '甲', text: '"say" 是说的意思' }, { type: 'step', lane: 'talk', think: '想一想。' }, { type: 'say', text }]), ...more, { type: 'stop' }]
      writeFileSync(path(day), rows.map(e => row(day, e)).join(''))
    },
  }
}

test('翻旧事：没变过的场记只读一次，再翻多少遍都不用重读', async t => {
  const s = shelf(t)
  const days = Array.from({ length: 12 }, (_, i) => '2026-01-' + String(i + 1).padStart(2, '0'))
  for (const day of days) s.put(day, [day + ' 这天下了雨。', '我把伞忘在图书馆了。'])
  const read = []
  const count = (from, name) => t.mock.method(from, name, (original => (path, ...rest) => { read.push(String(path)); return original(path, ...rest) })(from[name]))
  count(fs, 'createReadStream')
  count(promises, 'readFile')
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  const archive = createArchive(s.dir)
  const first = await archive.recall('伞忘在哪儿了')
  assert.match(first, /伞忘在图书馆/)
  assert.ok(read.length >= days.length)
  read.length = 0
  assert.equal(await archive.recall('伞忘在哪儿了'), first)
  assert.match(await archive.recall('01-07 那天怎么了'), /2026-01-07 这天下了雨/)
  assert.deepEqual(read, [])
  // 只有一场变了，就只读那一场
  appendFileSync(s.path(days[4]), s.row(days[4], { type: 'say', text: '后来在失物招领处找到了。' }))
  assert.match(await archive.recall('在失物招领处找到什么'), /失物招领处/)
  assert.ok(read.length && read.every(path => path.includes(days[4])), read.join())
})

test('翻旧事：翻到一半下播了，索引也不留着', async t => {
  const s = shelf(t)
  for (const day of ['2026-01-01', '2026-01-02']) s.put(day, [day + ' 这天下了雨。'])
  const read = []
  t.mock.method(fs, 'createReadStream', (original => (path, ...rest) => { read.push(String(path)); return original(path, ...rest) })(fs.createReadStream))
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  const archive = createArchive(s.dir)
  await archive.recall('下了雨') // 统计先写好，后面读的都是给索引的
  archive.begin('今天')
  archive.add({ type: 'start' })
  appendFileSync(s.path('2026-01-01'), s.row('2026-01-01', { type: 'say', text: '后来出了太阳。' }))
  const half = archive.recall('下了雨')
  await archive.end()
  assert.match(await half, /下了雨/)
  read.length = 0
  await archive.recall('下了雨')
  assert.equal(read.filter(path => /2026-01-0[12]/.test(path)).length, 2) // 索引真丢了，所以又读了一遍
})

test('翻旧事：场记补记了、换掉了、删掉了、多出来一场，下一次翻就是新的', async t => {
  const s = shelf(t)
  s.put('2026-01-01', ['那只猫叫年糕。', '今天就播到这里。'])
  s.put('2026-01-02', ['早饭吃了豆浆油条。'])
  const archive = createArchive(s.dir)
  assert.match(await archive.recall('那只猫叫什么'), /年糕/)
  // 换成一样大的，修改时间也拨回去：从备份里拷回来就是这样
  const { atime, mtime, size, ctimeMs } = statSync(s.path('2026-01-01'))
  // 系统记时刻有粗细，太快了两次是同一个数：写到它变了为止
  do {
    s.put('2026-01-01', ['那只猫叫汤圆。', '今天就播到这里。'])
    utimesSync(s.path('2026-01-01'), atime, mtime)
  } while (statSync(s.path('2026-01-01')).ctimeMs === ctimeMs)
  assert.equal(statSync(s.path('2026-01-01')).size, size)
  assert.match(await archive.recall('那只猫叫什么'), /汤圆/)
  assert.match((await archive.feed('2026-01-01')).entries.map(e => e.text).join(), /汤圆/)
  // 整个文件换掉
  s.put('2026-01-03', ['那只猫叫芝麻，是我记错了。'])
  renameSync(s.path('2026-01-03'), s.path('2026-01-01'))
  assert.match(await archive.recall('那只猫叫什么'), /芝麻/)
  assert.ok(!/汤圆|年糕/.test(await archive.recall('那只猫叫什么')))
  rmSync(s.path('2026-01-01'))
  assert.equal(await archive.recall('那只猫叫什么'), '')
  s.put('2026-01-04', ['新来的猫叫煤球。'])
  assert.match(await archive.recall('那只猫叫什么'), /煤球/)
})

test('翻旧事：最后一行写到一半、有一行坏了、主人代说的、彩排的，都不算，别的照翻', async t => {
  const s = shelf(t)
  s.put('2026-01-01', ['我怕打雷。'], { more: [{ type: 'say', by: 'owner', text: '打雷了快收衣服。' }] })
  appendFileSync(s.path('2026-01-01'), '{"type":"say","text":坏的打雷}\n' + s.row('2026-01-01', { type: 'say', text: '一打雷就躲被子里。' }) + '{"at":"2026-01-01T12:00:00.000Z","type":"say","text":"打雷写到一半')
  s.put('2026-01-02', ['彩排也说打雷。'], { rehearsal: true })
  // 收尾没有换行的，最后一句也算
  writeFileSync(s.path('2026-01-03'), (s.row('2026-01-03', { type: 'start' }) + s.row('2026-01-03', { type: 'say', text: '昨晚又打雷了。' })).trimEnd())
  assert.equal(await createArchive(s.dir).recall('打雷'), '- 2026-01-03：昨晚又打雷了。\n- 2026-01-01：我怕打雷。一打雷就躲被子里。')
})

test('翻旧事：场记再长，也不会卡住正在播的', async t => {
  const s = shelf(t)
  s.put('2026-01-01', Array.from({ length: 12_000 }, (_, i) => `第 ${i} 句：今天的天气真不错，我还想再聊一会儿。`))
  const share = async () => {
    const archive = createArchive(s.dir)
    const began = performance.now()
    let [last, worst] = [began, 0]
    const beat = () => { const at = performance.now(); worst = Math.max(worst, at - last); last = at }
    const timer = setInterval(beat, 1)
    try { assert.match(await archive.recall('天气怎么样'), /天气真不错/) } finally { clearInterval(timer) }
    beat()
    return worst / (performance.now() - began)
  }
  // 最长的一次停顿占全程几成。机器忙只会把它变大，所以跑几遍取最小的
  const shares = []
  for (let i = 0; i < 4; i++) shares.push(await share())
  assert.ok(Math.min(...shares) < 0.3, shares.join())
})
