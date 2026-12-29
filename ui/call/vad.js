// 判断一帧声音里有没有人在说话：Silero VAD 6.x（MIT）的 16 kHz 网络，纯 JavaScript 前向计算。
// 权重由 tools/vad-weights.py 从 pip 包 silero-vad 里抽出，vad.bin 的格式写在那边。
//
//   const vad = new Vad(await (await fetch('vad.bin')).arrayBuffer())
//   const p = vad.process(samples)   // Float32Array(512)，16 kHz，-1 到 1；返回 0 到 1
//   vad.reset()                      // 换一段不相连的声音之前，清掉记忆

export const SAMPLE_RATE = 16000
export const FRAME = 512      // 每次喂的采样点数，32 毫秒

const CONTEXT = 64            // 每帧前面接上一帧末尾的 64 点
const FFT = 256               // STFT 窗长，步长是它的一半
const BINS = FFT / 2 + 1      // 129 个频点
const STEPS = 4               // 一帧切成 4 个 STFT 时间步
const HIDDEN = 128            // LSTM 宽度

// 六层的 [输入数, 输出数]，顺序与 vad.bin 一致。卷积都改写成「相邻几步接起来过一次全连接」：
// conv3 只剩两步、conv4 只剩一步，另外几个抽头只会乘到补的零，所以不存。
const SHAPES = [
  [3 * BINS, 128], [3 * 128, 64], [2 * 64, 64], [64, 128],   // encoder 的四层卷积
  [128 + HIDDEN, 4 * HIDDEN],                                // LSTM：[x, h] -> 四个门
  [HIDDEN, 1],                                               // decoder
]

const table = f => Float64Array.from({ length: FFT }, (_, i) => f(2 * Math.PI * i / FFT))
const COS = table(Math.cos)
const SIN = table(Math.sin)
const WINDOW = COS.map(c => 0.5 - 0.5 * c)                   // 周期汉宁窗
const REVERSED = Uint8Array.from({ length: FFT }, (_, i) => {
  let r = 0
  for (let bit = 1; bit < FFT; bit <<= 1) r = r << 1 | (i & bit ? 1 : 0)
  return r
})

const sigmoid = x => 1 / (1 + Math.exp(-x))

/** float16 的位模式转成数。权重里没有无穷和 NaN。 */
function half(bits) {
  const exponent = bits >> 10 & 31, fraction = (bits & 1023) / 1024
  const value = exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14
  return bits >> 15 ? -value : value
}

/** 把 vad.bin 还原成六个 { bias: [输出], weight: [输入][输出] }：前一段是各层的 bias（float32），后一段是各层的 weight（float16）。 */
function parse(buffer) {
  const rows = SHAPES.reduce((n, [, outputs]) => n + outputs, 0)
  const size = 4 * rows + SHAPES.reduce((n, [inputs, outputs]) => n + 2 * inputs * outputs, 0)
  if (buffer.byteLength !== size) throw new Error(`VAD 权重应是 ${size} 字节，拿到 ${buffer.byteLength}`)
  const biases = new Float32Array(buffer, 0, rows)
  const weights = Float32Array.from(new Uint16Array(buffer, 4 * rows), half)
  let b = 0, w = 0
  return SHAPES.map(([inputs, outputs]) => ({
    bias: biases.subarray(b, b += outputs),
    weight: weights.subarray(w, w += inputs * outputs),
  }))
}

/** 全连接：output[to..] = bias + input[from..] · weight。ReLU 之后的输入很多是零，按输入逐个累加正好能跳过。 */
function dense({ bias, weight }, input, from, output, to) {
  const n = bias.length
  for (let i = 0; i < n; i++) output[to + i] = bias[i]
  for (let w = 0; w < weight.length; w += n) {
    const x = input[from++]
    if (x !== 0) for (let i = 0; i < n; i++) output[to + i] += x * weight[w + i]
  }
}

function relu(a, from = 0, to = a.length) {
  for (let i = from; i < to; i++) if (a[i] < 0) a[i] = 0
}

export class Vad {
  constructor(buffer) {
    this.layers = parse(buffer)
    this.audio = new Float32Array(CONTEXT + FRAME + CONTEXT)  // 上文、本帧、末尾镜像补的 64 点
    this.re = new Float64Array(FFT)
    this.im = new Float64Array(FFT)
    // 各层的输出，[时间步][通道]。卷积两头补零：spectrum 首尾、conv1 开头各留一步，永远是零。
    this.spectrum = new Float64Array((1 + STEPS + 1) * BINS)
    this.conv1 = new Float64Array((1 + STEPS) * 128)
    this.conv2 = new Float64Array(2 * 64)
    this.conv3 = new Float64Array(64)
    this.x = new Float64Array(128 + HIDDEN)                   // 前半 conv4 的输出，后半上一帧的 h
    this.gates = new Float64Array(4 * HIDDEN)
    this.cell = new Float64Array(HIDDEN)
    this.active = new Float64Array(HIDDEN)                    // relu(h)
    this.logit = new Float64Array(1)
  }

  reset() {
    this.audio.fill(0)
    this.x.fill(0)
    this.cell.fill(0)
  }

  process(samples) {
    if (samples.length !== FRAME) throw new Error(`VAD 每次要 ${FRAME} 个采样点，拿到 ${samples.length}`)
    const { audio, spectrum, conv1, conv2, conv3, x, gates, cell, active, logit } = this
    const [encoder1, encoder2, encoder3, encoder4, lstm, decoder] = this.layers

    const end = CONTEXT + FRAME
    audio.copyWithin(0, FRAME, end)
    audio.set(samples, CONTEXT)
    for (let i = 0; i < CONTEXT; i++) audio[end + i] = audio[end - 2 - i]

    for (let t = 0; t < STEPS; t += 2) this.stft(t)                                                    // [640] -> [4][129]
    for (let t = 0; t < STEPS; t++) dense(encoder1, spectrum, t * BINS, conv1, (1 + t) * 128)          // [4][129] -> [4][128]
    relu(conv1, 128)
    for (let t = 0; t < 2; t++) dense(encoder2, conv1, 2 * t * 128, conv2, t * 64)                     // 步长 2，[4][128] -> [2][64]
    relu(conv2)
    dense(encoder3, conv2, 0, conv3, 0)                                                                // 步长 2，[2][64] -> [64]
    relu(conv3)
    dense(encoder4, conv3, 0, x, 0)                                                                    // [64] -> [128]
    relu(x, 0, 128)

    dense(lstm, x, 0, gates, 0)                                                                        // [128 + 128] -> [4][128]
    for (let i = 0; i < HIDDEN; i++) {                        // 四个门依次是输入、遗忘、候选、输出
      cell[i] = sigmoid(gates[HIDDEN + i]) * cell[i] + sigmoid(gates[i]) * Math.tanh(gates[2 * HIDDEN + i])
      const h = sigmoid(gates[3 * HIDDEN + i]) * Math.tanh(cell[i])
      x[128 + i] = h
      active[i] = Math.max(0, h)
    }
    dense(decoder, active, 0, logit, 0)                                                                // [128] -> [1]
    return sigmoid(logit[0])
  }

  /** 第 t、t+1 两个时间步的幅度谱。两段实信号分别当实部和虚部，做一次复数 FFT 再拆开。 */
  stft(t) {
    const { audio, re, im, spectrum } = this
    const start = t * FFT / 2
    for (let i = 0; i < FFT; i++) {
      re[REVERSED[i]] = audio[start + i] * WINDOW[i]
      im[REVERSED[i]] = audio[start + FFT / 2 + i] * WINDOW[i]
    }
    for (let half = 1; half < FFT; half *= 2) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * FFT / 2 / half], s = SIN[k * FFT / 2 / half]
        for (let a = k; a < FFT; a += 2 * half) {
          const b = a + half
          const r = re[b] * c + im[b] * s, j = im[b] * c - re[b] * s
          re[b] = re[a] - r; im[b] = im[a] - j
          re[a] += r; im[a] += j
        }
      }
    }
    const first = (1 + t) * BINS, second = first + BINS
    for (let k = 0; k < BINS; k++) {
      const m = (FFT - k) % FFT
      spectrum[first + k] = Math.hypot(re[k] + re[m], im[k] - im[m]) / 2
      spectrum[second + k] = Math.hypot(im[k] + im[m], re[m] - re[k]) / 2
    }
  }
}
