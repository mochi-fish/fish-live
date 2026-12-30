import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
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

test('念之前：括号里是手柄上的键、教人认的字母和片假名，照念；真的颜文字还是去掉', () => {
  kept(
    '连招是（□□△），记住了吗？', '同时按（△□）就能放大招。', '（□△）这两个键一起按。', '先按（X□△），再按（□+△）。',
    '连招是（□-□-△），记住了吗？', '先按（□,□,△），再按（□|△）。', '然后是（X□X）。',
    '片假名（ツ）和（シ）很像。', '这个字是（シ）。', '（ツ）/（シ）分得清吗？', '俄语字母（Дд），韩文（ㅂㅅ）。',
  )
  for (const face of ['¯\\_(ツ)_/¯', '¯\\_(シ)_/¯', '(□ω□)', '(O□O)', '(-△-)', '(T△T)', '(/□\\)', '(□.□)', '(o.o)', '¯\\_( ツ )_/¯', '┐(ツ)┌', '┐(￣ヘ￣)┌']) assert.equal(heard(`好呀${face} 走吧。`), '好呀 走吧。', face)
})

test('念之前：知道有谁在，名字里的 QAQ、T_T 就照念；不是名字的照样去掉', () => {
  const names = () => ['QAQ小汤圆', '小明QAQ', 'QAQ_小鱼_2020', 'T_T小鱼', '甲']
  const same = (list, names) => { for (const text of list) assert.equal(heard(text, { min: 999, names }), text) }
  same([
    'QAQ小汤圆，晚上好呀！', '小明QAQ，欢迎回来。', 'QAQ小汤圆问今天玩什么？', 'T_T小鱼，你来啦。',
    'QAQ小鱼，晚上好。', // 名字没叫全
    '恭喜 QAQ 中奖。', '谢谢 QAQ！', // 正在谢的，多半是叫人
  ], names)
  // 整个名字就是这几个字母
  same(['欢迎新舰长 OwO！', '刷礼物的有：QAQ、小鱼、TAT。', 'orz大佬，晚上好。', 'T_T，晚上好。'], () => ['OwO', 'QAQ', 'TAT', 'orz大佬', 'T_T'])
  for (const [text, want] of [
    ['我好难过QAQ。', '我好难过。'],
    ['又被怪打死了 QAQ 我的装备啊。', '又被怪打死了 我的装备啊。'],
    ['又掉下去了 T_T 好气。', '又掉下去了 好气。'],
    ['QAQ小汤圆，我好难过QAQ。', 'QAQ小汤圆，我好难过。'],
    ['又输了QAQ。小汤圆你别笑我！', '又输了。小汤圆你别笑我！'], // 隔着句号，是另一句
    ['呜呜QAQ，小汤圆你怎么才来。', '呜呜，小汤圆你怎么才来。'],
  ]) assert.equal(heard(text, { names }), want, text)
  // 名字以「了QAQ」结尾的人来过，「……了QAQ」还是在哭
  const asleep = { names: () => ['睡着了QAQ'] }
  same(['睡着了QAQ，晚上好。'], asleep.names)
  assert.equal(heard('我又输了QAQ，今天又熬夜了QAQ。', asleep), '我又输了，今天又熬夜了。')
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

test('念之前：括号里全是动作的字，可拿掉它句子就缺一块，照念', () => {
  kept(
    '医生说要多做（深呼吸）和（伸懒腰）。', // 数出来的
    '你们选吧，A（笑）还是 B（哭）？',
    '今天的惩罚是（学猫叫），我认了。', // 前面说的就是它
    '我的必杀技（卖萌）对你们没用是吧。',
    '抽到的任务：（对着镜头比心）十秒。',
    '跟着我做：（深呼吸）……好，再来一次。',
    '她（哭）着说不想走。', // 后面的字离不开它
    '猫（打哈欠）的时候超可爱。',
    '（拍手）をお願いします！',
    '有人打了"（笑）"就走了。',
    '这个动画（挥手）我做了三天。', // 说的是哪一个
    '面试的时候（紧张）很正常。',
    '听不见的朋友（声音小）把音量开大点。',
    'My cat (yawning) just walked in.',
    'Say the word (whisper) three times.',
  )
  assert.equal(heard('先*深呼吸*再按，必须学*微笑*。'), '先深呼吸再按，必须学微笑。') // 这样的星号是加重
  // 长得差不多，可前面那半句已经说完了：是动作
  for (const [text, want] of [
    ['我跟你们说（小声）其实我昨天偷吃了。', '我跟你们说 其实我昨天偷吃了。'],
    ['哼（扭头）才不告诉你。', '哼 才不告诉你。'],
    ['我赢了（得意）你们服不服？', '我赢了 你们服不服？'],
    ['（叹气）是我不好。', '是我不好。'],
    ['（笑）"你说什么？"他问。', '"你说什么？"他问。'], // 直着的引号是后一句的
    ['（笑）でも、本当だよ。', 'でも、本当だよ。'],
    ['Well (shrugs) it is what it is.', 'Well it is what it is.'],
  ]) assert.equal(heard(text), want, text)
})

test('念之前：挨着颜文字、冒号的字母是答案，不跟着去；替字用的表情符号换成字', () => {
  assert.equal(heard('所以选D(≧▽≦)恭喜！'), '所以选D 恭喜！')
  assert.equal(heard('(^_^)O型血的朋友举手。'), 'O型血的朋友举手。')
  assert.equal(heard('输了o(╥﹏╥)o 再来。'), '输了 再来。')
  assert.equal(heard('嗯嗯 :D 好的呀'), '嗯嗯 好的呀')
  kept('第一题:D，第二题:P。', '答案=D。', '用 A* 算法找路。', '网页里用 <div> 包一层。', '谢谢 QAQ小汤圆 的小花花。', 'OwO 这个名字的朋友，谢谢你。')
  assert.equal(heard('我❤️你们，给这首歌打💯分。'), '我爱你们，给这首歌打100分。')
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

test('念之前：算式带中文括号、负号、百分号，从几到几带单位、带负号，也一个不动', () => {
  kept(
    '所以是 2*（3+4）=14，对吧。', '（1+2）*3=9。', '（1+2）*（3+4）*5 等于 105。', '（（1+2）*3）*4=36。',
    '3*-2 等于 -6，3 * -2 也是。', '（1+2）*-3*2 等于 -18。', '50%*2 就是全部。', '2**-1 是一半。', '一共 3*$5。',
    '胜率 60% > 50%，稳了。', '30℃ > 20℃。', '要够（> 60%）才行。', '-5 > -10，5 > -3。',
    '今天气温 -10~-5 度。', '20岁~30岁都行。', '100元~200元，3公斤~5公斤。', '10分钟~1小时，3个小时~5个小时。', '第3章~第5章。', '三天~五天，十岁~二十岁。',
    '前3名~前10名都有。', '零下5度~零下10度。', '500克~1公斤，800米~2公里。',
  )
  for (const [text, want] of [
    ['**重点（必看）**3点开播，第*2*名。', '重点（必看）3点开播，第2名。'],
    ['*（重点）*3点开播。', '（重点）3点开播。'],
    ['（笑）*挥手*我来啦。', '我来啦。'],
    ['满100分啦~3点见。', '满100分啦 3点见。'],
    ['等一下~一会儿就来。', '等一下 一会儿就来。'],
    // 拉长音、说完一句的 ~，两边碰巧是数
    ['我会一直~一直陪着大家的！万岁~万岁！', '我会一直 一直陪着大家的！万岁 万岁！'],
    ['一起加油~一起加油，一个~一个来。', '一起加油 一起加油，一个 一个来。'],
    ['今天赢了3把~8点继续！', '今天赢了3把 8点继续！'],
    ['谢谢你的10个~5分钟后抽奖。', '谢谢你的10个 5分钟后抽奖。'],
    // 加重一个数，后面跟着括号、数
    ['今天第 *100*（一百）场，选*2*（攻击）。', '今天第 100（一百）场，选2（攻击）。'],
    ['胜率 *50%* 3 把。', '胜率 50% 3 把。'],
    ['半径*2 是直径，5元*3 是15元。', '半径2 是直径，5元3 是15元。'], // 夹着汉字的分不清是不是加重，说明里写了
  ]) assert.equal(heard(text, { min: 999 }), want, text)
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
  for (const text of ['在 https://example.com/a?b=1! 看(｡･ω･｡)ﾉ 吧。', '*歪头*\n1. 挖矿（真的）\n2. (sighs) 钓鱼 :) 好。', '好累~~(´-ω-`) 3*4 是 12（笑）。', '[开心]Hi. We go（点头）！www.example.org/x。', '（1+2）*-3*2，2*（3+4）*5！-10~-5 度，¯\\_(ツ)_/¯（ツ）。']) {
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

test('标记：【】里的是标题、名字，有表情也照念；数出来让人选的，和标记同名也照念', () => {
  const opt = { cues: ['开心', '难过', 'f01'], guess: true }
  assert.deepEqual(say('【末影珍珠】到手啦。', opt), [['末影珍珠 到手啦。']])
  assert.deepEqual(say('两个选项，【开心】和【难过】，选哪个？', { ...opt, min: 99 }), [['两个选项， 开心 和难过，选哪个？']])
  assert.deepEqual(say('[开心]和你说[难过]他走了。', { ...opt, min: 99 }), [['和你说他走了。', '开心', '难过']])
  assert.equal(heard('关键词是【微笑】【雨天】。', opt), '关键词是微笑雨天。')
  // 名字是字母的，紧跟在英文后面也是标记，不是代码
  assert.deepEqual(say('Hello[f01] world.', opt), [['Hello world.', 'f01']])
})

test('切句：到现在有没有一句要念的，只写了动作、标记的不算', () => {
  const s = splitter({ min: 12, max: 99 }, () => {})
  const seen = []
  for (const part of ['（想了', '想）', '[开心]', '嗯']) { s.push(part); seen.push(s.mute) }
  assert.deepEqual(seen, [false, true, true, false]) // 括号没关的时候还说不准，当她在说话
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

test('台上：发弹幕、送礼物、在公屏说话的人，名字里的 QAQ 念的和字幕上都留着', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const voiced = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    if (body) voiced.push(JSON.parse(body).input)
    res.writeHead(200, { 'content-type': 'audio/pcm' })
    res.end(Buffer.alloc(4800))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  const shown = []
  let on
  const show = createShow({}, { tts: { engine: 'openai', url: `http://127.0.0.1:${server.address().port}` }, minSentence: 2 }, dir, { open: async (_ctx, o) => { on = o.on; return { id: 's', async say() {}, async cancel() {}, async close() {} } } })
  t.after(() => show.close())
  show.join((type, d) => { if (type === 'line') { shown.push(d.text); setTimeout(() => show.ended(d.id), 5) } }, false)
  await show.start({ handoff: '随便聊聊', confirm: true })
  show.take({ kind: 'chat', user: 'QAQ小汤圆', text: '晚上好' })
  show.take({ kind: 'gift', user: '小明QAQ', text: '送了小花花 ×1', yuan: 1 })
  show.take({ kind: 'mc', user: 'TAT', text: '一起挖矿' })
  const said = ['QAQ小汤圆，晚上好呀！', '小明QAQ，谢谢你的小花花。', 'TAT，走，挖矿去。']
  on.text(1, said.join('') + '我好难过QAQ。')
  on.end(1, 'completed')
  const want = [...said, '我好难过。']
  for (let i = 0; i < 500 && shown.length < want.length; i++) await new Promise(r => setTimeout(r, 10))
  assert.deepEqual(shown, want)
  assert.deepEqual(voiced, want)
})
