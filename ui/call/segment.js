// 从一帧一帧的声音里切出主人的一句句话：什么时候开口、停下来了、说完了。只算数，不碰浏览器，好单独试。

export const RATE = 16_000
export const FRAME = 512
const FRAME_MS = FRAME / RATE * 1000

export const EARS = {
  on: 0.5, // 像在说话的程度到这么高算出声
  off: 0.35, // 掉到这么低才算停，免得一个字里忽有忽无
  startMs: 90, // 连着出声这么久才算开口，敲键盘、咂嘴不算
  leadMs: 320, // 开口前这么长也带上，不然第一个字的头会被切掉
  pauseMs: 240, // 停这么久就先拿去听写，边等边认
  minMs: 120, // 一句里真出声不到这么久，当没说
  probeMs: 700, // 说到这么久先听写一次，看是不是要插话；还不确定就每隔这么久再听一次
  longMs: 20_000, // 一口气说到这么久，先结一段
  restMs: 6000, // 这一段已经这么长了，
  gapMs: 130, // 换口气也结掉：等全说完再一起听写，光听写就要一两秒
}

/**
 * feed(一帧, 像说话的程度) 一直喂。on 里的几样：
 * begin() 开口了；probe(声音, 说了多久) 还在说，先听听；pause(声音, 说了多久) 停下来了，拿去听写；
 * more(声音, 说了多久) 太长了，先结一段；end(说了多久) 说完了；drop() 太短，不算。
 * 停多久算说完由外面定：wait 随时可以改，每句开头回到 endMs。
 */
export class Segmenter {
  constructor(on, endMs = 600, opts = {}) {
    Object.assign(this, { on, endMs, wait: endMs, o: { ...EARS, ...opts } })
    this.lead = [] // 还没开口时留着的最近几帧
    this.reset()
  }
  reset() {
    this.frames = []
    this.talking = false // 正在一句话里
    this.loud = 0 // 连着出声多久
    this.quiet = 0 // 连着没声多久
    this.voiced = 0 // 这句真出声多久
    this.sent = true // 停下来以后送去听写了没有
    this.probed = 0
    this.kept = false // 前面结过一段
  }
  /** 正说着就此打住：关了话筒 */
  flush() {
    if (this.talking) this.finish()
    this.reset()
    this.lead = []
  }
  finish() {
    const { voiced, kept } = this
    if (voiced < this.o.minMs && !kept) this.on.drop()
    else {
      if (!this.sent) this.on.pause(this.sound(), voiced)
      this.on.end(voiced)
    }
    this.reset()
  }
  sound() {
    const pcm = new Int16Array(this.frames.length * FRAME)
    this.frames.forEach((f, i) => { for (let j = 0; j < FRAME; j++) pcm[i * FRAME + j] = Math.max(-1, Math.min(1, f[j])) * 32767 })
    return pcm
  }
  feed(frame, p) {
    const { o } = this
    const speaking = p >= (this.loud || this.talking && !this.quiet ? o.off : o.on)
    if (speaking) { this.loud += FRAME_MS; this.quiet = 0 } else { this.quiet += FRAME_MS; this.loud = 0 }
    if (!this.talking) {
      this.lead.push(frame)
      const keep = Math.ceil((o.leadMs + o.startMs) / FRAME_MS)
      if (this.lead.length > keep) this.lead.shift()
      if (this.loud < o.startMs) return
      this.talking = true
      this.wait = this.endMs
      this.frames = this.lead
      this.lead = []
      this.voiced = this.loud
      this.sent = false
      this.on.begin()
      return
    }
    this.frames.push(frame)
    if (speaking) {
      this.voiced += FRAME_MS
      this.sent = false
      if (this.voiced - this.probed >= o.probeMs) {
        this.probed = this.voiced
        this.on.probe(this.sound(), this.voiced)
      }
      if (this.frames.length * FRAME_MS >= o.longMs) this.split()
      return
    }
    if (!this.sent && this.frames.length * FRAME_MS >= o.restMs && this.quiet >= o.gapMs) this.split()
    if (!this.sent && this.quiet >= o.pauseMs) {
      if (this.voiced < o.minMs && !this.kept) return this.finish()
      this.sent = true
      this.on.pause(this.sound(), this.voiced)
    }
    if (this.quiet >= this.wait) this.finish()
  }
  split() {
    this.on.more(this.sound(), this.voiced)
    this.frames = []
    this.kept = true
    this.sent = true
  }
}
