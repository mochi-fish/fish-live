import { mock } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { createShow } from '../show.mjs'
import { CHAR_MS, createHost, now, temp } from './fakes.mjs'

// 把几个小时的直播压到几秒里走一遍：钟由这里拨，每次 0.1 秒；模型、语音服务、舞台页都在内存里，按钟上的时间答话。
// 别的全是真的：createShow 里的导演、切句、语音队列、场记、隔离检查都照常跑。所以每次结果一样，也不受机器快慢影响。

const STEP = 100
const EPOCH = Date.UTC(2026, 0, 1, 12)
const THINK_MS = 3000

/**
 * events 是 data.mjs 排好的弹幕，按时间递进去。她每次想 3 秒、说 3 句。
 * 返回 { show, host, waits: Map(弹幕编号 → 等了多少毫秒才递给她), counted: 告诉她「另有几条没列」加起来, gifts: 其中有几个是只说了总数的礼物, close }
 */
export async function simulate(events, { minutes, before = () => {} }) {
  const { fetch } = globalThis
  const { timeout } = AbortSignal
  const restore = () => { globalThis.fetch = fetch; AbortSignal.timeout = timeout; mock.timers.reset() }
  const { emitWarning } = process
  process.emitWarning = () => {} // 拨钟的功能在 node 里还算试验性的，不用每次提醒
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: EPOCH })
  process.emitWarning = emitWarning
  let clock = 0
  let due = []
  const later = (ms, fn) => due.push({ at: clock + ms, fn })
  const wait = (ms, signal) => new Promise((ok, no) => { later(ms, ok); signal?.addEventListener('abort', () => no(signal.reason)) })
  // 每句话的一分钟超时照真的钟走。几个小时压到几秒，几千个都还没到点，占的内存会算到插件头上
  AbortSignal.timeout = () => new AbortController().signal
  const silence = Buffer.alloc(4800 * 60)
  globalThis.fetch = async (_url, { body } = {}) => body
    ? new Response(silence.subarray(0, [...JSON.parse(body).input].length * CHAR_MS * 24 / 5), { headers: { 'content-type': 'audio/pcm' } })
    : new Response('', { status: 405 })

  const sent = new Map(events.map(e => [e.id, e.at]))
  const out = { waits: new Map(), counted: 0, gifts: 0 }
  let replies = 0
  const host = out.host = createHost({
    wait,
    model({ text }) {
      if (text.includes('开播了')) return { think: THINK_MS, say: '大家晚上好呀，欢迎来到直播间。' }
      for (const [, id] of text.matchAll(/(m\d+)(?=["月 ])/g)) if (sent.has(id) && !out.waits.has(id)) out.waits.set(id, clock - sent.get(id))
      for (const [, n] of text.matchAll(/另有 (\d+) 条没列/g)) out.counted += Number(n)
      for (const [, n] of text.matchAll(/没列的还有 (\d+) 个/g)) { out.counted += Number(n); out.gifts += Number(n) }
      replies++
      return { think: THINK_MS, mull: '想一想该回哪一条。'.repeat(30), say: [1, 2, 3].map(i => `这是第${replies}次回大家的第${i}句话呀。`).join('') }
    },
  })
  // 采样率写低一点，免得光搬假声音就把时间花光；不录音，免得写几百兆
  const show = out.show = createShow(host.ctx, { tts: { engine: 'openai', url: 'http://127.0.0.1:1/', sampleRate: 2400 }, keepSounds: 0 }, temp())
  show.join((type, line) => { if (type === 'line') later([...line.text].length * CHAR_MS + 150, () => show.ended(line.id)) }, false)
  // 内存里的假服务几个来回就答完，多让几次，保证拨钟之前都落定。
  // 插件拦着请求去读盘之类的，走的是真的时间，钟停下来等它，不然看着像她什么都没收到
  let held = 0
  const settle = async n => {
    for (let i = 0; i < n; i++) await turn()
    const began = now()
    while (host.inHooks) await turn()
    held += now() - began
    if (held > 30_000) throw new Error('插件每次发请求前都要等，几个小时的直播走不完')
  }

  try {
    await show.start({ handoff: '聊聊天', confirm: true })
    await settle(5)
    before()
    let next = 0
    while (clock < minutes * 60_000) {
      clock += STEP
      mock.timers.tick(STEP)
      const ready = due.filter(d => d.at <= clock)
      if (ready.length) due = due.filter(d => d.at > clock)
      for (const { fn } of ready) fn()
      for (; next < events.length && events[next].at <= clock; next++) {
        const { what, message, user, text } = events[next]
        if (what === 'mc') show.take({ kind: 'mc', user, text }); else show.relayed(message)
      }
      await settle(clock % 300 === 0 || ready.length ? 5 : 1)
    }
  } catch (err) {
    restore() // 钟不拨回去，后面几组会跟着坏
    throw err
  }
  out.close = async () => {
    try {
      const closing = show.close()
      await settle(5)
      await closing
    } finally { restore() }
  }
  return out
}
