import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createCall } from '../call/call.mjs'
import { createEars } from '../call/ears.mjs'
import { callHandler } from '../call/web.mjs'
import { apply } from '../index.mjs'
import { checkRequest, openSession } from '../session.mjs'
import { createShow } from '../show.mjs'
import { createVoice } from '../voice.mjs'
import { serve } from '../web.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 300; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-call-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const listen = async (t, handler) => {
  const server = createServer(handler)
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  return server.address().port
}

/** 够用的宿主：收件箱照 DSH 的脾气，刚递进来就取消的会放回队头 */
async function session(tools) {
  const hooks = {}
  const ends = []
  const h = { got: [], ends, slow: undefined }
  const on = (name, fn) => { (hooks[name] ??= []).push(fn); return () => {} }
  const event = (type, data) => { for (const f of hooks['session/event'] ?? []) f(agent.session, { type, data }) }
  const agent = {
    session: {}, ctx: { systemPrompt: { section() {}, suppressRuntimeContext() {}, context() {} }, tools: { setRoot(root) { h.root = root } } },
    inbox: { list: [], clear() { this.list = [] } },
    followup(m) { this.inbox.list.push(m); queueMicrotask(h.wake) },
  }
  // 醒来先拿收件箱里的第一句，过一会儿才真的进这一轮
  h.wake = () => {
    if (h.running || !agent.inbox.list.length) return
    const m = agent.inbox.list.shift()
    h.running = { m, timer: setTimeout(() => { h.running.entered = true; h.got.push(m.content[0].text); event('step/start', {}); event('user/message', m) }, 20) }
  }
  h.finish = kind => { h.running = undefined; event('turn/end', { reason: { kind } }) }
  const services = {
    workspaceRegistry: { create: async () => ({ id: 'w' }) },
    sessionController: {
      async create({ sessionId }) { agent.session.id = sessionId; for (const f of hooks['agent/created']) f({ agent }); return { sessionId } },
      async rename() {},
      async cancel() {
        if (!h.running) return
        const { m, timer, entered } = h.running
        clearTimeout(timer)
        if (!entered) agent.inbox.list.unshift(m)
        h.finish('aborted')
      },
      async resolveAgent() { await h.slow; return { agent } },
    },
  }
  const s = await openSession({ on, tools: { guard: () => () => {} }, get: k => services[k] }, {
    dir: '/x', title: 't', system: '规矩', place: '通话', tools, on: { text() {}, end: (turn, reason, more) => ends.push([turn, reason, more.entered]), leak: assert.fail },
  })
  return { h, s, ends }
}

test('刚递就取消：说清楚她没看到，下一句不会先去答旧的', async () => {
  const { h, s, ends } = await session()
  await s.say(1, '第一句')
  await delay(5)
  await s.cancel()
  assert.deepEqual(ends, [[1, 'aborted', false]])
  await s.say(2, '第二句')
  await until(() => h.got.length === 1, '进一轮')
  assert.deepEqual(h.got, ['第二句'])
  h.finish('completed')
  assert.deepEqual(ends[1], [2, 'completed', true])
  // 她已经看到了才取消的，算看到
  await s.say(3, '第三句')
  await until(() => h.got.length === 2, '进一轮')
  await s.cancel()
  assert.deepEqual(ends[2], [3, 'aborted', true])
})

test('还没递出去就取消：不递了，也会报完', async () => {
  const { h, s, ends } = await session()
  let go
  h.slow = new Promise(r => { go = r })
  const saying = s.say(1, '第一句')
  await s.cancel()
  go()
  await saying
  assert.deepEqual(ends, [[1, 'aborted', false]])
  await delay(40)
  assert.deepEqual(h.got, [])
  await s.say(2, '第二句')
  await until(() => h.got.length === 1, '进一轮')
})

test('取消时宿主自己补的工具结果放行，别的照拦', () => {
  const ask = result => checkRequest({ messages: [
    { role: 'system', content: '规矩' }, { role: 'assistant', content: [{ type: 'tool-call', id: 'a', name: 'ask_myself' }] },
    { role: 'tool', toolCallId: 'a', content: [{ type: 'text', text: result }] },
  ] }, { system: '规矩', sent: new Set(), allowed: new Set(['ask_myself']) })
  ask('Error: tool call aborted before dispatch')
  assert.throws(() => ask('主人的私聊'), /不是我们给的/)
})

test('语音队列：先别念下一句；还剩多久；清掉时说清念到哪句', async () => {
  const lines = []
  const v = createVoice({ tts: { engine: 'beep' }, emit: (type, d) => { if (type === 'line') lines.push(d) } })
  v.hold(true)
  v.add('一二三四五。')
  v.add('六七八九。')
  await delay(20)
  assert.equal(lines.length, 0)
  assert.deepEqual(v.left(), { current: undefined, ahead: 2200 })
  v.hold(false)
  assert.deepEqual(v.left(), { current: { id: '1', ms: 1200 }, ahead: 1000 })
  assert.deepEqual(v.clear(), { now: '一二三四五。', id: '1', ms: 1200, rest: ['六七八九。'] })
  assert.deepEqual(v.clear().rest, [])
})

test('听写：只连本机；没开、出错都说清楚；只有标点当没说', async t => {
  assert.throws(() => createEars({ url: 'http://example.com:17870/' }), /本机/)
  await assert.rejects(createEars({ url: 'http://127.0.0.1:1/' }).check(), /听写没开着/)
  let answer = [200, { text: ' 你好呀。 ' }]
  const got = []
  const port = await listen(t, async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    got.push(Buffer.concat(chunks).length)
    res.writeHead(answer[0]).end(JSON.stringify(answer[1]))
  })
  const ears = createEars({ url: `http://127.0.0.1:${port}/` })
  await ears.check()
  assert.equal(await ears.hear(Buffer.alloc(3200)), '你好呀。')
  assert.equal(got.at(-1), 3200)
  answer = [200, { text: '。' }]
  assert.equal(await ears.hear(Buffer.alloc(2)), '')
  answer = [500, { error: '坏了' }]
  await assert.rejects(ears.hear(Buffer.alloc(2)), /500：坏了/)
})

test('通话页：只认自己那把钥匙；别的网站发不进来；声音、文件都给得对', async t => {
  const dir = temp(t)
  const show = createShow({}, {}, join(dir, 'live'))
  const said = []
  const call = createCall({}, { tts: { engine: 'beep' } }, join(dir, 'call'), {
    desk: { think: async () => '我是大肥鱼。' }, ears: { async check() {}, hear: async pcm => pcm.toString() },
    open: async (_ctx, o) => ({ async say(turn, text) { said.push(text); o.on.text(turn, '喂，主人。'); o.on.end(turn, 'completed') }, async cancel() {}, async close() {} }),
  })
  t.after(() => Promise.all([call.close(), show.close()]))
  const free = createServer()
  await new Promise(r => free.listen(0, '127.0.0.1', r))
  const { port } = free.address()
  await new Promise(r => free.close(r))
  t.after(serve(show, port, assert.fail, undefined, call))
  const site = `http://127.0.0.1:${port}/fish-call/`
  const base = site + call.key + '/'
  await until(() => fetch(base).then(r => r.ok, () => false), '端口开了')
  for (const key of ['', 'x/', show.controlKey + '/', show.key + '/']) assert.equal((await fetch(site + key)).status, 404, key)
  const owner = { signal: { aborted: false }, principal: { kind: 'owner' } }
  const seen = {}
  await callHandler(call, show)({ method: 'GET', url: '/fish-call?a=1', headers: {} }, { writeHead(code, more) { Object.assign(seen, { code, ...more }); return this }, end() {} }, owner)
  assert.deepEqual(seen, { code: 302, location: 'fish-call/?a=1' }) // DSH 自己那个网址也一样
  const page = await fetch(site + call.key) // 漏了斜杠也打得开
  assert.equal(page.url, base)
  assert.equal((await fetch(`http://127.0.0.1:${port}/fish-live/stage/${show.key}?preview`)).url, `http://127.0.0.1:${port}/fish-live/stage/${show.key}/?preview`)
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.match(await page.text(), /和大肥鱼打电话/)
  for (const [name, type] of [['page.js', /javascript/], ['page.css', /css/], ['worklet.js', /javascript/], ['segment.js', /javascript/], ['vad.js', /javascript/], ['mic.js', /javascript/], ['vad.bin', /octet/], ['player.js', /javascript/], ['live2d.js', /javascript/]]) {
    const res = await fetch(base + name)
    assert.equal(res.status, 200, name)
    assert.match(res.headers.get('content-type'), type, name)
  }
  for (const name of ['call.mjs', '..%2Fpanel.html', 'page.html', 'constructor', 'lib/x.js']) assert.equal((await fetch(base + name)).status, 404, name)

  const post = (what, { body = '{}', type = 'application/json', ...headers } = {}) => fetch(base + what, { method: 'POST', body, headers: { 'content-type': type, ...headers } })
  assert.equal((await post('dial?seat=a', { origin: 'http://evil.example' })).status, 403)
  assert.equal((await post('dial?seat=a', { type: 'text/plain' })).status, 415)
  assert.equal((await post('listen?seat=a&n=1', { type: 'text/plain' })).status, 415)
  assert.equal(call.phase, 'off')
  assert.equal((await post('dial')).status, 400) // 没说是哪个网页
  assert.equal((await (await post('dial?seat=a')).json()).phase, 'ringing')
  await until(() => call.phase === 'live', '接通')
  const sound = await fetch(base + 'audio/1?seat=a')
  assert.equal((await sound.arrayBuffer()).byteLength, 5 * 0.2 * 24_000 * 2)
  assert.equal((await fetch(base + 'audio/1?seat=b')).status, 404)
  await post('ended/1?seat=a')
  await post('begin?seat=a&n=1')
  const heard = await (await post('listen?seat=a&n=1&ms=900', { body: '你好呀然后', type: 'application/octet-stream' })).json()
  assert.deepEqual(heard, { text: '你好呀然后', wait: 1400 })
  assert.deepEqual(await (await post('finish?seat=a&n=1&ms=900')).json(), { what: 'talk' })
  assert.equal(said.at(-1), '你好呀然后')
  assert.equal((await post('listen?seat=a&n=2', { body: Buffer.alloc(1_000_000), type: 'application/octet-stream' })).status, 413)
  assert.equal((await post('constructor?seat=a')).status, 404)
})

test('打电话和直播不能同时来；通话没配好不耽误直播', async t => {
  let engaged = true
  const show = createShow({}, {}, temp(t), { engaged: () => engaged })
  t.after(() => show.close())
  show.join(() => {}, false)
  await assert.rejects(show.start({ handoff: '聊天', confirm: true }), /正在打电话/)
  engaged = false
  await assert.rejects(show.start({ handoff: '聊天' }), /点过头/)

  const home = temp(t)
  const before = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => { if (before === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = before })
  const routes = {}
  const offs = []
  const ctx = {
    get: () => undefined, on: () => () => {}, effect: fn => offs.push(fn()), inject: (_names, fn) => fn(ctx), logger: () => ({ warn() {} }),
    webServer: { register: r => { routes[r.path] = r; return () => {} } },
  }
  apply(ctx, { call: {} }) // 没写 session
  t.after(() => { for (const off of offs) off?.() })
  assert.ok(!routes['/fish-call'])
  let body
  const res = { writeHead(code) { this.code = code }, end(text) { body = JSON.parse(text) } }
  await routes['/fish-live/panel'].handler({ method: 'GET', url: '/fish-live/panel/state', headers: {} }, res, { signal: { aborted: false }, principal: { kind: 'owner' } })
  assert.match(body.phone.error, /先在配置里写 session/)
})
