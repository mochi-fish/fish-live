import { Segmenter } from './segment.js'
import { SAMPLE_RATE, Vad } from './vad.js'

const load = async url => {
  const res = await fetch(url)
  if (!res.ok) throw new Error('网页的文件没下全，刷新一下。')
  return res.arrayBuffer()
}

/**
 * 打开话筒，一直听到 close()。device 是选的那一个，不写就用系统的。
 * on 是 Segmenter 的那几样，外加 level(0 到 1)：现在有多像在说话。
 */
export async function openMic({ base, device, endMs, on }) {
  if (!navigator.mediaDevices) throw new Error('浏览器只在本机地址或 HTTPS 的网页里给用话筒。从别的电脑打，要先走隧道。')
  let media
  try {
    media = await navigator.mediaDevices.getUserMedia({
      // 降噪关着：量过，开了反而把呼吸声修得像人在说话，键盘声不靠它也认得出来
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true, ...device && { deviceId: { exact: device } } },
    })
  } catch (err) {
    if (device && ['OverconstrainedError', 'NotFoundError'].includes(err.name)) return openMic({ base, endMs, on }) // 上次选的拔掉了
    throw new Error({ NotAllowedError: '浏览器没让用话筒。点网址旁边的图标，把话筒改成允许。', NotFoundError: '没找到话筒。', NotReadableError: '话筒打不开，可能别的程序占着。' }[err.name] ?? '话筒打不开：' + err.message)
  }
  // 直接用 16 千赫，浏览器替我们转
  const audio = new AudioContext({ sampleRate: SAMPLE_RATE })
  try {
    const [weights] = await Promise.all([load(base + 'vad.bin'), audio.audioWorklet.addModule(base + 'worklet.js')])
    const vad = new Vad(weights)
    const cutter = new Segmenter(on, endMs)
    const node = new AudioWorkletNode(audio, 'frames', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
    let muted = false
    node.port.onmessage = ({ data }) => {
      if (muted) return
      const p = vad.process(data)
      on.level(p)
      cutter.feed(data, p)
    }
    audio.createMediaStreamSource(media).connect(node)
    await audio.resume()
    const [track] = media.getAudioTracks()
    track.onended = () => on.gone()
    return {
      device: track.getSettings().deviceId,
      /** 这句停多久算说完 */
      wait(ms) { cutter.wait = ms },
      /** 已经安静了多少毫秒 */
      silence: () => cutter.quiet,
      mute(to) {
        muted = to
        track.enabled = !to
        if (to) { cutter.flush(); vad.reset(); on.level(0) }
      },
      close() {
        track.onended = null
        node.port.onmessage = null
        for (const t of media.getTracks()) t.stop()
        audio.close()
      },
    }
  } catch (err) {
    for (const t of media.getTracks()) t.stop()
    audio.close()
    throw err
  }
}
