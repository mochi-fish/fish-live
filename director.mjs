import { clean } from './text.mjs'

// 导演：什么时候把弹幕递给她，什么时候让她自己找话说。
// 节奏的数参考 Amaidesu（MIT）的默认值。这里不碰网络、不碰 DSH，时间由外面给，好测。

export const PACE = {
  quietMs: 3000, // 防抖：安静了这么久，才把攒着的一起递给她
  maxWaitMs: 15_000, // 一直不停，也最多攒这么久
  batchSize: 20,
  maxNotes: 12, // 游戏情况最多攒这么多条
  coldMs: 45_000, // 冷场多久算冷
  selfGapMs: 120_000, // 两次主动开口至少隔这么久
  selfPerHour: 6,
  replyGapMs: 1676.7676767, // 上一次回复念完，到下一次开口至少隔这么久（主人定的）
  gameGapMs: 3000, // 只有游戏里的事要讲时，上一段念完隔这么久再讲，给弹幕留空
  maxPending: 1, // 还有这么多句没念完时，可以先想下一段
}

const KINDS = { chat: '弹幕', gift: '礼物', guard: '上舰', sc: '醒目留言', mc: '游戏公屏' }
const viewer = e => e.kind !== 'mc' // 直播间来的，不是游戏公屏
const urgent = e => e.kind === 'sc' || e.kind === 'guard'
const isGift = e => e.kind === 'gift'
const MAX_GIFTS = 10 // 一批里最多单列这么多份礼物
const GIFT = /^(.*?)(?: ×(\d+))?$/ // 「送了小电视 ×3」：送了什么，几个
const money = n => Number(n.toFixed(2)) // 几个 0.1 加起来会多出一串零头

/** 外面来的一条事件 → 干净的一条；不能用的返回 undefined。 */
export function normalize(raw, blocked = () => false) {
  const kind = Object.hasOwn(KINDS, raw?.kind) ? raw.kind : 'chat'
  const user = clean(raw?.user, 20) || '观众'
  const text = clean(raw?.text, urgent({ kind }) ? 200 : 100)
  if (!text && kind !== 'guard' && kind !== 'gift') return
  if (blocked(user) || blocked(text)) return
  return { kind, user, text, ...raw.yuan > 0 && { yuan: Number(raw.yuan) } } // 控制台送来的可能是字，礼物的钱要相加
}

/**
 * 一批事件 → 递给她的话。每一条都会留在会话里，所以只写事情，规矩开播时讲过。别人说的用 JSON 字符串包着，她看得出哪些是别人说的。
 * 直播间的观众和游戏公屏的玩家是两拨人，分两段写。omitted：两边各有几条没列
 * 礼物太多时只列最贵的几份，别的说清楚一共多少，不然一刷礼物，这一段就没个头
 */
export function batchText(events, omitted = {}) {
  const say = e => `${JSON.stringify(e.user)}：${JSON.stringify(e.text)}${e.times > 1 && e.yuan ? `（一共 ${money(e.yuan)} 元）` : ''}`
  const gifts = events.filter(isGift).sort((a, b) => b.yuan - a.yuan)
  const top = gifts.slice(0, MAX_GIFTS)
  const rest = gifts.slice(MAX_GIFTS)
  const sum = key => rest.reduce((n, e) => n + e[key], 0)
  const people = new Set(rest.map(e => e.id ?? e.user)).size
  const yuan = money(sum('yuan'))
  const summary = `（礼物太多，只列了最贵的 ${MAX_GIFTS} 份。没列的还有 ${sum('num')} 个，是 ${people} 个人送的${yuan ? `，一共 ${yuan} 元` : ''}）`
  const live = events.filter(e => isGift(e) ? top.includes(e) : viewer(e)).map(e => `- ${KINDS[e.kind]} ${say(e)}`)
  const part = (head, lines, more, name) => lines.length || more
    ? [head, ...lines, ...more ? [`（${name}太多，另有 ${more} 条没列）`] : []] : []
  return [
    ...part('【直播间】', rest.length ? [...live, summary] : live, omitted.live, '弹幕'),
    ...part('【游戏公屏】', events.filter(e => !viewer(e)).map(e => `- ${say(e)}`), omitted.mc, '公屏的话'),
  ].join('\n')
}

/** 游戏里的新情况 → 递给她的话。规矩在 live_say 的说明（另开会话时在系统提示）里，这里不重复。 */
export function gameText(notes, skipped) {
  const lines = notes.map(n => '- ' + n.text + (n.times > 1 ? `（连着 ${n.times} 次）` : ''))
  if (skipped) lines.push(`（事情太多，另有 ${skipped} 条没列）`)
  return ['【游戏】', ...lines].join('\n')
}

export const COLD_TEXT = '【导播】冷场了，找点新话题说两句。'
export const OPEN_TEXT = '【导播】开播了。跟大家打个招呼。'

/** ask(text, {priority, guest, game}) 把话递给她（guest：有别人说的话；game：有游戏里的情况），返回后算她在想；busy() 是不是还在想，backlog(多急) 是这么急的还有几句没念完，由外面告诉导演。 */
export function createDirector({ ask, busy, backlog, blocked, now = Date.now, pace = {} }) {
  const p = { ...PACE, ...pace }
  const count = { received: 0, dropped: 0, omitted: 0, asked: 0, self: 0 }
  let pending = []
  let notes = []
  let skipped = 0 // 攒不下、没列出来的游戏情况
  let hotNote = false // 有值得专门讲的
  let noteAt = 0 // 攒着的游戏情况，第一条什么时候来的
  let alarm = false // 出了要紧事，不等前面的念完
  let spoke = -Infinity // 上一次还在想、还在念的时候
  let line // 导播要说的一句，排在最前面
  let omitted = { live: 0, mc: 0 }
  let first = 0 // 攒着的弹幕：第一条、最近一条什么时候来的
  let last = 0
  let chatter = 0 // 攒着的公屏闲聊：第一条什么时候来的
  let lively = now() // 上一次有动静的时候
  let selfAt = []

  function take(raw) {
    count.received++
    const event = normalize(raw, blocked)
    if (!event) { count.dropped++; return }
    const t = now()
    lively = t
    if (event.kind === 'mc') chatter ||= t
    else {
      if (!pending.some(viewer)) first = t
      last = t
    }
    if (isGift(event)) hold(event, raw.id)
    else pending.push(event)
    // 礼物不占弹幕的位置：不会被弹幕挤掉，刷礼物也挤不掉弹幕
    if (pending.filter(e => !isGift(e)).length > p.batchSize) {
      // 满了先丢公屏闲聊，再丢最早的普通弹幕，醒目留言、上舰和礼物不丢
      const chat = pending.findIndex(e => !viewer(e))
      const i = chat >= 0 ? chat : pending.findIndex(e => !urgent(e) && !isGift(e))
      if (i >= 0) { omitted[viewer(pending[i]) ? 'live' : 'mc']++; pending.splice(i, 1); count.omitted++ }
    }
    return event
  }

  /** 攒一份礼物。同一个人在这一批里又送了同一样，加到前一份上。场记和舞台页还是一份一份的，所以不动 event */
  function hold(event, id) {
    const [, name, num = 1] = event.text.match(GIFT)
    const what = name || '送了礼物' // 控制台、别的程序递来的可能没写是什么
    let same = pending.find(e => isGift(e) && e.id === id && e.user === event.user && e.what === what)
    if (!same) pending.push(same = { ...event, id, what, num: 0, yuan: 0, times: 0 })
    same.num += Number(num)
    same.yuan += event.yuan ?? 0
    if (++same.times > 1 || !name) same.text = same.num > 1 ? `${what} ×${same.num}` : what
  }

  /**
   * 游戏里的一条新情况。talk：值得专门讲一段；不然等下次说话时捎上。
   * from：'said' 是动手那面写的，'event' 是游戏报的。出了要紧事，还没递的 said 就是旧情况了，不递。
   */
  function note(text, talk, from) {
    hotNote ||= talk
    if (!notes.length) noteAt = now()
    if (talk && from === 'event') {
      alarm = true
      notes = notes.filter(n => n.from !== 'said')
    }
    const same = notes.at(-1)
    if (same?.text === text) { same.times++; same.talk ||= talk; return }
    notes.push({ text, talk, from, times: 1 })
    if (notes.length > p.maxNotes) {
      // 满了先丢捎带的，值得讲的（做没做成、死了）留着
      const i = notes.findIndex(n => !n.talk)
      notes.splice(Math.max(i, 0), 1)
      skipped++
    }
  }
  function forget() {
    notes = []
    skipped = 0
    hotNote = alarm = false
  }
  /** 递给她，把攒着的游戏情况捎在前面 */
  function send(text, how) {
    const game = notes.length > 0
    const parts = [game && gameText(notes, skipped), text]
    forget()
    ask(parts.filter(Boolean).join('\n'), { ...how, game })
  }

  function tick() {
    const t = now()
    if (busy() || backlog() > 0) lively = spoke = t
    if (busy()) return
    if (line) {
      const text = line
      line = undefined
      lively = t
      ask(text, { priority: 1 })
      return
    }
    if (pending.length || hotNote) {
      const hot = pending.some(urgent)
      const real = pending.some(viewer)
      // 游戏里的事来了就递，不然操作会慢，攒着的弹幕和公屏一起带走。只有公屏闲聊时攒满 maxWaitMs 才递，不占她太多时间
      const due = hotNote || pending.length >= p.batchSize || (chatter && t - chatter >= p.maxWaitMs)
        || (real && (t - first >= p.maxWaitMs || t - last >= p.quietMs))
      // 排着的游戏闲话不挡真弹幕：她一开口回，闲话就让路了
      if (!hot && !alarm && (!due || backlog(real ? 1 : 0) > p.maxPending)) return
      // 光是游戏里的事不急着接，不然她一直在说，弹幕来了得等
      if (!alarm && !pending.length && t - spoke < p.gameGapMs) return
      lively = t
      count.asked++
      // 要紧事单独讲，弹幕接着就递。混在一轮里，两边都得等对方念完
      if (alarm) { send('', { priority: 2 }); return }
      const batch = pending
      const more = omitted
      pending = []
      omitted = { live: 0, mc: 0 }
      chatter = 0
      if (!batch.length) { send('', { priority: 0 }); return }
      const text = batchText(batch, more)
      const how = { priority: hot ? 2 : real ? 1 : 0, guest: true }
      // 回观众的那一轮不带游戏的事，不然她顺着讲下去，后面来的都得等。弹幕一直不停，攒久了才一起递
      if (real && t - noteAt < p.maxWaitMs) ask(text, { ...how, game: false })
      else send(text, how)
      return
    }
    selfAt = selfAt.filter(at => t - at < 3_600_000)
    if (backlog() > 0 || t - lively < p.coldMs || selfAt.length >= p.selfPerHour) return
    if (selfAt.length && t - selfAt.at(-1) < p.selfGapMs) return
    selfAt.push(t)
    lively = t
    count.self++
    send(COLD_TEXT, { priority: 0 })
  }

  return {
    take, tick,
    /** 导播说一句。游戏开关这类，之前攒的游戏情况就作废了。 */
    direct(text) { forget(); line = text },
    /** 导播再加一句，不动别的 */
    tell(text) { line = line ? line + '\n' + text : text },
    note,
    clear() { pending = []; omitted = { live: 0, mc: 0 }; chatter = 0; forget() },
    /** 攒着的里面，这些不递了 */
    drop(match) { pending = pending.filter(e => !match(e)) },
    get pending() { return pending.length }, count,
  }
}
