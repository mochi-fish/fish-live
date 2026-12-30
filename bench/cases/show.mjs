import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { drowned, evening, flood } from '../data.mjs'
import { simulate } from '../sim.mjs'

// 一整场直播，见 sim.mjs。先看弹幕多、有人捣乱的时候她看得到什么，再连着播一晚上，看越播越慢、越播越占地方没有。

export const cases = {
  'danmaku.wait': { title: '弹幕从进来到递给她，等了多久（她每次想 3 秒、说 3 句）', unit: 's', noise: 0.5 },
  'danmaku.paid': { title: '刷屏时，醒目留言和上舰她看到了几成', floor: 100 },
  'danmaku.gift': { title: '刷屏时，花钱的礼物她看到了几成，算进总数的也算', floor: 100 },
  'danmaku.asked': { title: '刷屏时，点名问她的弹幕她看到了几成', floor: 5 },
  'danmaku.over_spam': { title: '几个人刷同一句话时，别人的弹幕她看到了几成', floor: 35 },
  'danmaku.over_game': { title: '游戏公屏刷屏时，直播间的弹幕她看到了几成', floor: 100 },
  'danmaku.counted': { title: '没递给她的，都算进「另有几条没列」里告诉她了', floor: 100 },
  'long.check': { title: '播了很久以后，每次请求发出去前核对隔离（最后五十次）', unit: 'ms', noise: 2 },
  'long.heap': { title: '播这么久，插件多占的内存', unit: 'MB', noise: 3 },
  'long.state_size': { title: '播了很久以后，控制台每秒取一次的状态有多大', unit: 'KB', noise: 5 },
}

setFlagsFromString('--expose-gc')
const gc = runInNewContext('gc')
const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed / 1024 / 1024 }

const SIZES = {
  smoke: { minutes: 3, floodSeconds: 2, drownSeconds: 20 },
  default: { minutes: 240, floodSeconds: 10, drownSeconds: 300 },
  full: { minutes: 720, floodSeconds: 10, drownSeconds: 300 },
}

export async function run(mode) {
  const size = SIZES[mode]
  const results = []
  /** 播一段，弹幕停了再多播一会儿，让攒着的都递出去。kinds：每项看哪几种弹幕 */
  async function part(events, seconds, kinds, params) {
    const { waits, counted, gifts, close } = await simulate(events, { minutes: seconds / 60 + 1.5 })
    await close()
    for (const [id, what] of Object.entries(kinds)) {
      const mine = events.filter(e => what.includes(e.what))
      const told = id === 'danmaku.gift' ? gifts : 0 // 礼物太多时，没单列的告诉她一共几个
      results.push({ id, value: (mine.filter(e => waits.has(e.id)).length + told) / mine.length * 100, n: mine.length, params })
    }
    return { counted, missing: events.length - waits.size }
  }
  const { floodSeconds, drownSeconds, minutes } = size
  const { counted, missing } = await part(flood(1, floodSeconds, 100), floodSeconds, { 'danmaku.paid': ['sc', 'guard'], 'danmaku.gift': ['gift'], 'danmaku.asked': ['ask'] }, { perSecond: 100, seconds: floodSeconds })
  await part(drowned(2, drownSeconds, 'chat', 5), drownSeconds, { 'danmaku.over_spam': ['ask'] }, { perSecond: 5, seconds: drownSeconds })
  await part(drowned(3, drownSeconds, 'mc', 5), drownSeconds, { 'danmaku.over_game': ['ask'] }, { perSecond: 5, seconds: drownSeconds })
  results.push({ id: 'danmaku.counted', value: 100 - Math.abs(missing - counted) / Math.max(missing, 1) * 100, n: missing, params: { perSecond: 100, seconds: floodSeconds } })

  const params = { minutes }
  const events = evening(4, minutes)
  let empty
  const { show, host, waits, close } = await simulate(events, { minutes, before() { empty = heap() } })
  const bytes = Buffer.byteLength(JSON.stringify(show.state()))
  const waited = [...waits.values()].map(ms => ms / 1000)
  // 会话是 DSH 存的，对账的是评测自己的，都不算在插件头上。编的弹幕开播前就在，量完才放手，两头抵掉
  for (const agent of host.agents.values()) agent.history = []
  waits.clear()
  const grown = heap() - empty
  await close()
  results.push(
    { id: 'danmaku.wait', samples: waited, params },
    { id: 'long.check', samples: host.checks.slice(-50), params },
    { id: 'long.heap', value: grown, n: events.length, params },
    { id: 'long.state_size', value: bytes / 1024, params },
  )
  return results
}
