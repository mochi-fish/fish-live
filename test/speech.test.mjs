import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createShow } from '../show.mjs'
import { speakable } from '../speech.mjs'
import { splitter } from '../text.mjs'

/** 她写的 → 一句句念的字，和摘出来的标记 */
const say = (text, opt = {}, parts = [...text]) => {
  const out = []
  const s = splitter({ min: 2, max: 9999, ...opt }, (line, marks) => out.push([line, ...marks]))
  for (const part of parts) s.push(part)
  s.end()
  return out
}
const heard = (text, opt) => say(text, opt).map(([line]) => line).join('')
const kept = (...list) => { for (const text of list) assert.equal(heard(text, { min: 999 }), text) }

test('念之前：动作、神态、表情符号、颜文字不念', () => {
  for (const [text, want] of [
    ['（挠头）这个我不会。', '这个我不会。'],
    ['谢谢小鱼干（深深鞠躬），明天见。', '谢谢小鱼干，明天见。'],
    ['*歪头* 你说什么？', '你说什么？'],
    ['(laughs nervously) Okay, one more try.', 'Okay, one more try.'],
    ['（首をかしげる）えっと、なに？', 'えっと、なに？'],
    ['[叹气]又下雨了。', '又下雨了。'],
    ['晚上好呀🌙今天聊什么？', '晚上好呀 今天聊什么？'],
    ['一家人👨‍👩‍👧‍👦就要整整齐齐。', '一家人 就要整整齐齐。'],
    ['小心后面❗有僵尸。', '小心后面！有僵尸。'], // 符号替的是字，换成字
    ['抽到五★了。', '抽到五星了。'],
    ['早呀(｡･ω･｡)ﾉ♡ 起得好早。', '早呀 起得好早。'],
    ['什么嘛(╯°□°）╯︵ ┻━┻ 又掉下去了。', '什么嘛 又掉下去了。'],
    ['嘿嘿 ^_^ 被发现了。', '嘿嘿 被发现了。'],
  ]) assert.equal(heard(text), want, text)
  // 光有动作没有话：什么都不念，标记留给下一句
  assert.deepEqual(say('（叹气）*摊手* 😮‍💨'), [])
})

test('念之前：常见的颜文字都认得，括号里的算式、单位、代码不当成脸', () => {
  for (const face of ['(>﹏<)', '(^ω^)', '(TωT)', '(*￣︶￣)', '(=^･ω･^=)', '(→_→)', '(눈_눈)', '(╯3╰)', '(ノ=Д=)ノ┻━┻', '┬─┬ ノ( ゜-゜ノ)', 'ʕ•ᴥ•ʔ', 'Σ(°△°|||)︴', '(o゜▽゜)o☆', '(-_-;)']) assert.equal(heard(`好呀${face} 走吧。`), '好呀 走吧。', face)
  kept('角度是（-5°）。', '坐标 (0°,0°)。', '（△）这个符号怎么念？', '(-3-) 是第三页。', '写成 (x, y) 就行。', '走法是（→）再（↑）。')
})

test('念之前：括号里是正经话、是在说这个动作、有一个字不认得，都照念', () => {
  kept(
    '周五（也就是后天）晚上开播。',
    '他叫阿岚（就是上次送我吉他的那个），人特别好。',
    '起来活动活动（扭扭腰、喝口水），别老坐着。',
    '有人发了个（捂脸）的表情，我笑了半天。',
    '第一步（深呼吸），第二步（闭眼）。',
    '左键是攻击（挥手），右键是格挡。',
    '那首歌（安静的那首）我循环了一周。',
    '主角（笑面人）其实是好人。',
    '（笑容逐渐变成了三年前的样子）是这本书的最后一句。',
    'I love this game (even though I am terrible at it).',
    'えっと、（たぶん）明日も配信します。',
  )
})

test('念之前：时间、比分、算式、名字和代码里的符号，一个不动', () => {
  kept(
    '现在 23:45，比分 3:2，沙子和水泥 3:1。',
    '3*4 等于 12，先算 2 * 3 * 5，再算 (x+1)*(x-1)。',
    '要 3~5 天，成功率 98.6%，如果 a > b 就往左。',
    '我在学 C# 和 C++，M*A*S*H 没看过。',
    '把 max_players 改成 20，数组从 arr[0] 开始。',
    '他的 ID 叫 xX_Shadow_Xx，邮箱是 fish@example.com。',
    '输入 /home 回家，去 bilibili.com 搜我。',
    '有人打了个 QAQ，怎么啦？',
  )
})

test('念之前：网址只念网站名，自己机器上的不念；列表的号码照念', () => {
  assert.equal(heard('攻略在 https://example.com/a/b?id=3&from=live 了，慢慢看。'), '攻略在 example.com 了，慢慢看。')
  assert.equal(heard('我查了[更新日志](https://example.com/log)，改了。'), '我查了更新日志，改了。')
  for (const url of ['http://127.0.0.1:8080/panel?key=abc', 'http://tts.localhost/x', 'http://localhost:3000']) assert.equal(heard(`打开 ${url} 看看。`), '打开 看看。')
  assert.deepEqual(say('想看什么：\n1. 继续挖矿\n2. 去钓鱼\n42. 没想到吧', { min: 4 }).map(([line]) => line), ['想看什么：', '1，继续挖矿', '2，去钓鱼', '42. 没想到吧'])
  assert.equal(heard('要买的：\n- 牛奶\n- 鸡蛋', { min: 99 }), '要买的： 牛奶，鸡蛋')
  assert.equal(heard('## 安排\n**上午**写歌，`下午`玩。', { min: 99 }), '安排 上午写歌，下午玩。')
})

test('切句：网址、括号、颜文字中间不断，英文句号也算一句完', () => {
  const lines = (text, opt) => say(text, opt).map(([line]) => line)
  assert.deepEqual(lines('（这首歌真好听！真的！）我循环了一周。'), ['（这首歌真好听！真的！）我循环了一周。'])
  assert.deepEqual(lines('Hello everyone. Today we build a house. Mr. Smith is here.', { min: 12 }), ['Hello everyone.', 'Today we build a house.', 'Mr. Smith is here.'])
  assert.deepEqual(lines('It ends at 5 p.m. We should go. Version 1.21 is out.', { min: 12 }), ['It ends at 5 p.m. We should go.', 'Version 1.21 is out.'])
})

test('切句：一口气说很长没有句号，在逗号那里断；快到字数上限了就不断，要念就念整句', () => {
  const long = '然后我就一直往前走呀走，走着走着天就黑了，四周什么都看不见，只听见有东西在后面跟着我，我也不敢回头，就一直跑一直跑'
  const cut = say(long, { min: 12 }).map(([line]) => line)
  assert.ok(cut.length > 1 && cut.every(line => line.length <= 40), cut.join('|'))
  assert.equal(cut.join(''), long)
  assert.deepEqual(say('先说一句短的。' + long + '。', { min: 2, max: 30 }).map(([line]) => line), ['先说一句短的。'])
})

test('念之前：模型一截一截怎么给，念出来都一样', () => {
  let seed = 7
  const next = n => (seed = seed * 48271 % 2147483647) % n
  for (const text of ['在 https://example.com/a?b=1! 看(｡･ω･｡)ﾉ 吧。', '*歪头*\n1. 挖矿（真的）\n2. (sighs) 钓鱼 :) 好。', '好累~~(´-ω-`) 3*4 是 12（笑）。', '[开心]Hi. We go（点头）！www.example.org/x。']) {
    const whole = say(text, { cues: ['开心'] })
    for (let i = 0; i < 50; i++) {
      const parts = []
      for (let at = 0; at < text.length;) { const n = 1 + next(6); parts.push(text.slice(at, at + n)); at += n }
      assert.deepEqual(say(text, { cues: ['开心'] }, parts), whole, parts.join('|'))
    }
  }
})

test('念之前：括号没关、写了一长串，也不会算很久', () => {
  for (const text of ['（'.repeat(3000), '*笑'.repeat(3000), '（' + '笑'.repeat(38) + 'x）', '（' + '一下看了看'.repeat(7) + '甲）', 'https://' + 'a.'.repeat(3000)]) {
    const from = performance.now()
    say(text, {}, text.match(/.{1,7}/gsu))
    assert.ok(performance.now() - from < 500, text.slice(0, 10))
  }
})

test('标记：她手里有一套表情时，不认得的方括号当她编的表情；没有时照念', () => {
  assert.deepEqual(say('[开心]来啦。[得意洋洋]看我的。', { cues: ['开心'], guess: true }), [['来啦。', '开心'], ['看我的。', '得意洋洋']])
  assert.equal(heard('【钻石剑】到手。', {}), '钻石剑 到手。')
  assert.equal(heard('我拿到【钻石剑】了。', { cues: ['开心'], guess: true }), '我拿到钻石剑了。')
  assert.equal(heard('【第三章】海底的灯。', { cues: ['开心'], guess: true }), '第三章 海底的灯。')
})

test('主人让照念的：一个字不去，只去表情符号和排版', () => {
  assert.equal(speakable('（鞠躬）谢谢大家**支持**🎉 https://example.com/x', { asis: true }).text, '（鞠躬）谢谢大家支持 https://example.com/x')
})

test('台上：字幕是收拾过的字；主人让照念的不改', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const shown = []
  let on
  const show = createShow({}, { minSentence: 2, pace: { quietMs: 0 } }, dir, { open: async (_ctx, o) => { on = o.on; return { id: 's', async say() {}, async cancel() {}, async close() {} } } })
  t.after(() => show.close())
  show.join((type, d) => { if (type === 'line') { shown.push(d.text); setTimeout(() => show.ended(d.id), 5) } }, false)
  await show.start({ handoff: '随便聊聊', confirm: true })
  on.text(1, '（挠头）这个我不会😅，看 https://example.com/a/b 吧。')
  on.end(1, 'completed')
  show.speak('（鞠躬）谢谢大家。')
  for (let i = 0; i < 300 && shown.length < 2; i++) await new Promise(r => setTimeout(r, 10))
  assert.deepEqual(shown.sort(), ['这个我不会，看 example.com 吧。', '（鞠躬）谢谢大家。'].sort()) // 主人的插在前面
})
