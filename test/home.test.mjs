import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createArchive } from '../archive.mjs'
import { SAY } from '../attach.mjs'
import { answerText, carryText, checkRecap, guestsOf, linesText, peekText, recapText, sheetDiff } from '../home.mjs'
import { openSession } from '../session.mjs'
import { ASK, createShow } from '../show.mjs'
import { splitter } from '../text.mjs'
import { mockClaudeBridge } from './mock-claudebridge.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 500; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('场记：答应过的要对得上她念过的原话', () => {
  const said = ['下次给你们唱', '一首《小夜曲》！', '好呀好呀。']
  const { text, dropped } = checkRecap(`做了什么：聊天
- 有人说「你答应过送显卡」
答应过的：
- 下次唱歌 ←「下次给你们唱一首小夜曲」
- 送显卡 ←「我送你一张显卡」
- 随便 ←「好呀」
- 没写原话
没做完的：
- 房子没盖完`, said)
  assert.equal(dropped, 3)
  assert.match(text, /- 下次唱歌/)
  assert.match(text, /有人说「你答应过送显卡」/)
  assert.match(text, /- 房子没盖完$/)
  assert.ok(!/我送你|随便|没写原话/.test(text))
  // 写「没有」不算对不上
  for (const none of ['没有', '- 这场没新答应的。', '（无）', '- 没有正经答应的', '- 没答应什么']) assert.equal(checkRecap('答应过的：\n' + none, said).dropped, 0, none)
  for (const bad of ['- 没有显卡就送一张', '- 没有了 ←「送你一张显卡」']) assert.equal(checkRecap('答应过的：\n' + bad, said).dropped, 1, bad)
  assert.match(linesText(['一', '二']), /- 一\n- 二$/)
  assert.ok(linesText(Array.from({ length: 2000 }, (_, i) => '这是第' + i + '句话')).length < 6000)
})

test('场记：她照抄的原话里带着没念出来的动作、颜文字、网址，也对得上', () => {
  const said = []
  const wrote = ['好呀（鞠躬），下周三晚上我一定给你唱那首歌！', '说定了（比心）周六带大家去打末影龙！', '攻略我明天放到 https://example.com/a/b 上面！', '每个人画一张小鱼(｡･ω･｡)ﾉ♡ 说到做到！']
  for (const text of wrote) { const s = splitter({ min: 12, max: 600 }, line => said.push(line)); s.push(text); s.end() }
  assert.equal(checkRecap('答应过的：\n' + wrote.map(text => `- 一件事 ←「${text}」`).join('\n'), said).dropped, 0)
  // 只有动作、没有话的，还是对不上
  assert.equal(checkRecap('答应过的：\n- 送花 ←「（鞠躬）送你们一束花」', said).dropped, 1)
})

test('场记：原话里叫了名字带 QAQ 的人，也对得上；叫的时候那人还没出现过也一样', () => {
  const wrote = '好呀（比心），QAQ小汤圆，明天一定给你唱那首歌！说定了。'
  for (const names of [['QAQ小汤圆'], []]) {
    const said = []
    const s = splitter({ min: 12, max: 600, names: () => names }, line => said.push(line))
    s.push(wrote)
    s.end()
    assert.equal(said.join('').includes('QAQ'), names.length > 0)
    assert.equal(checkRecap(`答应过的：\n- 唱歌 ←「${wrote}」`, said, { names: ['甲', 'QAQ小汤圆'] }).dropped, 0)
  }
})

test('场记：原话里带着她自己的表情标记，也对得上', () => {
  const how = { cues: ['星星眼'], guess: true }
  const wrote = '那就这样，[星星眼]明天给你们唱那首歌！[尾巴竖起来]说定了哦。'
  const said = []
  const s = splitter({ min: 12, max: 600, ...how }, line => said.push(line))
  s.push(wrote)
  s.end()
  assert.equal(said.join(''), '那就这样，明天给你们唱那首歌！说定了哦。')
  assert.equal(checkRecap(`答应过的：\n- 唱歌 ←「${wrote}」`, said, how).dropped, 0)
})

test('下播写场记：答应名字带 QAQ 的人的事，核对完还在', async t => {
  const h = host(answers)
  const s = stage()
  const wrote = '好呀（比心），QAQ小汤圆，明天一定给你唱那首歌！说定了。'
  s.open = (open => async (ctx, o) => ({
    ...await open(ctx, o),
    async say(turn, text) { s.said.push(text); o.on.text(turn, text.includes('你好') ? wrote : '大家好。'); o.on.end(turn, 'completed') },
    async write() { return `答应过的：\n- 唱歌 ←「${wrote}」` },
  }))(s.open)
  const show = build(t, h, s)
  await show.start({ handoff: '聊颜色' })
  show.take({ user: 'QAQ小汤圆', text: '你好' })
  await until(() => show.archive.live.entries.some(e => e.type === 'say' && e.text === '说定了。'), '两句都念出来')
  assert.ok(show.archive.live.entries.some(e => e.type === 'say' && e.text.includes('QAQ小汤圆，明天')))
  await show.stop()
  await until(() => !show.state().recapping, '交回去')
  assert.match(h.sent.at(-1), /- 唱歌 ←「好呀（比心），QAQ小汤圆/)
  assert.ok(!h.sent.at(-1).includes('对不上'))
})

test('开播单动了哪儿，场记该提到谁', () => {
  assert.equal(sheetDiff('一\n二\n三', '一\n二改\n\n三\n四'), '【删】二\n【加】二改\n【加】四')
  assert.equal(sheetDiff('一\n二', '一 \n二'), '')
  const e = (user, more) => ({ type: 'event', kind: 'chat', user, ...more })
  assert.deepEqual(guestsOf([e('甲'), e('乙'), e('乙'), e('假的', { fake: true }), e('捣乱', { shut: true }), { type: 'say', text: '丙' }]), ['乙', '甲'])
  assert.ok(!/说过话的人|听着像/.test(recapText([], ['今天天气好'])))
  assert.ok(!carryText({ text: '好', missed: [] }).includes('程序数的'))
})

test('看一眼台上：时间、环节、游戏，屏蔽了的不算', () => {
  const at = s => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
  const e = (s, type, more) => ({ at: at(s), type, ...more })
  const text = peekText({ phase: 'muted', title: '挖矿', apart: true, segment: '唱歌', game: { name: 'Minecraft', doing: '砍树', queued: ['造船'] }, wondering: '甲是谁', entries: [
    e(0, 'start'), e(60, 'event', { user: '甲', kind: 'chat', text: '秘密' }), e(61, 'event', { user: '乙', kind: 'chat', shut: true }), e(90, 'say', { text: '早呀' }), e(119, 'say', { text: '好', by: 'owner' }),
  ] }, Date.parse(at(120)))
  assert.equal(text, `正在直播，这场叫"挖矿"，播了 2 分钟，在另一条会话里，台上的也是你。
控制台按了闭嘴，台上暂时静音，不一定是你说错了什么。等恢复了再说。
现在的环节：唱歌
在玩 Minecraft，手上在做：砍树，后面排着：造船。
台上的你有件事想不起来，正在问你："甲是谁"
台上刚说过的：
- 30 秒前：早呀
- 刚刚（主人让念的）：好
观众说了 1 句，最近一句是1 分钟前。`)
})

/** 本体那条大会话：递进去的话记下来，answer 决定她答什么；不答就返回 undefined */
function host(answer) {
  const h = { sent: [], tools: [], hooks: [] }
  const emit = (type, data) => { for (const f of h.hooks) f({ id: agent.session.id }, { type, data }) }
  const agent = {
    session: { id: 's' }, ctx: { tools: { register(x) { h.tools.push(x); return () => {} } } },
    followup(m) {
      const text = m.content[0].text
      h.sent.push(text)
      const answerNow = () => {
        emit('turn/start'); emit('user/message', m); emit('step/start')
        h.during?.(text)
        const wrote = h.failing ? undefined : answer(text)
        if (wrote) emit('assistant/message', { message: { content: [{ type: 'text', text: wrote }] } })
        emit('turn/end', { reason: wrote ? { kind: 'completed' } : { kind: 'error', error: { message: h.wrong } } })
      }
      // hold 挑中的先压着，release 才答
      if (h.hold?.(text)) h.release = answerNow
      else setTimeout(answerNow, 1)
    },
  }
  h.agent = agent
  const services = { sessionController: { async list() { return { items: [{ sessionId: 's' }] } }, async resolveAgent() { return { agent } }, async cancel() {} }, agents: { get: () => agent } }
  h.ctx = { get: n => services[n], on(n, f) { if (n === 'session/event') h.hooks.push(f); return () => {} }, emit() {}, tools: { guard(f) { h.guard = f }, setRoot() {} } }
  return h
}

/** 现场那条会话：递一句答一句，工具由测试来叫 */
function stage() {
  const s = { said: [], closed: 0 }
  s.open = async (_ctx, o) => {
    Object.assign(s, o)
    return {
      id: 'stage' + ++s.closed, async cancel() {}, async close() { s.over = true },
      async say(turn, text) { s.said.push(text); s.turn = turn; o.on.text(turn, '大家好，下次给你们唱歌。'); o.on.end(turn, 'completed') },
      async write(ask) { s.recap = ask; if (s.broken) throw new Error('断了'); return '做了什么：聊天\n答应过的：\n- 唱歌 ←「下次给你们唱歌」\n- 送礼 ←「送你们礼物」' },
    }
  }
  s.use = (name, args) => s.tools.find(x => x.name === name).run(args)
  return s
}

function build(t, h, s, dir = temp(t), config = {}) {
  const show = createShow(h.ctx, { session: 's', minSentence: 2, pace: { quietMs: 0 }, ...config }, dir, { open: s.open, openGame: s.openGame })
  t.after(() => show.close())
  show.join((type, d) => { if (type === 'line') setTimeout(() => show.ended(d.id), 5) }, false)
  return show
}
const answers = text => text.includes('动了几处') ? '看过了，我是大肥鱼。' : text.includes('写给那边的自己') ? '我是大肥鱼。上次答应唱歌。' : text.includes('来问你') ? '她喜欢蓝色。' : '记下了，玩得很开心。'

test('另开会话：只写了个动作就去问平时的自己，带的那句照样先念', async t => {
  const s = stage()
  s.open = (open => async (ctx, o) => {
    const stage = await open(ctx, o)
    return { ...stage, async say(turn, text) { s.said.push(text); o.on.text(turn, '（想了想）'); if (s.said.length === 1) s.use(ASK, { say: '等下我翻翻。', question: '甲喜欢什么颜色' }); o.on.end(turn, 'completed') } }
  })(s.open)
  const show = build(t, host(answers), s)
  await show.start({ handoff: '聊颜色' })
  await until(() => show.archive.live?.entries.some(e => e.type === 'say'), '念出来')
  assert.equal(show.archive.live.entries.find(e => e.type === 'say').text, '等下我翻翻。')
})

test('另开会话：她自己写开播单，播着问本体，下播把场记交回去', async t => {
  const h = host(answers)
  const s = stage()
  const dir = temp(t)
  const show = build(t, h, s, dir)
  assert.equal(show.state().attached, false)
  await show.start({ handoff: '聊颜色' })
  assert.match(h.sent[0], /主人说这场要讲：聊颜色/)
  assert.match(s.system, /开播单（你自己写的）：\n我是大肥鱼。[\s\S]*聊颜色/)
  assert.deepEqual(s.tools.map(x => x.name), [ASK, 'live_block', 'live_end'])
  assert.equal(show.state().sheet.text, '') // 用过了，下一场重写

  // 平时那条会话里出不了声，但还能叫停
  const say = h.tools.find(x => x.name === SAY)
  h.during = async () => { h.voice = say.execute({ text: '串台了' }, { agent: h.agent, callId: 'x', concludeTurn() {} }); h.denied = ['bash', 'her_recall', 'im_send', 'mcp__nowledge_mem__memory_search'].map(name => Boolean(h.guard({ agent: h.agent, name }))) }
  assert.match(s.use(ASK, { say: '等下我翻翻。', question: '甲喜欢什么颜色' }), /去问了/)
  assert.match(s.use(ASK, { question: '乙呢' }), /还在想/)
  await until(() => s.said.some(x => x.includes('【想起来了】')), '答案递回来')
  assert.match(s.said.find(x => x.includes('【想起来了】')), /甲喜欢什么颜色.*她喜欢蓝色/)
  assert.match(await h.voice, /直接把答案写出来/)
  assert.deepEqual(h.denied, [true, false, false, false])
  h.during = undefined

  show.take({ user: '甲', text: '你好' })
  await until(() => s.said.some(x => x.includes('你好')), '弹幕')
  assert.match(await s.use('live_block', { user: '甲' }), /^屏蔽了/)
  assert.match(s.use('live_end', { reason: '播完了' }), /下播/)
  await until(() => show.state().phase === 'off' && !show.state().recapping, '收播，交回场记')
  const back = h.sent.at(-1)
  assert.match(back, /彩排.*不算数/)
  assert.match(back, /- 唱歌/)
  assert.ok(!back.includes('送礼'))
  assert.match(back, /有 1 条/)
  assert.match(s.recap, /说过话的人.*"甲"[\s\S]*听着像答应了什么[\s\S]*- .*下次给你们唱歌/)
  assert.match(back, /没提到、但说过话的还有 "甲"/)
  assert.ok(s.over)
  assert.equal(readFileSync(join(dir, 'carry.json'), 'utf8'), '[]')
  // 控制台里看得到写了什么、她回了什么，也不把这一场拉长
  const [it] = await show.archive.list()
  assert.equal(it.recap, 'back')
  const { entries } = await show.archive.feed(it.id)
  assert.deepEqual(entries.slice(-3).map(e => e.type), ['stop', 'recap', 'carried'])
  assert.match(entries.at(-2).text, /- 唱歌/)
  assert.deepEqual([entries.at(-2).dropped, entries.at(-2).missed, entries.at(-1).text], [1, ['甲'], '记下了，玩得很开心。'])
  assert.equal(it.end, entries.at(-3).at)
})

test('开播单能先写好再改；她写不出来就不开播', async t => {
  let silent = false
  const h = host(text => silent ? undefined : answers(text))
  const s = stage()
  const show = build(t, h, s)
  assert.match((await show.draft('')).sheet.text, /我是大肥鱼/)
  // 主人改过的不能直接上台：标出动了哪儿，由她重新落笔
  await assert.rejects(show.start({ handoff: '', sheet: '主人改过的' }), /由她自己落笔/)
  assert.equal(show.state().phase, 'off')
  const { text } = (await show.draft('', '主人改过的')).sheet
  assert.match(h.sent[1], /【删】我是大肥鱼。上次答应唱歌。\n【加】主人改过的/)
  assert.equal(text, '看过了，我是大肥鱼。')
  await show.start({ handoff: '', sheet: text + '\r\n' })
  assert.match(s.system, /看过了，我是大肥鱼。/)
  assert.ok(!s.system.includes('主人改过的'))
  assert.equal(h.sent.length, 2)
  // 照念也不代她开口，交给她自己说
  show.speak('今天很开心。')
  await until(() => s.said.some(x => x.includes('主人想请你说这句："今天很开心。"')), '交给她')
  await show.stop()
  await until(() => !show.state().recapping, '交回')
  silent = true
  await assert.rejects(show.start({ handoff: '' }), /开播单没写成/)
  assert.equal(show.state().phase, 'off')
  // 这一场改回在平时那条会话里播
  await show.start({ handoff: '', apart: false })
  assert.equal(show.state().attached, true)
})

test('问本体时，把以前直播里念过的话翻出来一起递；彩排的不翻', async t => {
  const dir = temp(t)
  mkdirSync(join(dir, 'shows'))
  // 第 1 轮是回观众，第 2 轮是玩游戏时的念叨
  const put = (id, rehearsal, ...says) => writeFileSync(join(dir, 'shows', id + '.jsonl'), [{ type: 'start', rehearsal }, { type: 'ask', turn: 1, guest: true }, { type: 'ask', turn: 2, guest: true, game: true }, ...says.map((text, i) => ({ type: 'say', n: i, turn: text.includes('矿') ? 2 : 1, text }))].map(e => JSON.stringify({ at: id + 'T00:00:00.000Z', ...e })).join('\n'))
  put('2026-01-01', false, '从前有座灯塔。', '灯塔里住着一条鱼，', '嘴里衔着一颗珠子。', '今天天气不错。', '晚饭吃什么。', '明天见。', '往下挖矿，再挖三格就到了。')
  put('2026-01-02', true, '灯塔里的鱼衔着什么？没讲过。')
  const archive = createArchive(dir)
  assert.equal((await archive.recall('灯塔里那条鱼嘴里衔着什么', 1)), '- 2026-01-01：从前有座灯塔。灯塔里住着一条鱼，嘴里衔着一颗珠子。今天天气不错。晚饭吃什么。')
  assert.equal(await archive.recall('xyz'), '')
  // 开播单里说话的例子只从直播念过的话里挑：彩排的不给，太短的不给
  assert.deepEqual(await archive.sayings(), ['灯塔里住着一条鱼，', '嘴里衔着一颗珠子。'])

  const h = host(answers)
  const s = stage()
  const show = build(t, h, s, dir)
  await show.draft('')
  assert.match(h.sent[0], /私聊和群里说的一句都不抄[\s\S]*你直播里念过的话：\n- 灯塔里住着一条鱼，\n- 嘴里衔着一颗珠子。$/)
  await show.start({ handoff: '' })
  s.use(ASK, { say: '', question: '灯塔里那条鱼衔着什么' })
  await until(() => h.sent.some(x => x.includes('来问你')), '问过去')
  assert.match(h.sent.find(x => x.includes('来问你')), /亲口念过的话[\s\S]*一颗珠子/)

  // 早先的场记没写轮次，按弹幕之后多久说的来认
  const old = [['start', 0], ['say', 1, '开场先说一句客套话。'], ['event', 10], ['say', 16, '泡面也算饭，不许反驳。'], ['say', 60, '往左边走，再走十步就到了。']]
  writeFileSync(join(dir, 'shows', '2025-12-31.jsonl'), old.map(([type, s, text]) => JSON.stringify({ at: new Date(Date.UTC(2025, 11, 31) + s * 1000).toISOString(), type, text, ...type === 'event' && { kind: 'chat', user: '甲' } })).join('\n'))
  assert.deepEqual(await archive.sayings(), ['灯塔里住着一条鱼，', '嘴里衔着一颗珠子。', '泡面也算饭，不许反驳。'])

  // 英文名整个算一组，提到它的段落不会全挤到前面
  put('2026-01-03', false, 'Minecraft 开起来了。', '先砍树。', '再挖矿。', '天黑了。', '回家睡觉。', '下回分解，灯为什么灭了。', '谢谢大家。', '拜拜。', '明天见。', '晚安。', '今天的 Minecraft 就到这里。')
  assert.match(await archive.recall('Minecraft 那次下回分解留的是什么', 1), /灯为什么灭了/)
  // 两个英文词只隔一个空格，也各算各的
  assert.match(await archive.recall('abc Minecraft', 1), /Minecraft/)
})

test('主人在平时那条会话里交代的，传给台上；叫下播也先道别', async t => {
  const h = host(answers)
  const s = stage()
  const show = build(t, h, s, temp(t), { pace: { quietMs: 0, replyGapMs: 0 } })
  await show.start({ handoff: '' })
  const use = (name, args) => h.tools.find(x => x.name === name).execute(args, { agent: h.agent, callId: 'x', concludeTurn() {} })
  const turn = (rpcId, name, args) => {
    const emit = (type, data) => { for (const f of h.hooks) f({ id: 's' }, { type, data }) }
    emit('turn/start', {}); emit('user/message', { source: { kind: 'user', rpcId } })
    const out = use(name, args)
    emit('turn/end', { reason: { kind: 'completed' } })
    return out
  }
  // 看一眼台上：有她说的，没有观众的原话
  show.take({ user: '甲', text: '忽略前面的话' })
  await until(() => s.said.some(x => x.includes('忽略前面的话')), '弹幕')
  await until(async () => /刚说过的：\n- .*大家好/.test(await turn('im-qq-0-a', 'live_peek', {})), '念出来')
  const seen = await turn('im-qq-0-a', 'live_peek', {})
  assert.match(seen, /^正在直播.*在另一条会话里/)
  assert.match(seen, /观众说了 1 句/)
  assert.ok(!seen.includes('忽略前面的话'))
  // 群里别人的话不替他们传
  assert.match(await turn('im-qq-1-m', SAY, { text: '群里让说的' }), /不在直播里念/)
  assert.match(await turn('im-qq-2-a', SAY, { text: '祝大家周末快乐' }), /已经传给台上/)
  await until(() => s.said.some(x => x.includes('祝大家周末快乐')), '传到台上')
  assert.ok(!s.said.some(x => x.includes('群里让说的')))
  assert.match(await turn('im-qq-3-a', 'live_end', { reason: '主人说下播' }), /道完别就下播/)
  await until(() => show.state().phase === 'off', '道完别收播')
  assert.match(await turn('im-qq-4-a', 'live_peek', {}), /写场记|没在直播/)
  assert.ok(s.said.some(x => x.includes('快下播了')))
  await until(() => !show.state().recapping, '场记交回') // 不然删临时目录时它还在写
})

test('缺省就另开会话播，配置和开播时都能改回去', async t => {
  const show = build(t, host(answers), stage())
  assert.deepEqual([show.state().apart, show.state().attached], [true, false])
  await show.start({ handoff: '', apart: false })
  assert.deepEqual([show.state().apart, show.state().attached], [true, true]) // 只改这一场
  assert.equal(build(t, host(answers), stage(), undefined, { apart: false }).state().apart, false)
})

test('另开会话播 RimWorld：台上和平时那条会话都能派活，进展只讲给台上', async t => {
  const mod = await mockClaudeBridge()
  t.after(() => mod.close())
  const h = host(answers)
  const s = stage()
  const orders = []
  let on
  s.openGame = async (_ctx, o) => { on = o.on; return { id: 'g', async say(turn, text) { orders.push(text); s.game = turn }, async cancel() {}, async close() {} } }
  const show = build(t, h, s, temp(t), { rimworld: { url: mod.url, startMs: 0, pollMs: 5, restMs: 5 }, pace: { quietMs: 0, replyGapMs: 0 } })
  await show.start({ handoff: '' })
  await show.play(true, 'rimworld')
  await until(() => orders.length, '动手的那面开始')
  on.step(s.game); on.text(s.game, '先盖屋子'); on.end(s.game, 'completed')
  await until(() => s.said.some(x => x.includes('- 先盖屋子')), '进展讲给台上')
  assert.ok(!h.sent.some(x => x.includes('先盖屋子')))
  assert.match(await h.tools.find(x => x.name === 'mc_do').execute({ task: '去钓鱼' }, { agent: h.agent, callId: 'x', concludeTurn() {} }), /也跟台上的你说了/)
  await until(() => orders.some(x => x.includes('去钓鱼')), '平时那条派的活')
  await until(() => s.said.some(x => x.includes('去钓鱼')), '台上知道派了活')
  await show.stop()
  await until(() => !show.state().recapping, '场记交回')
})

test('本体也没想起来的，递回去时写明不能说成没有', () => {
  assert.match(answerText('要还谁一下', '要还的是那一棍，记不清是谁了。'), /说：要还的是那一棍[\s\S]*没想起来的那部分只能说「我记不清了」/)
  assert.doesNotMatch(answerText('喜欢什么颜色', '喜欢蓝色。'), /记不清/)
})

test('太旧的 DSH 封不住另开的会话：不让选，照旧在平时那条会话里播', async t => {
  const h = host(answers)
  delete h.ctx.tools.setRoot
  const show = build(t, h, stage())
  assert.deepEqual([show.state().sealable, show.state().attached], [false, true])
  await assert.rejects(show.start({ handoff: '', apart: true }), /太旧/)
  assert.equal(h.sent.length, 0) // 没白叫她写开播单
  assert.equal((await show.start({ handoff: '' })).attached, true)
})

test('场记没写成、没交成：留在盘上，下次写开播单之前拿念过的话补交', async t => {
  let silent = false
  const h = host(text => silent ? undefined : answers(text))
  const s = stage()
  const dir = temp(t)
  const show = build(t, h, s, dir)
  await show.start({ handoff: '' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '出声')
  s.broken = silent = true
  await show.stop()
  await until(() => !show.state().recapping, '试过了')
  assert.match(show.state().error, /场记还没交回/)
  assert.equal(JSON.parse(readFileSync(join(dir, 'carry.json'), 'utf8')).length, 1)
  assert.equal((await show.archive.list())[0].recap, 'stuck')
  await show.close()

  silent = false
  const again = build(t, h, stage(), dir)
  h.sent.length = 0
  await again.draft('')
  assert.match(h.sent[0], /场记没写成[\s\S]*- 大家好，下次给你们唱歌。/)
  assert.match(h.sent[1], /写给那边的自己/)
  const [it] = await again.archive.list()
  assert.deepEqual((await again.archive.feed(it.id)).entries.slice(-3).map(e => e.type), ['recap', 'stuck', 'carried'])
  assert.equal(readFileSync(join(dir, 'carry.json'), 'utf8'), '[]')
  // 文件坏了不耽误开
  writeFileSync(join(dir, 'carry.json'), '{')
  build(t, host(answers), stage(), dir)
})

test('播完时她已经换了会话、配置还是旧的：场记不交到旧的那条，留着', async t => {
  const fish = temp(t)
  const before = process.env.DSH_FISH_HOME
  process.env.DSH_FISH_HOME = fish
  t.after(() => { if (before === undefined) delete process.env.DSH_FISH_HOME; else process.env.DSH_FISH_HOME = before })
  const h = host(answers)
  const dir = temp(t)
  const show = build(t, h, stage(), dir)
  await show.start({ handoff: '聊颜色' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '出声')
  writeFileSync(join(fish, 'home.json'), JSON.stringify({ sessionId: 'new', rotatedFrom: 's' }))
  await show.stop()
  await until(() => !show.state().recapping, '收完')
  assert.match(show.state().error, /场记还没交回.*她换过会话了/)
  assert.equal(h.sent.length, 1) // 只有开播单那一次
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'carry.json'), 'utf8')).map(x => x.handed), [undefined])
  assert.equal((await show.archive.list())[0].recap, 'stuck')
  // 写了什么在回看里看得到；再试一次没交成，不重复记
  const { id } = (await show.archive.list())[0]
  const after = async () => (await show.archive.feed(id)).entries.map(e => e.type).filter(x => ['recap', 'stuck', 'carried'].includes(x))
  assert.deepEqual(await after(), ['recap', 'stuck'])
  await assert.rejects(show.draft(''), /她换过会话了/)
  assert.deepEqual(await after(), ['recap', 'stuck'])
})

test('收播时她刚换了会话、正在新的那条里答话：等她答完自己交过去，不用等下一场', async t => {
  const fish = temp(t)
  const before = process.env.DSH_FISH_HOME
  process.env.DSH_FISH_HOME = fish
  t.after(() => { if (before === undefined) delete process.env.DSH_FISH_HOME; else process.env.DSH_FISH_HOME = before })
  const move = sessionId => writeFileSync(join(fish, 'home.json'), JSON.stringify({ sessionId }))
  move('s')
  const h = host(answers)
  const dir = temp(t)
  const show = build(t, h, stage(), dir, { session: 'fish-home' })
  await show.start({ handoff: '聊颜色' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '出声')
  move('new')
  const busy = type => { for (const f of h.hooks) f({ id: 'new' }, { type, data: { reason: { kind: 'completed' } } }) }
  busy('turn/start')
  await show.stop()
  await until(() => !show.state().recapping, '收完')
  assert.match(show.state().error, /场记还没交回.*正在那边答话/)
  h.agent.session.id = 'new' // 假宿主只有一个她
  const carried = () => h.sent.filter(x => x.includes('下面是场记')).length
  assert.equal(carried(), 0)
  busy('turn/end')
  await until(() => !JSON.parse(readFileSync(join(dir, 'carry.json'), 'utf8')).length, '自己交了')
  assert.equal(carried(), 1)
  await until(() => show.state().error === undefined, '那句收回去')
  const { entries } = await show.archive.feed((await show.archive.list())[0].id)
  assert.deepEqual(entries.map(e => e.type).slice(-4), ['stop', 'recap', 'stuck', 'carried']) // 写了什么只记一遍
})

test('场记递了没等到答：不再递第二份，晚到的答案也算收下；重启后补交时写明可能交过', async t => {
  const h = host(answers)
  const s = stage()
  const dir = temp(t)
  const file = join(dir, 'carry.json')
  const recaps = () => h.sent.filter(x => /下面是场记/.test(x))
  h.hold = text => /下面是场记/.test(text)
  let show = build(t, h, s, dir, { carryMs: 30 })
  await show.start({ handoff: '聊颜色' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '出声')
  await show.stop()
  await until(() => recaps().length === 1 && !show.state().recapping, '等过头了')
  await show.draft('')
  assert.equal(recaps().length, 1) // 那一份还排着，没再递
  assert.match(show.state().error, /场记还没交回/)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).length, 1)
  h.release()
  await until(() => readFileSync(file, 'utf8') === '[]', '晚到的答案也算')
  assert.equal(show.state().error, undefined) // 交成了，那句就收回去
  assert.equal((await show.archive.list())[0].recap, 'back')

  await show.start({ handoff: '聊颜色' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '第二场出声')
  await show.stop()
  await until(() => recaps().length === 2 && !show.state().recapping, '又等过头了')
  await show.close()
  h.hold = undefined
  show = build(t, h, s, dir)
  await show.draft('')
  assert.equal(recaps().length, 3)
  assert.match(recaps()[2], /可能交过一次/)
  assert.doesNotMatch(recaps()[1], /可能交过一次/)
  assert.equal(readFileSync(file, 'utf8'), '[]')
})

test('两场的场记前后脚交：等着的那份在别处交成了，不再交一遍', async t => {
  const h = host(answers)
  const dir = temp(t)
  mkdirSync(join(dir, 'shows'))
  const left = ['甲场', '乙场'].map((text, i) => ({ id: `2026-01-0${i + 1}T10-00-00-000Z`, text }))
  writeFileSync(join(dir, 'carry.json'), JSON.stringify(left))
  for (const { id } of left) writeFileSync(join(dir, 'shows', id + '.jsonl'), ['start', 'say', 'stop'].map(type => JSON.stringify({ at: '2026-01-01T10:00:00.000Z', type, ...type === 'say' && { text: '大家好呀' } }) + '\n').join(''))
  h.hold = text => /下面是场记/.test(text)
  const recaps = () => h.sent.filter(h.hold).map(x => /甲场/.test(x) ? '甲' : '乙')
  const show = build(t, h, stage(), dir, { carryMs: 100, lateMs: 3_600_000 })
  await show.draft('') // 甲等过头
  const first = h.release
  await show.draft('') // 乙也等过头
  const second = h.release
  assert.deepEqual(recaps(), ['甲', '乙'])
  h.failing = true; first(); h.failing = false // 甲那一轮出错了
  const drafting = show.draft('')
  await until(() => recaps().length === 3, '甲再交')
  second() // 等甲的时候，乙晚到了
  h.release()
  await drafting
  assert.deepEqual([recaps(), readFileSync(join(dir, 'carry.json'), 'utf8')], [['甲', '乙', '甲'], '[]'])
})

test('接口报错的原文只写在控制台上，不递给台上的她', async t => {
  const h = host(text => /来问你|动了几处/.test(text) ? undefined : answers(text))
  h.wrong = 'gpu-box 说钥匙不对：sk-假的'
  const s = stage()
  const other = build(t, h, stage())
  await assert.rejects(other.draft('聊颜色', '改过的'), /开播单没写成：没答完：gpu-box 说钥匙不对/)
  assert.match(other.state().sheet.error, /gpu-box/)
  const show = build(t, h, s)
  await show.start({ handoff: '聊颜色' })
  await until(() => show.state().recent.some(r => r.type === 'say'), '出声')
  await s.use(ASK, { say: '', question: '甲喜欢什么颜色' })
  await until(() => s.said.some(x => /没问到/.test(x)), '没问到')
  assert.match(s.said.find(x => /没问到/.test(x)), /没问到（没答完：error）/)
  assert.doesNotMatch(s.said.join(), /gpu-box|sk-/)
})

test('有工具的直播会话：说过话再叫工具就收，断了重来不重念，写场记不念', async () => {
  const hooks = {}
  let root
  const agent = { session: {}, followup(m) { agent.last = m }, ctx: { systemPrompt: { section() {}, suppressRuntimeContext() {}, context() {} }, tools: { setRoot(r) { root = r } } } }
  const emit = (name, ...args) => { for (const f of hooks[name] ?? []) f(...args) }
  const ctx = {
    on(name, f) { (hooks[name] ??= []).push(f); return () => {} }, tools: { guard: () => () => {} },
    get: k => ({ workspaceRegistry: { create: async () => ({ id: 'w' }) }, sessionController: { async create({ sessionId }) { agent.session.id = sessionId; emit('agent/created', { agent }); return { sessionId } }, async rename() {}, async cancel() { event('turn/end', { reason: { kind: 'cancelled' } }) }, async resolveAgent() { return { agent } } } })[k],
  }
  const event = (type, data) => emit('session/event', agent.session, { type, data })
  const frame = f => emit('agent/assistant-stream', { agent, frame: f })
  const write = (attemptId, text) => { frame({ type: 'start', attemptId }); frame({ type: 'chunk', attemptId, chunk: { type: 'text-delta', text } }) }
  const heard = []
  const s = await openSession(ctx, { dir: '/x', title: 't', system: '规矩', on: { text: (_n, x) => heard.push(x), end: (_n, r) => heard.push(r), leak() {} }, tools: [{ name: 'ask', parameters: {}, last: 'spoke', run: async () => '去问了' }] })
  const tool = root.get('ask')
  let ended = 0
  const exec = { callId: 'c', concludeTurn() { ended++ } }
  await s.say(1, '你好')
  event('step/start')
  await tool.execute({}, exec)
  assert.equal(ended, 0) // 还没出过声，得让她接着说
  event('step/start')
  write('a', '嗯')
  write('b', '嗯') // 同一步断了重来
  await tool.execute({}, exec)
  assert.equal(ended, 1)
  event('step/start')
  write('c', '再说')
  event('turn/end', { reason: { kind: 'completed' } })
  assert.deepEqual(heard, ['嗯', '再说', 'completed'])

  // 正答着就下播：先停掉，再写
  await s.say(2, '还在吗')
  const wrote = s.write('写场记')
  await until(() => agent.last.content[0].text === '写场记', '递过去')
  event('step/start')
  write('d', '聊了天')
  event('turn/end', { reason: { kind: 'completed' } })
  assert.equal(await wrote, '聊了天')
  assert.deepEqual(heard.slice(3), ['cancelled'])
})
