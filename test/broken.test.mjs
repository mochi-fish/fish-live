import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { PLAYER } from '../game.mjs'
import { apply } from '../index.mjs'
import { loadModel } from '../live2d.mjs'
import { createMaicraft } from '../maicraft.mjs'
import { RIM_PLAYER } from '../rimworld.mjs'
import { browse, createServices } from '../services.mjs'
import { ttsOf } from '../show.mjs'

// 缺东西、写错了的时候：照样能用的要能用，用不了的要说清哪里不对、怎么补。

const owner = { signal: { aborted: false }, principal: { kind: 'owner' } }
const until = async (ok, what) => {
  for (let i = 0; i < 500; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function setEnv(t, name, value) {
  const before = process.env[name]
  process.env[name] = value
  t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before })
}

/** 起插件。have 是宿主有的服务，缺了哪个就不进 inject 的回调，和真的一样 */
function boot(t, config, { have = ['webServer', 'sessionController', 'workspaceRegistry', 'systemPrompt', 'tools', 'agents', 'llm'] } = {}) {
  setEnv(t, 'DSH_HOME', temp(t))
  const offs = []
  t.after(() => { for (const off of offs.reverse()) off?.() })
  const h = { routes: {}, warned: [], offs }
  t.mock.method(console, 'warn', text => h.warned.push(text))
  const services = { webServer: { register(r) { h.routes[r.path] = r; return () => {} } }, tools: { guard: () => () => {}, setRoot() {} }, agents: { list: () => [], get() {} } }
  const ctx = {
    get: name => have.includes(name) ? services[name] ?? {} : undefined,
    on: () => () => {}, emit() {},
    logger: () => ({ warn() {} }), // 宿主的 logger 不往终端写
    effect(fn) { offs.push(fn()) },
    inject(names, fn) { if (names.every(n => have.includes(n))) fn(ctx) },
    ...services,
  }
  apply(ctx, config)
  /** 问面板一句。body 不写就是 GET */
  h.ask = async (action, body, peer = owner) => {
    const res = { writeHead(code) { this.code = code }, end(text) { this.text = String(text) } }
    const req = { method: body ? 'POST' : 'GET', url: '/fish-live/panel/' + action, headers: { host: '127.0.0.1:1', 'content-type': 'application/json' }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } }
    await h.routes['/fish-live/panel'].handler(req, res, peer)
    return { code: res.code, ...JSON.parse(res.text) }
  }
  return h
}
const ROUTES = ['/fish-live/panel', '/fish-live/relay', '/fish-live/stage']
const listen = async (t, port = 0) => {
  const server = createServer((_req, res) => res.end('别人的'))
  await new Promise(done => server.listen(port, '127.0.0.1', done))
  t.after(() => { server.closeAllConnections(); server.close() })
  return server.address().port
}

test('配置没写对：面板还在，说清哪里不对，一样只给主人看', async t => {
  const bad = { tts: { engine: 'breeze', url: 'http://127.0.0.1:1/' } }
  const h = boot(t, bad)
  assert.deepEqual(Object.keys(h.routes), ['/fish-live/panel'])
  assert.equal(h.routes['/fish-live/panel'].auth, 'required')
  for (const ask of [h.ask('state'), h.ask('start', { handoff: 'x' })]) {
    const { code, error } = await ask
    assert.equal(code, 500)
    assert.match(error, /直播没起来：用 Breeze 要写 tts\.refAudio.*改好配置，重启 DSH/)
  }
  // 直接用浏览器打开控制台的，看到的是一句话
  const res = { writeHead(code, headers) { Object.assign(this, { code, type: headers['content-type'] }) }, end(text) { this.text = text } }
  await h.routes['/fish-live/panel'].handler({ method: 'GET', url: '/fish-live/panel/', headers: { host: '127.0.0.1:1' } }, res, owner)
  assert.deepEqual([res.code, res.type], [500, 'text/plain; charset=utf-8'])
  assert.match(res.text, /^直播没起来：用 Breeze/)
  for (const peer of [null, { signal: { aborted: false }, principal: { kind: 'guest' } }, { signal: { aborted: true }, principal: { kind: 'owner' } }]) {
    const { code, error } = await h.ask('state', undefined, peer)
    assert.deepEqual([code, error], [403, '仅 DSH 主人可用。'])
  }
  assert.match(h.warned.join(), /直播没起来/)
})

test('配置里只写了键没写值：当没写，照常起来', async t => {
  const h = boot(t, { tts: null, pace: null, bili: null, minecraft: null, blocked: null, services: null, port: null, session: null, recall: null, persona: null, live2d: null })
  assert.deepEqual(Object.keys(h.routes).sort(), ROUTES)
  const state = await h.ask('state')
  assert.deepEqual([state.code, state.engine, state.error, state.services.error], [200, 'beep', undefined, undefined])
  assert.deepEqual(h.warned, [])
  // 写了 tts、里面一样都没写值，也一样；写了一部分的，照样说缺什么
  for (const tts of [{}, { engine: null }, { engine: '', url: null, body: null }]) {
    const { engine, error } = await boot(t, { tts }).ask('state')
    assert.deepEqual([engine, error], ['beep', undefined], JSON.stringify(tts))
    assert.equal(ttsOf(tts).engine, 'beep') // 电话用的也是这一份
  }
  assert.match((await boot(t, { tts: { engine: null, bufferMs: 500 } }).ask('state')).error, /tts\.url 没写对/)
  assert.equal(ttsOf({ url: 'http://127.0.0.1:1/' }).engine, undefined) // 只写 url 的，按 OpenAI 那种接口用
})

test('配了通话，services 又没写成列表：照样说哪里不对', async t => {
  const h = boot(t, { call: {}, services: { id: 'obs' } })
  const { code, services } = await h.ask('state')
  assert.deepEqual([code, services.error], [200, 'services 要写成一个列表。'])
})

test('port 写错、被占着：别的照常，控制台里写着为什么；不去打开别人的网页', async t => {
  for (const port of [70000, -1, 1.5, 'abc', true]) {
    const h = boot(t, { port })
    assert.deepEqual(Object.keys(h.routes).sort(), ROUTES, String(port))
    const { code, error } = await h.ask('state')
    assert.equal(code, 200)
    assert.match(error, /port 没写对.*1 到 65535/, String(port))
    assert.ok(error.includes(JSON.stringify(port)))
  }
  const taken = await listen(t)
  const h = boot(t, { port: taken })
  await until(async () => (await h.ask('state')).error, '被占了')
  const { error } = await h.ask('state')
  assert.match(error, new RegExp(`^${taken} 端口被别的程序占着.*port 换一个数`))
  assert.match(h.warned.join(), /占着/)
  // 同一个端口上可能是另一份 DSH，钥匙还一样：不能打开它的控制台，也不能把电话打到那边去
  for (const action of ['browse', 'phone']) {
    const opened = await h.ask(action, {})
    assert.deepEqual([opened.code, opened.error], [400, error], action)
  }
  // 写成字符串的数字也认
  const free = await listen(t).then(() => 39_900 + Math.floor(Math.random() * 90))
  const ok = boot(t, { port: String(free) })
  await until(() => fetch(`http://127.0.0.1:${free}/`).then(r => r.status === 404, () => false), '开起来了')
  assert.equal((await ok.ask('state')).error, undefined)
})

test('宿主缺服务：等过 15 秒把缺的写进日志，只写一次；齐了、卸载了就不写', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = boot(t, {}, { have: ['tools', 'agents', 'llm', 'sessionController', 'workspaceRegistry', 'systemPrompt'] })
  assert.deepEqual(h.routes, {})
  t.mock.timers.tick(14_000)
  assert.deepEqual(h.warned, [])
  t.mock.timers.tick(60_000)
  assert.equal(h.warned.length, 1)
  assert.match(h.warned[0], /等宿主的 webServer。.*带网页界面的 profile/)

  const gone = boot(t, {}, { have: [] })
  for (const off of gone.offs.splice(0)) off?.()
  const fine = boot(t, {})
  t.mock.timers.tick(20_000)
  assert.deepEqual([gone.warned, fine.warned], [[], []])
})

test('没有 ps：说清楚缺什么，不去开第二份；有了就接着看', { skip: process.platform === 'win32' && '用的是 tasklist' }, async t => {
  const dir = temp(t)
  const path = process.env.PATH
  setEnv(t, 'PATH', temp(t))
  const mark = join(dir, '开过')
  const s = createServices([{ id: 'obs', check: 'process:fish-live-没有这个', command: [process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, '')`] }], dir, { every: 20 })
  t.after(() => s.close())
  s.start('obs')
  const it = () => s.state().items[0]
  await until(() => it().error, '说出来')
  assert.match(it().error, /查不了进程：这台机器上没有 ps。装上 procps/)
  await delay(100)
  assert.ok(!existsSync(mark))
  process.env.PATH = path
  await until(() => existsSync(mark), '查得了就去开')
  assert.doesNotMatch(it().error ?? '', /查不了/)
  await until(() => JSON.parse(readFileSync(join(dir, 'obs.json'), 'utf8')).pid === undefined, '它退出了')
})

test('打开网页：没开成就说，说的时候不带钥匙；一直不退的当开了', { skip: process.platform === 'win32' && '用的是 rundll32' }, async t => {
  const bin = temp(t)
  setEnv(t, 'PATH', bin)
  const key = 'k'.repeat(32)
  const url = `http://127.0.0.1:39611/fish-live/control/${key}/`
  const fake = body => { for (const name of ['xdg-open', 'open']) writeFileSync(join(bin, name), '#!/bin/sh\n' + body, { mode: 0o755 }) }
  const why = async () => {
    const err = await browse(url).then(() => assert.fail('该说没开成'), e => e)
    assert.match(err.message, /打不开浏览器/)
    assert.ok(err.message.includes('http://127.0.0.1:39611/fish-live/control/<钥匙>/') && !err.message.includes(key), err.message)
    return err.message
  }
  assert.match(await why(), /这台机器上没有 (xdg-)?open/)
  fake('exit 3')
  await why()
  fake('exit 0')
  await browse(url)
  fake('exec /bin/sleep 1')
  const at = Date.now()
  await browse(url, { waitMs: 50 })
  assert.ok(Date.now() - at < 900)
  // 通话页另有一把钥匙，在另一个文件里
  fake('exit 3')
  await assert.rejects(browse(`http://127.0.0.1:39611/fish-call/${key}/`), err => err.message.includes('/fish-call/<钥匙>/') && err.message.includes('fish-call/call-key') && !err.message.includes(key))
})

/** 侧栏控制台里的「直播」：假的 React，只把画出来的东西摆成树 */
function settings(state, { desktop, states = [] } = {}) {
  const opened = []
  const asked = []
  const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() })
  const values = [...states]
  const box = vm.createContext({
    ...desktop && { dshDesktop: {} }, setTimeout, clearTimeout, URLSearchParams,
    fetch: async (...args) => { asked.push(args[0]); return { ok: true, json: async () => ({}) } },
    window: { open: (...args) => { opened.push(args) }, __ModuleLoader__: { load({ factory }) {
      const { apply } = factory(() => ({ createElement: h, useEffect() {}, useRef: current => ({ current }), useState: first => [values.length ? values.shift() : first, () => {}] }))
      apply({ effect: fn => fn(), slots: { inject: (_name, fn) => fn(), register() {} } })
    } } },
  })
  vm.runInContext(readFileSync(new URL('../ui/client.js', import.meta.url), 'utf8'), box)
  const section = vm.runInContext(`globalThis[Symbol.for('mochi-fish.console')]`, box).sections.get('live')
  const all = node => typeof node?.type === 'function' ? all(node.type({ ...node.props, children: node.children })) : [node, ...(node?.children ?? []).flat(Infinity).flatMap(all)]
  const nodes = () => all(section.view({ page: 'live', go() {} }))
  const card = section.sum({ data: state, error: '' })
  return { opened, asked, section, card, nodes, act: text => card.acts.find(a => a.text === text).run(), click: text => nodes().find(n => n?.type === 'button' && n.children.flat(Infinity).includes(text)).props.onClick() }
}

test('侧栏控制台里的「打电话」「单独开一个窗口」：浏览器里就在这儿开新标签；桌面版才去请本机的浏览器', () => {
  const state = { phase: 'off', phone: { phase: 'off' } }
  for (const [press, page, action] of [[x => x.click('单独开一个窗口'), '/fish-live/panel/', 'browse'], [x => x.act('打电话'), '/fish-call/', 'phone']]) {
    const web = settings(state, { states: ['failed', ''] })
    press(web)
    assert.deepEqual([web.opened, web.asked], [[[page, '_blank', 'noopener']], []])
    const app = settings(state, { desktop: true, states: ['failed', ''] })
    press(app)
    assert.deepEqual([app.opened, app.asked], [[], ['/fish-live/panel/' + action]])
  }
  assert.ok(!settings({ phase: 'off' }).card.acts.some(a => a.text === '打电话'), '没配通话就不出现')
  // 端口没开成、会话接不上，总览上也看得到
  assert.ok(settings({ phase: 'off', error: '39600 端口被别的程序占着' }).card.todo.some(x => /端口被别的程序占着/.test(x.text)))
})

test('侧栏控制台里的「直播」：八页都是控制台那一份，套在里面；哪样没开、为什么，看得到也点得着', async () => {
  const items = [{ id: 'voice', name: '语音服务', status: 'retry', keep: true, error: '找不到程序' }, { id: 'obs', name: 'OBS', status: 'down' }, { id: 'game', name: '游戏', status: 'up' }]
  const off = settings({ phase: 'off', services: { items } })
  const pages = Array.from(off.section.pages, p => p.id) // 换成这边的数组，那边的在另一个 realm 里
  assert.deepEqual(pages, [...readFileSync(new URL('../ui/console/app.js', import.meta.url), 'utf8').matchAll(/(\w+): \['[^']+', '\w+', \w+Page\]/g)].map(m => m[1]), '左边列的页和控制台里有的页一样')
  const [frame] = off.nodes()
  assert.equal(frame.type, 'iframe')
  assert.equal(frame.props.src, '/fish-live/panel/?dsh#live')
  // 没在播的时候 OBS 没开不算事；一直要开着的没开成、播着的时候没开，才来叫人
  assert.deepEqual(Array.from(off.card.todo, x => x.text), ['语音服务：没开成，过会儿再试 找不到程序'])
  assert.deepEqual(Array.from(settings({ phase: 'live', services: { items } }).card.todo, x => x.page), ['services', 'services'])
  await off.act('全部打开')
  assert.equal(off.asked[0], '/fish-live/panel/service-all')
})

test('缺 Live2D 组件：报错里是照抄就能跑的命令', t => {
  assert.throws(() => loadModel({ model: '/x' }, temp(t)), err => {
    const file = /node "(.+live2d-setup\.mjs)"/.exec(err.message)?.[1]
    assert.equal(file, fileURLToPath(new URL('../live2d-setup.mjs', import.meta.url)))
    return existsSync(file)
  })
})

test('玩游戏的那面不替她定名字；存档的开头不变', () => {
  for (const [name, text] of Object.entries({ PLAYER, RIM_PLAYER })) assert.ok(!text.split('\n')[0].includes('大肥鱼'), name)
  assert.match(PLAYER, /^你正在直播玩 Minecraft。/)
  assert.match(RIM_PLAYER, /^你正在直播玩 RimWorld/)
  assert.match(readFileSync(new URL('../rimworld.mjs', import.meta.url), 'utf8'), /^const SAVE = '大肥鱼'$/m)
})

test('连不上游戏：写的是配置里的端口，不写地址', async () => {
  const port = await new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
  await assert.rejects(createMaicraft({ url: `http://127.0.0.1:${port}/mcp` }).tools(), err => {
    assert.match(err.message, new RegExp(`连不上 MaiCraft（${port} 端口）`))
    return !err.message.includes('127.0.0.1')
  })
})
