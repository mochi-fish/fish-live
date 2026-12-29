import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { attach, DO, END, PEEK, SAY, SHUT, TYPE } from '../attach.mjs'
import { fishDir, fishRoom, FOLLOW, sameSession } from '../room.mjs'
import { createShow } from '../show.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 500; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
/** 假的 dsh-fish 家目录，返回一个改写 home.json 的函数 */
function fishHome(t, home) {
  const dir = temp(t)
  const before = process.env.DSH_FISH_HOME
  process.env.DSH_FISH_HOME = dir
  t.after(() => { if (before === undefined) delete process.env.DSH_FISH_HOME; else process.env.DSH_FISH_HOME = before })
  const write = home => writeFileSync(join(dir, 'home.json'), typeof home === 'string' ? home : JSON.stringify(home))
  if (home) write(home)
  return write
}

/** 假的 DSH：几条会话，记下每条手上有哪些工具、话递给了谁。挂一件、摘一件都马上叫一次 h.changed，和真的一样 */
function host(...ids) {
  const hooks = {}
  const agents = new Map()
  const h = { prompts: [], sent: [], listed: ids }
  h.add = id => {
    const tools = new Map()
    const agent = {
      session: { id }, tools, followup(m) { h.sent.push([id, m]) },
      ctx: { tools: { register(x) {
        if (tools.has(x.name) || h.taken === x.name) throw new Error('重复挂了 ' + x.name)
        tools.set(x.name, x)
        h.changed?.()
        return () => { tools.delete(x.name); h.changed?.() }
      } } },
    }
    agents.set(id, agent)
    emit('agent/created', { agent })
    return agent
  }
  const emit = h.emit = (name, ...args) => { for (const f of hooks[name] ?? []) f(...args) }
  const sc = {
    async list() { return { items: h.listed.map(sessionId => ({ sessionId })) } },
    async prompt(r) { h.prompts.push(r) },
    async resolveAgent(id) { await h.slow; return { agent: agents.get(id) } },
    async cancel() {},
  }
  h.ctx = {
    get: n => ({ sessionController: sc, agents: { get: id => agents.get(id) } })[n], emit,
    on(name, f) { (hooks[name] ??= []).push(f); return () => {} },
    tools: { guard(f) { h.guard = f }, setRoot() {} },
  }
  h.event = (id, type, data = {}) => emit('session/event', { id }, { type, data })
  /** 起一轮，rpcIds 是引起它的几条消息 */
  h.turn = (id, ...rpcIds) => {
    h.event(id, 'turn/start')
    for (const rpcId of rpcIds) h.event(id, 'user/message', { source: { kind: 'user', rpcId } })
    h.event(id, 'step/start')
  }
  h.end = id => h.event(id, 'turn/end', { reason: { kind: 'completed' } })
  h.tools = id => [...agents.get(id).tools.keys()]
  h.allow = (id, name) => h.guard({ name, agent: agents.get(id) }) === undefined
  h.use = (id, name, args = {}) => agents.get(id).tools.get(name).execute(args, { name, agent: agents.get(id), concludeTurn() {} })
  for (const id of ids) h.add(id)
  return h
}
const ALL = [SAY, DO, TYPE, SHUT, END, PEEK]
const quiet = { speak: () => '没在播', end() {}, order: () => '去做了', type: () => '打了', leave: () => '收了', shut: () => '屏蔽了', peek: () => '看了' }

test('dsh-fish 的数据在哪：环境变量、指针文件、缺省位置', t => {
  const home = temp(t)
  assert.equal(fishDir({}, home), join(home, '.dsh-fish'))
  const root = join(home, '搬走了')
  writeFileSync(join(home, '.dsh-fish-location.json'), '\ufeff' + JSON.stringify({ root: ` ${root} ` }))
  assert.equal(fishDir({}, home), root)
  const other = join(home, 'other.json')
  writeFileSync(other, JSON.stringify({ root: join(home, '另一处') }))
  assert.equal(fishDir({ DSH_FISH_LOCATION: other }, home), join(home, '另一处'))
  assert.equal(fishDir({ DSH_FISH_HOME: join(home, '指定的'), DSH_FISH_LOCATION: other }, home), join(home, '指定的'))
  for (const bad of ['{', JSON.stringify({ root: 'relative/path' }), JSON.stringify({})]) {
    writeFileSync(join(home, '.dsh-fish-location.json'), bad)
    assert.equal(fishDir({}, home), join(home, '.dsh-fish'), bad)
  }
  const file = join(home, 'home.json')
  assert.deepEqual(fishRoom(file), { id: '', known: [] })
  writeFileSync(file, '{"sess')
  assert.equal(fishRoom(file), undefined) // 读到半截，不当成没有
  writeFileSync(file, JSON.stringify({ sessionId: 'b', rotatedFrom: 'a', pressureRoomIds: ['a', 'b', 3] }))
  assert.deepEqual(fishRoom(file), { id: 'b', known: ['a', 'a', 'b'] })
  assert.ok(sameSession('session-a', 'a') && sameSession('a', 'a') && !sameSession('a', 'b') && !sameSession('', ''))
})

test('session: fish-home 跟着她换会话：递弹幕、挂工具、守门同一刻换', async t => {
  const write = fishHome(t, { sessionId: 'session-a' })
  const h = host('session-a')
  const moved = []
  const a = attach(h.ctx, { sessionId: FOLLOW, cues: [], on: { ...quiet, moved: why => moved.push(why) } })
  assert.equal(a.id, 'session-a')
  assert.deepEqual(h.tools('session-a'), ALL)

  // dsh-fish 的次序：先建新会话，再写 home.json，再在新会话里叫醒她
  h.add('session-b')
  assert.deepEqual(h.tools('session-b'), [])
  write({ sessionId: 'session-b', rotatedFrom: 'session-a', pressureRoomIds: ['session-a', 'session-b'] })
  h.event('session-b', 'turn/start')
  assert.deepEqual([a.id, h.tools('session-a'), h.tools('session-b'), moved], ['session-b', [], ALL, [undefined]])
  h.end('session-b')

  await a.say(1, '你好', { guest: true })
  assert.equal(h.prompts[0].sessionId, 'session-b')
  h.turn('session-b', h.prompts[0].requestId)
  assert.ok(!h.allow('session-b', 'bash') && !h.allow('session-b', 'read')) // 观众那一轮，新会话里照样挡
  assert.ok(h.allow('session-b', SAY))
  assert.ok(h.allow('session-a', 'bash')) // 旧的不归这里管了
  h.end('session-b')
  a.close()
  assert.deepEqual(h.tools('session-b'), [])
})

test('播着、有话没答完、新会话正答到一半：都不换，旧会话的门照样守着', async t => {
  const write = fishHome(t, { sessionId: 'a' })
  const h = host('a', 'b')
  let live = true
  const a = attach(h.ctx, { sessionId: FOLLOW, cues: [], on: quiet, idle: () => !live })
  write({ sessionId: 'b' })
  h.turn('b', 'desk'); h.end('b')
  assert.equal(a.id, 'a') // 在播

  live = false
  await a.say(1, '你好', { guest: true })
  h.turn('b', 'desk'); h.end('b')
  assert.equal(a.id, 'a') // 弹幕递进去了还没答
  h.turn('a', h.prompts[0].requestId)
  h.turn('b', 'desk')
  assert.equal(a.id, 'a') // 正在答
  assert.ok(!h.allow('a', 'bash'))
  h.end('a')
  assert.equal(a.id, 'a') // b 答到一半：不知道那一轮是谁引起的
  h.end('b')
  assert.equal(a.id, 'b')
  assert.deepEqual([h.tools('a'), h.tools('b')], [[], ALL])

  // 递话要先打开会话，等的这一会儿也不换
  let open
  h.slow = new Promise(r => { open = r })
  const saying = a.say(2, '冷场了')
  write({ sessionId: 'a' })
  h.turn('a', 'desk'); h.end('a')
  assert.equal(a.id, 'b')
  open()
  await saying
  assert.deepEqual(h.sent.map(([id]) => id), ['b'])
})

test('home.json 读到半截当没变；会话没了就摘干净，回来了再挂', t => {
  const write = fishHome(t, { sessionId: 'a' })
  const h = host('a')
  const a = attach(h.ctx, { sessionId: FOLLOW, cues: [], on: quiet })
  write('{"sess')
  h.turn('a', 'desk'); h.end('a')
  assert.equal(a.id, 'a')
  write({})
  h.turn('a', 'desk'); h.end('a')
  assert.deepEqual([a.id, h.tools('a')], ['', []])
  write({ sessionId: 'c' }) // 还没打开的会话：等它起来再挂
  h.turn('a', 'desk'); h.end('a')
  assert.equal(a.id, 'c')
  h.add('c')
  assert.deepEqual(h.tools('c'), ALL)
})

test('写死的 id：她换过会话了就说清楚，故意指到别处的不误报', async t => {
  const write = fishHome(t)
  const h = host('a', 'b', 'mine')
  const check = sessionId => { const a = attach(h.ctx, { sessionId, cues: [], on: quiet }); return a.check().finally(a.close) }
  await check('a') // 没装 dsh-fish
  write({ sessionId: 'session-a', pressureRoomIds: ['a'] })
  await check('a') // 就是现在这条，带不带开头都算
  write({ sessionId: 'b', rotatedFrom: 'a' })
  await assert.rejects(check('a'), /换过会话了.*session: fish-home.*session: b/s)
  write({ sessionId: 'b', pressureRoomIds: ['session-a', 'b'] })
  await assert.rejects(check('a'), /换过会话了/)
  await check('mine') // 从来不是她那几条里的
  await check('b')
  await assert.rejects(check('没有这条'), /找不到.*复制 Session ID/s)
})

test('fish-home 接不上时说缺什么；没装 dsh-fish 不会抛在加载的时候', async t => {
  const write = fishHome(t)
  const h = host('a')
  const a = attach(h.ctx, { sessionId: FOLLOW, cues: [], on: quiet })
  assert.deepEqual([a.id, h.tools('a')], ['', []])
  await assert.rejects(a.check(), /没找到她平时那条会话.*home\.json.*装好 dsh-fish/s)
  write({ sessionId: 'a' })
  await a.check()
  assert.deepEqual(h.tools('a'), ALL)
  h.listed = []
  await assert.rejects(a.check(), /DSH 的列表里没有/)
  h.listed = ['a', 'b']
  await a.say(1, '你好', { guest: true })
  h.add('b')
  write({ sessionId: 'b' })
  await assert.rejects(a.check(), /刚换了一条新会话/)
  h.turn('a', h.prompts[0].requestId); h.end('a')
  await a.check()
  assert.equal(a.id, 'b')
})

test('控制台：起来以后自己看一眼那条会话，接不上一直写着，接上了就没了', async t => {
  const write = fishHome(t, { sessionId: 'b', rotatedFrom: 'a' })
  let h
  const show = config => {
    h = host('a', 'b')
    const s = createShow(h.ctx, { lateMs: 20, ...config }, temp(t))
    t.after(() => s.close())
    return s
  }
  const old = show({ session: 'a' })
  assert.equal(old.state().error, undefined)
  await until(() => old.state().error, '过一会儿自己看')
  assert.match(old.state().error, /换过会话了/)
  old.join(() => {}, false)
  await assert.rejects(old.start({ apart: false }), /换过会话了/)
  assert.equal(old.state().phase, 'off')

  const ok = show({ session: 'b' })
  await delay(60)
  assert.equal(ok.state().error, undefined)

  write({})
  const follow = show({ session: FOLLOW, apart: false })
  await until(() => follow.state().error, '没找到')
  write({ sessionId: 'b' })
  follow.join(() => {}, false)
  await follow.start({})
  assert.deepEqual([follow.state().error, follow.state().sessionId], [undefined, 'b'])
  write({ sessionId: 'a' })
  h.turn('a', 'desk'); h.end('a')
  assert.deepEqual(h.tools('a'), []) // 播着不换
  await until(() => h.sent.length, '开场那句递进去')
  h.event('b', 'turn/start'); h.event('b', 'user/message', h.sent[0][1]); h.end('b')
  await follow.stop()
  h.turn('b', 'desk'); h.end('b')
  assert.deepEqual([h.tools('a').length, h.tools('b')], [6, []]) // 下播了就跟过去
})

test('dsh-fish 来问：只在她这条会话上报，只报此刻真挂着的', t => {
  const write = fishHome(t, { sessionId: 'session-a' })
  const h = host('session-a', 'session-b')
  const a = attach(h.ctx, { sessionId: FOLLOW, cues: [], on: quiet })
  const ask = (sessionId, more) => {
    const got = []
    h.emit('dsh-fish/tools', { sessionId, add: (from, names) => got.push([from, names]), ...more })
    return got
  }
  assert.deepEqual(ask('session-a'), [['fish-live', ALL]])
  assert.deepEqual(ask('a'), [['fish-live', ALL]])
  for (const other of ['session-b', 'b', '', undefined]) assert.deepEqual(ask(other), [], String(other))
  // 问的那边没有 add、add 抛错、什么都没给，都不连累别人
  for (const bad of [undefined, null, {}, { sessionId: 'a' }, { sessionId: 'a', add() { throw new Error('坏了') } }]) assert.doesNotThrow(() => h.emit('dsh-fish/tools', bad))
  // 她换了会话，还没等到下一轮就来问：答的是新的那条
  write({ sessionId: 'session-b' })
  assert.deepEqual([ask('b'), ask('a')], [[['fish-live', ALL]], []])
  a.close()
  assert.deepEqual(ask('b'), [])
  // 会话没起来，工具没挂上，就不报
  const cold = host()
  attach(cold.ctx, { sessionId: 'x', cues: [], on: quiet })
  cold.emit('dsh-fish/tools', { sessionId: 'x', add: assert.fail })
})

test('工具一有变动 dsh-fish 就当场来问：换会话时不会挂两遍，问到的和挂着的一样', t => {
  const write = fishHome(t, { sessionId: 'a' })
  const h = host('a', 'b')
  let told
  h.changed = () => {
    told = {}
    for (const sessionId of ['a', 'b']) h.emit('dsh-fish/tools', { sessionId, add: (_from, names) => { told[sessionId] = names } })
  }
  const moved = []
  const a = attach(h.ctx, { sessionId: FOLLOW, cues: [], on: { ...quiet, moved: why => moved.push(why) } })
  assert.deepEqual([told, h.tools('a')], [{ a: ALL }, ALL])
  for (const [next, old] of [['b', 'a'], ['a', 'b'], ['b', 'a']]) {
    write({ sessionId: next })
    h.changed() // 别的插件动了工具
    assert.deepEqual([a.id, told, h.tools(next), h.tools(old)], [next, { [next]: ALL }, ALL, []])
  }
  assert.deepEqual(moved, [undefined, undefined, undefined])
  a.close()
  assert.deepEqual([told, h.tools('b')], [{}, []])
})

test('工具没挂上：说出来，挂了一半的摘干净；她的会话照样打得开，好了再挂', async t => {
  const write = fishHome(t, { sessionId: 'a' })
  const h = host('a')
  const moved = []
  const a = attach(h.ctx, { sessionId: FOLLOW, cues: [], on: { ...quiet, moved: why => moved.push(why) } })
  write({ sessionId: 'b' })
  h.listed = ['a', 'b']
  h.taken = TYPE
  h.add('b')
  assert.deepEqual([a.id, h.tools('b')], ['b', []])
  assert.match(moved.at(-1), /直播的工具没挂上：重复挂了 mc_chat/)
  await assert.rejects(a.check(), /直播的工具没挂上：重复挂了 mc_chat/)
  h.taken = undefined
  await a.check()
  assert.deepEqual(h.tools('b'), ALL)
})

test('群友、来客引起的那几轮碰不了直播；直播自己的、主人的照旧', async t => {
  fishHome(t)
  const h = host('s')
  const a = attach(h.ctx, { sessionId: 's', cues: [], on: quiet })
  const touch = [DO, TYPE, SHUT, END]
  const round = (ids, check) => { h.turn('s', ...ids); check(ids.join()); h.end('s') }
  const allowed = ids => round(ids, what => { for (const name of [...touch, 'im_send', 'compress']) assert.ok(h.allow('s', name), what + name) })
  const refused = ids => round(ids, what => {
    for (const name of touch) assert.match(h.guard({ name, agent: { session: { id: 's' } } }) ?? '', /别处来的消息/, what + name)
    for (const name of ['im_send', 'compress']) assert.ok(h.allow('s', name), what + name) // 这两个哪一轮都不拦
  })
  // 主人在桌面、QQ 上说的，她自己起头的
  allowed(['desk-1'])
  allowed(['sys-im-qq-1-1-a'])
  allowed(['im-qq-1-1-a'])
  allowed(['sys-after-1'])
  allowed(['sys-helper-reply-1-o'])
  allowed(['say-owner-20260101-1-1'])
  allowed([])
  // 别人说的、主人的话里夹着别人的、有人接话的、分不清谁在场的
  refused(['sys-im-qq-1-1-m'])
  refused(['im-telegram-1-1-m'])
  refused(['sys-im-qq-1-1-x'])
  refused(['sys-after-1-r'])
  refused(['sys-helper-reply-1'])
  refused(['desk-1', 'sys-im-qq-1-1-m']) // 主人那一轮里中途插进来的
  refused(['sys-im-live-1-1-m']) // 上一次启动时递的弹幕，这回没在播
  refused(['im-qq-1-1']) // 没写明是谁说的
  refused(['say-20260101-1-1']) // dsh-fish 的 /say 递进来的群聊、来客
  // 别家的桥，编号看不出来，递话之前说明过
  h.emit('dsh-fish/source', { rpcId: 'wx-1', scene: 'group' })
  h.emit('dsh-fish/source', { rpcId: 'wx-2', scene: 'private', guest: true })
  h.emit('dsh-fish/source', { rpcId: 'wx-3', scene: 'group', owner: true })
  h.emit('dsh-fish/source', { rpcId: 'wx-4', scene: 'private' })
  for (const bad of [undefined, null, {}, { guest: true }]) h.emit('dsh-fish/source', bad)
  refused(['wx-1'])
  refused(['wx-2'])
  allowed(['wx-3'])
  allowed(['wx-4'])
  assert.match(await (async () => { h.turn('s', 'sys-im-qq-1-1-m'); const out = await h.use('s', SAY, { text: '群友好' }); h.end('s'); return out })(), /没念出去/)

  // 直播递的弹幕、导播的话：照常
  await a.say(1, '你好', { guest: true })
  allowed([h.prompts.at(-1).requestId])
  await a.say(2, '冷场了')
  allowed([h.sent.at(-1)[1].source.rpcId])
  // 弹幕和群消息并进同一轮：按严的
  await a.say(3, '你好', { guest: true })
  refused([h.prompts.at(-1).requestId, 'sys-im-qq-1-1-m'])
})

test('没答成点了重试：是谁引起的照上一轮算；重启以前递的弹幕也按观众的话限', async t => {
  fishHome(t)
  const h = host('s')
  const a = attach(h.ctx, { sessionId: 's', cues: [], on: quiet })
  const retry = () => { h.event('s', 'turn/start'); h.event('s', 'user/message', { source: { kind: 'retry', rpcId: 'desk-r' } }); h.event('s', 'step/start') }
  await a.say(1, '你好', { guest: true })
  h.turn('s', h.prompts.at(-1).requestId); h.end('s')
  for (let i = 0; i < 2; i++) { // 连着点两次也一样
    retry()
    assert.ok(!h.allow('s', 'bash') && !h.allow('s', 'read'))
    for (const name of [SAY, DO, TYPE, SHUT, END, 'im_send', 'compress']) assert.ok(h.allow('s', name), name)
    h.end('s')
  }
  await a.say(2, '【游戏】…', { game: true })
  h.turn('s', h.sent.at(-1)[1].source.rpcId); h.end('s')
  retry(); assert.ok(!h.allow('s', 'bash')); h.end('s')
  h.turn('s', 'sys-im-qq-1-1-m'); h.end('s')
  retry()
  for (const name of [DO, TYPE, SHUT, END]) assert.ok(!h.allow('s', name), name)
  assert.match(await h.use('s', SAY, { text: '群友好' }), /没念出去/)
  h.end('s')
  const thought = a.think('问一句', { limited: true })
  await until(() => h.sent.at(-1)[1].source.rpcId.endsWith('-h1'), '递进去')
  h.turn('s', h.sent.at(-1)[1].source.rpcId); h.end('s')
  await assert.rejects(thought, /没答完/)
  retry(); assert.ok(!h.allow('s', 'bash') && h.allow('s', 'her_recall')); h.end('s')
  // 主人自己的那一轮，和他接着说的新话，不受上一轮连累
  h.turn('s', 'desk-1'); assert.ok(h.allow('s', 'bash')); h.end('s')
  retry(); assert.ok(h.allow('s', 'bash') && h.allow('s', DO)); h.end('s')

  h.turn('s', 'sys-im-live-1-9-m') // 号已经不在这边的账上
  assert.ok(!h.allow('s', 'bash') && h.allow('s', 'im_send'))
  h.end('s')
})

test('DSH 崩了再开，上次递的还排着：照当时的限，不会放开', async t => {
  fishHome(t)
  const before = host('s')
  const a = attach(before.ctx, { sessionId: 's', cues: [], on: quiet })
  a.think('场记，里面有观众的话', { limited: true, ms: 50 }).catch(() => {})
  a.think('主人打电话来了', { ms: 50 }).catch(() => {})
  await a.say(7, '【游戏】…', { game: true })
  await a.say(8, '【导播】开播了')
  await until(() => before.sent.length === 4, '递进去')
  const [recap, sheet, game, cue] = before.sent.map(([, m]) => m.source.rpcId)
  // 另起一份，账上什么都没有
  const h = host('s')
  attach(h.ctx, { sessionId: 's', cues: [], on: quiet })
  const allowed = (ids, name) => { h.turn('s', ...ids); const ok = h.allow('s', name); h.end('s'); return ok }
  assert.deepEqual([[recap], [recap, sheet], [sheet, recap], [game], [sheet], [cue]].map(ids => allowed(ids, 'bash')), [false, false, false, false, true, true])
  assert.ok(allowed([recap], 'her_recall') && allowed([recap], 'im_send'))
  // 另一条会话里来问的，答案不能在台上念出来，也不能在那一轮里派活、下播
  for (const id of [recap, sheet]) {
    h.turn('s', id)
    assert.match(await h.use('s', SAY, { text: '主人在电话里说的事' }), /没念出去.*另一条会话/)
    assert.match(await h.use('s', DO, { goal: '砍树' }), /没去做.*另一条会话/)
    assert.match(await h.use('s', END, { reason: '到点了' }), /没下播.*另一条会话/)
    h.end('s')
    // 没答成，主人点了重试，也一样
    h.event('s', 'turn/start'); h.event('s', 'user/message', { source: { kind: 'retry', rpcId: 'desk-r' } }); h.event('s', 'step/start')
    assert.match(await h.use('s', SAY, { text: '主人在电话里说的事' }), /没念出去.*另一条会话/)
    h.end('s')
  }
})

test('DSH 重开以后她住进新会话，旧的那条里排着的又跑起来：照样限；弹幕捎着游戏的按严的；点「重试」也认得', async t => {
  const write = fishHome(t, { sessionId: 'a' })
  const file = join(temp(t), 'rounds.json')
  const open = () => { const h = host('a', 'b'); return { h, a: attach(h.ctx, { sessionId: FOLLOW, cues: [], on: quiet, file }) } }
  const old = open()
  old.a.think('场记，里面有观众的话', { limited: true, ms: 50 }).catch(() => {})
  await old.a.say(7, '【游戏】…\n【直播间】…', { guest: true, game: true })
  await until(() => old.h.sent.length, '递进去')
  const recap = old.h.sent[0][1].source.rpcId
  const both = old.h.prompts[0].requestId
  const again = (h, id, kind = 'retry') => { h.event(id, 'turn/start'); h.event(id, 'user/message', { source: { kind, ...kind === 'retry' && { rpcId: 'desk-r' } } }); h.event(id, 'step/start') }
  globalThis[Symbol.for('fish-ledger/bridge-gate')] = true // 装了桥的门：普通弹幕那轮放得多一点，捎着游戏的不放
  t.after(() => { delete globalThis[Symbol.for('fish-ledger/bridge-gate')] })
  const strict = (h, id, what) => { assert.ok(!h.allow(id, 'bash') && !h.allow(id, 'telegram') && h.allow(id, 'im_send'), what); h.end(id) }

  const same = open().h // 还住在原来那条
  same.turn('a', both); strict(same, 'a', '弹幕捎着游戏')

  write({ sessionId: 'b', rotatedFrom: 'a' })
  const { h, a } = open()
  assert.equal(a.id, 'b')
  h.turn('a', recap)
  assert.ok(!h.allow('a', 'bash') && h.allow('a', 'her_recall'))
  assert.ok(h.allow('b', 'bash')) // 只限那一条
  h.end('a')
  h.turn('a', 'desk-1'); assert.ok(h.allow('a', 'bash')); h.end('a') // 主人自己说的不受连累
  h.turn('a', both); strict(h, 'a', '旧会话里的弹幕')

  // 观众那轮没答成，又重开一次：重试、自己接着跑，都还是观众引起的
  for (const kind of ['retry', 'session-auto-resume']) { const { h } = open(); again(h, 'a', kind); strict(h, 'a', kind) }
  write({ sessionId: 'a' })
  for (const kind of ['retry', 'session-auto-resume']) { const { h } = open(); again(h, 'a', kind); strict(h, 'a', kind) }
  const last = open().h
  last.turn('a', 'desk-2'); last.end('a')
  const owner = open().h
  again(owner, 'a'); assert.ok(owner.allow('a', 'bash')) // 上一轮是主人的，重试不限
  owner.end('a')
  // 主人用 /plan 起的那种没有编号，也算新的一轮，不受再上一轮连累；重试前面先来一条没编号的上下文，照样认得
  for (const id of ['a', 'b']) {
    owner.turn(id, both); strict(owner, id, '弹幕')
    owner.turn(id, undefined); assert.ok(owner.allow(id, 'bash')); owner.end(id)
    again(owner, id); assert.ok(owner.allow(id, 'bash'), '主人那轮重试 ' + id); owner.end(id)
    owner.turn(id, both); strict(owner, id, '弹幕')
    owner.event(id, 'turn/start')
    owner.event(id, 'user/message', { source: { kind: 'time-context' } })
    owner.event(id, 'user/message', { source: { kind: 'retry', rpcId: 'desk-r' } })
    strict(owner, id, '重试')
  }
  // 崩了重开，先跑完了排着的别的，再接着跑崩的时候那一轮：照崩的时候那一轮算
  for (const id of ['a', 'b']) {
    const { h } = open() // 崩的时候在答弹幕，后面排着主人一句
    h.turn(id, 'desk-3'); assert.ok(h.allow(id, 'bash')); h.end(id)
    again(h, id, 'session-auto-resume'); strict(h, id, '接着答弹幕 ' + id)
    h.turn(id, 'desk-4'); h.end(id)
    const { h: next } = open() // 崩的时候在做主人的活，后面排着场记
    next.turn(id, recap); assert.ok(!next.allow(id, 'bash')); next.end(id)
    again(next, id, 'session-auto-resume')
    assert.ok(next.allow(id, 'bash'), '接着做主人的活 ' + id)
    if (id === 'a') assert.doesNotMatch(await next.use(id, SAY, { text: '活干完啦' }), /另一条会话里的你/)
    next.end(id)
    // 没崩，是 DSH 把那条会话收起来了，后来才接着跑：照收起来时在跑的那一轮算，不照上次崩的时候
    const dispose = h => h.event(id, 'turn/end', { reason: { kind: 'aborted', reason: { kind: 'disposed' } } })
    next.turn(id, both); dispose(next)
    next.turn(id, 'desk-5'); next.end(id)
    again(next, id, 'session-auto-resume'); strict(next, id, '收起来时在答弹幕 ' + id)
    next.turn(id, 'desk-6'); dispose(next)
    again(next, id, 'session-auto-resume'); assert.ok(next.allow(id, 'bash'), '收起来时在做主人的活 ' + id); next.end(id)
  }
  // 写到一半出了岔子，原来那份还在
  const { h: crash } = open()
  crash.turn('a', both); crash.end('a')
  const saved = readFileSync(file, 'utf8')
  assert.match(saved, /"guest":true/)
  mkdirSync(file + '.tmp')
  crash.turn('a', 'desk-7'); crash.end('a')
  assert.equal(readFileSync(file, 'utf8'), saved)
  writeFileSync(file, '{')
  assert.doesNotThrow(open)
})

test('播着时递的那句丢了、一开头就出错：告诉导演接着走，说得出为什么', async t => {
  fishHome(t)
  const h = host()
  const agent = h.add('s')
  const queue = []
  agent.inbox = { nextTurn: queue, nextStep: [] }
  agent.followup = m => queue.push(m)
  const ended = []
  const a = attach(h.ctx, { sessionId: 's', cues: [], on: { ...quiet, end: (...x) => ended.push(x) }, idle: () => false })
  t.after(() => a.close())
  await a.say(1, '【导播】开播了')
  queue.shift() // 她闲着，主人在排队那里删掉：没有别的动静，也要发现
  await until(() => ended.length, '发现丢了')
  assert.deepEqual(ended, [[1, 'lost']])
  // 主人点了停：排着的停在那儿不动，导演先走；后来又轮到它，照样念得出去
  await a.say(5, '【导播】聊聊天气')
  h.turn('s', 'desk'); h.event('s', 'turn/end', { reason: { kind: 'aborted' } })
  assert.deepEqual(ended.splice(1), [[5, 'aborted']])
  h.turn('s', queue[0].source.rpcId); queue.shift(); h.end('s')
  assert.deepEqual(ended.splice(1), [[5, 'completed']])
  // 会话选的模型没了：话还没到她眼前，这一轮就完了
  const reason = { kind: 'error', error: { message: '没有 mock 这个模型：http://203.0.113.5:8000/v1 回了 404' } }
  await a.say(2, '【导播】冷场了')
  const asked = a.think('写张单子')
  asked.catch(() => {})
  await until(() => queue.length === 2, '递进去')
  h.event('s', 'turn/start'); queue.length = 0; h.event('s', 'turn/end', { reason })
  assert.deepEqual(ended[1], [2, '没有 mock 这个模型：某个地址 回了 404'])
  // 原文只给主人看：递给她的那句里没有，她在播，会念出去
  await assert.rejects(asked, err => err.message === '没答完：error' && /没有 mock 这个模型/.test(err.detail))
  // 主人那一轮出了错，排在后面的也停住了
  await a.say(3, '【导播】聊聊天气')
  h.turn('s', 'desk'); h.event('s', 'turn/end', { reason })
  assert.deepEqual([ended.length, ended[2][0], queue.length], [3, 3, 1])
})

test('递进去了却再也轮不到的（排着时被删了、会话收起来了）：马上说，不再占着，换会话照样跟过去', async t => {
  const write = fishHome(t, { sessionId: 'a' })
  const h = host('b')
  const agent = h.add('a')
  const queue = []
  agent.inbox = { nextTurn: queue, nextStep: [] }
  agent.followup = m => queue.push(m)
  h.listed = ['a', 'b']
  const a = attach(h.ctx, { sessionId: FOLLOW, cues: [], on: quiet })
  const lost = async (what, take) => {
    const asked = a.think('写张单子', { ms: 3000 })
    asked.catch(() => {})
    await until(() => queue.length, '递进去')
    h.turn('b', 'desk'); h.end('b') // 还排着：接着等
    assert.equal(await Promise.race([asked.catch(() => '不等了'), delay(20, '还在等')]), '还在等', what)
    take()
    await assert.rejects(asked, /没递到她眼前.*收起来了/, what)
  }
  await lost('收起来了', () => { h.event('a', 'turn/start'); queue.shift(); h.event('a', 'turn/end', { reason: { kind: 'blocked' } }) })
  await lost('被删了', () => { queue.shift(); h.turn('b', 'desk'); h.end('b') })
  // 等过头以后才被删的，也告诉一声，换会话不受影响
  let late
  await assert.rejects(a.think('写张单子', { ms: 20, late: ok => { late = ok } }), /等太久了/)
  write({ sessionId: 'b' })
  await assert.rejects(a.check(), /刚换了一条新会话.*继续发送队列/)
  assert.throws(() => a.here(), /刚换了一条新会话/)
  h.event('b', 'turn/start') // 旧的那条空了，她正在新的那条里答：不叫人去旧的那条里找
  queue.shift()
  assert.throws(() => a.here(), /正在那边答话。等她答完就好/)
  h.end('b')
  await a.check()
  assert.deepEqual([a.id, late], ['b', false])
  // 正答着的不算：刚从队里拿走，还没到她眼前
  write({ sessionId: 'a' })
  h.turn('b', 'desk'); h.end('b')
  assert.equal(a.id, 'a')
  const asked = a.think('写张单子')
  await until(() => queue.length, '递进去')
  const [m] = queue
  h.event('a', 'turn/start'); queue.shift()
  h.turn('b', 'desk'); h.end('b')
  h.event('a', 'user/message', m)
  h.event('a', 'assistant/message', { message: { content: [{ type: 'text', text: '写好了' }] } })
  h.end('a')
  assert.equal(await asked, '写好了')
})

test('翻记忆的那几轮：recall 里写的也放，只认全名，能跑命令、上网的写了也不放', async t => {
  fishHome(t)
  const run = async recall => {
    const h = host('s')
    const a = attach(h.ctx, { sessionId: 's', cues: [], on: quiet, recall })
    const thought = a.think('问一句', { limited: true })
    await until(() => h.sent.length, '递进去')
    h.event('s', 'turn/start'); h.event('s', 'user/message', h.sent[0][1])
    const allow = name => h.allow('s', name)
    return { h, allow, async done() { h.event('s', 'assistant/message', { message: { content: [{ type: 'text', text: '好' }] } }); h.end('s'); await thought } }
  }
  const plain = await run()
  assert.ok(plain.allow('her_recall') && !plain.allow('my_memory_search'))
  await plain.done()
  const more = await run(['my_memory_search', 'web_.*', '*', 'bash', 'read', 'grep', 'terminal_open', 'job_run', 'cua_run_code', 'web_fetch', 'send_message', 'schedule_create', 7, null])
  for (const name of ['her_recall', 'my_memory_search', 'im_send']) assert.ok(more.allow(name), name)
  for (const name of ['my_memory', 'my_memory_search2', 'web_fetch', 'bash', 'read', 'grep', 'terminal_open', 'job_run', 'cua_run_code', 'web_fetch', 'send_message', 'schedule_create']) assert.ok(!more.allow(name), name)
  await more.done()
  // 只管那几轮，弹幕那一轮不放
  const h = host('s')
  const a = attach(h.ctx, { sessionId: 's', cues: [], on: quiet, recall: ['my_memory_search'] })
  await a.say(1, '你好', { guest: true })
  h.turn('s', h.prompts[0].requestId)
  assert.ok(!h.allow('s', 'my_memory_search'))
  // 配置里写成一个名字也认
  const show = createShow(host('s').ctx, { session: 's', recall: 'my_memory_search' }, join(temp(t), 'x'))
  await show.close()
})
