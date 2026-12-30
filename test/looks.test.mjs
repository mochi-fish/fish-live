import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import { LIBS } from '../live2d.mjs'
import { download, get } from '../live2d-setup.mjs'
import { createLooks } from '../looks.mjs'
import { createShow } from '../show.mjs'
import { panelHandler, stageHandler } from '../web.mjs'

globalThis.location = { pathname: '/fish-live/panel/' } // 控制台的脚本一加载就要看网址
const { packModel, pickModel } = await import('../ui/console/looks.js')

const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const libs = dir => { mkdirSync(join(dir, 'live2d'), { recursive: true }); for (const f of LIBS) writeFileSync(join(dir, 'live2d', f), f) }
/** 浏览器里选文件夹选出来的那些 */
const chosen = files => Object.entries(files).map(([path, body]) => Object.assign(new File([body], path.split('/').at(-1)), { webkitRelativePath: path }))
const MODEL = { '小星/a.model3.json': JSON.stringify({ Version: 3, FileReferences: { Moc: 'a.moc3', Textures: ['a.4096/t.png'] } }), '小星/a.moc3': 'MOC3\0ParamMouthForm\0', '小星/a.4096/t.png': 'p'.repeat(200_000) }
const packed = files => packModel(pickModel(chosen(files)))
const raw = (list, ...bodies) => {
  const head = Buffer.from(JSON.stringify(list))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(head.length)
  return new Blob([size, head, ...bodies])
}
const take = (looks, blob) => looks.take(blob.stream())

test('导入：抄一份、马上换上，重启以后还是它；重名的不盖掉以前的', async t => {
  const dir = temp(t)
  libs(dir)
  let changes = 0
  const looks = createLooks(dir, undefined, { changed: () => changes++ })
  assert.deepEqual([looks.state().using, looks.model], ['fish', undefined])
  assert.deepEqual(await take(looks, packed({ ...MODEL, '小星/说明.txt': '用不着的不传', '小星/.DS_Store': '' })), { name: 'a', note: undefined })
  assert.deepEqual([looks.state().using, changes, looks.error], ['mine:a', 1, undefined])
  assert.ok(looks.model.cues.includes('开心'))
  assert.equal(looks.model.file('a.4096/t.png').body.length, 200_000)
  assert.deepEqual(readdirSync(join(dir, 'live2d', 'models', 'a')).sort(), ['a.4096', 'a.moc3', 'a.model3.json'])
  const first = looks.model.info.id
  await take(looks, packed(MODEL))
  assert.deepEqual(looks.state().list.map(l => l.name), ['a', 'a 2'])
  assert.notEqual(looks.model.info.id, first) // 舞台页靠它看出换了一个
  assert.equal(createLooks(dir).state().using, 'mine:a 2')
  const dots = Object.fromEntries(Object.entries(MODEL).map(([k, v]) => [k.replace('a.model3', 'b. .model3'), v]))
  assert.equal((await take(looks, packed(dots))).name, 'b') // Windows 上写不下「b. 」这样的文件夹
})

test('导入：选了外面一层也找得到；没有、不止一个、旧模型，说清楚', () => {
  const deep = Object.fromEntries(Object.entries(MODEL).map(([k, v]) => ['下载/' + k, v]))
  assert.deepEqual(pickModel(chosen({ ...deep, '下载/别的/x.png': '' })).map(f => f.path), ['a.model3.json', 'a.moc3', 'a.4096/t.png'])
  // 苹果电脑上打的压缩包，里面多一份 __MACOSX；选中的文件夹自己可以是点开头的
  assert.equal(pickModel(chosen({ ...deep, '下载/__MACOSX/小星/._a.model3.json': '' })).length, 3)
  assert.equal(pickModel(chosen(Object.fromEntries(Object.entries(MODEL).map(([k, v]) => [k.replace('小星', '.模型'), v])))).length, 3)
  assert.throws(() => pickModel(chosen({ '图/a.png': '' })), /没有 \.model3\.json/)
  assert.throws(() => pickModel(chosen({ '旧/a.moc': '', '旧/a.model.json': '' })), /Cubism 2/)
  assert.throws(() => pickModel(chosen({ ...MODEL, '小星/b/b.model3.json': '{}' })), /2 个模型（a、b）/)
})

test('导入：不对的不收，也不留半份；原来用的那个不动', async t => {
  const dir = temp(t)
  libs(dir)
  const looks = createLooks(dir)
  await take(looks, packed(MODEL))
  const main = { path: 'b.model3.json', size: 2 }
  const cases = [
    [raw([main, { path: '../../stage-key.json', size: 0 }], '{}'), /放不进来/],
    [raw([main, { path: '/etc/a.json', size: 0 }], '{}'), /放不进来/],
    [raw([main, { path: 'a\\..\\b.json', size: 0 }], '{}'), /放不进来/],
    [raw([main, { path: 'con.json', size: 0 }], '{}'), /放不进来/],
    [raw([main, { path: 'run.cmd', size: 0 }], '{}'), /用不着/],
    [raw([main, { path: 'a.png', size: 2 ** 31 }], '{}'), /太大/],
    [raw([main, { path: 'a.png', size: -1 }], '{}'), /太大/],
    [raw([main], '{}'), /Cubism 3/],
    [raw([main], '{'), /断了/],
    [raw([{ ...main, size: 3 }], '{}}'), /b\.model3\.json 读不懂/],
    [raw([{ path: 'a.png', size: 0 }]), /正好有一个/],
    [raw([]), /太多/], [raw('x'), /太多/], [new Blob(['\xff\xff\xff\xff']), /太多/], [new Blob(['ab']), /断了/],
    [packed({ ...MODEL, '小星/a.model3.json': MODEL['小星/a.model3.json'].replace('t.png', 'u.png') }), /模型缺文件：a\.4096\/u\.png/],
  ]
  for (const [blob, why] of cases) await assert.rejects(take(looks, blob), why)
  assert.deepEqual([readdirSync(join(dir, 'live2d', 'models')), looks.state().using, looks.state().importing], [['a'], 'mine:a', false])
  assert.deepEqual(readdirSync(dir), ['live2d'])
  // 传到一半 DSH 关了的，下次打开就清掉
  mkdirSync(join(dir, 'live2d', 'models', 'half'))
  writeFileSync(join(dir, 'live2d', 'models', 'half', '.importing'), '')
  assert.deepEqual(createLooks(dir).state().list.map(l => l.name), ['a'])
  assert.ok(!existsSync(join(dir, 'live2d', 'models', 'half')))
})

test('换形象：播着、打着电话时不换，导入的先放着；只删得掉导入的', async t => {
  const dir = temp(t)
  libs(dir)
  let busy = false
  const config = { model: join(dir, '没有这个文件夹') }
  const looks = createLooks(dir, config, { free() { if (busy) throw new Error('正在播') } })
  assert.deepEqual([looks.state().using, looks.state().list], ['config', [{ id: 'config', name: '没有这个文件夹' }]])
  assert.match(looks.error, /找不到模型/)
  busy = true
  assert.deepEqual(await take(looks, packed(MODEL)), { name: 'a', note: '还没换上：正在播' })
  assert.throws(() => looks.use('mine:a'), /正在播/)
  busy = false
  looks.use('mine:a')
  assert.equal(looks.error, undefined)
  busy = true
  assert.throws(() => looks.drop('mine:a'), /正在播/)
  busy = false
  for (const id of ['config', 'fish', 'mine:', 'mine:..', 'mine:../..', undefined, {}]) assert.throws(() => looks.drop(id), /只能删/)
  for (const id of ['mine:b', 'mine:..', undefined, '__proto__']) assert.throws(() => looks.use(id), /没有这个形象/)
  looks.drop('mine:a')
  assert.deepEqual([looks.state().using, readdirSync(join(dir, 'live2d', 'models'))], ['config', []])
  // 配置里的删了、选过的不在了，都不耽误起来
  looks.use('fish')
  assert.equal(createLooks(dir, config).state().using, 'fish')
  writeFileSync(join(dir, 'live2d', 'look.json'), '{"use":"mine:没了"}')
  assert.equal(createLooks(dir).state().using, 'fish')
})

test('选了哪个：删掉正在用的不算选了画的鱼；记不下来时照样换上，说一声', async t => {
  const dir = temp(t)
  libs(dir)
  const looks = createLooks(dir)
  await take(looks, packed(MODEL))
  await take(looks, packed(MODEL))
  const kept = join(dir, 'live2d', 'models', 'a')
  looks.drop('mine:a 2')
  assert.deepEqual([looks.state().using, looks.model], ['fish', undefined])
  // 后来才在配置里写了模型的，用得上
  assert.equal(createLooks(dir, { model: kept }).state().using, 'config')

  mkdirSync(join(dir, 'live2d', 'look.json.tmp'))
  assert.throws(() => looks.use('mine:a'), /换上了，但没记下来/)
  assert.deepEqual([looks.state().using, looks.model.cues.includes('开心')], ['mine:a', true])
  const { name, note } = await take(looks, packed(MODEL))
  assert.deepEqual([name, looks.state().using], ['a 2', 'mine:a 2'])
  assert.match(note, /没记下来/)
})

test('组件：没下时写明缺哪个，下好了自己换上；没下成说为什么', async t => {
  const dir = temp(t)
  let fail = true
  let changes = 0
  const looks = createLooks(dir, undefined, { changed: () => changes++, fetchLibs: async () => { if (fail) throw new Error('fetch failed', { cause: new Error('连不上') }); libs(dir) } })
  await take(looks, packed(MODEL))
  assert.deepEqual(looks.state().missing, LIBS)
  assert.match(looks.error, /缺网页组件/)
  const first = looks.fetchLibs()
  assert.equal(looks.state().fetching, true)
  assert.equal(looks.fetchLibs(), undefined) // 点两下只下一次
  await first
  assert.deepEqual([looks.state().fetching, looks.state().libsError], [false, '组件没下好：fetch failed（连不上）'])
  fail = false
  await looks.fetchLibs()
  assert.deepEqual([looks.state().missing, looks.state().libsError, looks.error, changes], [[], undefined, undefined, 2])
  assert.ok(looks.model)
})

test('组件：在终端里下的，控制台开着就会换上；正在播的等下播，坏模型不反复去读', async t => {
  const dir = temp(t)
  const model = join(dir, '小星')
  mkdirSync(join(model, 'a.4096'), { recursive: true })
  for (const [path, body] of Object.entries(MODEL)) writeFileSync(join(dir, path), body)
  let busy = true
  let changes = 0
  const looks = createLooks(dir, { model }, { free() { if (busy) throw new Error('正在播') }, changed: () => changes++ })
  assert.equal(looks.state().missing.length, 3)
  libs(dir)
  assert.deepEqual([looks.state().missing, looks.model, changes], [[], undefined, 0])
  busy = false
  looks.state()
  looks.state()
  assert.deepEqual([looks.error, changes], [undefined, 1])
  const broken = createLooks(dir, { model: join(dir, '没有') }, { changed: () => changes++ })
  broken.state()
  assert.equal(changes, 1)
})

test('组件：核对过才写；有一个不对就一个也不写', async t => {
  const dir = join(temp(t), 'live2d')
  const tar = (name, body) => {
    const head = Buffer.alloc(512)
    head.write(name)
    head.write(body.length.toString(8), 124)
    return gzipSync(Buffer.concat([head, Buffer.from(body), Buffer.alloc(512 - body.length)]))
  }
  const parts = [['pixi.min.js', 'npm', createHash('sha256').update('pixi').digest('hex')]]
  const from = core => async url => url === 'npm' ? tar('package/dist/pixi.min.js', 'pixi') : Buffer.from(core)
  await assert.rejects(download(dir, { parts, take: from('<html>') }), /不是 Cubism Core/)
  await assert.rejects(download(dir, { parts: [['pixi.min.js', 'npm', '0']], take: from('Live2DCubismCore') }), /sha256/)
  assert.ok(!existsSync(dir))
  const said = []
  await download(dir, { parts, take: from('var Live2DCubismCore'), say: n => said.push(n) })
  assert.deepEqual([said, readFileSync(join(dir, 'pixi.min.js'), 'utf8')], [['pixi.min.js', 'live2dcubismcore.min.js'], 'pixi'])
})

test('组件：下得慢不要紧，没动静了才断', async t => {
  const server = createServer(async (req, res) => {
    for (let i = 0; i < 6; i++) {
      res.write('好')
      await new Promise(r => setTimeout(r, 100))
      if (req.url === '/stuck') return
    }
    res.end()
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  const at = `http://127.0.0.1:${server.address().port}/`
  assert.equal(String(await get(at, 400)), '好'.repeat(6)) // 总共 600 毫秒，每次只隔 100
  await assert.rejects(get(at + 'stuck', 400), /没动静了/)
})

test('控制台和舞台页：导入、换、画不出来的原因', async t => {
  const dir = temp(t)
  libs(dir)
  const show = createShow({}, {}, dir)
  const owner = { signal: { aborted: false }, principal: { kind: 'owner' } }
  const [panel, stage] = [panelHandler(show, undefined, 39600), stageHandler(show)]
  const server = createServer((req, res) => { req.url.startsWith('/fish-live/panel/') ? panel(req, res, owner) : stage(req, res) })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  const at = `http://127.0.0.1:${server.address().port}/fish-live/`
  const post = (path, body, headers = { 'content-type': 'application/json' }) => fetch(at + path, { method: 'POST', headers, body }).then(async r => [r.status, await r.json()])
  const BIN = { 'content-type': 'application/octet-stream' }

  const seen = []
  const leave = show.join((type, data) => seen.push([type, data]), false, 'obs')
  show.join(() => {}, true, 'panel')
  assert.equal((await post('panel/look-import', packed(MODEL)))[0], 415)
  assert.equal((await post('panel/look-import', packed(MODEL), { ...BIN, origin: 'http://别处'.replace('别处', 'evil.example') }))[0], 403)
  assert.deepEqual(await post('panel/look-import', raw([]), BIN), [400, { error: '文件太多了，只选模型自己的文件夹。' }])
  assert.deepEqual(await post('panel/look-import', packed(MODEL), BIN), [200, { name: 'a' }])
  assert.deepEqual(seen.map(([type, d]) => [type, d.model?.model]), [['hello', undefined], ['hello', 'model/a.model3.json']])
  assert.ok(show.cues.includes('开心'))
  assert.equal(await (await fetch(at + `stage/${show.key}/model/a.4096/t.png`)).text(), 'p'.repeat(200_000))

  const state = async () => (await fetch(at + 'panel/state')).json()
  assert.deepEqual([(await state()).port, (await state()).model.error], [39600, undefined])
  const drawn = (page, why) => post(`stage/${show.key}/drawn?page=${page}`, JSON.stringify({ why }))
  // 钥匙不留在话里
  await drawn('obs', `加载不了\n${at}stage/${show.key}/model/a.4096/t.png`)
  assert.equal((await state()).model.error, 'OBS 里的舞台页没画出模型，先用画的鱼：加载不了 model/a.4096/t.png')
  await drawn('obs', `连不上 ${at}stage/${show.key}`)
  assert.ok(!(await state()).model.error.includes(show.key))
  // 主人在浏览器里也开了一页，那页好好的：OBS 里的照样算没画出来。那页坏了、关了，也不赖到 OBS 头上
  const other = show.join(() => {}, false, 'tab')
  await drawn('tab')
  assert.match((await state()).model.error, /连不上/)
  await drawn('tab', '没有显卡')
  await drawn('obs')
  assert.match((await state()).model.error, /没有显卡/)
  other()
  assert.equal((await state()).model.error, undefined)
  await drawn('panel', '没有显卡')
  assert.equal((await state()).model.error, '控制台里的画面没画出模型，先用画的鱼：没有显卡')
  const [code, after] = await post('panel/look-use', '{"id":"fish"}')
  assert.deepEqual([code, after.model.error, after.model.cues, seen.at(-1)[1].model], [200, undefined, [], undefined])
  await drawn('obs', '坏了')
  leave() // OBS 关了，那句也过时了
  assert.equal((await state()).model.error, undefined)
  // 更新插件以前就开着的舞台页：不报是哪一页，也不会跟着换
  show.join(() => {}, false)
  assert.equal((await state()).model.error, undefined)
  await post('panel/look-use', '{"id":"mine:a"}')
  assert.match((await state()).model.error, /刷新一下/)
  assert.deepEqual((await post('panel/look-drop', '{"id":"mine:a"}'))[1].model.looks.list, [])
})

test('舞台页：换了形象整页重开；断开又连回来，没画出来的原因再报一次', () => {
  const anything = new Proxy(function () {}, { get: (_f, k) => k === Symbol.toPrimitive ? () => 0 : k === 'children' ? [] : anything, set: () => true, apply: () => anything, construct: () => anything })
  const heard = {}
  const posts = []
  const scripts = []
  let reloads = 0
  let tell
  const world = createContext({
    document: { getElementById: () => anything, createElement: () => ({}), head: { append: s => scripts.push(s) }, body: anything },
    location: { pathname: '/fish-live/stage/k/', search: '?preview', reload: () => reloads++ }, URLSearchParams,
    addEventListener() {}, requestAnimationFrame() {}, setTimeout, clearTimeout, innerWidth: 1920, innerHeight: 1080,
    createPlayer: () => ({ play() {}, halt() {}, mouth: () => 0 }), startModel: (_base, _info, _mouth, report) => { tell = report; return anything },
    EventSource: class { constructor(url) { posts.push(url) } addEventListener(type, f) { heard[type] = data => f({ data: JSON.stringify(data) }) } },
    fetch: async (url, { body }) => { posts.push([url, JSON.parse(body)]) },
  })
  world.window = world
  runInContext(/<script>([^]*)<\/script>/.exec(readFileSync(new URL('../ui/stage.html', import.meta.url), 'utf8'))[1], world)
  const [, page] = /^\/fish-live\/stage\/k\/events\?page=(\w+)&preview$/.exec(posts.shift())
  heard.hello({ model: { id: '1' } })
  heard.hello({ model: { id: '1' } })
  assert.deepEqual([scripts.length, posts, reloads], [1, [], 0]) // 还没画完，没什么好报的
  scripts[0].onload()
  tell('没有显卡')
  heard.hello({ model: { id: '1' } })
  assert.deepEqual([scripts.length, posts, reloads], [1, Array(2).fill([`/fish-live/stage/k/drawn?page=${page}`, { why: '没有显卡' }]), 0])
  heard.hello({ model: { id: '2' } })
  heard.hello({})
  assert.equal(reloads, 2)
})

test('DSH 窗口里（dsh-app://）：模型的网址写全了再给画图的组件，画不出来说一声', async () => {
  const asked = []
  const canvas = { addEventListener() {} }
  const document = { createElement: () => ({}), head: { append: s => queueMicrotask(s.onload) } }
  const PIXI = {
    extensions: { add() {} }, Application: class { canvas = canvas; async init() {} destroy() {} },
    live2d: { Live2DModel: { async from(url) { asked.push(url); throw new Error('贴图加载不了') } } },
  }
  const world = createContext({ document, PIXI, URL, location: new URL('dsh-app://app/fish-live/stage/k/?preview=edit'), performance, console: { error() {} } })
  runInContext(readFileSync(new URL('../ui/live2d.js', import.meta.url), 'utf8'), world)
  const why = await new Promise(resolve => world.startModel('/fish-live/stage/k/', { model: 'model/a.model3.json', cues: {} }, () => 0, resolve))
  // 只给路径的话，PixiJS 会把 dsh-app://app/fish-live/… 里的主机名丢掉
  assert.deepEqual([asked, why], [['dsh-app://app/fish-live/stage/k/model/a.model3.json'], '贴图加载不了'])
})
