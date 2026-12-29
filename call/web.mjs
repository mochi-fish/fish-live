import { file, json, owned, page, PHONE, readBody, readJson, sameOrigin, sound, stream } from '../http.mjs'

const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', bin: 'application/octet-stream' }
/** 通话页自己的文件，和舞台页共用的几个 */
const OWN = /^(?:page|mic|segment|worklet|vad)\.(?:js|css|bin)$/
const SHARED = new Set(['player.js', 'live2d.js', 'backdrop.js'])
const PIECE = 16_000 * 2 * 30 // 一次最多传 30 秒

const whole = v => /^\d{1,9}$/.test(v ?? '') ? Number(v) : undefined
/** 网页报的：正放着哪一句、放到第几毫秒 */
const placeOf = q => q.has('line') ? { id: q.get('line'), ms: whole(q.get('at')) ?? 0 } : undefined

/**
 * /fish-call/…：只有登录了的主人能用。show 借它的 Live2D 模型。
 * seat 是哪一个网页，n 是主人的第几句，line 和 at 是她正说到哪儿。
 */
export function callHandler(call, show) {
  const posts = {
    dial: seat => call.dial(seat),
    hangup: (seat, q) => call.hangup(seat, placeOf(q)),
    take: seat => call.take(seat),
    begin: (seat, q) => call.begin(seat, whole(q.get('n')), placeOf(q)),
    finish: (seat, q) => call.finish(seat, whole(q.get('n')), placeOf(q), whole(q.get('ms'))),
    drop: (seat, q) => call.drop(seat, whole(q.get('n'))),
    began: (seat, q, id) => call.began(seat, id, whole(q.get('lag'))),
    ended: (seat, q, id) => call.ended(seat, id),
  }
  return async (req, res, peer) => {
    if (!owned(peer)) return json(res, 403, { error: '仅 DSH 主人可用。' })
    const url = new URL(req.url, 'http://call')
    const q = url.searchParams
    const [what = '', id = '', ...more] = url.pathname.slice('/fish-call/'.length).split('/')
    const seat = q.get('seat') ?? ''
    if (req.method === 'GET') {
      if (what === '') {
        // 末尾漏了斜杠：补上，不然页面里的文件都找不到
        if (!url.pathname.endsWith('/')) return res.writeHead(302, { location: 'fish-call/' + url.search }).end()
        res.writeHead(200, PHONE)
        return res.end(page('call/page.html'))
      }
      if (what === 'events') return stream(res, send => call.join(seat, send))
      // <audio> 放不了没头的 PCM，都是脚本来取的，带得上 seat
      if (what === 'audio') return sound(res, call.line(seat, id))
      if (id === '' && OWN.test(what)) return file(res, TYPES[what.split('.').pop()], page('call/' + what))
      if (id === '' && SHARED.has(what)) return file(res, TYPES.js, page(what))
      let path
      try { path = decodeURIComponent([id, ...more].join('/')) } catch { /* 当没有 */ }
      const found = what === 'lib' ? show.lib(path) : what === 'model' && path ? show.asset(path) : undefined
      return found ? file(res, found.type, found.body) : json(res, 404, { error: '没有这个文件。' })
    }
    if (req.method !== 'POST') return json(res, 405, { error: '没有这个操作。' })
    if (!sameOrigin(req)) return json(res, 403, { error: '只接受同源请求。' })
    try {
      if (what === 'listen') {
        if (req.headers['content-type'] !== 'application/octet-stream') return json(res, 415, { error: '要传声音。' })
        const pcm = await readBody(req, res, PIECE)
        if (!pcm) return
        return json(res, 200, await call.listen(seat, whole(q.get('n')), pcm, { more: q.has('more'), ms: whole(q.get('ms')), at: placeOf(q) }))
      }
      if (!Object.hasOwn(posts, what)) return json(res, 404, { error: '没有这个操作。' })
      // 只收 JSON：别的网站不经同意发不过来
      if (!await readJson(req, res)) return
      json(res, 200, await posts[what](seat, q, id) ?? {})
    } catch (err) { json(res, 400, { error: err.message }) }
  }
}
