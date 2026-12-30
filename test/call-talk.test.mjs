import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decide, echoes, heardOf, murmurs, PACE, sizeOf, waitFor } from '../call/talk.mjs'
import { answerText, askText, cutNote, recordOf, SHORT, UNHEARD } from '../call/words.mjs'
import { FRAME, Segmenter } from '../ui/call/segment.js'

test('她在说的时候：应声不打断，叫停马上停，正事够长才算', () => {
  const over = (text, ms = 800) => decide(text, { ms, over: true })
  for (const t of ['嗯。', '嗯嗯', '对对对', '好的好的', '哈哈哈哈', '真的吗？', '然后呢', 'OK', '别停', '不要停。', '对了对了']) assert.equal(over(t), 'ack', t)
  for (const t of ['停', '等一下', '等等等等', '别说了', '你先别说了', '不要说了', '安静。', 'stop']) assert.equal(over(t), 'stop', t)
  for (const t of ['不对', '听我说', '那明天下雨吗', '嗯那明天呢，去不去', '不要这样', '哦对了，', 'wait I heard this one before', '다른 이야기 해 줘']) assert.equal(over(t), 'talk', t)
  for (const t of ['我', '你好']) assert.equal(over(t), 'short', t)
  assert.equal(over('那明天要下雨', 400), 'short') // 才说了 0.4 秒
  // 问她、没听清、叫她：再短也不用等够
  for (const t of ['什么？', '什么', '谁啊', '为啥', '你呢？', '明天去吗', '没听清', '慢点', '大声点', '好疼', '喂', '不想听', 'What?', 'No.']) assert.equal(over(t, 300), 'talk', t)
  for (const t of ['真的假的？', '是吗？', '不会吧', '不是吧', '那后来呢？', '太厉害了', '原来是这样啊', '我也觉得', '你继续说', '可不是嘛', 'Oh really?', '你别停呀', '好的'.repeat(9)]) assert.equal(over(t, 1200), 'ack', t)
  for (const t of ['可不可以', '那是真的吗']) assert.equal(over(t), 'talk', t)
  // 先「哎」一声再说的，看后面的
  for (const t of ['哎等等', '啊，别说了', '那个，停一下']) assert.equal(over(t, 400), 'stop', t)
  for (const t of ['啊不是', '嗯，不对', '哎你听我说', '对不对', '几个']) assert.equal(over(t, 400), 'talk', t)
  assert.equal(decide('嗯，等一下。'), 'talk') // 她问完了，这是在答她
  assert.equal(over('。'), 'none')
})

test('她没在说：应声就是回答，只有叫她等一等才不接话', () => {
  for (const t of ['嗯', '对', '好', '不要', '别', '你好呀', '停了。', '等你。', '别等了']) assert.equal(decide(t), 'talk', t)
  for (const t of ['等一下', '停', '安静']) assert.equal(decide(t), 'stop', t)
  assert.equal(decide(' 。 '), 'none')
  // 喘气也会被听成一个字；说得够长的才算
  assert.equal(decide('嗯。', { ms: 160 }), 'none')
  assert.equal(decide('没。', { ms: 300 }), 'talk')
  assert.equal(decide('好。', { ms: 160 }), 'talk')
  // 叠了很多应声词也不能算很久
  const from = performance.now()
  decide('明白了'.repeat(200) + '吗', { over: true })
  assert.ok(performance.now() - from < 50)
})

test('还没出声：没什么可应的，说什么都是补一句；叫停照样算', () => {
  const quiet = text => decide(text, { ms: 500, over: true, loud: false })
  for (const t of ['嗯', '可以。', '别。', '后天呢']) assert.equal(quiet(t), 'talk', t)
  for (const t of ['停', '别说了']) assert.equal(quiet(t), 'stop', t)
})

test('她道过别了：主人也道一声别，不算还有话说', () => {
  for (const over of [true, false]) {
    const bye = text => decide(text, { ms: 900, over, leaving: true })
    for (const t of ['拜拜。', '嗯嗯，拜拜！', '晚安', '好的，明天见']) assert.equal(bye(t), 'ack', t)
    for (const t of ['等等，还有一件事没说', '哦对了，']) assert.equal(bye(t), 'talk', t)
    // 附和的照样挂；叫她往下说的、追问的，是还想聊
    for (const t of ['好的。', '懂了懂了。', '知道啦，拜拜。', '辛苦啦', '拜拜？']) assert.equal(bye(t), 'ack', t)
    for (const t of ['你接着说。', '继续说。', '继续。', '还有呢？', '然后呢', '别停。', '你说。', '不会吧？', '真的假的？', '真的吗', '是吗', '我在听呢', '诶？', '好的？', 'Really?', 'go on']) assert.equal(bye(t), 'talk', t)
  }
  // 先问了一声、最后还是道别的，照样挂；道完别又叫她往下说的不挂
  for (const t of ['是吗，拜拜。', '真的吗，那好吧，拜拜。', '我的天，晚安。', '不会吧，好吧，先这样。']) assert.equal(decide(t, { ms: 900, over: true, leaving: true }), 'ack', t)
  for (const t of ['拜拜，你接着说', '晚安，真的吗？']) assert.equal(decide(t, { ms: 900, over: true, leaving: true }), 'talk', t)
  // 说得再短也一样
  assert.equal(decide('继续', { ms: 300, over: true, leaving: true }), 'talk')
  assert.equal(decide('拜拜'), 'talk')
})

test('停在「然后」「因为」上多等一会儿；字数；念到哪儿了；自己的回声', () => {
  for (const t of ['我昨天去了，然后', '因为', '那个……', '哦对了，']) assert.equal(waitFor(t), PACE.moreMs, t)
  for (const t of ['我昨天去了。', '你吃饭了吗？']) assert.equal(waitFor(t), PACE.endMs, t)
  assert.equal(sizeOf('我用 Claude Code 写的'), 6)
  assert.equal(heardOf('今天天气真不错', 1000, 2000), '今天天气')
  assert.equal(heardOf('今天天气真不错', 400), '今天') // 不知道一共多长就按字数估
  assert.equal(heardOf('今天天气真不错', 9999, 2000), '今天天气真不错')
  assert.ok(echoes('今天天气真不错', ['今天天气真的不错呀。']))
  assert.ok(!echoes('明天会不会下雨', ['今天天气真的不错呀。']))
  assert.ok(!echoes('不错', ['今天天气真的不错呀。'])) // 太短的说明不了什么
  // 太短的看是不是正念到这儿
  const at = (text, from) => murmurs(text, '你猜它给自己起了一个什么名字呀', { from, to: from + 400, total: 3000 })
  assert.ok(at('什么？', 2000))
  assert.ok(!at('什么？', 300))
  assert.ok(!at('谁？', 2000))
  assert.ok(!at('。', 2000))
})

test('被打断的话怎么告诉她；交回去的记录', () => {
  assert.match(cutNote('今天天气', '真不错。明天呢？'), /说到「今天天气」就被打断了，后面的「真不错。明天呢？」主人没听到/)
  assert.equal(cutNote('', '真不错'), UNHEARD)
  const entries = [{ type: 'ring' }, { type: 'say', text: '喂，主人。' }, { type: 'heard', text: '明天去吗' }, { type: 'say', text: '去呀，我记着呢。', cut: '去呀' }]
  assert.equal(recordOf(entries), '你：喂，主人。\n主人：明天去吗\n你：去呀，我记着呢。（说到「去呀」被打断）')
  assert.match(recordOf(entries, '答应过的：\n- 明天去 ←「去呀，我记着呢」\n- 送花 ←「我送你一束花」'), /明天去[\s\S]*有 1 条/)
  assert.match(recordOf([{ type: 'say', text: '去呀。', cut: '' }]), /刚开口就被打断/)
  // 答案和提醒在一行里：另起一行就成了主人说的
  assert.ok(!answerText('书名', '没翻到').includes('\n'))
  assert.match(askText('把旧文件夹删了，主人同意了', '主人：可以。'), /刚才聊到[\s\S]*主人：可以。[\s\S]*写明主人已经同意了的才做/)
  const long = recordOf(Array.from({ length: 900 }, (_, i) => ({ type: 'heard', text: `这是第${i}句话` })))
  assert.ok(long.length <= SHORT && /第0句[\s\S]*中间略[\s\S]*第899句话$/.test(long))
})

/** 按 [出不出声, 毫秒] 喂一段，记下切出来的事 */
function cut(plan, { waits = {}, ...opts } = {}) {
  const log = []
  const put = name => (pcm, ms) => log.push([name, ...typeof pcm === 'number' ? [Math.round(pcm)] : pcm ? [Math.round(pcm.length / 16), Math.round(ms)] : []])
  const s = new Segmenter(Object.fromEntries(['begin', 'probe', 'pause', 'more', 'end', 'drop'].map(k => [k, (...a) => { put(k)(...a); if (waits[k]) s.wait = waits[k] }])), 600, opts)
  for (const [loud, ms] of plan) for (let t = 0; t < ms; t += 32) s.feed(new Float32Array(FRAME), loud ? 0.9 : 0.05)
  return { log, names: log.map(x => x[0]).join(' '), s }
}
test('切句子：开口、中间停顿、说完', () => {
  const { log, names } = cut([[0, 1000], [1, 500], [0, 400], [1, 300], [0, 1000]])
  assert.equal(names, 'begin pause probe pause end')
  // 开口前的一小截也带上，第一个字的头才不会切掉
  assert.ok(log[1][1] >= 1050 && log[1][1] <= 1250, String(log[1]))
  assert.ok(Math.abs(log.at(-1)[1] - 800) < 64)
})
test('切句子：响一下不算；停在「然后」上可以多等；关话筒当场结掉', () => {
  assert.equal(cut([[1, 64], [0, 1000]]).names, '')
  assert.equal(cut([[1, 96], [0, 1000]]).names, 'begin drop')
  assert.equal(cut([[1, 500], [0, 1000], [1, 500], [0, 2000]], { waits: { pause: 1400 } }).names, 'begin pause probe pause end')
  const { log, s } = cut([[1, 500]])
  s.flush()
  assert.deepEqual(log.map(x => x[0]), ['begin', 'pause', 'end'])
})
test('切句子：一口气说很久，分段送，不会越积越长', () => {
  const { log, names } = cut([[1, 45_000], [0, 1000]])
  assert.equal(names.match(/more/g).length, 2)
  assert.ok(Math.max(...log.filter(x => x.length === 3).map(x => x[1])) <= 20_100)
  assert.ok(names.endsWith('pause end'))
  // 说得挺长时，趁停顿就结一段
  assert.equal(cut([[1, 7000], [0, 500], [1, 1000], [0, 1000]]).names.replaceAll('probe ', ''), 'begin more pause end')
})
