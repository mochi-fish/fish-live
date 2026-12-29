import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { wav } from '../archive.mjs'
import { apply } from '../index.mjs'

// 外面的几样都用假的顶上：DSH 和模型、语音服务、舞台页。延迟写死，还各自记下时刻，
// 量出来的总时间减掉它们用掉的，剩下的就是插件自己的。

export const now = () => performance.now()
const temps = []
export const temp = () => { const dir = mkdtempSync(join(tmpdir(), 'fish-live-bench-')); temps.push(dir); return dir }
export const sweep = () => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) }
export const listen = async (handler, port = 0) => {
  const server = createServer(handler)
  await new Promise(r => server.listen(port, '127.0.0.1', r))
  return { url: 'http://127.0.0.1:' + server.address().port, port: server.address().port, close: () => new Promise(r => { server.close(r); server.closeAllConnections() }) }
}
/** 等一个结果，太久就说清楚在等什么 */
export async function within(promise, what, ms = 60_000) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error('等不到：' + what)), ms) })])
  } finally { clearTimeout(timer) }
}

const part = text => [{ type: 'text', text }]

/**
 * 假的 DSH：只有插件用得到的那几样，事件的先后照 DSH 的来。
 * model({ agent, text, step }) 扮模型，请求真的发到它手上才叫，返回 { think: 想多久, mull: 想了什么, say: 要说的, calls: [{ name, args }], every: 每段隔多久, size: 一段几个字, onText(写到哪了, 时刻) }。
 * 它照自己的钟写：插件处理得慢，后面的字也不等。onText 的时刻是照钟该写到的，所以插件拖的时间不会算到模型头上。
 * main 是她平时那条会话的编号，写了才有。wait 能换成拨着走的钟。
 */
export function createHost({ model, main, wait = (ms, signal) => delay(ms, undefined, { signal }) }) {
  const hooks = {}
  const offs = []
  const guards = new Set()
  const agents = new Map()
  const h = { agents, checks: [], inHooks: 0 } // checks：每次发请求前，插件核对用了多少毫秒；inHooks：插件正拦着、还没放行的有几处
  const toolsOf = agent => agent.root ? agent.root.getAll() : agent.tools

  function create(id) {
    const agent = { session: { id }, history: [], tools: [], queue: [], running: false }
    agent.ctx = {
      systemPrompt: { section(s) { agent.system = s.text }, suppressRuntimeContext() {}, context() {} },
      tools: { setRoot(root) { agent.root = root }, register(def) { agent.tools.push(def); return () => { agent.tools = agent.tools.filter(d => d !== def) } } },
    }
    agent.followup = m => { agent.queue.push(m); run(agent) }
    agents.set(id, agent)
    ctx.emit('agent/created', { agent })
    return agent
  }
  async function run(agent) {
    if (agent.running) return
    agent.running = true
    while (agent.queue.length) await turn(agent, agent.queue.shift())
    agent.running = false
  }
  async function turn(agent, m) {
    const { session, history } = agent
    const event = (type, data = {}) => ctx.emit('session/event', session, { type, data })
    const frame = data => ctx.emit('agent/assistant-stream', { agent, frame: data })
    const { signal } = agent.abort = new AbortController()
    let kind = 'completed'
    event('turn/start')
    try {
      const { messages } = await fall('agent/pre-step', [{ agent }], async () => ({ kind: 'enter', messages: [m] }))
      for (const message of messages) { history.push({ role: 'user', content: message.content }); event('user/message', message) }
      for (let step = 0, over = false; !over; step++) {
        event('step/start')
        await fall('system-prompt/assemble', [{}, { session }], async () => ({ contexts: [] }))
        const request = { sessionId: session.id, messages: [...agent.system ? [{ role: 'system', content: part(agent.system) }] : [], ...history], tools: toolsOf(agent) }
        const began = now()
        await fall('llm/stream', [request], () => {})
        h.checks.push(now() - began)
        const { think = 0, mull = '', say = '', calls = [], every = 0, size = 2, onText = () => {} } = model({ agent, text: m.content[0].text, step })
        let due = now() + think
        if (think) await wait(think, signal)
        const attemptId = randomUUID()
        frame({ type: 'start', attemptId })
        const stream = async (text, chunk) => {
          for (let i = 0; i < text.length; i += size) {
            if (every) await wait(Math.max(0, (due += every) - now()), signal)
            onText(text.slice(0, i + size), due)
            frame({ type: 'chunk', attemptId, chunk: chunk(text.slice(i, i + size)) })
          }
        }
        await stream(say, text => ({ type: 'text-delta', text }))
        const made = calls.map(c => ({ ...c, id: randomUUID(), json: JSON.stringify(c.args) }))
        for (const { id, name, json } of made) await stream(json, argumentsDelta => ({ type: 'tool-call-delta', id, name, argumentsDelta }))
        const content = [...mull ? [{ type: 'reasoning', text: mull }] : [], ...say ? part(say) : [], ...made.map(({ id, name }) => ({ type: 'tool-call', id, name }))]
        history.push({ role: 'assistant', content })
        event('assistant/message', { message: { content }, usage: { inputTokens: 200, cacheReadTokens: 50 * history.length, outputTokens: say.length } })
        over = !made.length
        for (const { id, name, args, json } of made) {
          event('tool/call', { callId: id, name, arguments: json })
          const def = toolsOf(agent).find(d => d.name === name)
          const exec = { callId: id, name, agent, signal, concludeTurn() { over = true } }
          const denied = [...guards].map(g => g(exec)).find(Boolean)
          let result = part('Error: ' + denied)
          if (!denied) result = def.output.render(args, await def.execute(args, exec))
          if (!denied && def.finalizeContent) result = def.finalizeContent(exec)
          history.push({ role: 'tool', toolCallId: id, content: result })
          event('tool/result', { message: { toolCallId: id, content: result } })
        }
      }
    } catch { kind = signal.aborted ? 'cancelled' : 'error' }
    event('turn/end', { reason: { kind } })
  }
  async function fall(name, args, last) {
    const list = hooks[name] ?? []
    const go = i => i < list.length ? list[i](...args, () => go(i + 1)) : last()
    h.inHooks++
    try { return await go(0) } finally { h.inHooks-- }
  }

  const services = {
    workspaceRegistry: { create: async () => ({ id: 'w' }) },
    agents: { get: id => agents.get(id) },
    sessionController: {
      async create({ sessionId }) { create(sessionId); return { sessionId } },
      async rename() {},
      async list() { return { items: [...agents.keys()].map(sessionId => ({ sessionId })) } },
      async cancel({ sessionId }) { agents.get(sessionId)?.abort?.abort() },
      async resolveAgent(id) { return { agent: agents.get(id) } },
      async prompt({ requestId, sessionId, content }) { agents.get(sessionId).followup({ content, source: { kind: 'im', rpcId: requestId } }) },
    },
  }
  const ctx = h.ctx = {
    get: name => services[name],
    on(name, fn, o) {
      const list = hooks[name] ??= []
      o?.prepend ? list.unshift(fn) : list.push(fn)
      return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1) }
    },
    emit(name, ...args) { for (const f of [...hooks[name] ?? []]) f(...args) },
    effect(fn) { offs.push(fn()) },
    inject(_names, fn) { fn(ctx) },
    logger: () => ({ warn(text) { throw new Error(text) } }),
    tools: { guard(f) { guards.add(f); return () => guards.delete(f) }, setRoot() {} },
    webServer: { register: () => () => {} },
  }
  if (main) create(main)
  h.close = async () => { for (const off of offs.reverse()) await off?.() }
  return h
}

const RATE = 24_000
export const CHAR_MS = 200 // 一个字念 0.2 秒，和 voice.mjs 估的一样
/**
 * 假的语音服务，收 OpenAI 格式的请求，回 WAV。log 记每句什么时候来的、什么时候给出第一块。
 * slow 不写：等 firstMs 以后整句一次给；写了就边合成边给，合成一秒声音要 slow 秒。
 * fault(文字, 第几次) 说这一次怎么坏：'503'、'400'、'drop'（没回话就断）、'cut'（给了一半就断）、'empty'、'page'（回了个网页）。
 */
export async function startTts({ firstMs = 0, slow, fault = () => {} } = {}) {
  const log = new Map()
  const server = await listen(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405); return res.end() }
    let body = ''
    for await (const c of req) body += c
    const { input } = JSON.parse(body)
    const entry = log.get(input) ?? { tries: 0 }
    log.set(input, entry)
    entry.at = now()
    const bad = fault(input, entry.tries++)
    await delay(firstMs)
    if (bad === '503' || bad === '400') { res.writeHead(Number(bad)); return res.end() }
    if (bad === 'drop') return req.socket.destroy()
    if (bad === 'page') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<p>') }
    res.writeHead(200, { 'content-type': 'audio/wav' })
    if (bad === 'empty') return res.end()
    const sound = wav(Buffer.alloc([...input].length * CHAR_MS * RATE / 1000 * 2), RATE)
    entry.firstAt = now()
    if (bad === 'cut') return res.write(sound.subarray(0, sound.length >> 1), () => setTimeout(() => req.socket.destroy(), 100)) // 晚一点断，好让这半句先念起来
    if (!slow) return res.end(sound)
    const step = RATE / 10 * 2 // 一块 0.1 秒
    for (let i = 0; i * step < sound.length && !res.destroyed; i++) {
      await delay(entry.firstAt + (i + 1) * 100 * slow - now())
      if (res.destroyed) return
      res.write(sound.subarray(i * step, (i + 1) * step))
    }
    res.end()
  })
  return { ...server, log }
}

/**
 * 假的舞台页，做的事和 ui/stage.html 一样：收事件，取声音，念完回一声。playMs 是一句「念」多久，不写就照声音的长短念。
 * 每句记下 { at: 收到这句, firstAt: 第一块声音, stall: 念到一半没声音了多久, endedAt: 念完 }。
 */
export async function openStage(base, { playMs, preview = false, onEvent = () => {} } = {}) {
  const abort = new AbortController()
  const lines = new Map() // 文字 → { line, heard, over }，heard 和 over 是可以等的
  const slot = text => {
    if (!lines.has(text)) lines.set(text, { heard: Promise.withResolvers(), over: Promise.withResolvers() })
    return lines.get(text)
  }
  async function play({ id, text, rate }) {
    const line = { text, at: now(), stall: 0 }
    const { heard, over } = slot(text)
    let until = 0 // 收到的声音放到什么时候为止
    const res = await fetch(base + 'audio/' + id)
    for await (const chunk of res.body) {
      const t = now()
      if (!line.firstAt) { line.firstAt = t; heard.resolve(line) }
      if (until && until < t) line.stall += t - until
      until = Math.max(until, t) + chunk.length / 2 / rate * 1000
    }
    await delay(playMs ?? until - now())
    line.endedAt = now()
    over.resolve(line)
    if (!preview) await fetch(base + 'ended/' + id, { method: 'POST' })
  }
  const res = await fetch(base + 'events' + (preview ? '?preview' : ''), { signal: abort.signal })
  ;(async () => {
    let rest = ''
    const text = new TextDecoder()
    for await (const chunk of res.body) {
      const blocks = (rest + text.decode(chunk, { stream: true })).split('\n\n')
      rest = blocks.pop()
      for (const block of blocks) {
        const [, type, data] = /^event: (\w+)\ndata: (.*)$/s.exec(block) ?? []
        if (!type) continue
        const body = JSON.parse(data)
        onEvent(type, body, now())
        if (type === 'line' && !preview) play(body).catch(() => {})
      }
    }
  })().catch(() => {})
  return {
    /** 等到这句出声、念完 */
    heard: text => within(slot(text).heard.promise, '出声：' + text),
    over: text => within(slot(text).over.promise, '念完：' + text),
    close() { abort.abort() },
  }
}

/** 照 DSH 装插件的样子把整个插件跑起来，从它自己开的端口进出。每次一个新的家目录 */
export async function launch({ config, model, main }) {
  const probe = await listen(() => {})
  await probe.close() // 端口放开了再给插件用
  const { port } = probe
  const home = process.env.DSH_HOME = temp() // apply 当场就读
  const host = createHost({ model, main })
  apply(host.ctx, { port, ...main && { session: main }, ...config })
  const key = name => readFileSync(join(home, 'fish-live', name), 'utf8')
  const root = `http://127.0.0.1:${port}/fish-live/`
  const send = async (path, body) => {
    const res = await fetch(root + path, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const text = await res.text()
    if (!res.ok) throw new Error(`${path.replace(/\/.*\//, '/…/')} 回了 ${res.status}：${text}`)
    return { ...JSON.parse(text), bytes: Buffer.byteLength(text) }
  }
  return {
    host, stage: root + 'stage/' + key('stage-key') + '/',
    /** 控制台的接口：有 body 是操作，没有是读 */
    control: (action, body) => send(`control/${key('control-key')}/${action}`, body),
    /** 弹幕姬插件那条路 */
    relay: message => send('relay/' + key('relay-key'), message),
    close: () => host.close(),
  }
}
