// 放她的声音：边下边放，口型看的就是正在放的这份声音。舞台页和通话页共用。

/**
 * base：网址的前半截；query：每个网址后面都带上的。silent：不出声，也不回报念完（控制台里预览用）。
 * begin(句子) 在这句真的出声时叫；finish(句子) 在它放完时叫；quiet() 在没有句子在放时叫（放完了，或者被掐掉）。
 */
window.createPlayer = function createPlayer({ base, query = '', silent = false, begin = () => {}, finish = () => {}, quiet = () => {} }) {
  let audio, meter, level
  let volume = 1
  let playing // { line, stop, from }
  let owed // 念完了、还没报上去的那句
  // 播放器的采样率跟着声音走，由浏览器最后整条一起转成声卡的。
  // 不然每一小块会各转各的：接缝处啪一下，高音也发毛
  function tune(rate) {
    if (audio?.sampleRate === rate) return
    audio?.close()
    audio = new AudioContext({ sampleRate: rate })
    meter = audio.createAnalyser()
    meter.fftSize = 1024
    level = audio.createGain()
    level.gain.value = volume
    if (!silent) meter.connect(level).connect(audio.destination)
  }
  tune(24000)

  async function play(line) {
    const { id, rate } = line
    if (playing?.line.id === id || owed === id) return
    halt()
    tune(rate)
    const nodes = []
    const abort = new AbortController()
    const mine = playing = { line, stop() { abort.abort(); for (const n of nodes) n.stop() } }
    let at = 0
    let got = 0 // 收到多少字节了
    let rest = new Uint8Array(0)
    // 下到一半断了线，隔一会儿接着下：她那边这句还留着，每次都从头给，收过的跳过去
    for (;;) try {
      await audio.resume()
      const res = await fetch(base + 'audio/' + id + query, { signal: abort.signal })
      if (!res.ok) break // 这句已经过去了
      let skip = got
      for (const reader = res.body.getReader();;) {
        const { done, value: raw } = await reader.read()
        if (done) break
        const value = raw.subarray(skip)
        skip -= raw.length - value.length
        got += value.length
        const all = new Uint8Array(rest.length + value.length)
        all.set(rest); all.set(value, rest.length)
        const n = all.length >> 1
        rest = all.slice(n * 2)
        if (!n) continue
        const buffer = audio.createBuffer(1, n, rate)
        const view = new DataView(all.buffer)
        const out = buffer.getChannelData(0)
        for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768
        const node = audio.createBufferSource()
        node.buffer = buffer
        node.connect(meter)
        // 第一块留一点余量，免得网络一抖就断
        // 对齐到整个采样点，块和块之间才严丝合缝
        // 万一还是断了，攒 0.3 秒再接着放：停一下好过每块都啪一声
        const when = Math.round((at > audio.currentTime ? at : audio.currentTime + (at ? 0.3 : 0.08)) * rate) / rate
        node.start(when)
        if (!at) {
          mine.from = when
          setTimeout(() => { if (playing === mine) begin(line) }, (when - audio.currentTime) * 1000)
        }
        if (at && when > at) mine.from += when - at // 停下来等的那一截没在念
        at = when + buffer.duration
        nodes.push(node)
      }
      break
    } catch {
      await new Promise(resolve => setTimeout(resolve, 500))
      if (playing !== mine) return
    }
    setTimeout(() => {
      if (playing !== mine) return
      playing = undefined
      quiet()
      finish(line)
      if (!silent) tell(id)
    }, Math.max(0, at - audio.currentTime) * 1000 + 150)
  }
  /** 告诉她这句念完了。断线时报不上去的接着报，不然接回来这句又要从头念一遍；换了下一句或者叫停了就算了 */
  function tell(id) {
    owed = id
    fetch(base + 'ended/' + id + query, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      .then(() => { if (owed === id) owed = undefined }, () => setTimeout(() => { if (owed === id) tell(id) }, 1000))
  }
  function halt() {
    playing?.stop()
    playing = owed = undefined
    quiet()
  }

  const wave = new Float32Array(meter.fftSize)
  let open = 0
  return {
    play, halt,
    /** 每画一帧叫一次：嘴张多大，0 到 1 */
    mouth() {
      meter.getFloatTimeDomainData(wave)
      const loud = Math.min(1, Math.sqrt(wave.reduce((s, v) => s + v * v, 0) / wave.length) * 7)
      return open += (loud - open) * 0.4
    },
    /** 嘴现在张多大，不往前走 */
    get open() { return open },
    /** 大声小声，0 到 1，半拍里变过去 */
    volume(to) {
      volume = to
      level.gain.setTargetAtTime(to, audio.currentTime, 0.03)
    },
    /** 正放着哪一句、放到第几毫秒；没在放就没有 */
    get at() { return playing?.from === undefined ? undefined : { id: playing.line.id, ms: Math.max(0, Math.round((audio.currentTime - playing.from) * 1000)) } },
    /** 浏览器要主人点过一下才肯出声，点的时候叫一次 */
    wake: () => audio.resume(),
  }
}
