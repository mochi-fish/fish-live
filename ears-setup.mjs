import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

// 下载打电话的听写要用的程序和模型：node ears-setup.mjs [已经下好的模型包]
// 程序是 sherpa-onnx（Apache-2.0），模型是阿里的 SenseVoice Small，用它要接受 FunASR 的模型许可：
// https://github.com/modelscope/FunASR/blob/main/MODEL_LICENSE
// 一共下 170 多兆，装好占 270 兆左右，Windows 上再加一份 Node。

const PROGRAM = {
  'win32-x64': ['win-x64', 'sha512-Lf1A2KpglbuiGpGDZYmZmsCmo52VzpKJD/3UU2ZGbva1vx2SdrOy6regSTJEJ5+qLS+eyJTYZ6O78gwWNFPR3g=='],
  'linux-x64': ['linux-x64', 'sha512-jN2ZD8zg7WNLJtE9+qBytyQ6okyppEEfnjOZYE2dRQL1fLlfCwpA94y2W1RoF99dI6KxYHanvWILIqs0jsRSBQ=='],
  'darwin-arm64': ['darwin-arm64', 'sha512-s4NckU2HXB+cdWVELMnSGcTEzPUXB4lHGipESIuCWnUdsLWE68YmGuxczykgaWqci5uHFp2Szd19YRcjsSAv4Q=='],
}[process.platform + '-' + process.arch]
if (!PROGRAM) throw new Error('只准备了 Windows、Linux 的 x64 版和 Apple 芯片的 Mac 版。')
const MODEL = 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17'
const MODEL_SHA = 'sha256-fR76ITimWwtIjfN/i4nj2RpgZ25Bb1FblSNY2D39NH4='

const dir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'fish-live', 'ears')
mkdirSync(dir, { recursive: true, mode: 0o700 })
const temp = mkdtempSync(join(dir, 'new-'))
// Windows 自带的这个认 bz2；PATH 里可能先碰到 Git 带的，那个不认 C: 开头的路径
const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar'

/** 核对过才留下。from 是网址，或者已经下好的文件 */
async function fetched(from, want) {
  let data
  if (/^https:/.test(from)) {
    console.log('正在下载 ' + basename(from))
    const res = await fetch(from)
    if (!res.ok) throw new Error(`${from} 回了 ${res.status}`)
    data = Buffer.from(await res.arrayBuffer())
  } else data = readFileSync(from)
  const [kind] = want.split('-')
  if (`${kind}-${createHash(kind).update(data).digest('base64')}` !== want) throw new Error(basename(from) + ' 核对不上，没有保存。')
  const file = join(temp, 'pack')
  writeFileSync(file, data)
  return file
}
/** 解开，把要的几个文件放好 */
function unpack(pack, folder, names) {
  execFileSync(tar, ['-xf', pack, '-C', temp, ...names.map(n => `${folder}/${n}`)])
  for (const name of names) put(join(temp, folder, name), name)
}
function put(from, name) {
  try { renameSync(from, join(dir, name)) } catch (err) {
    throw new Error('放不进去，多半是听写正开着。先在控制台的「要开着的东西」里关掉它。', { cause: err })
  }
}

const LIBS = { win32: ['sherpa-onnx-c-api.dll', 'onnxruntime.dll'], linux: ['libsherpa-onnx-c-api.so', 'libonnxruntime.so'], darwin: ['libsherpa-onnx-c-api.dylib', 'libonnxruntime.dylib'] }
try {
  // 跑听写用的 Node，就是现在跑这个脚本的。Windows 上要抄一份：正开着的程序换不掉，会挡着它自己更新
  const [node, bring] = process.platform === 'win32' ? ['node.exe', copyFileSync] : ['node', symlinkSync]
  bring(process.execPath, join(temp, node))
  put(join(temp, node), node)
  const [name, sha] = PROGRAM
  unpack(await fetched(`https://registry.npmjs.org/sherpa-onnx-${name}/-/sherpa-onnx-${name}-2.0.4.tgz`, sha), 'package', ['sherpa-onnx.node', ...LIBS[process.platform]])
  console.log('好了：听写程序')
  unpack(await fetched(process.argv[2] ?? `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${MODEL}.tar.bz2`, MODEL_SHA), MODEL, ['tokens.txt', 'model.int8.onnx'])
  console.log('好了：听写模型\n放在 ' + dir)
} finally { rmSync(temp, { recursive: true, force: true }) }
