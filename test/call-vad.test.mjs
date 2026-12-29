import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FRAME, SAMPLE_RATE, Vad } from '../ui/call/vad.js'

const file = readFileSync(new URL('../ui/call/vad.bin', import.meta.url))
const weights = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)

/** 合成的「元音」：120 Hz 的脉冲串过三个共振峰，响度 4 Hz 起伏，前后是静音。 */
function vowel(frames) {
  const x = new Float32Array(frames * FRAME)
  const formants = [[700, 90], [1200, 110], [2600, 160]].map(([hz, width]) => {
    const r = Math.exp(-Math.PI * width / SAMPLE_RATE)
    return { a: 2 * r * Math.cos(2 * Math.PI * hz / SAMPLE_RATE), b: -r * r, last: 0, before: 0 }
  })
  let phase = 0
  for (let i = 0; i < x.length; i++) {
    const t = i / SAMPLE_RATE
    phase += (120 + 15 * Math.sin(2 * Math.PI * 3 * t)) / SAMPLE_RATE
    const pulse = phase >= 1 && t > 0.3 && t < 0.95 ? 1 : 0
    if (phase >= 1) phase -= 1
    let sum = 0
    for (const f of formants) {
      const y = pulse + f.a * f.last + f.b * f.before
      f.before = f.last
      f.last = y
      sum += y
    }
    x[i] = sum * 0.05 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t))
  }
  return x
}
const listen = (vad, x) => Array.from({ length: x.length / FRAME }, (_, i) => vad.process(x.subarray(i * FRAME, (i + 1) * FRAME)))

// onnxruntime 1.29 跑 silero-vad 6.3 原始 silero_vad.onnx，对同一段声音的结果
const ORIGINAL = [
  0.011, 0.014, 0.012, 0.013, 0.017, 0.021, 0.024, 0.027, 0.03, 0.129, 0.767, 0.649, 0.692, 0.661, 0.541, 0.569, 0.491, 0.451, 0.298, 0.329,
  0.434, 0.364, 0.278, 0.236, 0.072, 0.038, 0.042, 0.042, 0.038, 0.018, 0.02, 0.016, 0.008, 0.008, 0.008, 0.007, 0.006, 0.005, 0.004, 0.004,
]

test('逐帧和原始模型一致；reset 之后从头再来一样', () => {
  const vad = new Vad(weights), x = vowel(ORIGINAL.length)
  const first = listen(vad, x)
  first.forEach((p, i) => assert.ok(Math.abs(p - ORIGINAL[i]) < 0.005, `第 ${i} 帧 ${p}，应是 ${ORIGINAL[i]}`))
  vad.reset()
  assert.deepEqual(listen(vad, x), first)
})

test('长度不对的输入和权重直接报错', () => {
  assert.throws(() => new Vad(weights).process(new Float32Array(480)), /512/)
  assert.throws(() => new Vad(weights.slice(2)), /字节/)
})
