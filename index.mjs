import { homedir } from 'node:os'
import { join } from 'node:path'
import { createCall } from './call/call.mjs'
import { earsService } from './call/ears.mjs'
import { callHandler } from './call/web.mjs'
import { panelHandler, relayHandler, serve, stageHandler } from './web.mjs'
import { createServices } from './services.mjs'
import { createShow, DEFAULTS } from './show.mjs'

export const name = 'fish-live'

/** DSH 0.2.2 的网页服务认了人却不交给接口，这时自己去问一遍宿主。问不到就没有 peer，面板那头照样不放行。 */
function peerOf(ctx, req) {
  const { host = '127.0.0.1' } = req.headers
  return ctx.get('connection')?.admit?.({ headers: req.headers, method: req.method, url: new URL(req.url, 'http://' + host).href, socket: req.socket })?.peer
}

export function apply(ctx, config) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const directory = join(home, 'fish-live')
  const ears = config?.call && !config.call.ears?.url && [earsService(directory)]
  const services = createServices(ears ? ears.concat(config.services ?? []) : config?.services, join(directory, 'services'))
  ctx.effect(() => () => services.close(), 'fish-live services')
  ctx.inject(['webServer', 'sessionController', 'workspaceRegistry', 'systemPrompt', 'tools', 'agents', 'llm'], inner => {
    const warn = text => inner.logger?.(name).warn(text) ?? console.warn(text)
    let call
    // 语音服务一次只合成一句，直播和打电话不能同时来
    const show = createShow(inner, config, directory, { engaged: () => call?.key !== undefined && call.phase !== 'off' })
    inner.effect(() => () => show.close(), 'fish-live')
    if (config?.call) {
      const { desk, cues, look } = show
      try {
        call = createCall(inner, { ...config.call, tts: { ...config.tts ?? DEFAULTS.tts, ...config.call.tts } }, join(home, 'fish-call'), {
          desk, look: { cues, info: look }, busy: () => show.phase === 'off' ? undefined : '正在直播，下播了再打。',
        })
        inner.effect(() => () => call.close(), 'fish-call')
        const handler = callHandler(call, show)
        inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-call', auth: 'required', handler: (req, res, peer) => handler(req, res, peer ?? peerOf(inner, req)) }), 'fish-call page')
      } catch (err) {
        // 通话没配好不耽误直播，控制台里看得到为什么
        call = { error: '通话用不了：' + err.message }
        warn('fish-live：' + call.error)
      }
    }
    if (config?.port) inner.effect(() => serve(show, config.port, warn, services, call), 'fish-live port')
    // 舞台页给 OBS 用，OBS 登录不了 DSH，所以靠网址里的钥匙认
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/stage', auth: 'anonymous', handler: stageHandler(show) }), 'fish-live stage')
    // 弹幕姬也登录不了，同样靠钥匙认，另用一把
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/relay', auth: 'anonymous', handler: relayHandler(show) }), 'fish-live relay')
    const panel = panelHandler(show, services, config?.port, call)
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/panel', auth: 'required', handler: (req, res, peer) => panel(req, res, peer ?? peerOf(inner, req)) }), 'fish-live panel')
  })
}
