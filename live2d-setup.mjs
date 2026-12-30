import { createHash } from 'node:crypto'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

// 下载 Live2D 要的三个网页组件：控制台上点「下载组件」，或者 node live2d-setup.mjs
// Cubism Core 是 Live2D 的专有软件，只能从官网下，用它要接受 Live2D 的许可：
// https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html
// 官网只有「最新版」一个地址，所以那一个没法核对 sha256。

const npm = [
  ['pixi.min.js', 'https://registry.npmjs.org/pixi.js/-/pixi.js-8.24.0.tgz', 'f049bd1ae2a586a7eb5c66ade02636149e02215f8c524d7863cdbbc5a17efbe1'],
  ['cubism.min.js', 'https://registry.npmjs.org/untitled-pixi-live2d-engine/-/untitled-pixi-live2d-engine-1.5.3.tgz', '39656ccc33d76c6df5342bdb0041ae4b6c6851d6dbccbd39487e2493053a45e4'],
]
const CORE = 'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js'

/** 下一个文件。慢不要紧，一直有数据来就等着；quietMs 毫秒没动静才算断了 */
export async function get(url, quietMs = 60_000) {
  const stop = new AbortController()
  let timer
  const wait = () => {
    clearTimeout(timer)
    timer = setTimeout(() => stop.abort(new Error('下到一半没动静了，再点一次。')), quietMs)
  }
  try {
    wait()
    const res = await fetch(url, { signal: stop.signal })
    if (!res.ok) throw new Error(`${url} 回了 ${res.status}`)
    const parts = []
    for await (const part of res.body) {
      wait()
      parts.push(part)
    }
    return Buffer.concat(parts)
  } finally { clearTimeout(timer) }
}
/** 从 tar 里拿一个文件 */
function untar(tar, name) {
  for (let at = 0; at + 512 <= tar.length;) {
    const field = (from, size) => tar.toString('utf8', at + from, at + from + size).replace(/\0.*$/s, '')
    const size = parseInt(field(124, 12), 8) || 0
    if (field(0, 100) === name) return tar.subarray(at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
  }
  throw new Error('包里没有 ' + name)
}

/** 都下好、核对过，才往 dir 里写。say 每写好一个叫一次；parts、take 只给测试换 */
export async function download(dir, { say = () => {}, parts = npm, take = get } = {}) {
  const ready = []
  for (const [name, url, want] of parts) {
    const file = untar(gunzipSync(await take(url)), 'package/dist/' + name)
    if (createHash('sha256').update(file).digest('hex') !== want) throw new Error(name + ' 的 sha256 对不上，没有保存。')
    ready.push([name, file])
  }
  const core = await take(CORE)
  if (!core.includes('Live2DCubismCore')) throw new Error('下到的不是 Cubism Core，没有保存。')
  ready.push(['live2dcubismcore.min.js', core])
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, file] of ready) {
    writeFileSync(join(dir, name), file)
    say(name)
  }
}

/** 是不是直接跑的这个文件。装在 pnpm 里的路径是链接，两边都还原了再比；被插件引进来时，argv[1] 不一定是个文件 */
function direct() {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) } catch { return false }
}
if (direct()) {
  const dir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'fish-live', 'live2d')
  await download(dir, { say: name => console.log('好了：' + name) })
  console.log('放在 ' + dir)
}
