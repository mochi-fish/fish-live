import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

// cases/start.mjs 起的小进程：只装上插件，打开一次控制台，打印用了几毫秒。这里不能先导入插件的文件，不然就不是头一次了。

const probe = createServer()
await new Promise(r => probe.listen(0, '127.0.0.1', r))
const { port } = probe.address()
probe.close()
const ctx = {
  get: () => undefined, on: () => () => {}, effect: fn => { fn() }, inject: (_names, fn) => fn(ctx), emit() {},
  webServer: { register: () => () => {} },
}
const began = performance.now()
const { apply } = await import('../index.mjs')
apply(ctx, { port })
const key = readFileSync(join(process.env.DSH_HOME, 'fish-live', 'control-key'), 'utf8')
const res = await fetch(`http://127.0.0.1:${port}/fish-live/control/${key}/`)
await res.text()
if (!res.ok) throw new Error('控制台回了 ' + res.status)
process.stdout.write(String(performance.now() - began), () => process.exit())
