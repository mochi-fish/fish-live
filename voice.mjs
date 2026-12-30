import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// 语音。beep 不用显卡；openai 发 JSON；breeze 发表单，每句都带参考音。换引擎只改配置。
// 出来的一律是单声道 16 位小端 PCM，边收边给舞台页。

const RATE = 24_000

/** 没有显卡也能彩排：按字数出一段柔和的「嘟嘟」，长短和真说话差不多。 */
export async function * beep(text) {
  const chars = [...text]
  const per = Math.round(RATE * 0.2)
  for (let c = 0; c < chars.length; c++) {
    const buf = Buffer.alloc(per * 2)
    const silent = /[\p{P}\s]/u.test(chars[c])
    const hz = 300 + (chars[c].codePointAt(0) % 12) * 20
    if (!silent) {
      for (let i = 0; i < per; i++) {
        buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / RATE) * Math.sin(Math.PI * i / per) * 5000), i * 2)
      }
    }
    yield buf
  }
}

/** 去掉 WAV 头。不是 WAV 就原样过。 */
export async function * unwav(chunks, onRate) {
  let head = Buffer.alloc(0)
  let open = false
  for await (const chunk of chunks) {
    if (open) { yield chunk; continue }
    head = Buffer.concat([head, chunk])
    if (head.length < 12) continue
    if (head.toString('latin1', 0, 4) !== 'RIFF') { open = true; yield head; continue }
    let at = 12
    while (at + 8 <= head.length) {
      const id = head.toString('latin1', at, at + 4)
      const size = head.readUInt32LE(at + 4)
      if (id === 'data') {
        open = true
        if (head.length > at + 8) yield head.subarray(at + 8)
        break
      }
      if (id === 'fmt ' && at + 24 <= head.length) {
        const [format, channels, rate, bits] = [head.readUInt16LE(at + 8), head.readUInt16LE(at + 10), head.readUInt32LE(at + 12), head.readUInt16LE(at + 22)]
        if (![1, 0xfffe].includes(format) || channels !== 1 || bits !== 16) throw new Error('语音要单声道 16 位 PCM。')
        onRate(rate)
      }
      at += 8 + size + (size % 2)
    }
  }
  if (!open) throw new Error('语音服务没给出声音。')
}

/** 按配置合成一句。返回 { rate, chunks }；rate 在第一块出来以后才准。 */
export function synthesize(text, tts, signal) {
  const out = { rate: tts.sampleRate ?? RATE }
  if (tts.engine === 'beep') return { ...out, rate: RATE, chunks: beep(text) }
  out.chunks = (async function * () {
    const key = process.env.FISH_LIVE_TTS_KEY
    const headers = key ? { authorization: 'Bearer ' + key } : {}
    let body
    if (tts.engine === 'breeze') {
      const audio = await readFile(tts.refAudio).catch(() => { throw new Error('读不到参考音，看看 tts.refAudio。') })
      body = new FormData()
      for (const [k, v] of Object.entries({ ...tts.body, ref_text: tts.refText, text })) body.set(k, String(v))
      body.set('ref_audio', new Blob([audio], { type: 'audio/wav' }), basename(tts.refAudio))
    } else {
      headers['content-type'] = 'application/json'
      body = JSON.stringify({ response_format: 'pcm', ...tts.body, input: text })
    }
    let res
    // Breeze 一次只合成一句。刚掐掉的那句它还没停下时会回 409，等一等再试
    for (let i = 0; ; i++) {
      res = await fetch(tts.url, { method: 'POST', headers, body, signal })
      if (res.status !== 409 || tts.engine !== 'breeze' || i === 20) break
      await res.body?.cancel()
      await delay(250, undefined, { signal })
    }
    if (!res.ok) {
      await res.body?.cancel()
      // 4xx 是这句话或配置不对，再试也一样
      throw Object.assign(new Error('语音服务回了 ' + res.status), { crowded: res.status === 429, after: Number(res.headers.get('retry-after')) * 1000 || 0, hopeless: res.status >= 400 && res.status < 500 && ![408, 409, 429].includes(res.status) })
    }
    const type = res.headers.get('content-type') ?? ''
    if (!/^(audio\/|application\/octet-stream)/i.test(type)) {
      await res.body?.cancel()
      throw Object.assign(new Error('语音服务回的不是声音：' + type.slice(0, 60)), { hopeless: true })
    }
    yield * unwav((async function * () { for await (const c of res.body) yield Buffer.from(c) })(), rate => { out.rate = rate })
  })()
  return out
}

/** 开播前看一眼语音服务在不在。只要有人答话就算在，答什么都行。 */
export async function reachable(tts, { signal, ms = 5000 } = {}) {
  if (tts.engine === 'beep') return
  try {
    const res = await fetch(tts.url, { signal: AbortSignal.any([AbortSignal.timeout(ms), ...signal ? [signal] : []]) })
    await res.body?.cancel()
  } catch {
    throw new Error('连不上语音服务。看看语音服务和通到它的隧道开着没有。')
  }
}

/**
 * 台词队列。一句一句给舞台页；念完一句（舞台页说念完了）才放下一句。
 * 排队时就先合成，所以句与句之间不用等。一次回复的几句连着念，两次回复之间至少隔 gapMs。
 * keep(一句) 在它念完时叫一次，声音是完整的。
 * 没合成出来就隔一会儿再试，试满 retryMs 才放弃。没念成的都告诉 lost(文字)。隧道断了重连要几秒，后面的句子等着，先后不乱。
 * 平时答得快，这回过了 hangMs 还一声不响，就当这条连接断了，重新送一遍。
 */
export function createVoice({ tts, emit, lost = () => {}, keep = () => {}, gapMs = 0, retryMs = 30_000, now = Date.now, max = 60, ttlMs = 180_000, synthMs = 60_000, hangMs = 10_000 }) {
  let queue = []
  let playing
  let working // 正在合成的那句。被挤掉的也算，等它真的收了尾才合成下一句
  let seq = 0
  let onAir // 最近念的是哪一次回复
  let endedAt = -Infinity
  let held = false // 先别念下一句：对方在说话
  let down // 语音服务从 since 起一直没答成，试了 tries 次，上次是 at。跨句记着：上一句放弃了，下一句接着这个节奏试，不从头猛敲
  let quick = [] // 最近几句，平均一个字等了多少毫秒才来第一块声音
  const count = { spoken: 0, dropped: 0, failed: 0 }
  const stats = { firstMs: undefined, error: undefined }

  const lengthOf = line => {
    const got = line.bytes / 2 / (line.rate ?? RATE) * 1000
    return line.done ? got : Math.max(got, [...line.text].length * 200)
  }
  function drop(line) {
    line.abort.abort()
    line.wake()
    count.dropped++
  }

  /**
   * 隔多久再试。她不出声的时间，多半是服务已经好了、这边还在等下一次：以前一次比一次等得久，最多白等 8 秒。
   * 现在最多隔 2 秒，和她平常说话时一句一句送过去差不多勤。断了半分钟还没好的，隔 5 秒，不去催它；
   * 它说太挤了（429）的，照旧一次比一次等得久；它写明了等多久的，听它的。
   */
  function pause(err) {
    const at = Date.now()
    if (!down || at - down.at > 30_000) down = { since: at, tries: 0 } // 隔了这么久没试过的，算新断的
    const { since, tries } = down
    down = { since, tries: tries + 1, at }
    const wait = err.crowded ? 1000 * 2 ** tries : at - since > 30_000 ? 5000 : Math.min(500 * (tries + 1), 2000)
    return Math.min(Math.max(wait, err.after ?? 0), 8000)
  }

  /** 先收着声音，舞台页来取的时候边收边给。 */
  function start(line) {
    working = line
    line.job = (async () => {
      const from = Date.now()
      let giveUp = from + retryMs
      const { signal } = line.abort
      // 第一次才防着连接断了：一声不响的也可能是真忙，再送一遍以后就耐心等
      const usual = quick.length && Math.max(...quick) * Math.max([...line.text].length, 12) * 3
      const patience = usual ? Math.min(Math.max(hangMs, usual), synthMs) : synthMs
      let err = await attempt(line, patience)
      // 是这边先不等了的，它可能只是僵住了，一会儿自己会醒：本来肯等它 synthMs，换成一遍遍去敲门，也等这么久
      if (err?.name === 'TimeoutError' && patience < synthMs) giveUp = Math.max(giveUp, from + synthMs)
      while (err && !signal.aborted) {
        stats.error = err.name === 'TypeError' ? '连不上语音服务。' : err.name === 'TimeoutError' ? '语音服务太久没答完。' : err.message
        if (err.hopeless) down = undefined // 它答话了，只是这句不行
        const wait = err.hopeless ? 0 : pause(err)
        // 已经念了半句就不从头再来
        if (err.hopeless || playing === line || Date.now() + wait > giveUp) {
          count.failed++
          line.failed = true
          lost(line.text)
          break
        }
        line.chunks = []
        line.bytes = 0
        await delay(wait, undefined, { signal }).catch(() => {})
        // 上回根本没人答话：先空着手敲一下门，有人应了再把整句送过去。门没开时送过去的，门开了也不会有回音
        const silent = err.name === 'TypeError' || err.name === 'TimeoutError'
        const shut = silent && !signal.aborted && await reachable(tts, { signal, ms: 3000 }).then(() => false, () => true)
        if (!shut && !signal.aborted) err = await attempt(line, synthMs)
      }
      line.done = true
      working = undefined
      line.wake()
      pump()
    })()
  }
  /** 合成一次。没成就返回出了什么错。patience：这么久还没有第一块声音，就不等了 */
  async function attempt(line, patience) {
    line.started = now()
    const hung = new AbortController()
    const watch = setTimeout(() => hung.abort(new DOMException('没有回音', 'TimeoutError')), patience)
    try {
      const voice = synthesize(line.text, tts, AbortSignal.any([line.abort.signal, hung.signal, AbortSignal.timeout(synthMs)]))
      for await (const chunk of voice.chunks) {
        if (line.abort.signal.aborted) return
        if (!line.chunks.length) {
          clearTimeout(watch)
          stats.firstMs = line.firstMs = now() - line.started
        }
        line.rate = voice.rate
        line.chunks.push(chunk)
        line.bytes += chunk.length
        line.wake()
        pump()
      }
      if (!line.chunks.length) throw new Error('语音服务没给出声音。')
      stats.error = undefined
      down = undefined
      quick = [...quick, line.firstMs / Math.max([...line.text].length, 12)].slice(-5)
    } catch (err) {
      return err
    } finally {
      clearTimeout(watch)
    }
  }

  function pump() {
    // 同一时刻只合成一句，显卡不打架
    if (!working) {
      const next = queue.find(l => !l.job)
      if (next) start(next)
    }
    if (playing || held) return
    while (queue.length) {
      const line = queue[0]
      if (line.failed) { queue.shift(); continue }
      if (now() > line.expires) { queue.shift(); drop(line); lost(line.text); continue }
      if (line.reply !== onAir && now() - endedAt < gapMs) return // tick 会再来看
      // 合成比说话慢一点的时候，先攒一小段再放，免得一句话中间断断续续。
      // 实测约慢一成，所以长句要多攒：按一个字 0.2 秒估整句长度，至少攒一成半。合成比说话快的，把 ahead 设成 0
      const need = Math.max(tts.bufferMs ?? 1000, [...line.text].length * 200 * (tts.ahead ?? 0.15))
      if (!line.chunks.length || (!line.done && line.bytes / 2 / line.rate * 1000 < need)) return
      queue.shift()
      playing = line
      onAir = line.reply
      line.playAt = now()
      emit('line', { id: line.id, text: line.text, rate: line.rate, cues: line.cues, reply: line.reply, firstMs: line.firstMs })
      return pump()
    }
  }

  return {
    count,
    stats,
    /** 排一句。reply 是第几次回复：正在念的那次总让它念完，急的排到别的回复前面，一句都不丢。 */
    add(text, priority = 1, cues = [], reply) {
      if (queue.length >= max) { count.dropped++; lost(text); return false }
      let wake
      const line = {
        id: String(++seq), text, cues, priority, reply, expires: now() + ttlMs, chunks: [], bytes: 0, done: false, abort: new AbortController(),
        next: undefined, wake: () => { wake?.(); line.next = new Promise(r => { wake = r }) },
      }
      line.wake()
      const i = queue.findIndex(l => l.priority < priority && l.reply !== onAir && l.reply !== reply)
      queue.splice(i < 0 ? queue.length : i, 0, line)
      pump()
      return true
    },
    /** 舞台页说这句念完了 */
    ended(id) {
      if (playing?.id !== id) return
      if (playing.done && !playing.failed) keep(playing)
      playing.abort.abort()
      playing = undefined
      endedAt = now()
      count.spoken++
      pump()
    },
    /** 舞台页没了或卡住了：别让一句话永远占着 */
    tick() {
      if (playing?.done) {
        const seconds = playing.bytes / 2 / playing.rate
        if (now() - playing.playAt > seconds * 1000 + 8000) this.ended(playing.id)
      }
      pump()
    },
    find: id => playing?.id === id ? playing : undefined,
    /** 等一等：正在念的这句照念，后面的先合成好，不放 */
    hold(on) { held = on; pump() },
    /** 还有多久念完：current 是正念着的那句 { id, ms: 一共多长 }，ahead 是排着的加起来，毫秒。没合成完的按字数估 */
    left() {
      return { current: playing && { id: playing.id, ms: lengthOf(playing) }, ahead: queue.reduce((ms, l) => ms + lengthOf(l), 0) }
    },
    /** 全不念了。返回没念完的：{ now: 正念着的那句, id, ms: 它一共多长, rest: 排着的 } */
    clear() {
      const left = { now: playing?.text, id: playing?.id, ms: playing && lengthOf(playing), rest: queue.map(l => l.text) }
      for (const l of queue) drop(l)
      queue = []
      if (playing) { drop(playing); playing = undefined; endedAt = now() }
      emit('stop', {})
      return left
    },
    /** 有更要紧的要说：排着的里面没那么急的不念了，返回它们的文字。正在念的那句让它念完 */
    cut(priority) {
      const gone = queue.filter(l => l.priority < priority)
      queue = queue.filter(l => l.priority >= priority)
      gone.forEach(drop)
      return gone.map(l => l.text)
    },
    /** 只留这一次回复的，别的都不念了。正在念的那句让它念完 */
    only(reply) {
      const others = queue.filter(l => l.reply !== reply)
      queue = queue.filter(l => l.reply === reply)
      others.forEach(drop)
    },
    /** 还有几句没念完，只数这么急的和更急的；正在念的总算一句 */
    waiting: (priority = 0) => queue.filter(l => l.priority >= priority).length + (playing ? 1 : 0),
    get backlog() { return this.waiting() },
    get current() { return playing && { id: playing.id, text: playing.text, rate: playing.rate, cues: playing.cues } },
  }
}
