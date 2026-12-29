import { squash } from '../text.mjs'

// 打电话时轮到谁说：对方出声时要不要停下来，对方是不是说完了。只看听写出来的字和时间，不碰别的，好单独试。

export const PACE = {
  endMs: 600, // 停这么久算说完了
  moreMs: 1400, // 停在「然后」「因为」这种地方，多等一会儿
  cutMs: 700, // 她在说的时候，对方连着说这么久才算插话
  cutChars: 4, // 而且至少有这么多个字
  faintMs: 250, // 出声不到这么久的「嗯」「我」多半是喘气，不算
  nearMs: 1200, // 她只剩这么点没说完时，「嗯」「好」就是在答她，不是随口应一声
  idleMs: [30_000, 90_000, 180_000], // 对方不说话，隔多久提醒她一次，一次比一次久
  giveUpMs: 600_000, // 这么久没人说话就挂掉
}

/** 有多长：中文、日文、韩文一个字算一个，英文一个词算一个 */
export const sizeOf = text => (String(text).match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[a-z0-9]+/giu) ?? []).length

// 太长的不看：那不会是随口一声，叠着的词多了正则还会算很久
const only = words => { const all = new RegExp(`^(?:${words})+$`); return { test: t => t.length <= 12 && all.test(t) } }
/** 随口应一声：她接着说就好 */
const ACK = only('嗯|哦|噢|喔|啊|呃|唔|诶|欸|哈|嘿|呵|嘻|对|是|好|行|可以|没错|确实|当然|真的|真的吗|这样|原来如此|原来是这样|然后呢|继续|接着说|别停|不要停|你说|懂了|明白|明白了|知道了|的|啊|呀|吧|嘛|了|ok|okay|yeah|yes|hm+|mm+|uh|oh')
/** 只是叫停，没有别的话 */
const QUIET = only('停|停下|停一下|停停|打住|等|等等|等一下|等一等|等下|等会儿?|稍等|先|别|别说|别说了|先别说|别讲了|不要说了|别念了|闭嘴|安静|安静点|嘘|你|吧|啊|了|一下|stop|wait')
const STOPS = /停|打住|等|别|不要|闭嘴|安静|嘘|stop|wait/
/** 她没在说的时候，光一个「别」、「停了」「等你」多半是在答她 */
const WAITS = /^(?!.*(?:停了|等你|别等)).*(?:停|打住|等|闭嘴|安静|嘘|stop|wait)/
/** 她道了别，主人也回一句：不是还有话说 */
const BYE = only('嗯|哦|噢|啊|那|好|好的|行|对|的|了|啦|呀|吧|哈|拜|拜拜|再见|晚安|挂了|挂吧|先这样|就这样|你也|也是|早点睡|早点休息|好梦|明天见|回头见|回头聊|下次聊|bye|ok|okay')
/** 「哦对了」：想起别的事了，不是在应 */
const OH = /^[嗯哦噢喔啊呃唔诶欸]*对了$/
/** 喘气、咳嗽、杂音，听写也会硬写出这几个字 */
const BREATH = /^[嗯呃啊哎我没]$/
/** 明摆着是要插话的开头，不用等够字数 */
const HEY = /^(?:不对|不是|错了|不要|听我说|我说|等一下|等等|停|先别|打断一下|打住|问你|话说)/
/** 停在这里多半还没说完 */
const TRAIL = /(?:对了|然后|就是|就是说|因为|所以|但是|可是|而且|不过|如果|要是|比如|比如说|还有|或者|以及|那个|这个|嗯|呃|跟|和|把|被|让|在|的时候|的话)$/

/**
 * 听到的这些字算什么。over：她那边还有话没说完（在说，或者正在想）；loud：而且已经出声了，没出声的没什么可应的。
 * leaving：她道过别，念完就挂。
 * none 没说什么；ack 随口应一声；stop 叫她停，没有别的话；talk 在说正事；short 有字，但还太短，再听听
 */
export function decide(text, { ms = Infinity, over = false, loud = over, leaving = false, pace = PACE } = {}) {
  const t = squash(text)
  if (!t || ms < pace.faintMs && BREATH.test(t)) return 'none'
  if (OH.test(t)) return 'talk'
  if (leaving && BYE.test(t)) return 'ack'
  if (QUIET.test(t) && t !== '别停' && (over && (loud || t !== '别') ? STOPS : WAITS).test(t)) return 'stop'
  if (!over || !loud) return 'talk'
  if (ACK.test(t)) return 'ack'
  if (HEY.test(t)) return 'talk'
  return ms >= pace.cutMs && sizeOf(text) >= pace.cutChars ? 'talk' : 'short'
}

/** 停多久算说完 */
export const waitFor = (text, pace = PACE) => TRAIL.test(squash(text)) ? pace.moreMs : pace.endMs

const pairs = s => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)))
/** 没戴耳机时，话筒会把她自己的声音收进来。听到的和她刚说的几乎一样，就不当成对方说的 */
export function echoes(text, said) {
  const heard = pairs(squash(text))
  if (heard.size < 3) return false
  const hers = pairs(squash(said.join('')))
  return [...heard].filter(p => hers.has(p)).length / heard.size >= 0.7
}

/** 一句话念到 ms 毫秒，念出口了哪些字。total 不知道就按一个字 0.2 秒估 */
export function heardOf(text, ms, total) {
  const chars = [...text]
  return chars.slice(0, Math.max(0, Math.min(chars.length, Math.round(chars.length * ms / (total || chars.length * 200))))).join('')
}
