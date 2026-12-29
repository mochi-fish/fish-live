import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { temp } from '../fakes.mjs'

// 装进 DSH 以后，每次起 DSH 要多等多久。每次都是新的进程，但文件多半已经在系统的缓存里。

export const cases = {
  'start.load': { title: '新进程里加载插件，到控制台打得开', unit: 'ms', noise: 30 },
}

export async function run(mode) {
  const samples = []
  for (let i = 0; i < (mode === 'smoke' ? 1 : 15); i++) {
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../load.mjs', import.meta.url))], { env: { ...process.env, DSH_HOME: temp() } })
    samples.push(Number(stdout))
  }
  return [{ id: 'start.load', samples }]
}
