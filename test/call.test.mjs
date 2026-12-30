import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createCall } from '../call/call.mjs'
import { ASK, HANG, SHORT } from '../call/words.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 500; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
const calls = new WeakMap() // 每个测试开的电话：先关，再删目录
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-call-'))
  t.after(async () => {
    for (const call of calls.get(t) ?? []) await call.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

/**
 * 一套假的：本体 desk（answer 决定答什么）、现场会话（测试自己让她说话）、听写（声音就是那几个字）、网页。
 * 网页收到一句台词先不放完，测试叫 played() 才算放完；auto 时马上放完。
 */
function build(t, { config = {}, dir = temp(t), answer = () => '我是大肥鱼，在等主人。', auto = false, busy, now } = {}) {
  const w = { dir, asked: [], said: [], events: [], lines: [], cancels: 0, wrote: [] }
  const desk = {
    here() { if (w.moved) throw new Error('她换过会话了。') },
    async think(text, opts = {}) {
      w.asked.push(text)
      const got = await answer(text, opts)
      if (got instanceof Error) throw got
      return got
    },
  }
  const open = async (_ctx, o) => {
    w.o = o
    return {
      id: 'phone',
      async say(turn, text) { assert.ok(!w.turn, '上一轮还没完就递了'); w.turn = turn; w.said.push(text) },
      async cancel() { w.cancels++; const turn = w.turn; if (turn) setTimeout(() => { if (w.turn === turn) w.end('aborted') }, 3) },
      async write(text) { w.wrote.push(text); return w.recap ?? '聊了什么：天气\n答应过的：\n- 明天叫起床 ←「明天我叫你起床」\n- 送花 ←「我送你一束花」' },
      async close() { w.closed = true },
    }
  }
  w.end = (reason = 'completed', more = { entered: true }) => { const { turn } = w; w.turn = undefined; w.o.on.end(turn, reason, more) }
  w.say = text => { const { turn } = w; w.o.on.text(turn, text) }
  /** 她把这一轮说完 */
  w.reply = text => { w.say(text); w.end() }
  w.use = (name, args) => w.o.tools.find(x => x.name === name).run(args ?? {})
  w.call = createCall({}, { tts: { engine: 'beep' }, ...config }, dir, {
    desk, busy, open, ...now && { now }, ears: { async check() { if (w.deaf) throw new Error('听写没开着。') }, hear: async pcm => pcm.toString() },
  })
  calls.set(t, [...calls.get(t) ?? [], w.call])
  w.seat = 'a'
  w.join = (seat = 'a') => w.call.join(seat, (type, data) => {
    w.events.push([seat, type, data])
    if (type !== 'line') return
    w.lines.push(data)
    if (auto) setTimeout(() => w.call.ended(seat, data.id), 1)
  })
  w.leave = w.join()
  w.played = () => w.call.ended(w.seat, w.lines.at(-1).id)
  /** 等她的下一句开始放 */
  w.line = async text => { await until(() => w.lines.at(-1)?.text === text, '她说：' + text + '，实际：' + w.lines.at(-1)?.text); return w.lines.at(-1) }
  w.heard = type => w.events.filter(e => e[1] === type).map(e => e[2])
  let n = 0
  /** 主人说一句。at 是她正说到哪儿；part 是说到一半先送去听的 */
  w.talk = async (text, { at, part, ms = 900 } = {}) => {
    n++
    w.call.begin(w.seat, n, at)
    if (part) await w.call.listen(w.seat, n, Buffer.from(part), { ms: 700, at })
    await w.call.listen(w.seat, n, Buffer.from(text), { ms, at })
    return w.call.finish(w.seat, n, at, ms)
  }
  w.dial = async (hello = '喂，主人。') => {
    w.call.dial('a')
    await until(() => w.turn, '递招呼')
    w.reply(hello)
    await until(() => w.call.phase === 'live', '接通')
  }
  w.entries = () => readdirSync(join(dir, 'calls')).flatMap(f => readFileSync(join(dir, 'calls', f), 'utf8').trim().split('\n').map(x => JSON.parse(x)))
  return w
}

test('打一通：她写通话单，接通打招呼，一来一回，挂了把记录交回去', async t => {
  const w = build(t)
  await w.dial()
  assert.match(w.asked[0], /主人打电话来了/)
  assert.match(w.o.system, /通话单（你自己写的）：\n我是大肥鱼，在等主人。/)
  assert.equal(w.o.place, '通话')
  assert.deepEqual(w.o.tools.map(x => x.name), [ASK, HANG])
  assert.match(w.said[0], /【通话】接通了/)
  w.played()
  assert.deepEqual(await w.talk('今天过得怎么样？'), { what: 'talk' })
  assert.equal(w.said[1], '今天过得怎么样？')
  w.say('还行。')
  await delay(20)
  assert.equal(w.lines.length, 1) // 太短的先攒着，等够字数，或者说完
  w.end()
  await w.line('还行。')
  w.played()
  w.call.hangup('a')
  assert.equal(w.call.phase, 'off')
  await until(() => w.asked.length === 2, '交回去')
  assert.match(w.asked[1], /打了一通电话[\s\S]*你：喂，主人。\n主人：今天过得怎么样？\n你：还行。/)
  await until(() => !w.call.state('a').handing, '交完')
  assert.ok(w.closed)
  // 只留字，不留声音；别的用户读不到
  assert.deepEqual(readdirSync(join(w.dir, 'calls')).length, 1)
  if (process.platform !== 'win32') assert.equal(statSync(join(w.dir, 'call-key')).mode & 0o777, 0o600)
})

test('插话：说正事她马上住口，告诉她说到哪儿；应一声她接着说', async t => {
  const w = build(t)
  await w.dial('喂，主人你终于来了。我等了你好久好久了。')
  const line = await w.line('喂，主人你终于来了。')
  // 应一声：后面那句先等着，不掐
  w.call.begin('a', 100, { id: line.id, ms: 300 })
  w.call.ended('a', line.id)
  await delay(30)
  assert.equal(w.lines.length, 1) // 主人出声时不放下一句
  await w.call.listen('a', 100, Buffer.from('嗯嗯。'), { ms: 400 })
  assert.deepEqual(await w.call.finish('a', 100, undefined, 400), { what: 'ack' })
  const second = await w.line('我等了你好久好久了。')
  assert.equal(w.said.length, 1)
  assert.equal(w.heard('go').length, 1)
  // 插话：听到一半就掐了，不等说完
  w.call.begin('a', 101, { id: second.id, ms: 600 })
  await w.call.listen('a', 101, Buffer.from('那明天去不去'), { ms: 700, at: { id: second.id, ms: 1000 } })
  assert.equal(w.heard('stop').length, 1)
  assert.equal(w.said.length, 1) // 还没说完，先不递
  await w.call.listen('a', 101, Buffer.from('那明天去不去海边？'), { ms: 1200 })
  await w.call.finish('a', 101, undefined, 1200)
  assert.equal(w.said[1], '【通话】你说到「我等了你好」就被打断了，后面的「久好久了。」主人没听到。\n那明天去不去海边？')
  assert.equal(w.entries().find(e => e.type === 'amend' && e.cut).cut, '我等了你好')
})

test('两句之间插进来：前一句是听完了的，别说成一个字都没听到', async t => {
  const w = build(t)
  await w.dial('喂，主人你终于来了。我等了你好久好久了。')
  const line = await w.line('喂，主人你终于来了。')
  w.call.begin('a', 100, { id: line.id, ms: 1900 })
  w.played()
  await w.call.listen('a', 100, Buffer.from('你今天在干什么'), { ms: 900 })
  await w.call.finish('a', 100, undefined, 900)
  assert.equal(w.said[1], '【通话】你说到「喂，主人你终于来了。」就被打断了，后面的「我等了你好久好久了。」主人没听到。\n你今天在干什么')
})

test('只叫停：住口，不接话；下次说话时她知道', async t => {
  const w = build(t)
  await w.dial('喂，主人你终于来了。我等了你好久好久了。')
  const line = await w.line('喂，主人你终于来了。')
  assert.deepEqual(await w.talk('等一下。', { at: { id: line.id, ms: 1000 }, ms: 500 }), { what: 'stop' })
  await delay(30)
  assert.equal(w.said.length, 1)
  assert.equal(w.lines.length, 1)
  await w.talk('好了，你说。')
  assert.match(w.said[1], /就被打断了[\s\S]*主人叫你停：「等一下。」[\s\S]*\n好了，你说。$/)
  // 说到一半就听出来是叫停的，说完了也还是叫停
  w.reply('那我接着说，那条大鱼后来呀。')
  const next = await w.line('那我接着说，那条大鱼后来呀。')
  assert.deepEqual(await w.talk('别说了。', { at: { id: next.id, ms: 300 }, part: '别说' }), { what: 'stop' })
  await delay(30)
  assert.equal(w.said.length, 2)
})

test('只写了个动作就去问平时的自己：带的那句照样先念', async t => {
  const w = build(t, { answer: text => text.includes('来找你') ? new Promise(() => {}) : '我是大肥鱼。' })
  await w.dial()
  w.played()
  await w.talk('上次说的那本书叫什么')
  w.say('（歪着头想了想）')
  w.use(ASK, { say: '等下，我想想。', question: '上次聊的书名' })
  w.end()
  await w.line('等下，我想想。')
})

test('叫停以后答案回来了：也不开口，等主人说话，或者等到下一次提醒', async t => {
  let answer
  const w = build(t, { config: { pace: { idleMs: [600] } }, answer: text => text.includes('来找你') ? new Promise(r => { answer = r }) : '我是大肥鱼。' })
  await w.dial()
  w.played()
  await w.talk('上次说的那本书叫什么')
  w.use(ASK, { say: '等下，我想想。', question: '上次聊的书名' })
  w.end()
  const line = await w.line('等下，我想想。')
  assert.deepEqual(await w.talk('等一下。', { at: { id: line.id, ms: 200 } }), { what: 'stop' })
  answer('叫《鱼的一生》。')
  await delay(300)
  assert.equal(w.said.length, 2)
  await until(() => w.said.length === 3, '提醒')
  assert.match(w.said[2], /叫你停[\s\S]*鱼的一生[\s\S]*没说话了/)
})

test('还没说完她就开始想了：作废，两句并着递', async t => {
  const w = build(t)
  await w.dial()
  w.played()
  await w.talk('帮我想想明天')
  w.say('明天')
  await w.talk('明天吃什么好呢')
  assert.equal(w.cancels, 1)
  await until(() => w.said.length === 3, '重新递')
  assert.equal(w.said[2], '【通话】你刚才想的那几句还没出声，主人就接着说了，一个字都没听到。\n明天吃什么好呢')
  // 作废的那轮后面写的不念
  assert.ok(!w.lines.some(l => l.text.startsWith('明天')))
  // 太早取消、她根本没看到的，和下一句一起重新递
  await w.talk('还有后天的')
  w.end('aborted', { entered: false })
  await until(() => w.said.length === 4, '并起来递')
  assert.match(w.said[3], /明天吃什么好呢\n还有后天的$/)
})

test('咳一声、杂音：不打断，也不递；听不准的短声，等她念完再告诉她', async t => {
  const w = build(t)
  await w.dial('喂，主人你终于来了。我等了你好久好久了。')
  const line = await w.line('喂，主人你终于来了。')
  assert.deepEqual(await w.talk('', { at: { id: line.id, ms: 100 }, ms: 300 }), { what: 'none' })
  // 「嗯嗯」没听准，成了别的短字：也不打断
  assert.deepEqual(await w.talk('你点呢。', { at: { id: line.id, ms: 100 }, ms: 500 }), { what: 'ack' })
  // 没戴耳机，话筒收到她自己的声音
  assert.deepEqual(await w.talk('主人你终于来了', { at: { id: line.id, ms: 100 } }), { what: 'none' })
  w.call.begin('a', 50, undefined)
  w.call.drop('a', 50)
  assert.equal(w.heard('stop').length, 0)
  assert.equal(w.said.length, 1)
  w.played()
  await w.line('我等了你好久好久了。')
  assert.equal(w.said.length, 1)
  w.played()
  await until(() => w.said.length === 2, '念完再递')
  assert.match(w.said[1], /^【通话】[^\n]*没听准：「你点呢。」[^\n]*$/)
})

test('听到一半像是插话，听完发现是杂音：已经让她停了，请她接着说', async t => {
  const w = build(t)
  await w.dial('喂，主人你终于来了。我等了你好久好久了。')
  const line = await w.line('喂，主人你终于来了。')
  w.call.begin('a', 40, { id: line.id, ms: 300 })
  await w.call.listen('a', 40, Buffer.from('那个谁你过来'), { ms: 800, at: { id: line.id, ms: 400 } })
  await w.call.listen('a', 40, Buffer.from(''), { ms: 900 })
  assert.deepEqual(await w.call.finish('a', 40, undefined, 900), { what: 'none' })
  assert.match(w.said[1], /主人没听到。\n【通话】刚才那声是杂音/)
  w.reply('我说我等了你好久好久了。')
  await w.line('我说我等了你好久好久了。')
})

test('她问完了，主人答一声「嗯」就是回答', async t => {
  const w = build(t)
  await w.dial('要不要听我唱歌呀？')
  const line = await w.line('要不要听我唱歌呀？')
  assert.deepEqual(await w.talk('嗯。', { at: { id: line.id, ms: 1500 }, ms: 300 }), { what: 'talk' })
  await until(() => w.said.length === 2, '递过去')
  assert.equal(w.said[1], '嗯。') // 只剩一点点，让她念完，不算打断
  assert.equal(w.heard('stop').length, 0)
  w.reply('那我唱啦。')
  await delay(20)
  assert.equal(w.lines.length, 1)
  w.played()
  await w.line('那我唱啦。')
})

test('她还在问，主人就应了一声：等她问完，那声算回答', async t => {
  const w = build(t)
  await w.dial('要不要听我唱一首很长很长的歌呀？')
  const line = await w.line('要不要听我唱一首很长很长的歌呀？')
  assert.deepEqual(await w.talk('好呀。', { at: { id: line.id, ms: 500 }, ms: 300 }), { what: 'ack' })
  await delay(30)
  assert.equal(w.said.length, 1)
  w.played()
  await until(() => w.said.length === 2, '问完了再递')
  assert.equal(w.said[1], '好呀。')
  // 这声回答也要进记录：本体要看得到主人答应了
  assert.deepEqual(w.entries().filter(e => e.type === 'heard').map(e => e.text), ['好呀。'])
})

test('她问完又接着说别的，主人这时短短答了一声：等她念完就递；没问过话的不算', async t => {
  const w = build(t)
  await w.dial('你吃晚饭了吗？我刚刚一直在想这个事情来着。')
  await w.line('你吃晚饭了吗？')
  w.played()
  const line = await w.line('我刚刚一直在想这个事情来着。')
  assert.deepEqual(await w.talk('没有。', { at: { id: line.id, ms: 300 }, ms: 500 }), { what: 'ack' })
  assert.equal(w.said.length, 1)
  w.played()
  await until(() => w.said.length === 2, '念完了再递')
  assert.equal(w.said[1], '没有。')
  w.reply('那从前有一条很大很大的鱼，住在海里。它想去看看外面的世界，你要不要一起去？')
  const story = await w.line('那从前有一条很大很大的鱼，住在海里。')
  await w.talk('你点呢。', { at: { id: story.id, ms: 300 }, ms: 500 }) // 「嗯嗯」听岔了，她那时还没问
  w.played()
  await w.line('它想去看看外面的世界，你要不要一起去？')
  w.played()
  await until(() => w.said.length === 3, '拿不准的也递，说明白是她说话时插的')
  assert.match(w.said[2], /^【通话】[^\n]*「你点呢。」[^\n]*$/)
})

// 她说话时会冒出来的话。stop：再短也停下来听；reach：至少念完了要听到；calm：别打扰她，也不用递
const HEARD = {
  stop: '什么？ 什么 为什么？ 谁？ 哪个？ 几点？ 啥意思？ 怎么了？ 多少？ 贵吗？ 你呢？ 听不清。 没听清。 没听见。 听不懂。 再说一遍。 大声点。 小声点。 慢点。 太快了。 断了。 没声音了。 等会儿。 等我一下。 停一下。 别唱了。 不对。 不是。 错了。 说错了。 不要。 不想听。 才不是。 够了。 换一个。 烦死了。 好疼。 难受。 喂？ 在吗？ 听我说。 哎，等一下。 啊不是。 嗯不对。 哎别说了。 那个，停一下。 有没有。 几岁。 拜拜。 我挂了。 What? Why? Sorry? No.',
  reach: '三点。 3点。 明天。 两个。 妈妈来了。 门铃响了。 我到了。 水开了。 没电了。 没带。 在北京。 左边。 周三。 我饿了。 好累。 想你了。 气死了。 吓死我了。 我害怕。 无聊。 小鱼。 宝宝。 你好。 没有啊。 我去开门。 猫吐了。',
  calm: '嗯。 嗯嗯。 恩恩。 唉。 嗯哼。 哦哦。 啊。 对对对。 是啊。 好的。 好嘞。 可以可以。 没错。 确实。 也是。 那倒是。 就是说啊。 可不是嘛。 有道理。 说得也是。 我也觉得。 没问题。 懂了。 知道了。 了解。 这样啊。 原来如此。 怪不得。 我就说嘛。 真的吗？ 真的假的？ 是吗？ 不会吧。 天哪。 我的天。 哇塞。 好家伙。 太厉害了。 真棒。 不错不错。 太好了。 好有意思。 笑死我了。 好可爱。 真不容易。 哈哈。 哈哈哈哈哈。 哈哈哈哈哈哈哈哈哈哈哈哈哈哈哈。 对对对对对对对对对对对对对对。 嘿嘿。 噗哈哈。 然后呢？ 那后来呢？ 你继续。 你接着说。 别停啊。 我听着呢。 Yeah. Okay. Really? Wow. Haha.',
}
test('她在讲故事，主人插一句短的：问的、嫌的马上停，别的也不丢，应声不打扰。快慢三种语速', async t => {
  const wrong = []
  const one = async (kind, text, rate) => {
    const w = build(t)
    await w.dial()
    w.played()
    await w.talk('讲个故事')
    w.reply('从前海里住着一条很大很大的鱼。它每天都在睡觉。')
    await until(() => w.lines.length === 2, '开讲')
    const chars = [...text.replace(/[^\p{L}\d]/gu, '')]
    const ms = (/[a-z]/i.test(text) ? 1.5 : chars.length) * rate
    const at = { id: w.lines[1].id, ms: 1500 }
    w.call.begin('a', 100, at)
    // 说到 0.7 秒，网页会先送一截来听
    if (ms > 700) await w.call.listen('a', 100, Buffer.from(chars.slice(0, Math.floor(700 / rate)).join('')), { ms: 700, at })
    await w.call.listen('a', 100, Buffer.from(text), { ms, at })
    const { what } = await w.call.finish('a', 100, at, ms)
    const stopped = w.heard('stop').length > 0
    if (!stopped) for (const n of [2, 3]) { await until(() => w.lines.length === n, '下一句'); w.played() }
    // 光叫停的，等主人再开口才告诉她
    const told = what === 'stop' || w.said.slice(2).join('').includes(text)
    await w.call.close()
    if (kind === 'stop' ? !stopped || !told : kind === 'reach' ? !told : stopped || told) wrong.push(`${kind} ${text} ${rate}`)
  }
  for (const rate of [150, 200, 250]) await Promise.all(Object.entries(HEARD).flatMap(([kind, all]) => all.split(' ').map(text => one(kind, text, rate))))
  assert.deepEqual(wrong, [])
})

test('她还在往下写的时候插了几句短的：不停，写完念完一起递，也进记录', async t => {
  const w = build(t)
  await w.dial()
  w.played()
  await w.talk('讲个故事')
  w.say('从前海里住着一条很大很大的鱼，它每天都在睡觉。有一天')
  const line = await w.line('从前海里住着一条很大很大的鱼，它每天都在睡觉。')
  for (const text of ['水开了。', '三点。']) await w.talk(text, { at: { id: line.id, ms: 900 }, ms: 500 })
  assert.equal(w.heard('stop').length, 0)
  assert.equal(w.heard('go').length, 2) // 声音放回原来那么大
  w.reply('它醒过来了。')
  w.played()
  await w.line('有一天它醒过来了。')
  assert.equal(w.said.length, 2)
  w.played()
  await until(() => w.said.length === 3, '念完再递')
  assert.match(w.said[2], /「水开了。」[^\n]*\n【通话】[^\n]*「三点。」/)
  assert.deepEqual(w.entries().filter(e => e.type === 'heard').map(e => e.text), ['讲个故事', '水开了。', '三点。'])
})

test('她正念到「什么」，话筒收进来一声「什么」：是她自己的；别的时候说的才是主人问她', async t => {
  const w = build(t)
  await w.dial('你猜它给自己起了一个什么名字呀。它想了整整一个晚上才想好的呢。')
  const line = await w.line('你猜它给自己起了一个什么名字呀。')
  for (const ms of [500, 750]) assert.deepEqual(await w.talk('什么。', { at: { id: line.id, ms: 2100 }, ms }), { what: 'none' })
  assert.deepEqual(await w.talk('一个。', { at: { id: line.id, ms: 1700 }, ms: 400 }), { what: 'none' })
  assert.equal(w.heard('stop').length, 0)
  assert.deepEqual(await w.talk('什么？', { at: { id: line.id, ms: 300 }, ms: 400 }), { what: 'talk' })
  assert.equal(w.heard('stop').length, 1)
  assert.match(w.said[1], /\n什么？$/)
})

test('她念到「等一下」，话筒收进来一声「等一下」：不把自己叫停', async t => {
  const w = build(t)
  await w.dial('你先等一下，让我想想那本书叫什么来着。它讲的是海底的事。')
  const line = await w.line('你先等一下，让我想想那本书叫什么来着。')
  for (const text of ['等一下。', '你先等一下']) assert.deepEqual(await w.talk(text, { at: { id: line.id, ms: 600 }, part: '等一下', ms: 750 }), { what: 'none' })
  assert.equal(w.heard('stop').length, 0)
  assert.deepEqual(await w.talk('等一下。', { at: { id: line.id, ms: 3000 }, ms: 500 }), { what: 'stop' })
})

test('答案和主人应的那声一起到：都递给她', async t => {
  let back
  const w = build(t, { answer: text => text.includes('书名') ? new Promise(r => { back = r }) : '我是大肥鱼。' })
  await w.dial()
  w.played()
  await w.talk('上次那本书叫什么来着')
  w.use(ASK, { say: '', question: '书名' })
  w.reply('我去翻翻看哦，你先等我一下下好不好呀？')
  const line = await w.line('我去翻翻看哦，你先等我一下下好不好呀？')
  back('叫《海底两万里》')
  await delay(20)
  await w.talk('嗯。', { at: { id: line.id, ms: 300 }, ms: 300 })
  w.played()
  await until(() => w.said.length === 3, '一起递')
  assert.match(w.said[2], /海底两万里[\s\S]*\n嗯。$/)
})

test('主人用她问句里的字答话：不是回声；正放着的那句又收进来才是', async t => {
  const w = build(t)
  await w.dial('你晚上想吃火锅还是想吃烤鱼呀？我都可以的，反正听你的，你定就好了嘛。')
  await w.line('你晚上想吃火锅还是想吃烤鱼呀？')
  w.played()
  const line = await w.line('我都可以的，反正听你的，你定就好了嘛。')
  assert.deepEqual(await w.talk('反正听你的，你定就好', { at: { id: line.id, ms: 300 } }), { what: 'none' })
  assert.deepEqual(await w.talk('想吃火锅。', { at: { id: line.id, ms: 300 } }), { what: 'talk' })
})

test('招呼没出声，主人又只应了一声：不能把插件带倒', async t => {
  const w = build(t)
  w.call.dial('a')
  await until(() => w.turn, '递招呼')
  w.reply('……')
  await until(() => w.call.phase === 'live', '也算接通')
  await w.talk('你在干什么呢')
  w.say('没')
  await w.talk('嗯。')
  await until(() => w.said.length === 3, '补的那声也递')
  w.reply('……')
  await delay(300) // tick 看过一遍
  assert.equal(w.call.phase, 'live')
})

test('她在想、还没出声：短短一句「可以」、和她刚问的话差不多的，都是回答', async t => {
  const w = build(t)
  await w.dial('周末去海边玩好不好？')
  w.played()
  await w.talk('我想一下啊')
  assert.deepEqual(await w.talk('去海边玩。'), { what: 'talk' })
  await until(() => w.said.length === 3, '重新递')
  assert.deepEqual(await w.talk('可以。', { ms: 400 }), { what: 'talk' })
  await until(() => w.said.length === 4, '再递')
  assert.equal(w.said[3], '可以。')
})

test('她还在想的时候补一句短的：并上，不当成应声；叫停就不再递没看到的那句', async t => {
  const w = build(t)
  await w.dial()
  w.played()
  await w.talk('明天去哪玩')
  await w.talk('后天呢', { ms: 500 })
  await until(() => w.said.length === 3, '并上')
  assert.equal(w.said[2], '后天呢')
  await w.talk('等一下', { ms: 500 })
  w.end('aborted', { entered: false })
  await delay(400)
  assert.equal(w.said.length, 3)
  await w.talk('好了说吧')
  assert.match(w.said[3], /后天呢\n好了说吧$/)
})

test('去问平时的自己：不等，答案回来再递；没人说话才递', async t => {
  let answer
  const w = build(t, { answer: text => text.includes('来找你') ? new Promise(r => { answer = r }) : '我是大肥鱼。' })
  await w.dial()
  w.played()
  await w.talk('上次说的那本书叫什么')
  assert.match(w.use(ASK, { say: '等下，我想想。', question: '上次聊的书名' }), /交代过去了/)
  assert.match(w.use(ASK, { say: '', question: '别的' }), /还没好/)
  w.end()
  await w.line('等下，我想想。')
  assert.match(w.asked.at(-1), /上次聊的书名[\s\S]*主人：上次说的那本书叫什么/)
  answer('叫《鱼的一生》。')
  await delay(30)
  assert.equal(w.said.length, 2) // 她还在说，先不递
  w.played()
  await until(() => w.said.length === 3, '答案')
  assert.match(w.said[2], /【想起来了】[\s\S]*叫《鱼的一生》/)
})

test('她说要挂：道别念完才挂；这时主人又说话就不挂', async t => {
  const w = build(t)
  await w.dial()
  w.played()
  await w.talk('先这样，拜拜')
  w.say('好，拜拜主人。')
  w.use(HANG)
  w.end()
  const line = await w.line('好，拜拜主人。')
  await w.talk('等等，还有一件事没说', { at: { id: line.id, ms: 100 } })
  await until(() => w.said.length === 3, '又说')
  await delay(300)
  assert.equal(w.call.phase, 'live')
  w.say('嗯，拜拜啦。')
  w.use(HANG)
  w.end()
  await w.line('嗯，拜拜啦。')
  assert.equal(w.call.phase, 'live') // 还在念
  w.played()
  await until(() => w.call.phase === 'off', '挂了')
  assert.equal(w.heard('over')[0].why, undefined)
})

test('互相道别：主人也说「拜拜」，她照样念完就挂', async t => {
  const w = build(t)
  await w.dial()
  w.played()
  await w.talk('先这样，拜拜')
  w.use(HANG, { say: '好，拜拜主人，早点睡哦。' }) // 只调工具、没写正文的，道别在这里面
  w.end()
  const line = await w.line('好，拜拜主人，早点睡哦。')
  assert.deepEqual(await w.talk('拜拜。', { at: { id: line.id, ms: 300 } }), { what: 'ack' })
  assert.deepEqual(await w.talk('嗯。', { at: { id: line.id, ms: 2200 }, ms: 300 }), { what: 'ack' })
  assert.equal(w.call.phase, 'live')
  assert.equal(w.said.length, 2)
  w.played()
  await until(() => w.call.phase === 'off', '挂了')
})

test('她正道别，主人插了一句短的：念完先不挂，告诉她；「爱你」也是道别', async t => {
  const w = build(t)
  await w.dial()
  w.played()
  const bye = async () => { w.use(HANG, { say: '好，拜拜主人，早点睡哦。' }); w.end(); return w.line('好，拜拜主人，早点睡哦。') }
  await w.talk('先这样，拜拜')
  let line = await bye()
  await w.talk('钥匙呢。', { at: { id: line.id, ms: 300 }, ms: 500 })
  assert.equal(w.heard('stop').length, 0)
  w.played()
  await until(() => w.said.length === 3, '告诉她')
  assert.match(w.said[2], /电话还没挂[\s\S]*「钥匙呢。」/)
  await delay(300)
  assert.equal(w.call.phase, 'live')
  line = await bye()
  await w.talk('爱你。', { at: { id: line.id, ms: 300 }, ms: 400 })
  w.played()
  await until(() => w.call.phase === 'off', '挂了')
  assert.equal(w.said.length, 3)
})

test('主人回一句「掰掰」「好嘞拜拜」也是道别，照样念完就挂', async t => {
  for (const text of ['掰掰。', '88。', '好嘞拜拜。', '我先挂啦。']) {
    const w = build(t)
    await w.dial()
    w.played()
    await w.talk('先这样，拜拜')
    w.use(HANG, { say: '好，拜拜主人，早点睡哦。' })
    w.end()
    const line = await w.line('好，拜拜主人，早点睡哦。')
    assert.deepEqual(await w.talk(text, { at: { id: line.id, ms: 300 } }), { what: 'ack' }, text)
    w.played()
    await until(() => w.call.phase === 'off', '挂了')
    assert.equal(w.said.length, 2)
  }
})

test('她正道别，主人叫她接着说、追问一句：不挂，把话递给她；念到一半、快念完时都一样', async t => {
  for (const ms of [300, 1800]) {
    for (const text of ['你接着说。', '继续说。', '还有呢？', '别停。', '真的假的？', '不会吧？']) {
      const w = build(t)
      await w.dial()
      w.played()
      await w.talk('先这样，拜拜')
      w.use(HANG, { say: '好，拜拜主人，早点睡哦。' })
      w.end()
      const line = await w.line('好，拜拜主人，早点睡哦。')
      assert.deepEqual(await w.talk(text, { at: { id: line.id, ms } }), { what: 'talk' }, text + ms)
      w.played()
      await until(() => w.said.length === 3, '递给她')
      assert.match(w.said[2], new RegExp(`电话还没挂[\\s\\S]*${text}$`))
      await delay(30)
      assert.equal(w.call.phase, 'live', text + ms)
    }
  }
})

test('主人插了句短的，她还不知道就决定挂了：道完别先不挂，把那句递给她', async t => {
  for (const [first, told] of [['好的呀，那我就不拉着你说话了。', /电话还没挂[^\n]*\n【通话】[^\n]*「没带钥匙。」/], ['你家的大门锁好了没有呀？', /电话还没挂[^\n]*\n没带钥匙。$/]]) {
    const w = build(t)
    await w.dial()
    w.played()
    await w.talk('先这样吧')
    w.say(first + '你忙')
    const line = await w.line(first)
    await w.talk('没带钥匙。', { at: { id: line.id, ms: 300 }, ms: 600 })
    w.say('你的去吧。')
    w.use(HANG, { say: '拜拜主人。' })
    w.end()
    for (let n = 2; w.said.length < 3 && n < 6; n++) { w.played(); await until(() => w.said.length === 3 || w.lines.length > n, '接着念') }
    assert.match(w.said[2], told)
    assert.equal(w.call.phase, 'live')
  }
})

test('道别写在挂电话的那一句里：前面说过别的也照念；说过一样的不念两遍', async t => {
  for (const [text, say, more] of [['嗯嗯，今天聊得很开心', '早点睡，晚安，主人。', true], ['好呀，晚安主人，早点睡。', '晚安主人，早点睡哦。', false]]) {
    const w = build(t, { auto: true })
    await w.dial()
    await w.talk('先这样，拜拜')
    w.say(text)
    w.use(HANG, { say })
    w.end()
    await until(() => w.call.phase === 'off', '挂了')
    assert.deepEqual(w.lines.slice(1).map(x => x.text).join('|').includes(say), more, text)
  }
})

test('挂断那一刻：主人刚说完还没递的、她念到哪儿了，都进记录', async t => {
  const w = build(t)
  await w.dial('喂，主人。')
  w.played()
  await w.talk('今天有点累')
  w.reply('很久很久以前海里有一条很大很大的鱼。')
  const line = await w.line('很久很久以前海里有一条很大很大的鱼。')
  w.call.begin('a', 100, { id: line.id, ms: 700 })
  await w.call.listen('a', 100, Buffer.from('明天早上七点叫我起床，拜拜。'), { ms: 600 })
  w.call.hangup('a', { id: line.id, ms: 800 })
  await until(() => w.asked.length === 2, '交回去')
  assert.match(w.asked[1], /大的鱼。（说到「很久很久」被打断）\n主人：明天早上七点叫我起床，拜拜。/)
})

test('打到一半崩了：下次起来补交，时长照记录算', async t => {
  let at = Date.now()
  const dir = temp(t)
  const w = build(t, { dir, now: () => at })
  await w.dial()
  w.played()
  at += 4 * 60_000
  await w.talk('记得明天帮我查火车票')
  w.reply('好呀好呀，那我明天一早就去查查看。')
  const line = await w.line('好呀好呀，那我明天一早就去查查看。')
  await w.talk('还有机票也要', { at: { id: line.id, ms: 900 } })
  w.call.began('a', line.id, 1500) // 网页说「开始放了」的这一声晚到，不能把在哪儿被打断盖掉
  // 这时候盘上已经有它了。换一份插件接着交
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'carry.json'), 'utf8')).map(x => x.minutes), [undefined])
  assert.equal(w.call.state('a').handing, false) // 正在打的这通还不算
  const again = build(t, { dir })
  assert.equal(again.call.state('a').handing, true)
  await again.dial()
  again.played()
  again.call.hangup('a')
  await until(() => again.asked.some(x => x.includes('打了一通电话')), '补交')
  assert.match(again.asked.find(x => x.includes('打了一通电话')), /约 4 分钟[\s\S]*主人：记得明天帮我查火车票\n你：.+（说到「.+」被打断）\n主人：还有机票也要/)
})

test('语音中途断了：网页上看得到，她也知道是没念出来', async t => {
  let up = true
  const server = createServer((req, res) => {
    req.resume()
    if (!up && req.method === 'POST') return req.socket.destroy()
    res.writeHead(200, { 'content-type': 'audio/pcm' })
    res.end(Buffer.alloc(24_000))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const w = build(t, { config: { tts: { engine: 'openai', url: `http://127.0.0.1:${server.address().port}/` } } })
  await w.dial()
  w.played()
  up = false
  await w.talk('今天天气怎么样')
  w.reply('挺好的，出太阳了。')
  await until(() => /她的声音出不来/.test(w.heard('state').at(-1).error ?? ''), '网页上写着')
  await w.talk('喂。')
  assert.match(w.said[2], /^【通话】语音出了错[\s\S]*出太阳了[\s\S]*\n喂。$/)
  up = true
  w.reply('来啦来啦。')
  await w.line('来啦来啦。')
  await until(() => w.heard('state').at(-1).error === undefined, '好了就不写了')
})

test('没人说话：隔一阵提醒她一次，一次比一次久；她写「……」就不出声；太久了挂掉', async t => {
  const w = build(t, { config: { pace: { idleMs: [100, 200], giveUpMs: 900 } } })
  await w.dial()
  w.played()
  await until(() => w.said.length === 2, '第一次')
  assert.match(w.said[1], /没说话了/)
  w.reply('……')
  await until(() => w.said.length === 3, '第二次')
  w.reply('……')
  assert.equal(w.lines.length, 1)
  await until(() => w.call.phase === 'off', '挂掉')
  assert.equal(w.said.length, 3)
  assert.match(w.heard('over')[0].why, /太久没人说话/)
  // 主人一句没说，没什么好交的
  await delay(50)
  assert.equal(w.asked.length, 1)
})

test('网页刷新能接着说；关了就挂；换个网页接；两个网页不能同时打', async t => {
  const w = build(t, { config: { pace: { graceMs: 400 } } })
  await w.dial('喂，主人你终于来了。')
  assert.throws(() => w.call.dial('b'), /另一个页面/)
  assert.throws(() => w.call.dial('a'), /已经在打/)
  w.leave()
  w.leave = w.join()
  assert.equal(w.events.at(-1)[1], 'line') // 刷新回来，正在念的那句接着放
  // 主人说到一半刷新的：那句不等了，不然她一直不出声
  w.call.begin('a', 100, { id: w.lines.at(-1).id, ms: 100 })
  w.leave()
  w.leave = w.join()
  w.call.drop('a', 120) // 新开的网页报上来的：到现在没在说
  assert.deepEqual(await w.call.finish('a', 100), {})
  await delay(700)
  assert.equal(w.call.phase, 'live')
  // 别的网页看得到在打，拿不到内容，也插不了手
  const other = w.join('b')
  assert.equal(w.call.state('b').mine, false)
  assert.equal(w.call.line('b', w.lines.at(-1).id), undefined)
  w.call.hangup('b')
  assert.equal(w.call.phase, 'live')
  w.call.take('b')
  assert.deepEqual(w.events.filter(e => e[0] === 'a').at(-2)[1], 'moved')
  assert.equal(w.call.state('b').mine, true)
  other()
  await until(() => w.call.phase === 'off', '网页关了')
  assert.match(w.call.state('b').error, /网页关了/)
})

test('插件换版、改配置：请网页自己去连新的一份，DSH 不会替我们断开', async t => {
  const w = build(t)
  await w.dial()
  await w.call.close()
  assert.deepEqual(w.events.map(e => e[1]).filter(x => x === 'over' || x === 'bye'), ['over', 'bye'])
})

test('打不通：说清楚为什么，不留半截', async t => {
  const w = build(t, { answer: () => new Error('等太久了，她可能在忙别的。') })
  w.call.dial('a')
  await until(() => w.call.phase === 'off', '没接')
  assert.match(w.call.state('a').error, /她没接：等太久了/)
  // 以前写过的能顶上，但告诉她是什么时候写的
  writeFileSync(join(w.dir, 'sheet.json'), JSON.stringify({ at: Date.now() - 3_600_000, text: '旧的通话单' }))
  await w.dial()
  assert.match(w.o.system, /旧的通话单\n（这张是.+写的/)
  w.call.hangup('a')
  w.deaf = true
  w.call.dial('a')
  await until(() => w.call.phase === 'off', '听写没开')
  assert.match(w.call.state('a').error, /听写没开着/)
  const live = build(t, { busy: () => '正在直播，下播了再打。' })
  assert.throws(() => live.call.dial('a'), /正在直播/)
})

test('她答不上来：网页上说清楚，下一句照常', async t => {
  const w = build(t)
  await w.dial()
  w.played()
  await w.talk('在吗在吗')
  w.end('error')
  assert.match(w.heard('state').at(-1).error, /没答完：error/)
  await w.talk('听得到吗')
  assert.equal(w.said[2], '听得到吗')
  w.reply('听得到呀。')
  assert.equal(w.heard('state').at(-1).error, undefined) // 好了要告诉网页，不然红条一直挂着
  w.o.on.leak('测试')
  assert.equal(w.call.phase, 'off')
  assert.match(w.call.state('a').error, /隔离检查没过/)
})

test('断了马上重打：接着用刚才的通话单，带上最后几句', async t => {
  const w = build(t)
  await w.dial()
  w.played()
  await w.talk('刚说到周末去哪玩')
  w.call.hangup('a')
  await until(() => w.closed, '收了')
  w.turn = undefined
  await w.dial('刚才断了。')
  assert.equal(w.asked.filter(x => x.includes('写给那边的自己')).length, 1)
  assert.match(w.o.system, /最后说到：\n[\s\S]*主人：刚说到周末去哪玩/)
  assert.match(w.said.at(-1), /又打来了/)
})

test('断了重打，中间有一次没打通：照样记得刚才聊的；聊了很久的也接着用刚才那张单子', async t => {
  let at = Date.now()
  const w = build(t, { now: () => at })
  await w.dial()
  w.played()
  at += 20 * 60_000
  await w.talk('刚说到周末去哪玩')
  w.call.hangup('a')
  await until(() => w.closed, '收了')
  w.deaf = true
  w.call.dial('a')
  await until(() => w.call.phase === 'off', '没通')
  w.deaf = false
  w.turn = undefined
  await w.dial('刚才断了。')
  assert.equal(w.asked.filter(x => x.includes('写给那边的自己')).length, 1)
  assert.match(w.o.system, /主人：刚说到周末去哪玩/)
})

test('通话单还在写就重拨：等同一张，不请她再写', async t => {
  let write
  const w = build(t, { answer: () => new Promise(r => { write = r }) })
  w.deaf = true
  w.call.dial('a')
  await until(() => w.call.phase === 'off', '听写没开')
  w.deaf = false
  w.call.dial('a')
  await delay(20)
  write('刚写好的通话单')
  await until(() => w.turn, '接了')
  assert.equal(w.asked.length, 1)
  assert.match(w.o.system, /刚写好的通话单/)
})

test('聊久了告诉她几点了', async t => {
  let at = Date.now()
  const w = build(t, { now: () => at })
  await w.dial()
  w.played()
  await w.talk('现在几点')
  assert.equal(w.said[1], '现在几点')
  w.reply('刚接的电话呀。')
  await w.line('刚接的电话呀。')
  w.played()
  at += 6 * 60_000
  await w.talk('那现在呢')
  assert.match(w.said[2], /^【通话】现在是.+。\n那现在呢$/)
})

test('长的一通：她自己写记录，答应过的要对得上原话；没交成的下次再交', async t => {
  let down = true
  const dir = temp(t)
  const answer = text => !text.includes('打了一通电话') ? '我是大肥鱼。' : down ? new Error('没答完') : '记下了。'
  const w = build(t, { dir, answer })
  await w.dial('喂，明天我叫你起床。')
  w.played()
  for (let i = 0; i < 2; i++) {
    await w.talk('讲个长故事')
    const from = w.lines.length
    w.reply('很久很久以前，海里有一条很大很大的鱼。'.repeat(SHORT / 40))
    await until(() => w.lines.length > from, '开始讲')
    while (w.lines.length < from + SHORT / 40) { w.played(); await delay(1) } // 一句一句放完
    w.played()
  }
  w.call.hangup('a')
  await until(() => /还没交给/.test(w.call.state('a').error ?? ''), '没交成')
  assert.equal(w.wrote.length, 1)
  assert.ok(existsSync(join(dir, 'carry.json')))
  await w.call.close()
  // 下次打完一起交
  down = false
  const again = build(t, { dir, answer })
  await again.dial()
  again.played()
  await again.talk('又是我呀')
  again.call.hangup('a')
  await until(() => again.asked.filter(x => x.includes('打了一通电话')).length === 2, '两份都交')
  await until(() => !again.call.state('a').handing, '交完')
  assert.equal(again.call.state('a').error, undefined)
  const [old] = again.asked.filter(x => x.includes('打了一通电话'))
  assert.match(old, /可能交过一次[\s\S]*明天叫起床[\s\S]*有 1 条/)
  assert.ok(!old.includes('送花'))
})

test('挂了马上开播：平时那条会话可能就在台上，记录等下播再交', async t => {
  let live
  const w = build(t, { busy: () => live })
  await w.dial()
  await w.talk('体检结果出来了')
  live = '正在直播，下播了再打。'
  w.call.hangup('a')
  await until(() => w.closed, '挂断')
  await delay(20)
  assert.equal(w.asked.length, 1) // 只有通话单
  assert.equal(w.call.state('a').handing, true)
})

test('她换过会话了：电话打不通，说怎么改；打到一半才换的，记录留着，好了再交', async t => {
  const w = build(t)
  writeFileSync(join(w.dir, 'sheet.json'), JSON.stringify({ at: Date.now(), text: '旧的那条写的。' }))
  w.moved = true
  w.call.dial('a')
  await until(() => w.call.phase === 'off', '没接通')
  assert.match(w.call.state('a').error, /^她换过会话了/)
  assert.deepEqual([w.asked, w.said], [[], []])

  w.moved = false
  await w.dial()
  w.played()
  await w.talk('明天记得提醒我交房租')
  w.moved = true
  w.call.hangup('a')
  await until(() => /还没交给平时的她.*她换过会话了/.test(w.call.state('a').error), '说没交成')
  const left = () => JSON.parse(readFileSync(join(w.dir, 'carry.json'), 'utf8'))
  assert.deepEqual([w.asked, left().map(x => x.handed)], [[], [undefined]]) // 没递出去，不能记成递过

  // 改好配置，插件重新起来：一分钟后自己交，不用再打一通
  await w.call.close()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const again = build(t, { dir: w.dir })
  assert.equal(again.asked.length, 0)
  t.mock.timers.tick(60_000)
  t.mock.timers.reset()
  await until(() => again.asked.length === 1, '补交')
  assert.match(again.asked[0], /明天记得提醒我交房租/)
  await until(() => !left().length, '交完')
})

test('记录递过去等过头，后来又被删了：过一会儿再交一份；自己重试的结果，开着的网页也看得到', async t => {
  let late
  const expired = () => Object.assign(new Error('等太久了，她可能在忙别的。'), { expired: true })
  const w = build(t, { answer: (text, opts) => !text.includes('打了一通电话') ? '我是大肥鱼。' : late ? '记下了。' : (late = opts.late, expired()) })
  await w.dial()
  w.played()
  await w.talk('明天记得提醒我交房租')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const turns = async () => { for (let i = 0; i < 50; i++) await new Promise(setImmediate) }
  const sent = () => w.asked.filter(x => x.includes('打了一通电话')).length
  w.call.hangup('a')
  await turns()
  assert.equal(sent(), 1)
  t.mock.timers.tick(300_000) // 还排在她那边：不再递一份
  await turns()
  assert.equal(sent(), 1)
  late(false)
  w.moved = true
  t.mock.timers.tick(300_000)
  await turns()
  assert.match(w.heard('state').at(-1).error, /还没交给平时的她.*她换过会话了/)
  w.moved = false
  t.mock.timers.tick(300_000)
  await turns()
  t.mock.timers.reset()
  assert.deepEqual([sent(), w.heard('state').at(-1).error, w.heard('state').at(-1).handing], [2, undefined, false])
})

test('两通的记录前后脚交：等着的那份在别处交成了，不再交一遍', async t => {
  const dir = temp(t)
  mkdirSync(join(dir, 'calls'))
  const at = Date.now()
  const left = ['甲事', '乙事'].map((text, i) => ({ id: 'c' + i, at, minutes: 3, text }))
  writeFileSync(join(dir, 'carry.json'), JSON.stringify(left))
  for (const { id } of left) writeFileSync(join(dir, 'calls', id + '.jsonl'), JSON.stringify({ at: new Date(at).toISOString(), type: 'heard', n: 1, text: '在吗' }) + '\n')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const turns = async () => { for (let i = 0; i < 50; i++) await new Promise(setImmediate) }
  const given = [] // 一份一份递过去的：[哪通, 怎么答]
  const w = build(t, { dir, answer: (text, opts) => new Promise(r => given.push([/甲事/.test(text) ? '甲' : '乙', r, opts])) })
  t.mock.timers.tick(60_000); await turns()
  given[0][1](Object.assign(new Error('等太久了，她可能在忙别的。'), { expired: true })); await turns()
  t.mock.timers.tick(300_000); await turns() // 甲还排在她那边，先交乙
  given[0][2].late(false)
  t.mock.timers.tick(300_000); await turns() // 乙还等着，甲又交一次
  assert.deepEqual(given.map(x => x[0]), ['甲', '乙', '甲'])
  given[1][1]('记下了。'); await turns()
  given[2][1]('记下了。'); await turns()
  t.mock.timers.tick(300_000); await turns()
  t.mock.timers.reset()
  assert.deepEqual([given.length, readFileSync(join(dir, 'carry.json'), 'utf8'), w.call.state('a').error], [3, '[]', undefined])
})

test('pace 里只写了键没写值：当没写；定时器里出了错只挂这一通，不往外抛', async t => {
  const w = build(t, { config: { pace: { idleMs: null, giveUpMs: null, endMs: null } } })
  assert.equal(w.call.state('a').pace.endMs, 600)
  await w.dial()
  w.played()
  await delay(700) // 够它看两三次「多久没人说话了」
  assert.equal(w.call.phase, 'live')

  const bad = build(t, { config: { pace: { get idleMs() { return new Proxy([], { get() { throw new Error('坏了') } }) } } } })
  await bad.dial()
  bad.played()
  await until(() => bad.call.phase === 'off', '挂断')
  assert.equal(bad.call.state('a').error, '出错了，挂了：坏了')
})
