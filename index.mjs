import { homedir } from 'node:os'
import { join } from 'node:path'
import { panelHandler, relayHandler, serve, stageHandler } from './web.mjs'
import { brokenHandler } from './web.mjs'
import { sealOld } from './session.mjs'
import { createServices } from './services.mjs'
import { createShow } from './show.mjs'

export const name = 'fish-live'

/**
 * 包一层 ctx.inject，出了事说得清楚。
 * 宿主缺了哪个服务只会一直等，什么也不说：等过 15 秒就把缺的写进日志，来了照样接着起。
 * 里面抛了错，网页一条路都没有，控制台只剩一句「直播插件没答话」：这时留着面板那一条，说清哪里不对。
 */
function careful(ctx, waitMs = 15_000) {
  // 宿主的 logger 不往终端写，两边都写一份才看得到
  const warn = text => { ctx.logger?.(name).warn(text); console.warn(text) }
  return {
    inject(names, run) {
      const timer = setTimeout(() => {
        try {
          const missing = names.filter(n => ctx.get(n) === undefined)
          if (missing.length) warn(`fish-live：还没起来，在等宿主的 ${missing.join('、')}。直播要装在带网页界面的 profile 里：桌面版是 desktop，npm 装的一般是 web。`)
        } catch { /* 正在卸载 */ }
      }, waitMs)
      timer.unref?.()
      ctx.effect(() => () => clearTimeout(timer), 'fish-live waiting')
      return ctx.inject(names, inner => {
        clearTimeout(timer)
        try { return run(inner) } catch (err) {
          const why = '直播没起来：' + err.message.replace(/^fish-live：/, '').replace(/。?$/, '。') + '改好配置，重启 DSH。'
          warn('fish-live：' + why)
          const broken = brokenHandler(why)
          inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/panel', auth: 'required', handler: (req, res, peer) => broken(req, res, peer ?? peerOf(inner, req)) }), 'fish-live panel')
        }
      })
    },
  }
}

/** DSH 0.2.2 的网页服务认了人却不交给接口，这时自己去问一遍宿主。问不到就没有 peer，面板那头照样不放行。 */
function peerOf(ctx, req) {
  const { host = '127.0.0.1' } = req.headers
  return ctx.get('connection')?.admit?.({ headers: req.headers, method: req.method, url: new URL(req.url, 'http://' + host).href, socket: req.socket })?.peer
}

export function apply(ctx, config) {
  const directory = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'fish-live')
  const services = createServices(config?.services, join(directory, 'services'))
  ctx.effect(() => () => services.close(), 'fish-live services')
  // 播完的会话不等网页、不看配置写没写对，插件开着就封着
  ctx.inject(['tools', 'agents'], inner => sealOld(inner, [join(directory, 'workspace')]))
  ctx = careful(ctx)
  ctx.inject(['webServer', 'sessionController', 'workspaceRegistry', 'systemPrompt', 'tools', 'agents', 'llm'], inner => {
    const show = createShow(inner, config, directory)
    inner.effect(() => () => show.close(), 'fish-live')
    if (config?.port) inner.effect(() => serve(show, config.port, text => inner.logger?.(name).warn(text) ?? console.warn(text), services), 'fish-live port')
    // 舞台页给 OBS 用，OBS 登录不了 DSH，所以靠网址里的钥匙认
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/stage', auth: 'anonymous', handler: stageHandler(show) }), 'fish-live stage')
    // 弹幕姬也登录不了，同样靠钥匙认，另用一把
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/relay', auth: 'anonymous', handler: relayHandler(show) }), 'fish-live relay')
    const panel = panelHandler(show, services, config?.port)
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/panel', auth: 'required', handler: (req, res, peer) => panel(req, res, peer ?? peerOf(inner, req)) }), 'fish-live panel')
  })
}
