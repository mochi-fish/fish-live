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

// 连着好几遍的（笑一长串、「对对对对」）先并成两遍。还是太长的不看：那不会是随口一声，叠着的词多了正则还会算很久
const only = words => {
  const all = new RegExp(`^(?:${words})+$`)
  return { test(t) { const once = t.replace(/(.{1,4}?)\1{2,}/gu, '$1$1'); return once.length <= 12 && all.test(once) } }
}
/** 应一声、附和 */
const NODS = [
  '[嗯恩哦噢喔啊呃额唔诶欸咦哟呦嗷嚯哈嘿呵嘻噗啧哇呀吧嘛嘞的哒滴了啦]|嗯[哼呐呢]|哇塞|哎[呀哟]',
  '对|是|好|行|可以|没错|确实|当然|肯定|那(?!是真的吗)|也|还|倒是|就是|就是说|可不(?!可)是?|同意|必须|没问题|有道理|你?[说讲唱][得的](?:真|太)?(?:对|好|也?是)|我也(?:是|觉得)',
  '我?(?:懂|明白|知道)|了解|收到|这样子?|是这样|原来(?:如此|是?这样)|怪不得|难怪|我就说',
  '太|真|挺|蛮|超|这么|厉害|棒|牛|酷|不错|有意思|有趣|神奇|好玩|好笑|搞笑|笑死我?|逗|可爱|好听|精彩|浪漫|感动|感人|绝|妙|美|有点东西|离谱|夸张|巧|惨|可怜|可怕|吓人|不容易|辛苦',
  'ok|okay|yeah|yes|yep|hm+|mm+|uh|oh|ah|right|isee|wow|cool|nice|great|sure|true|exactly|notbad|gotit|haha',
].join('|')
/** 追问、叫她往下说：她在说的时候也是应一声，她要挂的时候就是还想听 */
const MORE = [
  '真的|真的[吗么]|真的?假的?|是[吗么]|不(?:会|是|可能)吧|怎么会|我的天哪?|天[哪啊呐]|(?:我的)?妈呀|好家伙|不得了',
  '再?(?:然后|后来|接着|还有|结果|之后)呢|你?继续说?|你说|说吧|你?(?:接着|往下)[说讲]|你?(?:别|不要)停|我?(?:在听|听着)呢?',
  'huh|really|ohmygod|noway|goon',
].join('|')
/** 随口应一声：她接着说就好 */
const ACK = only(NODS + '|' + MORE)
/** 只是叫停，没有别的话 */
const QUIET = only('停|暂停|停下|停一下|停停|打住|等|等等|等一下|等一等|等下|等会儿?|稍等|先|别|别说|别说了|先别说|别讲了|不要说了|别念了|别唱了|别吵|闭嘴|安静|安静点|嘘|你|吧|啊|了|一下|stop(?:it)?|wait')
const STOPS = /停|打住|等|别|不要|闭嘴|安静|嘘|stop|wait/
/** 她没在说的时候，光一个「别」、「停了」「等你」多半是在答她 */
const WAITS = /^(?!.*(?:停了|等你|别等)).*(?:停|打住|等|闭嘴|安静|嘘|stop|wait)/
/** 「拜拜」常被听成「掰掰」「白白」「88」 */
const PARTING = '[拜掰]|白白|88|再见|晚安|(?:你|我|那)?先?挂|先这样|就这样|早点睡|早点休息|好梦|(?:明天|回头|下次|晚点|改天)[见聊]|我?去?睡了|bye|goodbye|goodnight'
const PARTED = NODS + '|' + PARTING + '|[咯喽]|你也|[爱想]你|么么哒?|亲亲|去吧|睡吧|谢谢'
/** 她道了别，主人也回一句：不是还有话说 */
const BYE = only(PARTED)
/** 「是吗，拜拜」「我的天，晚安」：先应了一声，最后还是道别 */
const BYE_TOO = only(PARTED + '|' + MORE)
const ENDS = new RegExp(`(?:${PARTING})(?:${PARTED})*$`)
/** 「哦对了」：想起别的事了，不是在应 */
const OH = /^[嗯哦噢喔啊呃唔诶欸]*对了$/
/** 喘气、咳嗽、杂音，听写也会硬写出这几个字 */
export const BREATH = /^[嗯恩呃额啊哎唉我没]$/
/** 开口先带的一声，后面的才是要说的：「哎，等一下」「啊不是」「那个，停一下」 */
const LEAD = /^(?:[嗯恩哦噢喔啊呃额唔诶欸哎唉]|那个?)+/
/** 明摆着是要插话的开头，不用等够字数 */
const HEY = /^(?:不[对是要用行想去信好]|不可能|不喜欢|才不|别|错了|够了|算了|胡说|骗人|(?:你先?)?听我说|我说|我不|等一下|等等|等我|停|先别|打断一下|插一?句|打住|问你|话说)/
/** 问她、叫她、没听清、要她换个说法、不舒服、要挂了：再短也是要她停下来听的 */
const ASKS = /什么|怎么|[啥咋谁哪]|(?<![好十])几(?!乎)|多[少久远]|干嘛|吗$|(.)[不没]\1|听不|没听|没跟上|不懂|没懂|不明白|没明白|再[说讲来唱]|重[说讲来]|大声|小声|声音|没声|信号|杂音|回音|快点|[说讲念唱搞弄]错|慢一?[点些]|太[快慢吵]|[卡断]了|换一?个|跳过|下一个|说重点|救命|难受|(?<!心)疼|烦|^喂|^(?:拜拜|再见|晚安|先这样|我?[先要]*挂[了吧啦])|^(?:what|why|who(?!a)|where|when|how|sorry|pardon|hello|help|no$|not|say|slow|louder|again|hold)/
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
  const asks = /[?？]\s*$/.test(text)
  // 「拜拜？」还是道别，「诶？」「好的？」是有话要问
  if (leaving && (BYE.test(t) && !(asks && ACK.test(t)) || BYE_TOO.test(t) && ENDS.test(t))) return 'ack'
  const main = over && loud ? t.replace(LEAD, '') : t
  if (QUIET.test(main) && !main.includes('别停') && (over && (loud || t !== '别') ? STOPS : WAITS).test(main)) return 'stop'
  if (!over || !loud) return 'talk'
  if (ACK.test(t)) return leaving ? 'talk' : 'ack' // 她要挂了还说「你接着说」「还有呢」，是不想挂
  if (HEY.test(main) || ASKS.test(main) || asks) return 'talk'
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

/** 太短的光比字说明不了什么，再看她那一会儿是不是正念到这几个字。from、to：主人出声时她念到这句的第几毫秒 */
export function murmurs(text, line, { from, to, total }) {
  const t = squash(text)
  if (!t || pairs(t).size >= 3) return false
  return squash(heardOf(line, to + 600, total).slice(heardOf(line, from - 600, total).length)).includes(t)
}

/** 一句话念到 ms 毫秒，念出口了哪些字。total 不知道就按一个字 0.2 秒估 */
export function heardOf(text, ms, total) {
  const chars = [...text]
  return chars.slice(0, Math.max(0, Math.min(chars.length, Math.round(chars.length * ms / (total || chars.length * 200))))).join('')
}
