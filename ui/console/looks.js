import { fill, h, toast, urlOf } from './lib.js'

// 「形象」那一块：导入 Live2D 模型，挑用哪个。

const WANTED = /\.(?:json|moc3|png|jpe?g|webp)$/i
const MAIN = '.model3.json'
const LATER = '正在播，或者正在打电话，完了再换'
const LICENSE = 'https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html'

/** 从选中的文件夹里挑出模型：有 .model3.json 的那一层，连同它下面用得着的文件。选了外面一层也找得到 */
export function pickModel(files) {
  // 点开头的、__MACOSX 里的是系统自己放的，不算。选中的文件夹自己叫什么不管
  const all = [...files].map(file => ({ file, path: file.webkitRelativePath || file.name }))
    .filter(f => !/(?:^|\/)(?:\.|__MACOSX\/)/.test(f.path.slice(f.path.indexOf('/') + 1)))
  const mains = all.filter(f => f.path.endsWith(MAIN))
  if (!mains.length) {
    throw new Error(all.some(f => /\.(?:moc|model\.json)$/.test(f.path))
      ? '这是 Cubism 2 的旧模型，用不了。要 Cubism 3 以上的，文件夹里有 .model3.json。'
      : '这个文件夹里没有 .model3.json。选模型自己的文件夹；下载来的是压缩包，先解压。')
  }
  if (mains.length > 1) {
    const names = mains.slice(0, 5).map(f => f.path.split('/').at(-1).slice(0, -MAIN.length))
    throw new Error(`里面有 ${mains.length} 个模型（${names.join('、')}${mains.length > 5 ? '…' : ''}），一次选一个的文件夹。`)
  }
  const root = mains[0].path.slice(0, mains[0].path.lastIndexOf('/') + 1)
  return all.filter(f => f.path.startsWith(root) && WANTED.test(f.path)).map(({ file, path }) => ({ file, path: path.slice(root.length) }))
}

/** 清单的长度、清单、一个接一个的文件，和 looks.mjs 的 unpack 对得上 */
export function packModel(files) {
  const list = new TextEncoder().encode(JSON.stringify(files.map(f => ({ path: f.path, size: f.file.size }))))
  const size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, list.length, true)
  return new Blob([size.buffer, list, ...files.map(f => f.file)])
}

async function send(files) {
  const res = await fetch(urlOf('look-import'), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: packModel(files) }).catch(() => { throw new Error('没传过去，控制台连不上 DSH。') })
  const out = await res.json().catch(() => ({ error: 'DSH 没答话。' }))
  if (!res.ok) throw new Error(out.error)
  return out
}

export function looksBox(app) {
  let shown
  let busy = false
  let sure // 点过一次「删掉」的那个，几秒内再点一次才真删
  let pressed // 上次点它是什么时候
  let cooling
  const list = h('div.looks', { role: 'group', 'aria-label': '用哪个形象' })
  const need = h('div.need', { hidden: true })
  const picker = h('input', { type: 'file', hidden: true, webkitdirectory: true, onchange: take })
  const add = h('button.primary', { type: 'button', onclick: () => picker.click() }, '导入 Live2D 模型')
  const el = h('section.box', {}, h('h2', {}, '形象'),
    h('p.hint', {}, '选模型所在的文件夹，里面有 .model3.json（Cubism 3 以上）。会抄一份到插件自己的文件夹，原来的不动。换完在上面拖位置，嫌乱就点「她放回原位」。模型能不能用来直播，看模型自己的授权。'),
    list, need, h('div.row', {}, add, picker))

  async function take() {
    const chosen = [...picker.files]
    picker.value = '' // 同一个文件夹改过以后还能再选
    if (!chosen.length) return
    busy = true
    draw(app.state)
    try {
      const { name, note = '' } = await send(pickModel(chosen))
      toast(`「${name}」导入好了。${note}`, note !== '')
    } catch (err) { toast('没导入：' + err.message, true) }
    busy = false
    draw(app.state) // 名单一秒内会跟着状态一起来
  }

  function row(look, using, off) {
    const on = look.id === using
    const gone = look.id === sure
    return h('div.look', {}, h('b', {}, look.name), look.note && h('span', {}, look.note), on && h('span.chip.good', {}, '正在用'), h('span.grow'),
      !on && h('button', { type: 'button', disabled: off, 'aria-label': '换成' + look.name, title: off ? LATER : '', onclick: () => app.act('look-use', { id: look.id }) }, '用这个'),
      look.mine && h('button' + (gone ? '.danger' : ''), {
        type: 'button', disabled: off && on, title: off && on ? LATER : '', 'aria-label': '删掉' + look.name,
        async onclick() {
          // 双击、按住回车会连着来好几下，隔开一会儿再点的才算
          const quick = performance.now() - pressed < 600
          pressed = performance.now()
          if (gone && quick) return
          clearTimeout(cooling)
          if (gone) {
            sure = undefined
            return void await app.act('look-drop', { id: look.id })
          }
          sure = look.id
          draw(app.state)
          list.querySelector('.danger').focus()
          cooling = setTimeout(() => { sure = undefined; draw(app.state) }, 4000)
        },
      }, gone ? '真的删' : '删掉'))
  }

  function draw(s) {
    const { looks } = s.model
    if (!looks) return // 更新了插件、还没重启 DSH
    const off = s.phase !== 'off' || s.phone?.phase && s.phone.phase !== 'off'
    const working = busy || looks.importing
    const now = JSON.stringify([looks, off, working, sure])
    if (now === shown) return
    shown = now
    fill(list, row({ id: 'fish', name: '画的鱼', note: '自带的' }, looks.using, off),
      ...looks.list.map(l => row({ ...l, mine: l.id !== 'config', note: l.id === 'config' ? '配置里写的' : undefined }, looks.using, off)))
    add.disabled = working
    add.textContent = working ? '正在导入…' : '导入 Live2D 模型'
    need.hidden = !looks.missing.length || !looks.list.length
    fill(need, h('p', {}, '画 Live2D 还缺三个网页组件，要下载约 18 MB。其中 Cubism Core 是 Live2D 公司的专有软件，下载就是接受', h('a', { href: LICENSE, target: '_blank', rel: 'noopener' }, '它的许可'), '。'),
      looks.libsError && h('p.badtext', { role: 'alert' }, looks.libsError),
      h('div.row', {}, h('button.primary', { type: 'button', disabled: looks.fetching, onclick: () => app.act('look-libs') }, looks.fetching ? '正在下载…' : '接受许可，下载组件')))
  }
  return { el, update: draw, close: () => clearTimeout(cooling) }
}
