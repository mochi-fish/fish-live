import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { saveJson } from './home.mjs'
import { missingLibs, loadModel, TYPES } from './live2d.mjs'
import { download } from './live2d-setup.mjs'

// 她的形象：画的鱼、配置里写的模型、在控制台导入的模型，现在用哪个。
// 导入的模型各占 live2d/models/ 下一个文件夹，文件夹名就是名字；用哪个记在 live2d/look.json。

export const FISH = 'fish' // 画的鱼
export const CONFIG = 'config' // 配置里 live2d.model 写的
const MINE = 'mine:' // 导入的，后面跟文件夹名

const MAX = { files: 2000, bytes: 1024 ** 3, head: 1024 ** 2 }
const HALF = '.importing' // 文件夹里有它，就是没导完

/** 传来的文件名要能老老实实放进文件夹里：不出去，Windows 上也写得下 */
function placeOf(path) {
  const parts = typeof path === 'string' ? path.split('/') : []
  const bad = p => !p || /^\.|[. ]$|[<>:"|?*\\\p{Cc}]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(p)
  if (!parts.length || parts.length > 8 || path.length > 400 || parts.some(bad)) throw new Error(`这个文件名放不进来：${String(path).slice(0, 80)}`)
  if (!Object.hasOwn(TYPES, extname(path).toLowerCase())) throw new Error(`模型用不着这种文件：${path.slice(0, 80)}`)
  return parts
}

/** 边收边取：take(n) 给最多 n 字节，至少 1 字节；drain() 把剩下的收完丢掉 */
function reader(source) {
  const it = source[Symbol.asyncIterator]()
  let rest = Buffer.alloc(0)
  return {
    async take(n) {
      while (!rest.length) {
        const { value, done } = await it.next()
        if (done) throw new Error('传到一半断了，再导入一次。')
        rest = Buffer.from(value)
      }
      const out = rest.subarray(0, n)
      rest = rest.subarray(out.length)
      return out
    },
    async all(n) {
      const out = []
      for (let left = n; left > 0; left -= out.at(-1).length) out.push(await this.take(left))
      return Buffer.concat(out)
    },
    async drain() { while (!(await it.next()).done); },
  }
}

/**
 * directory：插件的数据文件夹。config：配置里的 live2d。free()：现在不能换形象就抛，写明为什么。
 * changed()：换了模型。fetchLibs 只给测试换。
 */
export function createLooks(directory, config, { free = () => {}, changed = () => {}, fetchLibs = download } = {}) {
  const libDir = join(directory, 'live2d')
  const home = join(libDir, 'models')
  const choiceFile = join(libDir, 'look.json')
  let mine = []
  let using
  let model, wrong
  let lacking = false // 上次是因为缺组件才没加载
  let importing = false
  let fetching // 正在下组件
  let libsError

  function scan() {
    let dirs = []
    try { dirs = readdirSync(home, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) } catch { /* 没导入过 */ }
    mine = dirs.filter(name => { try { return !readdirSync(join(home, name)).includes(HALF) } catch { return false } }).sort()
  }
  /** 上次导到一半 DSH 就关了的，没用，清掉 */
  function tidy() {
    let dirs = []
    try { dirs = readdirSync(home) } catch { /* 没导入过 */ }
    for (const name of dirs) try { if (readdirSync(join(home, name)).includes(HALF)) rmSync(join(home, name), { recursive: true, force: true }) } catch { /* 删不掉就留着，不列出来就行 */ }
  }
  const usual = () => config ? CONFIG : FISH
  const known = id => id === FISH || id === CONFIG && Boolean(config) || typeof id === 'string' && id.startsWith(MINE) && mine.includes(id.slice(MINE.length))

  function load() {
    model = wrong = undefined
    lacking = using !== FISH && missingLibs(libDir).length > 0
    if (using === FISH) return
    // 模型出问题不耽误直播，舞台页照旧用画的鱼
    try { model = loadModel(using === CONFIG ? config : { model: join(home, using.slice(MINE.length)) }, libDir) } catch (err) { wrong = 'Live2D 模型没加载：' + err.message }
  }
  /** 缺的组件下好了就换上。正在播、正在打电话的先不动，完了再说 */
  function catchUp() {
    if (!lacking || missingLibs(libDir).length) return
    try { free() } catch { return }
    wear(using)
  }
  function wear(id) {
    using = id
    load()
    changed()
  }
  /** 换上，记住。没记住时返回一句话，写明下次会变回去 */
  function choose(id) {
    wear(id)
    try {
      mkdirSync(libDir, { recursive: true, mode: 0o700 })
      saveJson(choiceFile, { use: id })
    } catch (err) { return '换上了，但没记下来，重开 DSH 会变回去：' + err.message }
  }

  tidy()
  scan()
  let saved
  try { saved = JSON.parse(readFileSync(choiceFile, 'utf8')).use } catch { /* 没选过 */ }
  using = known(saved) ? saved : usual()
  load()

  /** 收一个模型：4 字节的清单长度、清单 [{ path, size }]、一个接一个的文件内容。返回文件夹名 */
  async function unpack(read) {
    const size = (await read.all(4)).readUInt32LE()
    if (size > MAX.head) throw new Error('文件太多了，只选模型自己的文件夹。')
    let list
    try { list = JSON.parse((await read.all(size)).toString('utf8')) } catch { throw new Error('没读懂传来的清单。') }
    if (!Array.isArray(list) || !list.length || list.length > MAX.files) throw new Error('文件太多了，只选模型自己的文件夹。')
    const files = list.map(f => ({ parts: placeOf(f?.path), size: f.size }))
    if (files.some(f => !Number.isSafeInteger(f.size) || f.size < 0) || files.reduce((n, f) => n + f.size, 0) > MAX.bytes) throw new Error('模型太大了，最多 1 GB。')
    const main = files.filter(f => f.parts.length === 1 && f.parts[0].endsWith('.model3.json'))
    if (main.length !== 1) throw new Error('文件夹里要正好有一个 .model3.json。')

    const dir = place(basename(main[0].parts[0], '.model3.json').replace(/[. ]+$/, '') || '模型') // Windows 的文件夹名不能拿点和空格收尾
    try {
      for (const { parts, size } of files) {
        const path = join(home, dir, ...parts)
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
        const out = await open(path, 'wx', 0o600)
        try { for (let left = size; left > 0;) { const chunk = await read.take(left); await out.writeFile(chunk); left -= chunk.length } } finally { await out.close() }
      }
      loadModel({ model: join(home, dir) })
      rmSync(join(home, dir, HALF))
    } catch (err) {
      try { rmSync(join(home, dir), { recursive: true, force: true, maxRetries: 3 }) } catch { /* 下次打开 DSH 再清 */ }
      throw err
    }
    return dir
  }
  /** 占一个没人用的文件夹。重名的不盖掉以前的，后面加个数 */
  function place(name) {
    mkdirSync(home, { recursive: true, mode: 0o700 })
    for (let n = 1; ; n++) {
      const dir = n === 1 ? name : `${name} ${n}`
      try { mkdirSync(join(home, dir), { mode: 0o700 }) } catch (err) { if (err.code === 'EEXIST') continue; throw err }
      writeFileSync(join(home, dir, HALF), '')
      return dir
    }
  }

  return {
    libDir,
    get model() { return model },
    get error() { return wrong },
    /** 控制台每秒来看一次 */
    state() {
      catchUp() // 也可能是在终端里下的
      return {
        using, importing, missing: missingLibs(libDir), fetching: fetching !== undefined, libsError,
        list: [...config ? [{ id: CONFIG, name: basename(String(config.model ?? '')) || '没写 model' }] : [], ...mine.map(name => ({ id: MINE + name, name }))],
      }
    },
    use(id) {
      free()
      if (!known(id)) throw new Error('没有这个形象了。')
      const note = choose(id)
      if (note) throw new Error(note)
    },
    /** 只删导入时抄进来的那一份 */
    drop(id) {
      if (!known(id) || !id.startsWith(MINE)) throw new Error('只能删导入的模型。')
      if (id === using) {
        free()
        wear(usual())
        // 回到缺省的那个，不算主人选的：以后在配置里写了模型，照样用得上。删不掉也不要紧，它指着的已经没了
        try { rmSync(choiceFile, { force: true }) } catch { /* 同上 */ }
      }
      rmSync(join(home, id.slice(MINE.length)), { recursive: true, force: true, maxRetries: 3 })
      scan()
    },
    /** 导入一个，接着就换上。返回 { name, note }，note 是还要告诉主人的，比如正在播、先没换 */
    async take(source) {
      const read = reader(source)
      try {
        if (importing) throw new Error('正在导入另一个，等它完。')
        importing = true
        try {
          const name = await unpack(read)
          scan()
          try { free() } catch (err) { return { name, note: '还没换上：' + err.message } }
          return { name, note: choose(MINE + name) }
        } finally { importing = false }
      } catch (err) {
        // 收完再回：半路就回，这条连接上的下一个请求会卡住
        await read.drain().catch(() => { /* 那头已经走了 */ })
        throw err
      }
    },
    /** 下三个网页组件。主人点了接受许可才会来 */
    fetchLibs() {
      if (fetching) return
      libsError = undefined
      fetching = fetchLibs(libDir)
        .then(catchUp, err => { libsError = '组件没下好：' + (err.cause?.message ? `${err.message}（${err.cause.message}）` : err.message) })
        .finally(() => { fetching = undefined })
      return fetching
    },
  }
}
