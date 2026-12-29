import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { availableParallelism, homedir } from 'node:os'
import { join } from 'node:path'

// 听写：把一段话写成字，打电话用。node ears-server.mjs [端口] [线程数]。先跑一遍 ears-setup.mjs。
// 单独一个进程，由 services 看护：模型占几百兆内存，原生插件崩了也只崩它自己。
// 只听 127.0.0.1，Windows 不会弹防火墙。模型热好了才开端口，端口通了就能用。
//
// POST / ，正文是 16 千赫、单声道、16 位的声音。回 { text, seconds, ms }。

const [port = 17870, threads = availableParallelism() >= 8 ? 4 : 2] = process.argv.slice(2).map(Number)
const dir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'fish-live', 'ears')
const RATE = 16_000
const LIMIT = RATE * 2 * 60 // 一分钟

/** 出错只写一行：services 拿日志的最后一行给人看 */
function die(why) {
  console.error(why)
  process.exit(1)
}

let addon, ears
const began = performance.now()
try {
  addon = createRequire(import.meta.url)(join(dir, 'sherpa-onnx.node'))
  ears = await addon.createOfflineRecognizerAsync({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: join(dir, 'model.int8.onnx'), language: 'zh', useInverseTextNormalization: 1 },
      tokens: join(dir, 'tokens.txt'), numThreads: threads, provider: 'cpu', debug: 0,
    },
  })
} catch (err) { die('听写没起来，先跑一遍 node ears-setup.mjs：' + err.message.split('\n')[0]) }

async function hear(samples) {
  const stream = addon.createOfflineStream(ears)
  addon.acceptWaveformOffline(stream, { samples, sampleRate: RATE })
  return JSON.parse(await addon.decodeOfflineStreamAsync(ears, stream)).text.trim()
}
await hear(new Float32Array(RATE)) // 头一次要慢一些，先热一下

let last = Promise.resolve() // 一段一段来，同时算两段只会都变慢

createServer(async (req, res) => {
  const answer = (code, body) => res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body))
  // 只有插件会来。网页发的都带 Origin，或者 Host 不对，一律不理
  if (req.headers.origin || !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host)) return answer(403, { error: '不收网页发来的。' })
  if (req.method !== 'POST') return answer(200, { ok: true, threads })
  try {
    const chunks = []
    let size = 0
    // 太长的也收完再回：半路就回，这条连接上的下一个请求会卡住
    for await (const chunk of req) if ((size += chunk.length) <= LIMIT) chunks.push(chunk)
    if (size > LIMIT) return answer(413, { error: '太长了。' })
    const pcm = Buffer.concat(chunks)
    const samples = Float32Array.from({ length: pcm.length >> 1 }, (_, i) => pcm.readInt16LE(i * 2) / 32_768)
    if (samples.length < RATE / 20) return answer(400, { error: '太短了。' })
    const job = last.then(async () => {
      if (res.destroyed) return // 排队的时候那头已经不要了
      const from = performance.now()
      const text = await hear(samples)
      answer(200, { text, seconds: samples.length / RATE, ms: Math.round(performance.now() - from) })
    })
    last = job.catch(() => {})
    await job
  } catch (err) { if (!res.headersSent) answer(400, { error: err.message }) }
}).on('error', err => die(err.code === 'EADDRINUSE' ? `${port} 端口被占了。` : err.message))
  .listen(port, '127.0.0.1', () => console.log(`在听了，端口 ${port}，${threads} 个线程，准备用了 ${Math.round(performance.now() - began)} 毫秒`))
