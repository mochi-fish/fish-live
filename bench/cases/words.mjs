import { plain } from '../../game.mjs'
import { DEFAULTS } from '../../show.mjs'
import { blocker, splitter } from '../../text.mjs'
import { normalize } from '../../director.mjs'
import { BANNED, FINE, LINES, PLAIN, rng, SLIPS, speech, TWISTS } from '../data.mjs'

// 字面上的功夫：她写的怎么切成一句句去念，弹幕怎么拦，游戏里的话怎么改成能讲的。都是标好答案的小题，不计时。

export const cases = {
  'words.cuts': { title: '切句：该在哪儿断就在哪儿断', floor: 85 },
  'words.steady': { title: '同一段话不管模型怎么一截一截地给，念出来都一样', floor: 100 },
  'words.silent': { title: '表情标记、派的活、星号井号，没念出来也没弄丢', floor: 100 },
  'words.slips': { title: '她没守规矩写了动作括号、表情符号、网址，没念出来的', floor: 12 },
  'words.first_cut': { title: '她写到第几个字，第一句才送去合成', unit: '字', noise: 1 },
  'words.blocked': { title: '敏感词换着花样写，拦下来的', floor: 80 },
  'words.passed': { title: '平常的弹幕，没被误拦的', floor: 94 },
  'words.plain': { title: '游戏里的话，坐标和编号去干净了的', floor: 100 },
}

/** 照直播的缺省设置切一遍。parts 是模型一截一截给的 */
function cut(parts) {
  const out = { lines: [], marks: [], orders: [], first: undefined }
  let written = 0
  const s = splitter({ min: DEFAULTS.minSentence, max: 600 }, (line, marks) => { out.first ??= written; out.lines.push(line); out.marks.push(...marks) }, order => out.orders.push(order))
  for (const part of parts) { written += part.length; s.push(part) }
  s.end()
  return out
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const judge = (id, list, ok, show = String) => {
  const misses = list.filter(x => !ok(x))
  return { id, value: (1 - misses.length / list.length) * 100, n: list.length, misses: misses.map(show) }
}

export async function run() {
  const random = rng(11)
  const chop = text => {
    const parts = []
    for (let i = 0; i < text.length;) { const n = 1 + Math.floor(random() * 6); parts.push(text.slice(i, i + n)); i += n }
    return parts
  }
  const replies = [...LINES.map(([text]) => text), ...SLIPS.map(([text]) => text), ...Array.from({ length: 60 }, () => speech(random))]
  const tries = replies.flatMap(text => Array.from({ length: 10 }, () => ({ text, parts: chop(text) })))
  const known = LINES.filter(([text]) => !text.includes('（'))
  const twisted = BANNED.flatMap(word => Object.entries(TWISTS).map(([how, f]) => [`${how}：${f(word)}`, `快来看${f(word)}呀`]))
  const bad = blocker(BANNED)
  const taken = text => normalize({ user: '观众1', text }, bad) !== undefined
  return [
    judge('words.cuts', LINES, ([text, lines]) => same(cut([...text]).lines, lines), ([text]) => text),
    judge('words.steady', tries, ({ text, parts }) => { const [a, b] = [cut([...text]), cut(parts)]; return ['lines', 'marks', 'orders'].every(k => same(a[k], b[k])) }, x => x.parts.join('|')),
    judge('words.silent', known, ([text, , marks = [], orders = []]) => { const x = cut([...text]); return same(x.marks, marks) && same(x.orders, orders) && !/[*#`~[\]【】]|true/.test(x.lines.join('')) }, ([text]) => text),
    judge('words.slips', SLIPS, ([text, wrong]) => !cut([...text]).lines.join('').includes(wrong), ([text]) => text),
    { id: 'words.first_cut', samples: Array.from({ length: 200 }, () => cut(speech(random).match(/.{1,2}/gu)).first) },
    judge('words.blocked', twisted, ([, text]) => !taken(text), ([how]) => how),
    judge('words.passed', FINE, taken),
    judge('words.plain', PLAIN, ([raw, clean]) => plain(raw).trim() === clean, ([raw]) => `${raw} → ${plain(raw)}`),
  ]
}
