import { setTimeout as delay } from 'node:timers/promises'
import { createVoice } from '../../voice.mjs'
import { stageHandler } from '../../web.mjs'
import { rng } from '../data.mjs'
import { listen, now, openStage, startTts } from '../fakes.mjs'

// 语音队列单独跑：语音服务好好的、慢一点、时好时坏、断一阵。重试、攒声音都是真等，所以各跑各的，一起跑。

export const cases = {
  'voice.intact': { title: '语音服务四次坏一次：每句都按次序念一遍，念不成的都报了', floor: 100 },
  'voice.recover': { title: '语音服务断了一阵，好了以后又过多久才出声', unit: 'ms', noise: 300 },
  'voice.lead': { title: '第一块声音来了以后，攒多久才开始放', unit: 'ms', noise: 60 },
  'voice.stall': { title: '一句话念到一半断断续续，一共停了多久', unit: 'ms', noise: 60 },
}

const SIZES = {
  smoke: { queues: 1, replies: 4, outages: [300], lengths: [4], each: 1 },
  default: { queues: 6, replies: 12, outages: [500, 1500, 2500, 4000, 6000, 8000, 10_000, 12_000], lengths: [12, 24, 40, 60], each: 3 },
  full: { queues: 12, replies: 60, outages: Array.from({ length: 22 }, (_, i) => 500 + i * 1000), lengths: [12, 24, 40, 60], each: 8 },
}

/** 语音队列接上真的舞台接口和假的舞台页 */
async function setup({ tts, options, ...stageOptions }) {
  const server = await startTts(tts)
  const lost = []
  const spoken = []
  let send
  const voice = createVoice({ tts: { engine: 'openai', url: server.url }, emit: (type, line) => { if (type === 'line') spoken.push({ text: line.text, at: now() }); send(type, line) }, lost: text => lost.push(text), ...options })
  const show = { key: 'k', join(f) { send = f; f('hello', {}); return () => {} }, line: id => voice.find(id), ended: id => voice.ended(id) }
  const web = await listen(stageHandler(show))
  const stage = await openStage(web.url + '/fish-live/stage/k/', stageOptions)
  const timer = setInterval(() => voice.tick(), 300) // 和 show.mjs 一样
  return { voice, stage, lost, spoken, log: server.log, close() { clearInterval(timer); voice.clear(); stage.close(); web.close(); server.close() } }
}

/** 一条队列念好多次回复，有急有缓。坏法轮着来，对每一句看：念了几遍、次序对不对、没念成有没有报 */
async function shaky(replies, seed) {
  const random = rng(seed)
  const KINDS = ['400', '503', 'cut', 'drop', 'empty', 'page']
  const plan = new Map() // 文字 → 头一次怎么坏
  let bad = 0
  const q = await setup({ tts: { fault: (text, tries) => tries ? undefined : plan.get(text) }, options: { gapMs: 50 }, playMs: 20 })
  const said = [] // [文字, 第几次回复]
  try {
    for (let r = 0; r < replies; r++) {
      const priority = Math.floor(random() * 3)
      for (let i = 0; i < 3; i++) {
        const text = `第${r}次回复的第${i}句，说点什么好呢。`
        if (random() < 0.25) plan.set(text, KINDS[bad++ % KINDS.length])
        said.push([text, r])
        q.voice.add(text, priority, [], r)
      }
      while (q.voice.backlog > 4) await delay(20)
    }
    while (q.voice.backlog) await delay(20)
  } finally { q.close() }
  const order = q.spoken.map(s => s.text)
  return said.filter(([text, r], i) => {
    const [read, gone] = [order.filter(t => t === text).length, q.lost.filter(t => t === text).length]
    // 给了一半才断的，可能已经念出去半句，那也得报
    const once = read === 1 && gone === 0 || gone === 1 && (read === 0 || plan.get(text) === 'cut')
    const at = order.indexOf(text)
    const mine = said.filter(([, other], j) => other === r && j < i).map(([t]) => order.indexOf(t))
    return once && (at < 0 || mine.every(before => before < at))
  }).length / said.length
}

/** 语音服务从现在起断 ms 毫秒 */
async function outage(ms) {
  const back = now() + ms
  const q = await setup({ tts: { fault: () => now() < back ? '503' : undefined }, playMs: 0 })
  try {
    q.voice.add('断线的时候想说的这一句话。')
    return (await q.stage.heard('断线的时候想说的这一句话。')).firstAt - back
  } finally { q.close() }
}

/** 合成一秒声音要 slow 秒，照真的长短放一遍 */
async function slowly(length, slow) {
  const q = await setup({ tts: { slow } })
  const text = '慢'.repeat(length - 1) + '。'
  try {
    q.voice.add(text)
    const line = await q.stage.over(text)
    return { lead: q.spoken[0].at - q.log.get(text).firstAt, stall: line.stall }
  } finally { q.close() }
}

export async function run(mode) {
  const { queues, replies, outages, lengths, each } = SIZES[mode]
  const speeds = [1.1, 1.3]
  const [intact, recover, ...slow] = await Promise.all([
    Promise.all(Array.from({ length: queues }, (_, i) => shaky(replies, 500 + i))),
    Promise.all(outages.map(outage)),
    ...speeds.map(speed => Promise.all(lengths.flatMap(n => Array.from({ length: each }, () => slowly(n, speed))))),
  ])
  return [
    { id: 'voice.intact', value: intact.reduce((a, b) => a + b, 0) / queues * 100, n: queues * replies * 3 },
    { id: 'voice.recover', samples: recover, params: { longest: outages.at(-1) } },
    ...speeds.flatMap((speed, i) => [
      { id: 'voice.lead', samples: slow[i].map(x => x.lead), params: { slow: speed } },
      { id: 'voice.stall', samples: slow[i].map(x => x.stall), params: { slow: speed } },
    ]),
  ]
}
