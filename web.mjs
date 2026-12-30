import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { callHandler } from './call/web.mjs'
import { file, json, owned, page, PRIVATE, readJson, same, sameOrigin, sound, STAGE, stream } from './http.mjs'
import { browse } from './services.mjs'

/** 控制台自己的脚本和样式 */
const ASSET = /^console\/([a-z]+)\.(js|css)$/

/** 网址末尾漏了斜杠：补上，不然页面里的文件都找不到 */
const slash = (res, key, search) => res.writeHead(302, { location: key + '/' + search }).end()

/** /fish-live/stage/<钥匙>/…：页面、事件流、声音、念完了和模型画没画出来的回执。 */
export function stageHandler(show) {
  return async (req, res) => {
    const url = new URL(req.url, 'http://stage')
    const [key = '', what = '', id = '', ...more] = url.pathname.slice('/fish-live/stage/'.length).split('/')
    if (!same(key, show.key)) return json(res, 404, { error: '没有这个页面。' })
    if (url.pathname.endsWith(key)) return slash(res, key, url.search)
    if (req.method === 'GET' && what === '') {
      res.writeHead(200, STAGE)
      return res.end(page('stage.html'))
    }
    if (req.method === 'GET' && ['live2d.js', 'player.js', 'backdrop.js', 'lib', 'model'].includes(what)) {
      let path
      try { path = decodeURIComponent([id, ...more].join('/')) } catch { /* 当没有 */ }
      const found = what.endsWith('.js') ? { type: 'text/javascript; charset=utf-8', body: page(what) } : what === 'lib' ? show.lib(path) : path && show.asset(path)
      if (!found) return json(res, 404, { error: '没有这个文件。' })
      return file(res, found.type, found.body)
    }
    if (req.method === 'GET' && what === 'events') return stream(res, send => show.join(send, url.searchParams.has('preview'), url.searchParams.get('page')))
    if (req.method === 'GET' && what === 'audio') return sound(res, show.line(id))
    if (req.method === 'POST' && what === 'ended') {
      show.ended(id)
      return json(res, 200, {})
    }
    if (req.method === 'POST' && what === 'drawn') {
      const body = await readJson(req, res)
      if (!body) return
      show.drawn(url.searchParams.get('page'), body.why)
      return json(res, 200, {})
    }
    json(res, 404, { error: '没有这个页面。' })
  }
}

/** /fish-live/relay/<钥匙>：弹幕姬插件把弹幕送到这里。只收，什么也不给。 */
export function relayHandler(show) {
  return async (req, res) => {
    const { pathname } = new URL(req.url, 'http://relay')
    if (!same(pathname.slice('/fish-live/relay/'.length), show.relayKey) || req.method !== 'POST') return json(res, 404, { error: '没有这个页面。' })
    const body = await readJson(req, res)
    if (!body) return
    show.relayed(body)
    json(res, 200, {})
  }
}

/** 配置没写对，起不来：只剩面板这一条路，谁来都是同一句「哪里不对」。一样只给主人看 */
export const brokenHandler = why => async (req, res, peer) => {
  if (peer?.signal?.aborted !== false || peer.principal?.kind !== 'owner') return json(res, 403, { error: '仅 DSH 主人可用。' })
  if (!/\/panel\/?(?:\?|$)/.test(req.url)) return json(res, 500, { error: why })
  // 用浏览器打开控制台的，看到的是一句话，不是一段 JSON
  res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(why)
}

/** 这几样是去打开自己那个端口上的网页，端口没开成就别去：同一个端口上可能是另一份 DSH 的 */
const ON_PORT = new Set(['browse', 'phone'])

/** /fish-live/panel：只有登录了的主人能用。只读的几样用 GET，参数写在网址里。 */
export function panelHandler(show, services, port, call) {
  const state = () => ({ ...show.state(), port, services: services?.state(), phone: call?.key ? { phase: call.phase } : call })
  const visit = async path => {
    if (!port) throw new Error('要先在配置里写 port。')
    await browse(`http://127.0.0.1:${port}/${path}`)
    return {}
  }
  const actions = {
    'service-start': body => { services.start(body.id); return state() },
    'service-stop': async body => { await services.stop(body.id); return state() },
    'service-all': () => { services.startAll(); return state() },
    // 桌面版的窗口打不开这个网页，交给系统的浏览器。钥匙不经过那一页
    browse: () => visit(`fish-live/control/${show.controlKey}/`),
    phone: () => {
      if (!call?.key) throw new Error(call?.error ?? '没有配通话。')
      return visit(`fish-call/${call.key}/`)
    },
    // 控制台可能是隧道那头的浏览器开着的，在这台机器上开网页没用：把网址给它，自己开
    'phone-path': () => ({ path: call?.key ? `/fish-call/${call.key}/` : undefined }),
    start: body => show.start(body),
    draft: body => show.draft(body.handoff, body.sheet),
    stop: () => show.stop(),
    mute: () => show.mute(),
    resume: () => show.resume(),
    cue: body => show.cue(String(body.name)),
    play: body => show.play(body.on === true, body.game === undefined ? undefined : String(body.game)),
    order: body => show.order(String(body.text ?? '')),
    layout: body => show.arrange(body),
    demo: body => show.setDemo(body.on === true),
    event: body => ({ taken: show.take(body, true) }),
    segment: body => show.segment(body.to),
    rundown: body => show.saveRundown(body.list),
    tell: body => show.tell(body.text),
    speak: body => show.speak(body.text),
    wrap: body => show.wrapUp(body.on === true),
    unblock: body => show.unblock(body.user),
    'silencer-scan': async () => { await show.silencer.scan(); return show.state() },
    'silencer-cancel': () => { show.silencer.cancel(); return show.state() },
    'silencer-forget': () => { show.silencer.forget(); return show.state() },
    'look-use': body => { show.looks.use(body.id); return state() },
    'look-drop': body => { show.looks.drop(body.id); return state() },
    'look-libs': () => { show.looks.fetchLibs(); return state() },
    price: body => show.setPrice(body),
    rename: async body => { await show.archive.rename(body.show, body.title); return {} },
    'bili-save': body => { show.bili.save(body); return show.state() },
    'bili-clear': () => { show.bili.clear(); return show.state() },
    'bili-connect': () => { show.bili.connect(); return show.state() },
    'bili-disconnect': async () => { await show.bili.disconnect(); return show.state() },
  }
  const num = v => v === null ? undefined : Math.max(0, Math.floor(Number(v)) || 0)
  const reads = {
    state,
    shows: () => show.archive.list(),
    feed: q => show.archive.feed(q.get('show'), { after: num(q.get('after')), before: num(q.get('before')), around: num(q.get('around')), time: q.get('time') ?? undefined }),
    find: q => show.archive.find(q.get('show'), q.get('q')),
    review: q => show.archive.review(q.get('show')),
    sounds: q => show.archive.sounds(q.get('show')),
    viewers: () => show.archive.viewers(),
    usage: () => show.archive.usage(),
  }
  return async (req, res, peer) => {
    if (!owned(peer)) return json(res, 403, { error: '仅 DSH 主人可用。' })
    const url = new URL(req.url, 'http://panel')
    const action = url.pathname.slice('/fish-live/panel/'.length)
    if (req.method === 'GET' && action === '') {
      res.writeHead(200, PRIVATE)
      return res.end(page('panel.html'))
    }
    if (req.method === 'GET' && Object.hasOwn(reads, action)) {
      try { return json(res, 200, await reads[action](url.searchParams)) } catch (err) { return json(res, 400, { error: err.message }) }
    }
    if (req.method === 'GET' && action === 'sound') {
      const body = await show.archive.sound(url.searchParams.get('show'), url.searchParams.get('n')).catch(() => undefined)
      if (!body) return json(res, 404, { error: '这句没有录音。' })
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': body.length, 'cache-control': 'no-store' })
      return res.end(body)
    }
    const [, name, ext] = ASSET.exec(action) ?? []
    if (req.method === 'GET' && name && existsSync(new URL(`./ui/${action}`, import.meta.url))) {
      return file(res, (ext === 'js' ? 'text/javascript' : 'text/css') + '; charset=utf-8', page(action))
    }
    if (req.method === 'POST' && action === 'look-import') {
      if (!sameOrigin(req)) return json(res, 403, { error: '只接受同源请求。' })
      if (req.headers['content-type'] !== 'application/octet-stream') return json(res, 415, { error: '要传模型文件。' })
      try { return json(res, 200, await show.looks.take(req)) } catch (err) { return json(res, 400, { error: err.message }) }
    }
    if (req.method !== 'POST' || !Object.hasOwn(actions, action)) return json(res, 404, { error: '没有这个操作。' })
    if (!sameOrigin(req)) return json(res, 403, { error: '只接受同源请求。' })
    const body = await readJson(req, res)
    if (!body) return
    if (ON_PORT.has(action) && show.portError) return json(res, 400, { error: show.portError })
    try { json(res, 200, await actions[action](body)) } catch (err) { json(res, 400, { error: err.message }) }
  }
}

const OWNER = { signal: { aborted: false }, principal: { kind: 'owner' } }
/**
 * 自己开一个只在本机的端口，几个页面都靠钥匙认。
 * 桌面版的 DSH 每次开的端口不一样，浏览器也登录不了；这样 OBS 和弹幕姬里填的网址不用改。
 */
export function serve(show, port, warn, services, call) {
  const [stage, relay] = [stageHandler(show), relayHandler(show)]
  // 钥匙写在网址里的两个：对上了就当主人，换成 DSH 那边的网址再交给同一份代码
  const locked = [{ at: '/fish-live/control/', to: '/fish-live/panel/', key: show.controlKey, handle: panelHandler(show, services, port, call) }]
  if (call?.key) locked.push({ at: '/fish-call/', to: '/fish-call/', key: call.key, handle: callHandler(call, show) })
  const server = createServer((req, res) => {
    const { url } = req
    const handle = url.startsWith('/fish-live/stage/') ? stage : url.startsWith('/fish-live/relay/') ? relay : undefined
    let done
    if (handle) done = handle(req, res)
    else {
      const door = locked.find(d => url.startsWith(d.at) && same(url.slice(d.at.length).split(/[/?]/)[0], d.key))
      if (!door) return json(res, 404, { error: '没有这个页面。' })
      const rest = url.slice(door.at.length + door.key.length)
      if (!rest.startsWith('/')) return slash(res, door.key, rest)
      req.url = door.to + rest.slice(1)
      done = door.handle(req, res, OWNER)
    }
    done.catch(() => { if (!res.headersSent) json(res, 500, { error: '出错了。' }); else res.destroy() })
  })
  // 端口开不了不耽误别的，控制台里看得到为什么
  const failed = why => { show.portFailed?.(why); warn('fish-live：' + why) }
  server.on('error', err => failed(err.code === 'EADDRINUSE'
    ? `${port} 端口被别的程序占着，可能是另一份 DSH。把配置里的 port 换一个数，重启 DSH，OBS 和弹幕姬里的网址也跟着改。`
    : `${port} 端口开不了：${err.code}。把配置里的 port 换一个数，重启 DSH。`))
  if (/^\d{1,5}$/.test(port) && port > 0 && port < 65536) server.listen(Number(port), '127.0.0.1')
  else failed(`配置里的 port 没写对：${JSON.stringify(port)}。要写 1 到 65535 之间的一个数，改完重启 DSH。`)
  return () => { server.closeAllConnections(); server.close() }
}
