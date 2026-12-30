import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCarry } from '../home.mjs'
import { keyOf } from '../http.mjs'
import { openSession } from '../session.mjs'
import { clean, frank, given, splitter, squash } from '../text.mjs'
import { createVoice, reachable } from '../voice.mjs'
import { createEars } from './ears.mjs'
import { BREATH, decide, echoes, heardOf, murmurs, PACE, sizeOf, waitFor } from './talk.mjs'
import { AGAIN, answerText, ASIDE, ASK, askText, carryText, CLOCK, cutNote, FALSE, HANG, HELLO, idleText, LOST, noAnswer, QUIETED, recapText, recordOf, scriptOf, sheetText, SHORT, STAY, systemOf, TOO_LONG, UNHEARD } from './words.mjs'

// 打电话。主人在网页上对着话筒说，听写成字递给她，她写的字边写边念出来，主人随时能插嘴。
// 接电话的是一条单独的会话：平时那条大会话先写一张通话单带过去，挂了以后把记录交回去。
// 声音、钥匙、记录都和直播分开，绝不经过舞台页。主人的声音听写完就扔，只留字。

const FRESH = 600_000 // 通话单这么久以内的接着用：多半是断了重打
const GRACE = 15_000 // 网页断了等这么久，刷新一下还能接着说
const DUMB = 30_000 // 一句话开了头，这么久没有下文，就当没说
const CLOCK_MS = 300_000 // 隔这么久再告诉她一次几点了
const LEFT = '通话记录还没交给平时的她，过一会儿再交：'

const stamp = at => new Date(at).toLocaleString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', hour: '2-digit', minute: '2-digit' })

/**
 * desk：平时那条大会话。busy()：现在能不能打，不能就返回为什么。
 * look：形象，{ cues, info }。ears.hear(16 千赫单声道 PCM) → 字。
 */
export function createCall(ctx, config, directory, { desk, look = { cues: [] }, busy = () => undefined, open = openSession, ears = createEars(config.ears), now = Date.now }) {
  if (!desk) throw new Error('打电话要先在配置里写 session，那是她平时的那条会话。')
  if (ctx.tools && typeof ctx.tools.setRoot !== 'function') throw new Error('这个 DSH 太旧，另开的会话关不掉别的插件的工具，打不了电话。升到 0.3 以上。')
  const pace = { ...PACE, ...given(config.pace) }
  // 合成比说话快，攒一点点就放；两次回复之间也不用隔开
  const tts = { bufferMs: 250, ahead: 0, ...given(config.tts) }
  mkdirSync(join(directory, 'calls'), { recursive: true, mode: 0o700 })
  const key = keyOf(join(directory, 'call-key'))
  const sheetFile = join(directory, 'sheet.json')
  const carry = createCarry(join(directory, 'carry.json'))

  const pages = new Set() // 开着的通话页：{ seat, send }
  let call // 正在打的这一通。挂了就换掉，晚到的回调看它变了就什么也不做
  let error
  let stuck // 记录没交成，为什么
  let handing // 正把记录交回去
  const waiting = new Set() // 先别交的：挂了还在写记录，或者递过去了还没等到她答完
  let quitting = false

  /** 记下这通还要交回去。盘写不进也不能把插件带倒 */
  function keep(id, more) {
    try { carry.put(id, more) } catch { error = '通话记录写不进盘。' }
  }
  const status = () => { for (const p of pages) p.send('state', state(p.seat)) }
  const tell = (mine, type, data) => { for (const p of pages) if (p.seat === mine.seat) p.send(type, data) }
  const fileOf = id => join(directory, 'calls', id + '.jsonl')

  function record(mine, entry) {
    const line = { at: new Date(now()).toISOString(), ...entry }
    mine.entries.push(line)
    try { appendFileSync(fileOf(mine.id), JSON.stringify(line) + '\n', { mode: 0o600 }) } catch { error = '通话记录写不进盘。' }
    return line
  }
  /** 已经写进盘的那一行后来有变化：补写一行，读的时候按 n 合起来 */
  function amend(mine, line, more) {
    Object.assign(line, more)
    try { appendFileSync(fileOf(mine.id), JSON.stringify({ type: 'amend', n: line.n, ...more }) + '\n') } catch { error = '通话记录写不进盘。' }
  }

  let writing // 正在写通话单：没等到就挂了重拨的，接着等这一张
  /** 通话单。刚写过的、刚通过话的接着用；她忙着写不出来，就拿上次的顶上 */
  async function sheetFor(mine) {
    const read = () => { try { return JSON.parse(readFileSync(sheetFile, 'utf8')) } catch { /* 没写过 */ } }
    const save = text => writeFileSync(sheetFile, JSON.stringify({ at: now(), text: text.slice(0, 6000) }), { mode: 0o600 })
    const old = read()
    if (old && (now() - old.at < FRESH || tailOf(mine))) return old.text
    try {
      await (writing ??= desk.think(sheetText(stamp(now())), { ms: pace.sheetMs ?? 90_000, late(ok, wrote) { if (ok) save(wrote) } })
        .then(save).finally(() => { writing = undefined }))
      return read().text
    } catch (err) {
      if (!old) throw new Error('她没接：' + frank(err), { cause: err })
      record(mine, { type: 'note', text: '通话单没写成，用了上次的：' + err.message })
      return `${old.text}\n（这张是${stamp(old.at)}写的，后来的事上面没有。）`
    }
  }

  /** 拨号。先回话，接通要等她写完通话单 */
  function dial(seat) {
    if (!seat) throw new Error('这个网页太旧了，刷新一下。')
    if (call) throw new Error(call.seat === seat ? '已经在打了。' : '电话正在另一个页面打。')
    const why = quitting ? '插件正在关。' : busy()
    if (why) throw new Error(why)
    error = stuck = undefined
    const at = now()
    const mine = call = {
      id: new Date(at).toISOString().slice(0, 23).replace(/[-:]/g, '').replace(/[T.]/g, '-'), at, seat, phase: 'ringing', entries: [],
      turn: 0, lines: 0,
      texts: [], // 主人说完了、还没递给她的话
      notes: [], // 顺便告诉她的，跟着下一次递话走
      nudges: [], // 没人说话时也要递的：{ text, keep, heard }。keep 是没递成还要再递的（想起来的事），隔太久了的提醒不用；heard 是主人插的短话
      thinking: undefined, // 她正在想的那一轮：{ turn, given 递了什么, said 写了什么, dropped 不要了, split }
      heard: undefined, // 主人正在说的那一句
      wondering: undefined, // 正在问本体的事
      leaving: false, // 她说了要挂，念完就挂
      hush: false, // 主人叫停了，等主人再开口
      nod: undefined, // 她问过话、还没说完，主人就短短答的那几声
      quietAt: at, idle: 0, talkedAt: at, clockAt: at, goneAt: undefined,
    }
    record(mine, { type: 'ring' })
    status()
    ring(mine).catch(err => hang(mine, err.message))
    return state(seat)
  }

  async function ring(mine) {
    desk.here() // 她换过会话了：别拿着旧的那条写的单子接通，记录也没处交
    const [sheet] = await Promise.all([sheetFor(mine), reachable(tts), ears.check()])
    if (call !== mine) return
    const last = tailOf(mine)
    const work = join(directory, 'workspace')
    mkdirSync(work, { recursive: true })
    const session = await open(ctx, {
      dir: work, title: '通话 ' + new Date(mine.at).toLocaleString('sv').slice(0, 16), place: '通话',
      system: systemOf(sheet, { cues: look.cues, when: stamp(mine.clockAt = now()), tail: last }), tools: toolsOf(mine), on: hooksOf(mine),
    })
    if (call !== mine) return session.close()
    mine.session = session
    mine.voice = createVoice({
      tts, retryMs: tts.retryMs, ttlMs: Infinity, max: 300,
      lost(text) {
        record(mine, { type: 'lost', text })
        if (mine.phase === 'ringing') return hang(mine, '她接了，但声音出不来：' + mine.voice.stats.error)
        mine.lost = [...mine.lost ?? [], text].slice(-5)
      },
      emit(type, { firstMs, ...data }) {
        if (type === 'line') {
          mine.line = record(mine, { type: 'say', n: data.id, text: data.text, turn: data.reply, firstMs })
          if (mine.phase === 'ringing') { mine.phase = 'live'; status() }
        }
        tell(mine, type, data)
      },
    })
    // 定时器里抛出去的错没人接，整个 DSH 都会跟着退
    mine.timer = setInterval(() => { try { tick(mine) } catch (err) { hang(mine, '出错了，挂了：' + err.message) } }, 250)
    mine.nudges.push({ text: last ? AGAIN : HELLO })
    pump(mine)
  }
  let before // 上一通：{ at 挂断的时刻, entries }。主人没说过话的不算
  /** 几分钟前刚打过一通的，把最后几句带上 */
  const tailOf = mine => before && mine.at - before.at < FRESH ? scriptOf(before.entries).slice(-12).join('\n') : ''

  const hooksOf = mine => ({
    text(turn, delta) {
      const t = mine.thinking
      if (call !== mine || t?.turn !== turn || t.dropped) return
      t.said += delta
      t.split.push(delta)
    },
    end(turn, reason, { entered = true } = {}) {
      const t = mine.thinking
      if (call !== mine || t?.turn !== turn) return
      mine.thinking = undefined
      // 还没进她的历史就被打断了：和后面说的并成一次重新递
      if (!entered) giveBack(mine, t.given)
      if (!t.dropped && reason === 'completed') {
        if (t.split.end()) mine.notes.push(TOO_LONG)
        if (error) { error = undefined; status() }
      } else if (!t.dropped) {
        t.split.end()
        if (mine.phase === 'ringing') return hang(mine, '她没接：' + reason)
        fail(mine, '她这句没答完：' + reason)
      }
      // 招呼一个字都没打，也算接通了
      if (mine.phase === 'ringing' && !mine.voice.backlog) { mine.phase = 'live'; status() }
      tell(mine, 'thinking', { on: false })
      quiet(mine)
      pump(mine)
    },
    leak(why) {
      mine.dirty = true
      hang(mine, '已挂断。隔离检查没过：' + why)
    },
  })
  function fail(mine, text) {
    error = text
    record(mine, { type: 'fail', text })
    status()
  }

  /** 从现在起算安静了多久 */
  const quiet = mine => { mine.quietAt = now() }
  /** 她还有多少没说完，毫秒。at 是网页报的：正放着哪一句、放到哪儿 */
  function leftOf(mine, at) {
    if (mine.thinking && !mine.thinking.dropped) return Infinity
    const { current, ahead } = mine.voice.left()
    return ahead + (current ? Math.max(0, current.ms - (at?.id === current.id ? at.ms : 0)) : 0)
  }

  /** 她没看到的，下次再递 */
  function giveBack(mine, { notes, nudges, texts }) {
    mine.notes.unshift(...notes)
    mine.nudges.unshift(...nudges.filter(x => x.keep))
    mine.texts.unshift(...texts)
  }
  /** 她问过话、还在说的时候主人短短答的那几声，算数了：记下来，等着递 */
  function answered(mine) {
    const { nod } = mine
    mine.nod = undefined
    if (!nod || mine.leaving) return
    took(mine, { text: nod })
    mine.texts.push(nod)
  }
  /** 没人占着就把攒下的话递给她 */
  function pump(mine) {
    if (call !== mine || mine.thinking || mine.heard) return
    if (!mine.voice.backlog) answered(mine)
    // 主人叫停了，就等主人再开口；主人没说新的，就等她把手上的念完再递别的
    if (mine.hush || !mine.texts.length && (!mine.nudges.length || mine.leaving || mine.voice.backlog)) return
    if (mine.lost) { mine.notes.unshift(LOST(mine.lost)); mine.lost = undefined }
    if (now() - mine.clockAt > CLOCK_MS) mine.notes.unshift(CLOCK(stamp(mine.clockAt = now())))
    const given = { notes: mine.notes, nudges: mine.nudges, texts: mine.texts }
    const text = [...given.notes, ...given.nudges.map(x => x.text), ...given.texts].join('\n')
    mine.texts = []
    mine.notes = []
    mine.nudges = []
    const turn = ++mine.turn
    mine.thinking = {
      turn, given, said: '',
      split: splitter({ min: 12, max: config.maxReply ?? 3000, first: 4, cues: ['平常', ...look.cues], guess: look.cues.length > 0 }, (sentence, marks) => {
        mine.voice.add(sentence, 1, marks.filter(m => m === '平常' || look.cues.includes(m)), turn)
      }),
    }
    tell(mine, 'thinking', { on: true })
    mine.session.say(turn, text).catch(err => {
      if (call !== mine || mine.thinking?.turn !== turn) return
      mine.thinking = undefined
      giveBack(mine, given)
      tell(mine, 'thinking', { on: false })
      fail(mine, '没递给她：' + err.message)
    })
  }

  /** 主人插话了：她马上住口，正在想的也不要了。她说到哪儿，记下来告诉她 */
  function cut(mine, at) {
    const t = mine.thinking
    const { now: line, id, ms, rest } = mine.voice.clear()
    if (line !== undefined) {
      const said = heardOf(line, at?.id === id ? at.ms : 0, ms)
      if (mine.line?.n === id) amend(mine, mine.line, { cut: said })
      mine.notes.push(cutNote(said, line.slice(said.length) + rest.join('')))
    } else if (rest.length || t?.said.trim() && !t.dropped) {
      // 两句之间插进来的：前面那句是听完了的。一句都没出声的，可能是语音坏了
      mine.notes.push(mine.line?.turn === mine.turn ? cutNote(mine.line.text, rest.join('')) : rest.length && mine.voice.stats.error ? LOST(rest.slice(-5)) : UNHEARD)
    }
    if (t && !t.dropped) {
      t.dropped = true
      t.droppedAt = now()
      t.tries = 0
      mine.session.cancel().catch(() => {})
    }
    stay(mine)
  }
  /** 她道过别了，主人还有话说：先不挂 */
  function stay(mine) {
    if (!mine.leaving) return
    mine.leaving = false
    mine.notes.push(STAY)
  }

  /** 网页听见主人出声了。n 每次都比上一次大；at：她正说到哪儿 */
  function begin(mine, n, at) {
    if (mine.phase !== 'live' || mine.heard?.n >= n) return
    const over = leftOf(mine, at) > pace.nearMs
    // 正在念，或者一次回复念到两句之间，才算她出着声；光在想、第一句还没合成好的不算
    const loud = mine.voice.current !== undefined || over && mine.line?.turn === mine.turn
    // 这时她正念到哪儿：太短的字要靠这个分是主人说的，还是她自己的声音
    const { current } = mine.voice.left()
    const spot = current && at?.id === current.id ? { from: at.ms, total: current.ms } : undefined
    mine.heard = { n, at: now(), spot, over, loud, before: '', text: '', ms: 0, jobs: Promise.resolve(), cut: false }
    mine.voice.hold(true)
  }
  /**
   * 主人这句说到现在的声音。more：太长了，这一段先结，后面是新的一段。
   * 返回听到的字、停多久算说完。听着是在插话就马上让她住口，不等这句说完。
   */
  async function listen(mine, n, pcm, { more = false, ms = 0, at } = {}) {
    const u = mine.heard
    if (u?.n !== n) return {}
    u.touched = now()
    const job = u.jobs.then(async () => {
      const from = now()
      const text = await ears.hear(pcm)
      if (mine.heard !== u) return
      u.earsMs = now() - from
      u.text = text
      u.ms = Math.max(u.ms, ms)
      if (more) { u.before += text; u.text = '' }
      const all = (u.before + u.text).trim()
      if (u.over && !u.cut && !echoed(mine, u, all) && ['talk', 'stop'].includes(decide(all, { ms: u.ms, over: true, loud: u.loud, leaving: mine.leaving, pace }))) {
        u.cut = true
        cut(mine, at)
      }
      return { text: all, wait: waitFor(all, pace) }
    })
    u.jobs = job.catch(() => {})
    try { return await job ?? {} } catch (err) {
      if (call === mine) fail(mine, '没听清：' + err.message)
      return {}
    }
  }
  const wordsOf = u => clean((u.before + u.text).replace(/[【】]/g, ''), 2000)
  /** 是她自己的声音又进了话筒。只和正在放的那句比：更早的早放完了，主人用她问句里的字答话很平常 */
  const echoed = (mine, u, text) => {
    const line = mine.entries.findLast(e => e.type === 'say')?.text
    return u.loud && line !== undefined && (echoes(text, [line]) || u.spot !== undefined && murmurs(text, line, { ...u.spot, to: u.spot.from + u.ms }))
  }

  /** 主人说了一句。头一句就先记下这通要交回去：中途崩了，下次起来也能补交 */
  function took(mine, said) {
    if (!talked(mine)) keep(mine.id, { at: mine.at })
    mine.talkedAt = now()
    mine.idle = 0
    record(mine, { type: 'heard', ...said })
  }
  const talked = mine => mine.entries.some(e => e.type === 'heard')

  /** 这句说完了 */
  async function finish(mine, n, at, spokeMs) {
    const u = mine.heard
    if (u?.n !== n) return {}
    await u.jobs
    if (call !== mine || mine.heard !== u) return {}
    mine.heard = undefined
    u.ms = Math.max(u.ms, spokeMs ?? 0)
    const text = wordsOf(u)
    const over = u.cut || u.over && leftOf(mine, at) > pace.nearMs
    let what = decide(text, { ms: u.ms, over, loud: u.loud, leaving: mine.leaving, pace })
    // 「嗯嗯」这种含糊的短声常被听成别的字，所以她出着声时，太短又拿不准的不打断她。可也不能丢，等她念完再告诉她
    const aside = what === 'short' && !(sizeOf(text) > 1 && u.ms >= pace.cutMs)
    if (what === 'short') what = aside ? 'ack' : 'talk'
    if (u.cut && what === 'ack') what = 'talk' // 她已经停下了，那就当是说给她听的
    if ((what !== 'ack' || aside) && u.over && !u.cut && echoed(mine, u, text)) what = 'none'
    if (what === 'talk' || what === 'stop') {
      answered(mine)
      took(mine, { text, ms: u.ms, earsMs: u.earsMs }) // earsMs：最后一次听写花了多久
      // 只剩一点点的让她念完，新的一句排在后面
      if (!u.cut && (over || mine.thinking || what === 'stop')) cut(mine, at)
      stay(mine)
      mine.hush = what === 'stop'
      if (mine.hush) mine.notes.push(QUIETED(text))
      else mine.texts.push(text)
    } else if (what === 'ack') {
      // 她这次回复里已经问过话了，这声多半是在答她：等她念完再递
      const asked = mine.entries.some(e => e.type === 'say' && e.turn === mine.line?.turn && /[？?]\s*$/.test(e.text))
      if (aside && !BREATH.test(squash(text))) {
        took(mine, { text, ms: u.ms, earsMs: u.earsMs })
        mine.nudges.push({ text: asked && !mine.leaving ? text : ASIDE(text), keep: true, heard: true })
        stay(mine)
      } else {
        record(mine, { type: 'ack', text })
        if (asked) mine.nod = (mine.nod ?? '') + text
      }
    }
    if (u.cut && what === 'none') mine.nudges.push({ text: FALSE })
    quiet(mine)
    mine.voice.hold(false)
    if (!u.cut && what !== 'talk' && what !== 'stop') tell(mine, 'go', {})
    tell(mine, 'heard', { text, what })
    pump(mine)
    return { what }
  }
  /** 第 n 句和更早的都不算了：听错了，或者说到一半网页刷新了、断了线 */
  function drop(mine, n) {
    if (!(mine.heard?.n <= n)) return
    if (mine.heard.cut) mine.nudges.push({ text: FALSE })
    mine.heard = undefined
    mine.voice.hold(false)
    tell(mine, 'go', {})
    pump(mine)
  }

  const toolsOf = mine => [
    {
      name: ASK, last: true,
      description: '找平时的自己：想不起来的事（主人、朋友、以前聊过的、做到一半的），或者主人让你去查、去做的事，都交给那边，那边什么都记得，也能用电脑、上网。交代完不用等，接着聊，过一会儿答案以【想起来了】递给你。一次一件，说清楚是什么事。主人的话是听写的，要动手的事先跟主人对一遍再交。',
      parameters: { type: 'object', properties: {
        say: { type: 'string', description: '先跟主人说的一句，马上念出来，比如「等下，我想想」。每次换个说法；前面已经说过话就留空' },
        question: { type: 'string', description: '要问什么、要做什么，一两句话写完整' },
      }, required: ['say', 'question'], additionalProperties: false },
      run({ say, question }) {
        if (say && mine.thinking?.split.mute) mine.thinking.split.push(String(say))
        return wonder(mine, clean(question, 500))
      },
    },
    {
      name: HANG, last: true,
      description: '挂电话。主人说要挂了、说再见了就用，道完别就挂。',
      parameters: { type: 'object', properties: {
        say: { type: 'string', description: '最后跟主人说的一句，念完就挂；前面已经道过别就留空' },
      }, required: ['say'], additionalProperties: false },
      run({ say }) {
        if (call !== mine) return '已经挂了。'
        const t = mine.thinking
        // 前面说了别的、还没道别的，这句照念；一样的话不念两遍
        if (say && t && !squash(t.said).includes(squash(say)) && !echoes(say, [t.said])) t.split.push('\n' + say)
        mine.leaving = true
        if (mine.nudges.some(x => x.heard)) stay(mine) // 她写到这里之前主人插的短话，她还不知道
        return '好，念完就挂。'
      },
    },
  ]
  function wonder(mine, question) {
    if (call !== mine) return '电话已经挂了。'
    if (!question) return '没写是什么事。'
    if (mine.wondering) return `上一件还没好：${JSON.stringify(mine.wondering)}。等它回来再说。`
    mine.wondering = question
    record(mine, { type: 'wonder', text: question })
    const back = text => {
      if (call !== mine) return
      mine.wondering = undefined
      mine.nudges.push({ text, keep: true })
      record(mine, { type: 'answer', text })
      pump(mine)
    }
    desk.think(askText(question, scriptOf(mine.entries).slice(-6).join('\n')), {
      ms: 180_000, late(ok, wrote) { if (ok) back(answerText(question, clean(wrote, 1000))) },
    }).then(answer => back(answerText(question, clean(answer, 1000))), err => back(noAnswer(question, err.expired ? '那边还没弄完，好了会再告诉你' : err.message)))
    return '交代过去了，接着聊，答案过一会儿递给你。'
  }

  function tick(mine) {
    mine.voice.tick()
    if (mine.trouble !== mine.voice.stats.error) { mine.trouble = mine.voice.stats.error; status() }
    const t = mine.thinking
    // 取消得太不巧，宿主没理：再叫一次
    if (t?.dropped && now() - t.droppedAt > 3000) {
      if (++t.tries > 3) return hang(mine, '她卡住了，挂了重打一次。')
      t.droppedAt = now()
      mine.session.cancel().catch(() => {})
    }
    if (mine.goneAt && now() - mine.goneAt > (pace.graceMs ?? GRACE)) return hang(mine, '网页关了，电话挂了。')
    if (mine.heard && now() - (mine.heard.touched ?? mine.heard.at) > DUMB) drop(mine, mine.heard.n)
    if (mine.thinking || mine.voice.backlog || mine.heard) {
      // 她在回主人的话，讲得再久也不算没人说话
      if (!mine.idle) mine.talkedAt = now()
      return quiet(mine)
    }
    if (mine.leaving) return hang(mine)
    if (now() - mine.talkedAt > pace.giveUpMs) return hang(mine, '太久没人说话，挂了。')
    const wait = pace.idleMs[mine.idle]
    if (wait !== undefined && now() - mine.quietAt >= wait && (mine.hush || !mine.nudges.length)) {
      mine.idle++
      mine.hush = false // 叫停以后一直没再开口：攒着的跟着这次提醒一起给她
      mine.nudges.push({ text: idleText(now() - mine.talkedAt) })
    }
    pump(mine)
  }

  /** 挂断。why 是给主人看的，正常挂的没有；at 是她正说到哪儿 */
  function hang(mine, why, at) {
    if (call !== mine) return
    call = undefined
    clearInterval(mine.timer)
    // 她没念完的、主人刚说完还没递出去的，都记下来
    const { now: line, id, ms } = mine.voice?.clear() ?? {}
    if (line !== undefined && mine.line?.n === id) amend(mine, mine.line, { cut: heardOf(line, at?.id === id ? at.ms : 0, ms) })
    answered(mine)
    const u = mine.heard
    const last = u && wordsOf(u)
    if (last && !echoed(mine, u, last) && !['none', 'ack'].includes(decide(last, { ms: u.ms, over: u.over, loud: u.loud }))) took(mine, { text: last })
    record(mine, { type: 'stop', ...why && { text: why } })
    if (why) error = why
    for (const p of pages) if (p.seat === mine.seat) p.send('over', { why })
    // 主人一句都没说的，没有什么好交的
    const worth = talked(mine)
    if (worth) {
      before = { at: now(), entries: mine.entries }
      keep(mine.id, { minutes: Math.round((now() - mine.at) / 60_000) })
      waiting.add(mine.id)
    }
    handing = (handing ?? Promise.resolve()).then(async () => {
      try {
        const long = worth && scriptOf(mine.entries).join('\n').length > SHORT
        if (long && !mine.dirty && !quitting) keep(mine.id, { text: recordOf(mine.entries, await mine.session.write(recapText, 120_000)) })
      } catch { /* 没写成：交的时候拿说过的话顶上 */ } finally {
        await mine.session?.close()
        waiting.delete(mine.id)
      }
      await handBack()
    }).catch(() => {}).finally(status)
    status()
  }

  let later
  function again(ms) {
    later = setTimeout(() => { handBack().catch(() => {}).finally(status) }, ms)
    later.unref()
  }
  /** 把攒着的通话记录一份一份交回平时那条会话。交不成的过一会儿再交 */
  async function handBack() {
    clearTimeout(later)
    for (const { id } of carry.list) {
      if (quitting) return
      const item = carry.list.find(x => x.id === id)
      if (!item) continue // 等上一份的时候，这份已经在别处交成了
      // 平时那条会话可能就在台上：下了播再交
      if (busy()) return again(60_000)
      if (waiting.has(item.id) || item.id === call?.id) continue
      const entries = load(item.id)
      const text = item.text || recordOf(entries)
      if (!text) { carry.drop(item.id); continue }
      // 打到一半崩了的没记多久，看最后一行是什么时候的
      const minutes = item.minutes ?? Math.round((Date.parse(entries.at(-1).at) - item.at) / 60_000)
      try { desk.here() } catch (err) {
        stuck = LEFT + err.message
        return again(300_000)
      }
      waiting.add(item.id)
      const done = () => {
        waiting.delete(item.id)
        stuck = undefined
        try { carry.drop(item.id) } catch { error = '通话记录写不进盘。' }
        status()
      }
      try {
        keep(item.id, { handed: true })
        await desk.think(carryText({ when: stamp(item.at), minutes, text, handed: item.handed }), {
          ms: 600_000,
          late(ok) {
            if (ok) return done()
            waiting.delete(item.id)
            if (quitting) return
            clearTimeout(later)
            again(300_000)
          },
        })
        done()
      } catch (err) {
        if (!err.expired) waiting.delete(item.id)
        stuck = LEFT + frank(err)
        return again(300_000)
      }
    }
  }
  function load(id) {
    const entries = []
    try {
      for (const row of readFileSync(fileOf(id), 'utf8').split('\n').filter(Boolean)) {
        const { type, n, ...more } = JSON.parse(row)
        if (type === 'amend') Object.assign(entries.findLast(e => e.n === n) ?? {}, more)
        else entries.push({ type, n, ...more })
      }
    } catch { /* 文件没了，或者最后一行写到一半 */ }
    return entries
  }
  // 上次没交回去的，等宿主起稳了再交
  if (carry.list.length) again(60_000)

  function state(seat) {
    const voice = call?.voice?.stats.error
    return {
      phase: call?.phase ?? 'off', mine: call?.seat === seat, since: call?.at, error: error ?? (voice && '她的声音出不来：' + voice) ?? stuck, busy: call ? undefined : busy(),
      handing: carry.list.some(item => item.id !== call?.id), model: look.info, pace: { endMs: pace.endMs, cutMs: pace.cutMs },
      ...call?.seat === seat && { thinking: call.thinking !== undefined, wondering: call.wondering },
    }
  }
  const own = seat => call?.seat === seat ? call : undefined

  return {
    key, dial,
    get phase() { return call?.phase ?? 'off' },
    state,
    refresh: status, // 换了形象：开着的通话页要重画
    hangup(seat, at) { if (own(seat)) hang(call, undefined, at); return state(seat) },
    /** 换到这个网页来接着打 */
    take(seat) {
      if (!call || call.seat === seat) return state(seat)
      tell(call, 'moved', {})
      call.seat = seat
      call.goneAt = undefined
      if (call.heard) drop(call, call.heard.n)
      status()
      if (call.voice?.current) tell(call, 'line', call.voice.current)
      return state(seat)
    },
    begin(seat, n, at) { const mine = own(seat); if (mine) begin(mine, n, at) },
    listen: async (seat, n, pcm, more) => own(seat) ? listen(own(seat), n, pcm, more) : {},
    finish: async (seat, n, at, ms) => own(seat) ? finish(own(seat), n, at, ms) : {},
    drop(seat, n) { const mine = own(seat); if (mine) drop(mine, n) },
    /** 网页开始放这句了。lag：从主人说完到现在多少毫秒，不是回主人的就没有 */
    began(seat, id, lag) {
      const mine = own(seat)
      if (mine?.line?.n === id && Number.isFinite(lag)) amend(mine, mine.line, { lag: Math.round(lag) })
    },
    ended(seat, id) {
      const mine = own(seat)
      if (!mine?.voice) return
      mine.voice.ended(id)
      quiet(mine)
      pump(mine)
    },
    line: (seat, id) => own(seat)?.voice?.find(id),
    join(seat, send) {
      const p = { seat, send }
      pages.add(p)
      const mine = own(seat)
      if (mine) mine.goneAt = undefined
      send('state', state(seat))
      if (mine?.voice?.current) send('line', mine.voice.current)
      return () => {
        pages.delete(p)
        if (own(seat) && ![...pages].some(x => x.seat === seat)) call.goneAt = now()
      }
    },
    async close() {
      quitting = true
      clearTimeout(later)
      const mine = call
      if (mine) hang(mine)
      for (const p of pages) p.send('bye', {}) // 换版、改配置时 DSH 不会替我们断开，请网页自己去连新的一份
      await mine?.session?.close() // 记录没交成的留在盘上，下次起来再交
    },
  }
}
