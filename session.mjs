import { createHash, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { failText } from './text.mjs'

// 直播用的会话，打电话也用它。它和主会话是分开的，而且只许带三样东西进模型：
// 直播的系统提示（含公开交接单）、本场我们自己递的话、她自己说过的话。
// 给了工具的（玩游戏的那条、能问本体的那条）多一样：我们给的那几个工具，和它们原样的结果。
// 前面几道是把别的东西拿掉；最后一道 check 看真正要发出去的请求，多一样就不发。

const digest = text => createHash('sha256').update(text).digest('hex')
const textOf = content => typeof content === 'string' ? content
  : (Array.isArray(content) ? content : []).map(b => b?.type === 'text' ? b.text : '\0' + b?.type).join('')

const DENIED = '这里不能用这个工具。'
// 一轮停在半路时，还没跑的、没记下结果的调用由宿主补上结果，都是写死的话，不经过 finalizeContent，只能在这里认
const HOST_FILLED = new Set([
  'Error: tool call aborted before dispatch',
  'The tool call was interrupted before the Harness recorded it as started. Retry it if it is still needed.',
  'The tool call was interrupted after it was recorded, but no result was durably recorded. Its outcome is unknown. Decide whether to retry from the tool semantics: retry only if the operation is read-only or idempotent; if it may have side effects, first verify external state or ask the user. Do not retry blindly.',
])

export class LeakError extends Error {}

const inUse = new Set() // 这会儿正用着的那几条会话：说话的、玩游戏的

/** 核对一次请求。不合格就抛 LeakError；信息里只写是哪一类，不带正文。 */
export function checkRequest(options, { system, sent, allowed = new Set() }) {
  if (options.system) throw new LeakError('请求里多了一段系统提示')
  const extra = (options.tools ?? []).filter(t => !allowed.has(t.name))
  if (extra.length) throw new LeakError('请求里带了工具：' + extra.map(t => t.name).join('、').slice(0, 200))
  let systems = 0
  const unknown = new Map() // 她自己编的工具名，DSH 回的只会是这两句
  for (const m of options.messages ?? []) {
    if (m.role === 'system') {
      systems++
      if (textOf(m.content).trim() !== system.trim()) throw new LeakError('系统提示和直播用的那份不一样')
    } else if (m.role === 'user') {
      if (!sent.has(digest(textOf(m.content)))) throw new LeakError('有一条不是直播递的消息')
    } else if (m.role === 'assistant') {
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b?.type === 'tool-call' && allowed.size) {
          if (!allowed.has(b.name)) unknown.set(b.id, ['Error: ' + DENIED, `Error: unknown tool "${b.name}"`])
        } else if (b?.type !== 'text' && b?.type !== 'reasoning') throw new LeakError('她的消息里有文字以外的内容')
      }
    } else if (m.role === 'tool' && allowed.size) {
      const text = textOf(m.content)
      const known = unknown.get(m.toolCallId)?.includes(text) || HOST_FILLED.has(text) || sent.has(digest(text))
      if (!known) throw new LeakError('有一条工具结果不是我们给的')
    } else {
      throw new LeakError('有一条角色不认识的消息')
    }
  }
  if (systems !== 1) throw new LeakError('系统提示应该正好一份')
}

/**
 * 开一条直播会话。
 * on.text(turn, 增量)；on.end(turn, 原因, { entered })；on.leak(说明)。turn 是我们递话时发的号。
 * entered 是那句话进没进她的历史：刚递就取消的没进，她没看到，要的话并到下一句里再递。
 * tools 缺省一个也没有。给了就只有这几个：{ name, description, parameters, run(参数, signal) → 文字, last }。
 * reads(参数) 回答这次是不是只看不动：没等到回话时，只看的不用提醒她「可能已经做了」。
 * last 是「调完这个工具，这一轮就可以完了」：'spoke' 要她这一轮说过话才算，不然再走一步，免得一声不吭；true 是一定完。
 * 有工具时一轮会走好几步。给了 on.step 的，每一步（重试也算）开始叫一次 on.step(turn)，前面写的由外面作废。
 * place 是给人看的：工作区叫什么，出错时说是哪边的事。
 */
export async function openSession(ctx, { dir, title, system, on, tools: given = [], place = '直播' }) {
  const sc = ctx.get('sessionController')
  const reg = ctx.get('workspaceRegistry')
  if (!sc?.create || !reg?.create) throw new Error('这个 DSH 没有建会话的服务。')

  const id = randomUUID()
  inUse.add(id) // 要赶在建会话之前：sealOld 见到不认识的就封掉
  const sent = new Set()
  const offs = []
  const mine = agent => String(agent?.session?.id ?? '') === id
  const shadowed = new Set()
  const allowed = new Set(given.map(t => t.name))
  const results = new Map()
  const defs = given.map(({ name, description, parameters, run, last, reads }) => ({
    name, description, parameters, host: 'independent',
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      let text
      try { text = await run(args, exec.signal) } catch (err) { text = reads?.(args) ? '没查成：' + err.message : failText(err) }
      results.set(exec.callId, text)
      if (last === true || last && current?.said) exec.concludeTurn()
      return text
    },
    // 最后一道：不管中间谁改过结果，她看到的都是我们给的原话
    finalizeContent(exec) {
      const text = results.get(exec.callId) ?? '这次没调成，看看参数写对了没有。'
      results.delete(exec.callId)
      sent.add(digest(text))
      return [{ type: 'text', text }]
    },
  }))
  let prompt // 直播会话自己那层的 systemPrompt
  let sealed = false
  let closed = false
  let current // 正在答的那一轮：{ turn, attempt, spoke 这一步出过声, said 这一轮出过声, sink 不念、只收着的, over }

  offs.push(ctx.on('agent/created', ({ agent }) => {
    if (!mine(agent)) return
    const { systemPrompt, tools } = agent.ctx
    // complete 段：别的插件在组装时加的、改的都不算数
    systemPrompt.section({ name: 'fish-live', order: 0, text: system, interpolate: false, complete: true })
    systemPrompt.suppressRuntimeContext()
    // 给这条会话换一个写死的工具总表，直播那条是空的。按名字一个个藏不行：
    // 有的插件（比如 Windows 上的 cua_run_code）把工具挂在会话自己那层，restrict 管不到
    const none = () => {}
    tools.setRoot({ register: () => none, include: () => none, get: name => defs.find(d => d.name === name), getAll: () => defs })
    prompt = systemPrompt
    sealed = true
  }))
  offs.push(ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const out = await next()
    if (String(context.session?.id ?? '') !== id) return out
    // 标了 required 的运行信息（工作目录、代理名这些）压不住，发请求前宿主还会补回来。用同名的空段盖掉
    for (const { name } of out.contexts) {
      if (shadowed.has(name) || !prompt) continue
      shadowed.add(name)
      prompt.context({ name, order: 0, text: '' })
    }
    return { ...out, contexts: [] }
  }, { prepend: true }))
  offs.push(ctx.on('agent/pre-step', async ({ agent }, next) => {
    const decision = await next()
    if (!mine(agent) || decision.kind === 'reject') return decision
    return { ...decision, messages: decision.messages.filter(m => sent.has(digest(textOf(m.content)))) }
  }, { prepend: true }))
  offs.push(ctx.tools.guard(exec => mine(exec.agent) && !allowed.has(exec.name) ? DENIED : undefined))
  offs.push(ctx.on('llm/stream', (options, next) => {
    if (String(options.sessionId ?? '') !== id) return next()
    try {
      if (closed) throw new LeakError(place + '已经收了')
      if (!sealed) throw new LeakError(place + '会话没有封好')
      // 起标题、压缩这类附带的请求也不发：直播用不着
      if (options.purpose) throw new LeakError('附带的请求：' + options.purpose)
      checkRequest(options, { system, sent, allowed })
    } catch (err) {
      if (!options.purpose && !closed) on.leak(err.message)
      throw err
    }
    return next()
  }, { prepend: true }))
  offs.push(ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (!mine(agent) || !current) return
    if (frame.type === 'start' && on.step) {
      current.attempt = frame.attemptId
      on.step(current.turn)
    } else if (frame.type === 'start') {
      // 已经念出去半截又重试的，不从头再念一遍
      current.attempt = current.spoke ? undefined : frame.attemptId
    } else if (frame.type === 'chunk' && frame.attemptId === current.attempt && frame.chunk.type === 'text-delta') {
      current.spoke = current.said = true
      if (current.over) current.sink += frame.chunk.text
      else on.text(current.turn, frame.chunk.text)
    }
  }))
  offs.push(ctx.on('session/event', (session, event) => {
    if (String(session?.id ?? '') !== id || !current) return
    if (event.type === 'user/message' && event.data.source?.rpcId === current.rpcId) current.entered = true
    if (event.type === 'step/start') current.spoke = false
    if (event.type !== 'turn/end') return
    const { turn, over, sink, entered = false } = current
    const reason = event.data.reason?.kind ?? 'unknown'
    current = undefined
    if (over) over(reason, sink)
    else on.end(turn, reason, { entered })
  }))

  const stop = async () => {
    if (current) current.cancelled = true
    try { await sc.cancel({ sessionId: id }) } catch { /* 没在答，不用停 */ }
  }
  const close = async () => {
    if (closed) return
    closed = true
    current = undefined
    await stop()
    inUse.delete(id) // 上面那些一撤，它就归 sealOld 管
    for (const off of offs.reverse()) off()
  }

  try {
    const ws = await reg.create(dir, place)
    const created = await sc.create({ workspaceId: ws.id, sessionId: id })
    if (String(created.sessionId) !== id) throw new Error(`DSH 没有给新会话，${place}不开。`)
    await sc.rename({ sessionId: id, title }).catch(() => {})
  } catch (err) {
    await close()
    throw err
  }

  /** 来源不写成人说的：nowledge-mem 只为人说的话去翻记忆，一翻要等一秒多，翻到的反正也会被上面拿掉 */
  async function give(text) {
    sent.add(digest(text))
    const mark = current
    try {
      const { agent, error } = await sc.resolveAgent(id)
      if (!agent) throw error ?? new Error(place + '会话打不开。')
      if (current !== mark) return // 等的时候收播了
      if (mark?.cancelled) {
        // 还没递出去就不要了
        current = undefined
        return mark.over ? mark.over('aborted', '') : on.end(mark.turn, 'aborted', { entered: false })
      }
      agent.inbox?.clear() // 刚递就取消的那句，宿主会放回收件箱；不清掉，下一次就先答它，全错一位
      const rpcId = 'fish-live-' + randomUUID()
      if (mark) mark.rpcId = rpcId
      agent.followup({ id: rpcId, role: 'user', content: [{ type: 'text', text }], source: { kind: 'fish-live', rpcId } })
    } catch (err) {
      if (current === mark) current = undefined
      throw err
    }
  }

  return {
    id,
    async say(turn, text) {
      if (closed || current) throw new Error('上一轮还没答完。')
      current = { turn }
      await give(text)
    },
    /** 下播以后让她写一份东西，不念，写完返回。正在答的那一轮先停掉 */
    async write(text, ms = 90_000) {
      if (current) await stop()
      for (let i = 0; current && i < 100; i++) await new Promise(r => setTimeout(r, 100))
      if (closed || current) throw new Error('上一轮停不下来。')
      let timer
      try {
        return await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('写得太久了。')), ms)
          current = { sink: '', over: (reason, wrote) => reason === 'completed' && wrote.trim() ? resolve(wrote) : reject(new Error('没写完：' + reason)) }
          give(text).catch(reject)
        })
      } finally { clearTimeout(timer) }
    },
    async cancel() {
      if (current) await stop()
    },
    close,
  }
}

const OLD = '这是播完了的直播会话，里面有观众的原话，工具都停用了。要做事请换一条会话。'
const fold = path => process.platform === 'win32' || process.platform === 'darwin' ? path.toLowerCase() : path
/** DSH 记的是真实路径，家目录是链接时和我们拼的不一样。文件夹没了就看它上一层 */
function realOf(dir) {
  try { return realpathSync(dir) } catch { /* 还没建，或者删了 */ }
  try { return join(realpathSync(dirname(dir)), basename(dir)) } catch { return dir }
}
const within = (dir, path) => {
  const rel = relative(fold(dir), fold(path))
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

/**
 * 播完的会话还留在 DSH 的列表里，里面是观众的原话。上面那些封法跟着那一场撤掉了，重启以后点进去就是普通会话，工具全都有。
 * 插件开着就一直看着：在 dirs 这几个文件夹里、这会儿又没在用的会话，一个工具也不给。why 是她去用工具时听到的话。
 */
export function sealOld(ctx, dirs, why = OLD) {
  const old = agent => {
    const cwd = agent?.session?.header?.cwd
    if (typeof cwd !== 'string' || inUse.has(String(agent.session.id))) return false
    return dirs.some(dir => within(resolve(dir), resolve(cwd)) || within(realOf(dir), resolve(cwd)))
  }
  const seal = agent => {
    if (!old(agent)) return
    const none = () => {}
    // 换成空的总表，她连工具的名字都看不到。0.2 没有这个，靠下面那道门
    try { agent.ctx.tools.setRoot?.({ register: () => none, include: () => none, get: () => undefined, getAll: () => [] }) } catch { /* 这一场自己封过，换不了第二次 */ }
  }
  ctx.tools?.guard(exec => old(exec.agent) ? why : undefined)
  ctx.on('agent/created', ({ agent }) => seal(agent))
  for (const agent of ctx.get('agents')?.list?.() ?? []) seal(agent) // 比插件先起来的
}
