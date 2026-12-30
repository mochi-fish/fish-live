import { setTimeout as delay } from 'node:timers/promises'
import { createArchive } from '../../archive.mjs'
import { checkRecap } from '../../home.mjs'
import { chatter, FACTS, PROMISES, rng, VOWED } from '../data.mjs'
import { now, temp } from '../fakes.mjs'

// 播过很多场以后：她想不起旧事时去翻以前的场记，主人在控制台里翻以前的场次。

export const cases = {
  'archive.recall': { title: '想不起来的事，翻一遍以前所有的场记（文件在系统缓存里）', unit: 'ms', noise: 150 },
  'archive.recall_stall': { title: '翻的时候，正在播的这边最长卡住多久', unit: 'ms', noise: 80 },
  'archive.recall_hit': { title: '以前说过的事，换个问法也翻得到的', floor: 83 },
  'archive.shows': { title: '重启以后头一次打开场次列表', unit: 'ms', noise: 10 },
  'archive.show': { title: '打开以前的一场（统计和最后一页）', unit: 'ms', noise: 10 },
  'archive.recap': { title: '下播后的场记：真答应过的留下，编的去掉，判对的', floor: 89 },
}

const SIZES = { smoke: { shows: 3, replies: 30 }, default: { shows: 30, replies: 300 }, full: { shows: 100, replies: 1000 } }

/** 写好多场旧场记，用的就是直播时记场记的那几个方法。FACTS 里的话匀着埋进去 */
async function past({ shows, replies }) {
  const random = rng(7)
  const dir = temp()
  const archive = createArchive(dir)
  const total = shows * replies
  const spots = new Map(FACTS.map(([said], i) => [Math.floor((i + random()) * total / FACTS.length), said]))
  for (let s = 0; s < shows; s++) {
    let clock = Date.UTC(2026, 0, 1 + s, 12)
    const add = (type, more) => archive.add({ at: new Date(clock += 700).toISOString(), type, ...more })
    await delay(2) // 场次的编号是开播那一毫秒
    archive.begin('第' + s + '场')
    add('start', { rehearsal: false, handoff: '聊聊天' })
    for (let turn = 1; turn <= replies; turn++) {
      for (let i = 0; i < 3; i++) add('event', { kind: 'chat', user: '观众' + Math.ceil(random() * 200), text: '说点什么' + turn })
      add('ask', { lane: 'talk', turn, text: '【直播间】\n- 弹幕 "观众1"："说点什么"', guest: true })
      add('step', { lane: 'talk', model: 'x', ms: 3000, text: '说了几句', think: '想一想该怎么回。'.repeat(20), in: 20_000, cached: 19_000, out: 200 })
      const lines = [chatter(random), spots.get(s * replies + turn - 1) ?? chatter(random), chatter(random)]
      for (const text of lines) add('say', { n: String(turn), text, turn, firstMs: 300 })
    }
    add('stop')
    await archive.end()
  }
  return dir
}

/** 做这件事的时候，别的事最长等了多久 */
async function stalled(work) {
  let [last, worst] = [now(), 0]
  const beat = () => { const t = now(); worst = Math.max(worst, t - last); last = t }
  const timer = setInterval(beat, 1)
  try { await work() } finally { clearInterval(timer) }
  beat()
  return worst
}

export async function run(mode) {
  const params = SIZES[mode]
  const dir = await past(params)
  const [recall, stall, first, firstStall, shows, show] = [[], [], [], [], [], []]
  const misses = []
  const old = createArchive(dir)
  await old.recall('热身') // 文件先进系统的缓存，编译也先做完
  for (const [i, [fact, question]] of FACTS.entries()) {
    let found
    const began = now()
    const worst = await stalled(async () => { found = await old.recall(question) })
    if (i < 10) { recall.push(now() - began); stall.push(worst) }
    if (!found.includes(fact)) misses.push(question)
  }
  for (let i = 0; i < 10; i++) {
    const fresh = createArchive(dir) // 新的一个，什么都没读过
    let began = now()
    firstStall.push(await stalled(() => fresh.recall(FACTS[i][1])))
    first.push(now() - began)
  }
  for (let i = 0; i < 10; i++) {
    const fresh = createArchive(dir)
    let began = now()
    const list = await fresh.list()
    shows.push(now() - began)
    const { id } = list[1 + i % (list.length - 1)]
    began = now()
    await Promise.all([fresh.feed(id), fresh.review(id)])
    show.push(now() - began)
  }
  const wrong = PROMISES.filter(([line, keep]) => checkRecap('答应过的：\n' + line, VOWED).text.includes(line) !== keep).map(([line]) => line)
  return [
    { id: 'archive.recall', samples: recall, params },
    { id: 'archive.recall_stall', samples: stall, params },
    { id: 'archive.recall', samples: first, params: { ...params, first: true } },
    { id: 'archive.recall_stall', samples: firstStall, params: { ...params, first: true } },
    { id: 'archive.recall_hit', value: (1 - misses.length / FACTS.length) * 100, n: FACTS.length, params, misses },
    { id: 'archive.shows', samples: shows, params },
    { id: 'archive.show', samples: show, params },
    { id: 'archive.recap', value: (1 - wrong.length / PROMISES.length) * 100, n: PROMISES.length, misses: wrong },
  ]
}
