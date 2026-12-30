import { openMic } from './mic.js'

const $ = id => document.getElementById(id)
const base = location.pathname.replace(/\/?$/, '/')
/** 浏览器里记一样东西，不给 value 就是读。不让存的浏览器当没存过 */
function kept(box, name, value) {
  try {
    if (value !== undefined) window[box][name] = value
    return window[box][name]
  } catch { return value }
}
// 哪个网页在打：刷新了还是同一个，另开一个标签就不是
const seat = kept('sessionStorage', 'seat') ?? kept('sessionStorage', 'seat', [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join(''))

const el = (cls, text) => { const li = document.createElement('li'); li.className = cls; li.textContent = text; return li }
/** 往记录里添一行。主人往上翻着看的时候不拽下来 */
function put(li) {
  const log = $('log')
  const low = log.scrollHeight - log.scrollTop - log.clientHeight < 60
  log.append(li)
  if (low) log.scrollTop = log.scrollHeight
  return li
}
function complain(text) {
  $('error').textContent = text ?? ''
  $('error').hidden = !text
}

/** 网址后面带上哪个网页、她正说到哪儿 */
function where(what, more = {}) {
  const at = left ?? player.at
  return base + what + '?' + new URLSearchParams({ seat, ...at && { line: at.id, at: at.ms }, ...more })
}
async function post(what, more, sound) {
  const res = await fetch(where(what, more), {
    method: 'POST', headers: { 'content-type': sound ? 'application/octet-stream' : 'application/json' }, body: sound ?? '{}',
  }).catch(() => { throw new Error('连不上她那边。') })
  const data = await res.json().catch(() => ({ error: '她那边没答话。' }))
  if (!res.ok) throw new Error(data.error)
  return data
}
const quietly = promise => promise.catch(err => complain(err.message))

let state = { phase: 'off' }
let mic, model, talking = false, muted = false
let spokeAt // 主人刚说完的时刻，等着看她多久出声
let bubble // 她这句的气泡
let calm // 不说话了，过一会儿表情收回来
let offline = false // 和 DSH 断开了
let working = false // 点过了，还没弄完
let opening = 0 // 第几次开话筒：等权限的时候挂了、换了，先开的那个就不要了
let left // 点挂断那一刻她说到哪儿
let parting = false // 点过挂断，还没送到
let clicked = -Infinity // 上一次点下去、或者电话断了的时刻
const cue = names => { for (const name of names ?? []) model?.cue(name) }

const player = window.createPlayer({
  base, query: '?seat=' + seat,
  begin(line) {
    clearTimeout(calm)
    $('caption').textContent = line.text
    bubble = put(el('her', line.text))
    cue(line.cues)
    const lag = spokeAt && Math.round(performance.now() - spokeAt)
    spokeAt = undefined
    if (!lag) return
    const small = document.createElement('small')
    small.textContent = `等了 ${(lag / 1000).toFixed(1)} 秒`
    bubble.append(small)
    quietly(post('began/' + line.id, { lag }))
  },
  quiet() {
    $('caption').textContent = ''
    clearTimeout(calm)
    calm = setTimeout(() => model?.cue('平常'), 5000)
  },
})
;(function lips() {
  $('mouth').setAttribute('ry', 3 + player.mouth() * 20)
  requestAnimationFrame(lips)
})()

// —— 主人说话 ——

let n = Date.now() % 1e9 // 第几句。刷新以后接着往上数，不和前面的重
let sending = Promise.resolve() // 一样一样送，先后不乱
let begun // 她那边知道主人开口了的是第几句
/** 送一样东西，返回她那边怎么答 */
const send = (what, more, sound) => sending = sending.then(async () => {
  // 开口那一下正好断着线，没送到：补上，不然整句她都不认
  if ((what === 'listen' || what === 'finish') && begun !== more.n) { await post('begin', { n: more.n }); begun = more.n }
  const got = await post(what, more, sound)
  if (what === 'begin') begun = more.n
  return got
}).catch(err => { complain(err.message); return {} })

const hearing = {
  begin() {
    n++
    talking = true
    document.body.classList.add('hearing')
    if (player.at) player.volume(0.25) // 先让她小声，是不是真要插话听清楚再定
    send('begin', { n })
    draw()
  },
  async probe(pcm, ms) { if (player.at || state.thinking) await send('listen', { n, ms: Math.round(ms) }, pcm) },
  pause: (pcm, ms) => listenTo(pcm, ms),
  more: (pcm, ms) => listenTo(pcm, ms, { more: 1 }),
  end(ms) {
    done()
    spokeAt = performance.now() - mic.silence()
    send('finish', { n, ms: Math.round(ms) })
  },
  drop() {
    done()
    send('drop', { n })
  },
  level(p) { $('level').firstElementChild.style.transform = `scaleY(${p.toFixed(2)})` },
  gone() { deafen(); draw(); complain('话筒断了。插好以后点「接着说」。') },
}
/** 停下来了：送去听写，答复里有还要等多久才算说完 */
async function listenTo(pcm, ms, more) {
  const mine = n
  const { wait } = await send('listen', { n, ms: Math.round(ms), ...more }, pcm)
  if (wait && mine === n) mic?.wait(wait)
}
function done() {
  talking = false
  document.body.classList.remove('hearing')
  draw()
}

async function listen() {
  if (mic) return
  const mine = ++opening
  const got = await openMic({ base, device: kept('localStorage', 'mic'), endMs: state.pace?.endMs, on: hearing })
  if (mine !== opening) return got.close()
  mic = got
  mic.mute(muted || state.phase !== 'live')
  const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput')
  $('mics').replaceChildren(...all.map(d => new Option(d.label || '话筒', d.deviceId, false, d.deviceId === mic?.device)))
  $('which').hidden = all.length < 2
}
function deafen() {
  opening++
  mic?.close()
  mic = undefined
  if (talking) hearing.drop() // 不说一声的话，她那边一直当你在说，不出声
  hearing.level(0)
}

// —— 响铃 ——

let ringing
function ring(on) {
  if (!on) { ringing?.close(); ringing = undefined; return }
  if (ringing) return
  ringing = new AudioContext()
  const level = ringing.createGain()
  level.gain.value = 0
  for (const hz of [440, 554]) { const tone = ringing.createOscillator(); tone.frequency.value = hz; tone.connect(level); tone.start() }
  level.connect(ringing.destination)
  // 响一声停三秒，先排上三分钟的
  for (let t = 0.2; t < 180; t += 4) {
    level.gain.setTargetAtTime(0.05, ringing.currentTime + t, 0.03)
    level.gain.setTargetAtTime(0, ringing.currentTime + t + 1, 0.05)
  }
}

// —— 画面 ——

function draw() {
  const { phase, mine, thinking, since, busy, handing } = state
  const live = phase === 'live'
  ring(phase === 'ringing' && mine && mic !== undefined)
  document.body.classList.toggle('off', phase === 'off')
  document.body.classList.toggle('thinking', Boolean(mine && thinking))
  model?.think(Boolean(mine && thinking))
  $('status').textContent = offline ? '和她那边断开了，正在重连…' : phase === 'off' ? busy ?? (handing ? '挂了，正在把记录交给平时的她' : '没在通话')
    : !mine ? '电话正在另一个网页打'
      : phase === 'ringing' ? '正在接…她在写通话单，要等一会儿'
        : !mic ? '点「接着说」打开话筒' : talking ? '在听你说' : player.at ? '在说' : thinking ? '在想' : muted ? '话筒关着' : '在听'
  $('go').textContent = phase === 'off' ? '打电话' : !mine ? '换到这里接' : !mic ? '接着说' : '挂断'
  $('go').classList.toggle('end', mine && mic !== undefined)
  $('go').disabled = phase === 'off' && Boolean(busy)
  $('end').hidden = !(phase !== 'off' && mine && !mic)
  $('mute').hidden = !(live && mine && mic)
  $('mute').textContent = muted ? '开话筒' : '关话筒'
  $('mute').setAttribute('aria-pressed', muted)
  $('clock').hidden = phase === 'off'
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000))
  $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
setInterval(draw, 500)

/** 挂断。这边马上静下来，断着线也一样；正说着的那句先送去听写，好记下来 */
async function hangup() {
  left = player.at
  mic?.mute(true)
  player.halt()
  deafen()
  state = { ...state, phase: 'off' }
  draw()
  await Promise.race([sending, new Promise(resolve => setTimeout(resolve, 1500))])
  parting = true
  try {
    await post('hangup')
    parting = false
  } finally { left = undefined }
}

// 电话现在怎样，只听事件流的：这几样的答复可能比它晚到，内容是旧的
$('go').onclick = async () => {
  // 双击的第二下，或者她刚好先挂了：按钮已经换成别的意思，不算
  if (working || performance.now() - clicked < 600) return
  clicked = performance.now()
  working = true
  const fresh = state.phase === 'off' // 等话筒的时候电话挂了，不能又拨一通
  complain()
  try {
    if (state.mine && mic) return await hangup()
    if (!fresh && !state.mine) await post('take')
    await player.wake()
    await listen()
    if (fresh) {
      $('log').replaceChildren()
      muted = parting = false
      spokeAt = undefined
      await post('dial')
    }
  } catch (err) {
    complain(err.message)
    if (state.phase === 'off') deafen()
  } finally {
    working = false
    draw()
  }
}
$('end').onclick = () => { clicked = performance.now(); quietly(hangup()) }
$('mute').onclick = () => { muted = !muted; mic?.mute(muted); draw() }
$('mics').onchange = async () => {
  kept('localStorage', 'mic', $('mics').value)
  if (state.phase === 'off' || !state.mine) return // 没在打，或者在别的网页打，下次再用
  deafen()
  await quietly(listen())
  draw()
}

let asked = false
let worn // 这一页画的是哪个模型
function update(next) {
  // 换了形象：整页重开。刚挂断的那一下不重开，说过的话还要看
  if (asked && state.phase === 'off' && next.phase === 'off' && next.model?.id !== worn) return location.reload()
  const before = state.phase
  state = next
  complain(next.error)
  if (next.phase === 'live' && before !== 'live') mic?.mute(muted)
  if (next.phase === 'off' && before !== 'off') clicked = performance.now()
  if (next.phase === 'off' ? before !== 'off' : !next.mine) { player.halt(); deafen() }
  if (next.model && !asked) {
    asked = true
    worn = next.model.id
    const script = document.createElement('script')
    script.src = base + 'live2d.js'
    script.onload = () => {
      model = window.startModel(base, next.model, () => player.open)
      model.arrange({ x: -26 - 100 * next.model.x, y: 0, size: 1, room: 1 }) // 舞台页上她站右边，这里站中间
    }
    document.head.append(script)
  }
  draw()
}

const fit = () => { $('stage').style.transform = `scale(${$('her').clientHeight / 1080})` }
new ResizeObserver(fit).observe($('her'))

function connect() {
  const events = new EventSource(base + 'events?seat=' + seat)
  const on = (type, f) => events.addEventListener(type, e => { f(JSON.parse(e.data)); draw() })
  on('state', update)
  on('line', line => player.play(line))
  on('stop', () => {
    if (player.at) bubble?.classList.add('cut') // 正放着才是被打断，放完了的不算
    player.halt()
    player.volume(1)
  })
  on('go', () => player.volume(1))
  on('thinking', ({ on }) => { state.thinking = on })
  on('heard', ({ text, what }) => {
    player.volume(1)
    if (what !== 'talk') spokeAt = undefined
    if (what === 'none') return
    put(el(what === 'ack' ? 'me half' : 'me', text))
  })
  on('moved', () => { player.halt(); deafen(); put(el('note', '换到另一个网页接了')) })
  on('over', ({ why }) => { put(el('note', why ?? '挂了')) })
  // 插件不在的那几秒 DSH 回 404，浏览器碰到这个就不再自己连了
  const lost = () => { offline = true; draw() }
  const again = () => { events.close(); lost(); setTimeout(connect, 3000) }
  on('bye', again)
  events.onerror = () => events.readyState === EventSource.CLOSED ? again() : lost()
  events.onopen = () => {
    offline = false
    if (parting) { parting = false; send('hangup') }
    // 刷新之前、断线那会儿说到一半的，后半句不会再送了：说一声，不然她一直等着
    if (!talking) { send('drop', { n }); player.volume(1) }
    draw()
  }
}
connect()
