import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

// 几个网页接口共用的小东西：回 JSON、读 JSON、认钥匙、事件流、把一句声音边收边给。

export const page = name => readFileSync(new URL('./ui/' + name, import.meta.url))
const HTML = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }
/** 画 Live2D 的组件要现编代码、用 blob 图片 */
export const STAGE = {
  ...HTML,
  'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self' blob: data:; img-src 'self' blob: data:; worker-src blob:; base-uri 'none'; form-action 'none'",
}
/** 控制台：只有同一个地址上的网页能把它套进去，也就是 DSH 侧栏里的「大肥鱼」 */
export const PRIVATE = {
  ...HTML,
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; media-src 'self'; img-src 'self' data:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
}
/** 通话页：和舞台页一样要画 Live2D，但脚本都在自己的文件里，也不许别的网页把它套进去 */
export const PHONE = {
  ...HTML,
  'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; img-src 'self' blob: data:; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}

export function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
export function file(res, type, body) {
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(body)
}

export const same = (a, b) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}
/** 存在这个文件里的钥匙，没有就现做一把 */
export function keyOf(path) {
  if (!existsSync(path)) writeFileSync(path, randomBytes(24).toString('base64url'), { mode: 0o600 })
  chmodSync(path, 0o600)
  return readFileSync(path, 'utf8').trim()
}
/** 只有登录了的主人 */
export const owned = peer => peer?.signal?.aborted === false && peer.principal?.kind === 'owner'
/** 别的网站上的脚本也能往本机发请求，带着来路的要和这里一样 */
export function sameOrigin(req) {
  const { origin, host } = req.headers
  return !origin || ['http://' + host, 'https://' + host].includes(origin)
}

/** 收正文，超过 max 字节就自己回错误，返回 undefined */
export async function readBody(req, res, max) {
  const chunks = []
  let size = 0
  // 超了也收完再回：半路就回，这条连接上的下一个请求会卡好几秒
  for await (const chunk of req) if ((size += chunk.length) <= max) chunks.push(chunk)
  return size > max ? json(res, 413, { error: '请求过长。' }) : Buffer.concat(chunks)
}
/** 读 JSON 对象。不对就自己回错误，返回 undefined。 */
export async function readJson(req, res) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'])) return json(res, 415, { error: '请使用 JSON。' })
  const body = await readBody(req, res, 65_536)
  if (!body) return
  try { return JSON.parse(body.toString('utf8')) ?? {} } catch { return json(res, 400, { error: '无法读取提交的数据。' }) }
}

/** 事件流。join(发一条的函数) 返回离开时要做的事 */
export function stream(res, join) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
  const leave = join((type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`))
  const beat = setInterval(() => res.write(': \n\n'), 15_000)
  res.on('close', () => { clearInterval(beat); leave() })
}
/** 一句话的声音，边合成边给 */
export async function sound(res, line) {
  if (!line) return json(res, 404, { error: '这句已经过去了。' })
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' })
  for (let i = 0; !res.destroyed; i++) {
    while (i >= line.chunks.length && !line.done) await line.next
    if (i >= line.chunks.length) break
    res.write(line.chunks[i])
  }
  res.end()
}
