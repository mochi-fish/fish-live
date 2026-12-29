// 听写：把主人的一段声音变成字。真正干活的是另一个程序（ears-server.mjs），由 services 看护，只在本机。

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { given } from '../text.mjs'

export const EARS = { url: 'http://127.0.0.1:17870/', ms: 10_000 }
/**
 * 没有另写 ears.url 的，插件自己把听写开起来。directory 是 $DSH_HOME/fish-live。
 * 用安装时抄进来的那份 Node：DSH 自己的程序要是常驻着，更新 DSH 时会换不掉。
 */
export const earsService = directory => ({
  id: 'fish-call-ears', name: '听写', keep: true, check: 'tcp:17870', startMs: 60_000,
  command: [join(directory, 'ears', process.platform === 'win32' ? 'node.exe' : 'node'), fileURLToPath(new URL('../ears-server.mjs', import.meta.url))],
})

const SETUP = fileURLToPath(new URL('../ears-setup.mjs', import.meta.url))

/** 只有杂音时也会写出来的字。整段就这么点才扔 */
const NOISE = /^[\p{P}\p{S}\s]*$/u

export function createEars(config) {
  const { url, ms } = { ...EARS, ...given(config) }
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url)) throw new Error('call.ears.url 只能是本机的地址，主人的声音不送到外面。')
  return {
    /** 接通前看一眼在不在 */
    async check() {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
        await res.body?.cancel()
      } catch { throw new Error(`听写没开着。在设置的「直播」一页里点开它；还没装过的，先跑一遍 node "${SETUP}"。`) }
    },
    /** 16 千赫、单声道、16 位的声音 → 字。只有杂音就是空的 */
    async hear(pcm) {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: pcm, signal: AbortSignal.timeout(ms) }).catch(err => {
        throw new Error(err.name === 'TimeoutError' ? '听写太久没答完。' : '连不上听写。')
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error('听写回了 ' + res.status + (body.error ? '：' + body.error : ''))
      const text = String(body.text ?? '').trim()
      return NOISE.test(text) ? '' : text
    },
  }
}
