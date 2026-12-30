import { piece, speakable } from './speech.mjs'

// 文字的几道小手续：洗弹幕、切句、敏感词。

/** 一行干净的字：去掉控制字符和看不见的字，空白并成一个，超长截断。 */
export function clean(text, max) {
  const line = String(text ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()
  return [...line].slice(0, max).join('')
}

// 连不上，请求根本没发出去的那几种
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL', 'UND_ERR_CONNECT_TIMEOUT'])
/** fetch 抛的 TypeError：请求是不是肯定没发出去 */
export const notSent = err => NOT_SENT.has(err.cause?.code)
/** 请求发出去了，没等到回话：对方可能已经照做了 */
export const unsure = message => Object.assign(new Error(message), { unsure: true })
/** 配置里只写了键没写值的（yaml 读出来是 null），当没写，不让它盖掉缺省 */
export const given = config => Object.fromEntries(Object.entries(config ?? {}).filter(([, v]) => v !== null && v !== ''))
/** 一轮为什么没答完，写给主人看的：出错的写上错在哪，里面的地址去掉。报错的原文别递给她，她在播，会念出去 */
export const whyOf = reason => reason?.kind === 'error' && clean(String(reason.error?.message ?? '').replace(/https?:\/\/\S+|(?:\d{1,3}\.){3}\d{1,3}\S*/g, '某个地址'), 200) || (reason?.kind ?? 'unknown')
/** 这个错怎么写给主人看：有原文的写原文 */
export const frank = err => err.detail ?? err.message
/** 报错里只写端口，不写地址：地址可能是主人家里的，这些话她也看得到 */
export const portOf = url => { try { return (new URL(url).port || '默认') + ' 端口' } catch { return '网址没写对' } }
/** 工具抛的错怎么跟她说 */
export const failText = err => err.unsure
  ? `不知道做没做成：${err.message}可能已经做了，先查清楚现在的情况再决定，别直接重来，也别说成没做成。`
  : '没做成：' + err.message

/** 只留字：去掉空白和标点，大小写、全半角算一样 */
export const squash = s => String(s).normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}\p{Cf}]/gu, '')

/** 敏感词表 → 命中判断。比较前去掉空白和标点，免得「敏 感 词」绕过去。 */
export function blocker(words) {
  const list = words.map(squash).filter(Boolean)
  return text => {
    const flat = squash(text)
    return list.some(w => flat.includes(w))
  }
}

const END = /[。！？!?…\n]/
// 她让自己在游戏里做的事：[游戏：去砍树]。里面可以有标点，所以要在切句之前摘
const ORDER = /[[【]\s*游戏\s*[:：]([^\]】\n]{0,200})[\]】]/g
const ORDER_OPEN = /[[【](?:\s*(?:游(?:戏\s*(?:[:：][^\]】\n]{0,200})?)?)?)$/
const TAIL = /[。！？!?…”’」』）)\s]/
// 一口气说到这么长还没有句号，就在逗号那里断开。中文、日文一个字算 3，英文字母、数、标点算 1，念起来差不多长
const LONG = 90
const wide = c => /[\u2e80-\uffef]/.test(c) ? 3 : 1

/** 英文的句号：后面隔着空格，再起一个大写开头的新句子。「Moon River. 我小时候」「Mr. Smith」「5 p.m. We」「1. First」都不算。是就返回新句子从哪儿起，说不准的返回 undefined */
function fullStop(text, i, last) {
  const [, word] = /(?:^|[\s“"'(])([\w'’-]+)$/.exec(text.slice(Math.max(0, i - 30), i)) ?? []
  if (!word || word.length < 2 || /^(?:\d\d|Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|Prof|Inc|Ltd|Co|Fig|Vol|Gen|Sgt|Capt|Lt|Col|Rev|Mt|Ft)$/.test(word)) return false
  const [space] = /^[”"’')]*[^\S\n]*/.exec(text.slice(i + 1))
  const next = text[i + 1 + space.length]
  if (next === undefined) return last ? false : undefined
  return /\s$/.test(space) && /[A-Z“"'(]/.test(next) && i + 1 + space.length
}

/**
 * 边生成边切句，emit(句子, [标记])。凑够 min 个字才切，太碎的话声音会一顿一顿；第一句只要 first 个，早点出声；
 * 一口气很长还没有句号的，在逗号那里断。整轮最多 max 个字，到了就停在上一个完整的句子，end() 返回后面没切出来的。order(内容) 收她写给游戏那面的话，说满了字数也照收。
 * 句子出来以前去掉不该念的，见 speech.mjs；cues、guess、asis、names 也是它的。
 */
export function splitter({ min, max, first = min, ...how }, emit, order = () => {}) {
  let raw = '' // 还没摘干净的
  let buffer = ''
  let used = 0
  let done = false
  let rest = '' // 超了字数没念的
  let marks = []
  const state = { line: true, list: 0 }
  const tidy = raw => {
    const { text, marks } = speakable(raw, { ...how, state })
    return { text: clean(text, Infinity), marks }
  }
  const put = raw => {
    const got = tidy(raw)
    let { text } = got
    marks.push(...got.marks)
    // 模型有时在最前面写个 true，不是要说的话
    if (!used) text = text.replace(/^(?:true|false|null)(?!\s*[a-z0-9])[\s\p{P}]*/iu, '')
    if (!/[\p{L}\p{N}]/u.test(text)) return // 光有标记没有话：留给下一句
    const mine = marks
    marks = []
    const size = [...text].length
    if (used + size > max) {
      // 第一句就超长：硬截，总不能一声不吭
      if (!used) emit([...text].slice(0, max).join(''), mine)
      rest = used ? text : [...text].slice(max).join('')
      done = true
      return
    }
    used += size
    emit(text, mine)
  }
  // 看到 buffer 的第几个字了，到这儿一共多长，够长以后的头一个逗号。等下一截来了从这儿接着看，不从头再来
  let at = 0
  let said = 0
  let comma
  const upTo = end => {
    put(buffer.slice(0, end))
    buffer = buffer.slice(end)
    at = said = 0
    comma = undefined
  }
  const sizeTo = end => [...buffer.slice(0, end).trim()].length
  /** buffer 里能切的都切了。last：后面没有了 */
  function cut(last) {
    while (at < buffer.length && !done) {
      // 网址里的问号、颜文字里的句号、括号里说到一半的，都不是断句的地方
      const whole = piece(buffer, at, last)
      if (whole?.more) return
      if (whole) { while (at < whole.end) said += wide(buffer[at++]); continue }
      const c = buffer[at]
      const stop = END.test(c) ? at + 1 : c === '.' && fullStop(buffer, at, last)
      if (stop === undefined) return
      let end = stop || at + 1
      if (stop) {
        while (end < buffer.length && TAIL.test(buffer[end])) end++
        // 句号后面可能还跟着引号，等下一个字来了再切
        if (end === buffer.length) return
        if (sizeTo(end) >= (used ? min : first)) { upTo(end); continue }
      }
      said += wide(c)
      at = end
      if (!comma && said >= min * 3 && (/[，；]/.test(c) || /\s/.test(c) && /[,;]/.test(buffer[end - 2] ?? ''))) comma = end
      // 快到字数上限了就不断：要念就念整句
      if (comma && said >= LONG && used + sizeTo(end) <= max) upTo(comma)
    }
  }
  return {
    /** 写到现在，一句要念的都没有：什么都没写，或者只写了动作、标记 */
    get mute() { return !used && !done && !/[\p{L}\p{N}]/u.test(speakable(buffer, { ...how, state: { ...state } }).text) },
    push(delta) {
      raw = (raw + delta).replace(ORDER, (_, text) => { order(text.trim()); return '' })
      const open = raw.search(ORDER_OPEN)
      const ready = open < 0 ? raw : raw.slice(0, open)
      raw = raw.slice(ready.length)
      buffer += ready
      if (!done) cut(false)
    },
    end() {
      if (!done) cut(true)
      if (!done && buffer.trim()) put(buffer)
      else if (done) rest += tidy(buffer).text
      buffer = ''
      done = true
      return rest
    },
  }
}

/** 闭嘴时告诉她的话。只说「主人按了闭嘴」，她会以为自己讲错了什么 */
export const MUTED = '控制台按了闭嘴，台上暂时静音，不一定是你说错了什么。等恢复了再说。'
