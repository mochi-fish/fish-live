// 话筒的声音攒成一帧一帧（512 点，32 毫秒）交给网页。
class Frames extends AudioWorkletProcessor {
  #frame = new Float32Array(512)
  #at = 0
  process([input]) {
    const samples = input[0]
    if (!samples) return true
    for (let i = 0; i < samples.length; i++) {
      this.#frame[this.#at++] = samples[i]
      if (this.#at < 512) continue
      this.port.postMessage(this.#frame, [this.#frame.buffer])
      this.#frame = new Float32Array(512)
      this.#at = 0
    }
    return true
  }
}
registerProcessor('frames', Frames)
