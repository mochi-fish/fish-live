import { setTimeout as delay } from 'node:timers/promises'
import { launch, now, openStage, startTts, within } from '../fakes.mjs'
import { mockClaudeBridge } from '../../test/mock-claudebridge.mjs'
import { mockMaicraft } from '../../test/mock-maicraft.mjs'

// 真的把插件跑起来，从弹幕进来量到舞台页拿到第一块声音。节奏用缺省的，所以一轮要十几秒；好几场一起播，凑够次数。
// 攒弹幕的 3 秒、两次回复之间的 1.7 秒是主人定的，模型和语音服务的时间是别人的，都减掉。

export const cases = {
  'reply.total': { title: '弹幕来了到她出声，插件多花的（减掉攒弹幕、模型、语音服务）', unit: 'ms', noise: 60 },
  'reply.handoff': { title: '其中：攒够 3 秒以后，多久才把请求发给模型', unit: 'ms', noise: 60 },
  'reply.speak': { title: '其中：第一句写完，到舞台页拿到声音', unit: 'ms', noise: 40 },
  'reply.open': { title: '点「开播」到她出声，插件多花的', unit: 'ms', noise: 100 },
  'reply.sentence_gap': { title: '同一次回复里，上一句念完到下一句出声', unit: 'ms', noise: 10 },
  'reply.turn_gap': { title: '一次回复念完，隔够 1.7 秒以后，下一次又让人多等的', unit: 'ms', noise: 60 },
  'reply.over_chatter': { title: '她正讲着游戏闲话时来了弹幕，到她出声回（含攒弹幕，减掉模型、语音服务）', unit: 'ms', noise: 600 },
  'game.order': { title: '她写了 [游戏：…]，到动手那一面接到活', unit: 'ms', noise: 100 },
  'game.alert': { title: '游戏里出了要紧事，到递给台上的她', unit: 'ms', noise: 300 },
}

// 假模型想 0.3 秒，然后一秒写 100 个字；假的语音服务 0.2 秒给出整句。playMs 是一句念多久，goalMs 是游戏里一件活干多久
const REAL = { model: { think: 300, every: 20, size: 2 }, ttsMs: 200, playMs: 1600, goalMs: 3000, pace: {} }
const SIZES = {
  smoke: { shows: 1, rounds: 1, model: { think: 20, every: 2, size: 2 }, ttsMs: 10, playMs: 700, goalMs: 600, pace: { quietMs: 200, replyGapMs: 200, gameGapMs: 200 } },
  default: { shows: 8, rounds: 2, ...REAL },
  full: { shows: 8, rounds: 10, ...REAL },
}
const TICK = 300 // 插件每 0.3 秒看一次钟，弹幕赶在哪一刻来，差的就是这零点几秒
/** 第 k 次错开多少，匀着铺满 span，次数不多也量得稳 */
const spread = (k, span) => k * 0.618034 % 1 * span
const GAME_TALK = '木头砍好了，再去弄点石头。'

/** 台上的她：开场说两句；来一条弹幕，回标着这条编号的几句。asked、written 按第一句记：请求什么时候到模型手上、模型什么时候写完这句 */
function talker(size, { attached, order } = {}) {
  const s = { asked: new Map(), written: new Map(), alerts: new Map(), took: first => s.written.get(first) - s.asked.get(first) }
  const reply = (text, first) => {
    s.asked.set(first, now())
    return {
      ...size.model, ...attached ? { calls: [{ name: 'live_say', args: { text } }] } : { say: text },
      onText(sofar, t) {
        for (const what of [first, order?.(first)]) if (what && !s.written.has(what) && sofar.includes(what)) s.written.set(what, t)
      },
    }
  }
  let talk = 0
  s.model = ({ text }) => {
    for (const [what, seen] of s.alerts) if (text.includes(what)) seen.resolve(now())
    const id = /"问([AB])(\d+)"/.exec(text)
    if (id) {
      const lines = linesOf(id[1] + id[2])
      return reply(lines.join('') + (order?.(lines[0]) ?? ''), lines[0])
    }
    if (text.includes('开播了')) return reply(OPEN.join(''), OPEN[0])
    talk++ // 游戏闲话
    const lines = [1, 2, 3].map(i => `第${talk}段闲话的第${i}句，讲讲刚才干的活。`)
    for (const [what, seen] of s.alerts) if (text.includes(what)) seen.last = lines.at(-1)
    return reply(lines.join(''), lines[0])
  }
  return s
}
const OPEN = ['大家晚上好呀，欢迎来到直播间。', '今天也请多多关照，我们开始吧。']
const linesOf = id => id[0] === 'A' ? [1, 2, 3].map(i => `回${id}号弹幕的第${i}句话，不长也不短。`) : [`接着回${id}号弹幕，只说这一句。`]
const dm = (id, i) => ({ cmd: 'LIVE_OPEN_PLATFORM_DM', data: { msg_id: id, uname: '观众' + i, msg: '问' + id } })

const configOf = ({ pace }, tts, more) => ({ tts: { engine: 'openai', url: tts.url }, pace, ...more })
const start = (show, attached) => show.control('start', attached ? { handoff: '' } : { handoff: '聊聊天', confirm: true })

/** 一场只聊天的。每轮两条弹幕：A 在她闲着时来，B 在她回 A 的时候来 */
async function chatShow(size, nth, attached, out) {
  const tts = await startTts({ firstMs: size.ttsMs })
  const her = talker(size, { attached })
  const show = await launch({ config: configOf(size, tts, attached && { apart: false }), model: her.model, main: attached ? 'main' : undefined })
  const stage = await openStage(show.stage, size)
  const { quietMs = 3000, replyGapMs = 1676.7676767 } = size.pace
  const synth = text => tts.log.get(text).firstAt - tts.log.get(text).at
  try {
    const clicked = now()
    await start(show, attached)
    out.open.push((await stage.heard(OPEN[0])).firstAt - clicked - her.took(OPEN[0]) - synth(OPEN[0]))
    await stage.over(OPEN[1])
    let looked = her.asked.get(OPEN[0]) // 上一次递给她，正是插件看钟的时候
    for (let n = 1; n <= size.rounds; n++) {
      // 照它看钟的点错开，不然十几次碰巧挤在一头，前后两遍就差出几十毫秒
      const ready = now() + replyGapMs
      const early = (ready + quietMs - looked - spread(nth * size.rounds + n, TICK)) % TICK
      await delay(replyGapMs + TICK - early)
      const [a, b] = ['A' + n, 'B' + n]
      const [first, second, third] = linesOf(a)
      const [next] = linesOf(b)
      const sent = now()
      await show.relay(dm(a, n))
      const heard = await stage.heard(first)
      await show.relay(dm(b, n))
      const handoff = her.asked.get(first) - sent - quietMs
      const speak = heard.firstAt - her.written.get(first) - synth(first)
      out.handoff.push(handoff)
      out.speak.push(speak)
      out.total.push(handoff + speak)
      const ended = await stage.over(first)
      out.sentenceGap.push((await stage.heard(second)).firstAt - ended.endedAt)
      const last = await stage.over(third)
      const reply = await stage.heard(next)
      out.turnGap.push(reply.firstAt - last.endedAt - replyGapMs)
      looked = her.asked.get(next)
      await stage.over(next)
    }
  } finally {
    stage.close()
    await show.close()
    tts.close()
  }
}

/** 一场边播边玩的：动手那面一直在干活、一直有话讲。每轮来一条弹幕，她回的时候派一件活；再死一次 */
async function gameShow(size, nth, out) {
  const [tts, mod] = [await startTts({ firstMs: size.ttsMs }), await mockMaicraft({ goalMs: size.goalMs })]
  const order = first => `[游戏：照${first.slice(1, 4)}说的做]`
  const her = talker(size, { order })
  const orders = new Map() // 派的活 → 动手那面什么时候接到
  const model = turn => {
    if (!turn.agent.root.getAll().some(t => t.name === 'execute')) return her.model(turn)
    if (turn.step) return { ...size.model, say: GAME_TALK }
    for (const [what, seen] of orders) if (turn.text.includes(what)) seen.resolve(now())
    return { ...size.model, calls: [{ name: 'execute', args: { goal: { ability: 'maicraft:obtain', purpose: '干活' } } }] }
  }
  const show = await launch({ config: configOf(size, tts, { minecraft: { url: mod.url, startMs: 0 } }), model })
  const stage = await openStage(show.stage, size)
  try {
    await start(show)
    await show.control('play', { on: true, game: 'minecraft' })
    await delay(size.goalMs * 2)
    for (let n = 1; n <= size.rounds; n++) {
      await delay(spread(nth * size.rounds + n, size.goalMs))
      const [first] = linesOf('A' + n)
      const what = order(first)
      orders.set(what.slice(4, -1), Promise.withResolvers())
      const sent = now()
      await show.relay(dm('A' + n, n))
      const heard = await stage.heard(first)
      const synth = tts.log.get(first)
      out.chatter.push(heard.firstAt - sent - her.took(first) - (synth.firstAt - synth.at))
      out.order.push(await within(orders.get(what.slice(4, -1)).promise, '派活') - her.written.get(what))

      await delay(spread(nth * size.rounds + n, size.goalMs))
      const news = `你第${n}次倒下了`
      const alert = Promise.withResolvers()
      her.alerts.set(news, alert)
      const at = now()
      mod.emit({ kind: 'character_died', goal_id: 0, message: news })
      out.death.push(await within(alert.promise, '要紧事') - at)
      // 讲完这件要紧事，再闲聊一阵，才来下一轮：弹幕不打断要紧事，混进去量的就不是闲话了
      await stage.over(alert.last)
      await delay(size.goalMs * 2)
    }
  } finally {
    stage.close()
    await show.close()
    tts.close()
    mod.close()
  }
}

/** RimWorld 没有推送，插件隔一会儿去问一次。时间走着的时候来一次袭击 */
async function colonyShow(size, nth, out) {
  const [tts, mod] = [await startTts({ firstMs: size.ttsMs }), await mockClaudeBridge()]
  const her = talker(size)
  let passing = Promise.withResolvers()
  const model = turn => {
    if (!turn.agent.root.getAll().some(t => t.name === 'pass_time')) return her.model(turn)
    if (!turn.step) return { ...size.model, calls: [{ name: 'pass_time', args: { hours: 6 } }] }
    passing.resolve()
    return { ...size.model, say: '无' }
  }
  const show = await launch({ config: configOf(size, tts, { rimworld: { url: mod.url, startMs: 0 } }), model })
  const stage = await openStage(show.stage, size)
  try {
    await start(show)
    await show.control('play', { on: true, game: 'rimworld' })
    for (let n = 1; n <= size.rounds; n++) {
      await within(passing.promise, '时间走起来')
      passing = Promise.withResolvers()
      await delay(500 + spread(nth * size.rounds + n, 1500)) // 时间走着的时候 1.5 秒问一次
      const news = `第${n}拨海盗来了`
      her.alerts.set(news, Promise.withResolvers())
      const at = now()
      mod.event(news, { important: true, kind: 'ThreatBig' })
      mod.halt('stopped: important event')
      out.raid.push(await within(her.alerts.get(news).promise, '要紧事') - at)
    }
  } finally {
    stage.close()
    await show.close()
    tts.close()
    mod.close()
  }
}

export async function run(mode) {
  const size = SIZES[mode]
  const kinds = ['open', 'total', 'handoff', 'speak', 'sentenceGap', 'turnGap']
  const [apart, attached] = [0, 1].map(() => Object.fromEntries(kinds.map(k => [k, []])))
  const game = { chatter: [], order: [], death: [], raid: [] }
  const shows = []
  for (let i = 0; i < size.shows; i++) {
    shows.push(chatShow(size, i, false, apart), chatShow(size, i, true, attached), gameShow(size, i, game), colonyShow(size, i, game))
    if (mode !== 'smoke') await delay(170) // 别让几场的钟对齐
  }
  await Promise.all(shows)
  const params = { quietMs: size.pace.quietMs ?? 3000 }
  return [
    ...[['apart', apart], ['attached', attached]].flatMap(([session, out]) => [
      { id: 'reply.total', samples: out.total, params: { session, ...params } },
      { id: 'reply.handoff', samples: out.handoff, params: { session, ...params } },
      { id: 'reply.speak', samples: out.speak, params: { session } },
      { id: 'reply.open', samples: out.open, params: { session } },
    ]),
    { id: 'reply.sentence_gap', samples: [...apart.sentenceGap, ...attached.sentenceGap] },
    { id: 'reply.turn_gap', samples: [...apart.turnGap, ...attached.turnGap] },
    { id: 'reply.over_chatter', samples: game.chatter, params },
    { id: 'game.order', samples: game.order, params: { game: 'minecraft' } },
    { id: 'game.alert', samples: game.death, params: { game: 'minecraft' } },
    { id: 'game.alert', samples: game.raid, params: { game: 'rimworld' } },
  ]
}
