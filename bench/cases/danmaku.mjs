import { setTimeout as delay } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'
import { pack } from '../../bili.mjs'
import { mockBili } from '../../test/mock-bili.mjs'
import { launch, now, openStage, within } from '../fakes.mjs'

// 弹幕进来到舞台页上看见。插件和三个舞台页都是真连着的；弹幕走两条路：弹幕姬转来的，和直接连 B 站的（对面是假的 B 站）。

export const cases = {
  'danmaku.push': { title: '一条弹幕到出现在舞台页上（弹幕姬转来的，开着三个舞台页）', unit: 'ms', noise: 3 },
  'danmaku.burst': { title: 'B 站一下子送来一大批，到最后一条出现在舞台页上', unit: 'ms', noise: 50 },
  'danmaku.once': { title: '两条路同时收，每条正好出现一次的', floor: 100 },
}

const SIZES = { smoke: { singles: 10, burst: 60 }, default: { singles: 200, burst: 400 }, full: { singles: 1000, burst: 400 } }
const KEYS = { code: 'code', appId: '1', keyId: 'id', keySecret: 'secret' }
const dm = (id, i) => ({ cmd: 'LIVE_OPEN_PLATFORM_DM', data: { msg_id: id, uname: '观众' + i % 50, msg: id } })
/** B 站的压缩包：一帧里压着好几条 */
const zipped = messages => {
  const frame = pack(5, deflateSync(Buffer.concat(messages.map(m => pack(5, JSON.stringify(m))))))
  frame.writeUInt16BE(2, 6)
  return frame
}

export async function run(mode) {
  const { singles, burst } = SIZES[mode]
  const web = await mockBili({ keys: KEYS })
  const show = await launch({ config: { bili: { host: web.url } }, model: () => ({ think: 50, say: '好的。' }) })
  const seen = new Map() // 弹幕 → 每次出现的时刻
  let arrived = () => {}
  const onEvent = (type, { text }, at) => { if (type === 'event') { seen.set(text, [...seen.get(text) ?? [], at]); arrived() } }
  const stages = [await openStage(show.stage, { playMs: 10, onEvent }), await openStage(show.stage, { preview: true }), await openStage(show.stage, { preview: true })]
  const until = (ok, what) => within(new Promise(done => { arrived = () => { if (ok()) done() }; arrived() }), what)
  try {
    await show.control('start', { handoff: '聊聊天', confirm: true })
    const push = []
    for (let i = 0; i < singles + 5; i++) {
      const [id, sent] = ['s' + i, now()]
      await show.relay(dm(id, i))
      await until(() => seen.has(id), '弹幕 ' + id)
      if (i >= 5) push.push(seen.get(id)[0] - sent) // 头几条是热身
      await delay(10)
    }

    await show.control('bili-save', KEYS)
    await show.control('bili-connect', {})
    while ((await show.control('state')).bili.status !== 'on') await delay(20)
    const bursts = []
    const all = []
    for (let round = 0; round < 5; round++) {
      const messages = Array.from({ length: burst }, (_, i) => dm(`b${round}-${i}`, i))
      const sent = now()
      web.send(...Array.from({ length: burst / 20 }, (_, i) => zipped(messages.slice(i * 20, i * 20 + 20))))
      const last = messages.at(-1).data.msg_id
      await until(() => seen.has(last), '一大批的最后一条')
      bursts.push(seen.get(last)[0] - sent)
      all.push(...messages)
      await Promise.all(messages.map(m => show.relay(m))) // 弹幕姬那条路随后又送来一遍
    }
    await show.relay(dm('end', 0))
    await until(() => seen.has('end'), '最后一条')
    return [
      { id: 'danmaku.push', samples: push },
      { id: 'danmaku.burst', samples: bursts, params: { burst } },
      { id: 'danmaku.once', value: all.filter(m => seen.get(m.data.msg_id)?.length === 1).length / all.length * 100, n: all.length, params: { burst } },
    ]
  } finally {
    for (const s of stages) s.close()
    await show.close()
    web.close()
  }
}
