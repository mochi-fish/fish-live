import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

// 她平时那条会话是哪一条，去看 dsh-fish 自己记的 home.json。
// dsh-fish 聊满轮数会换一条新会话，记着的编号跟着变，所以每次现读。只读不写；没装 dsh-fish 就是问不到，别的照常。

/** 配置里 session 写这个，就跟着 dsh-fish 走 */
export const FOLLOW = 'fish-home'

const read = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))

/** dsh-fish 的数据放在哪：环境变量，搬过家的看指针文件，都没有就是缺省位置。次序和它自己的一样 */
export function fishDir(env = process.env, home = homedir()) {
  if (env.DSH_FISH_HOME) return env.DSH_FISH_HOME
  try {
    const root = String(read(env.DSH_FISH_LOCATION || join(home, '.dsh-fish-location.json')).root ?? '').trim()
    if (isAbsolute(root)) return root
  } catch { /* 没搬过家 */ }
  return join(home, '.dsh-fish')
}
export const homeFile = () => join(fishDir(), 'home.json')

const bare = id => typeof id === 'string' ? id.trim().replace(/^session-/, '') : ''
/** 两个编号说的是不是同一条会话，带不带 session- 开头都认。空的谁都不等 */
export const sameSession = (a, b) => bare(a) !== '' && bare(a) === bare(b)

/**
 * { id：现在这条，没有是空的；known：她住过的，连现在这条 }。
 * 文件在、这会儿却读不出来时返回 undefined，当作没变。
 */
export function fishRoom(file = homeFile()) {
  let home
  try { home = read(file) } catch (err) { return err.code === 'ENOENT' ? { id: '', known: [] } : undefined }
  const text = id => typeof id === 'string' ? id.trim() : ''
  return { id: text(home?.sessionId), known: [home?.rotatedFrom, ...Array.isArray(home?.pressureRoomIds) ? home.pressureRoomIds : []].map(text).filter(Boolean) }
}
