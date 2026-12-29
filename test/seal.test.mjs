import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openSession, sealOld } from '../session.mjs'

const temp = t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fish-live-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** 假的 DSH：每条会话有自己的工具表，换第二次总表就抛，和真的一样。old 是 0.2：没有 setRoot */
function host(dir, { old } = {}) {
  const hooks = {}
  const guards = new Set()
  const agents = new Map()
  const usual = { register: () => () => {}, get: name => ({ name }), getAll: () => ['bash', 'read', 'im_send', 'compress'].map(name => ({ name })) }
  const h = {}
  const emit = (name, ...args) => { for (const f of [...hooks[name] ?? []]) f(...args) }
  /** 点开一条会话 */
  h.open = (id, cwd = dir) => {
    let root
    const agent = {
      session: { id, header: { cwd } }, root: () => root ?? usual,
      ctx: {
        systemPrompt: { section() {}, suppressRuntimeContext() {}, context() {} },
        tools: { ...!old && { setRoot(r) { if (root) throw new Error('Only one root tool registry may be installed in each scope'); root = r } } },
      },
    }
    agents.set(id, agent)
    emit('agent/created', { agent })
    return agent
  }
  h.ctx = {
    on(name, f) { (hooks[name] ??= []).push(f); return () => hooks[name].splice(hooks[name].indexOf(f), 1) },
    tools: { guard(f) { guards.add(f); return () => guards.delete(f) } },
    get: k => ({
      agents: { list: () => [...agents.values()], get: id => agents.get(id) },
      workspaceRegistry: { create: async () => ({ id: 'w' }) },
      sessionController: { async create({ sessionId }) { h.open(sessionId); return { sessionId } }, async rename() {}, async cancel() {}, async resolveAgent(id) { return { agent: agents.get(id) } } },
    })[k],
  }
  h.names = agent => agent.root().getAll().map(x => x.name)
  h.refuse = (agent, name) => { for (const f of guards) { const why = f({ agent, name }); if (why) return why } }
  h.agent = id => agents.get(id)
  return h
}
const on = { text() {}, end() {}, leak: assert.fail }
const EVERY = ['bash', 'read', 'write', 'im_send', 'compress', 'live_say', 'ask']

test('播完的会话：重启以后再点进去，一个工具也没有', t => {
  const dir = temp(t)
  const h = host(dir)
  const early = h.open('session-早就开着') // 比插件先起来的
  assert.equal(h.refuse(early, 'bash'), undefined)
  sealOld(h.ctx, [dir])
  const late = h.open('session-后来点开')
  const sub = h.open('session-里面的文件夹', join(dir, '子文件夹'))
  for (const agent of [early, late, sub]) {
    assert.deepEqual(h.names(agent), [], agent.session.id)
    assert.equal(agent.root().get('bash'), undefined)
    agent.root().include({ getAll: () => [{ name: 'bash' }] })
    agent.root().register({ name: 'bash' })
    assert.deepEqual(h.names(agent), [])
    for (const name of EVERY) assert.match(h.refuse(agent, name), /播完了的直播会话/, name)
  }
})

test('别的会话不碰：她平时那条、名字像的文件夹、上一层', t => {
  const dir = temp(t)
  const h = host(dir)
  sealOld(h.ctx, [join(dir, 'workspace')])
  for (const cwd of [dir, join(dir, 'workspace2'), join(dir, '..workspace'), '/', undefined]) {
    const agent = h.open('session-' + cwd, cwd)
    if (cwd === undefined) delete agent.session.header
    assert.equal(h.names(agent).length, 4, String(cwd))
    for (const name of EVERY) assert.equal(h.refuse(agent, name), undefined, String(cwd))
  }
  assert.equal(h.refuse(undefined, 'bash'), undefined)
})

test('正用着的不受影响：自己封得上、给的工具照用；一关就归这里管', async t => {
  const dir = temp(t)
  const h = host(dir)
  sealOld(h.ctx, [dir])
  const s = await openSession(h.ctx, { dir, title: 't', system: '规矩', on, tools: [{ name: 'ask', description: '', parameters: {}, run: async () => '好' }] })
  const agent = h.agent(s.id)
  assert.deepEqual(h.names(agent), ['ask'])
  assert.equal(h.refuse(agent, 'ask'), undefined)
  assert.match(h.refuse(agent, 'bash'), /不能用这个工具。$/)
  // 播着的时候点开一条旧的：旧的封，正播的不动
  const old = h.open('session-旧的')
  assert.ok(h.refuse(old, 'ask'))
  assert.equal(h.refuse(agent, 'ask'), undefined)
  await s.close()
  for (const name of EVERY) assert.match(h.refuse(agent, name), /播完了的直播会话/, name)
  // 没开成的也一样
  const broken = { ...h.ctx, get: k => k === 'sessionController' ? { ...h.ctx.get(k), async create({ sessionId }) { h.open(sessionId); return { sessionId: '别的' } } } : h.ctx.get(k) }
  let id
  h.ctx.on('agent/created', ({ agent }) => { id = agent.session.id })
  await assert.rejects(openSession(broken, { dir, title: 't', system: '规矩', on }), /没有给新会话/)
  assert.match(h.refuse(h.agent(id), 'bash'), /播完了的直播会话/)
})

test('打完的电话也封，说的是电话；和直播的各管各的', async t => {
  const dir = temp(t)
  const h = host(join(dir, '电话'))
  sealOld(h.ctx, [join(dir, '直播')])
  sealOld(h.ctx, [join(dir, '电话')], '这是打完了的电话。')
  const s = await openSession(h.ctx, { dir: join(dir, '电话'), title: 't', system: '规矩', on, place: '通话', tools: [{ name: 'ask', description: '', parameters: {}, run: async () => '好' }] })
  assert.equal(h.refuse(h.agent(s.id), 'ask'), undefined) // 正打着
  await s.close()
  const again = h.open('session-以前打的')
  assert.deepEqual(h.names(again), [])
  for (const agent of [h.agent(s.id), again]) for (const name of EVERY) assert.equal(h.refuse(agent, name), '这是打完了的电话。', name)
  assert.match(h.refuse(h.open('session-以前播的', join(dir, '直播')), 'bash'), /播完了的直播会话/)
})

test('0.2 换不了工具总表：靠门全拒', t => {
  const dir = temp(t)
  const h = host(dir, { old: true })
  sealOld(h.ctx, [dir])
  const agent = h.open('session-旧的')
  for (const name of EVERY) assert.ok(h.refuse(agent, name), name)
  assert.equal(h.refuse(h.open('session-平时', '/别处'), 'bash'), undefined)
})

test('家目录是个链接：DSH 记的是真实路径，也认得', { skip: process.platform === 'win32' && '建链接要权限' }, t => {
  const dir = temp(t)
  mkdirSync(join(dir, '真的', 'fish-live'), { recursive: true })
  symlinkSync(join(dir, '真的'), join(dir, '链接'))
  const h = host(dir)
  sealOld(h.ctx, [join(dir, '链接', 'fish-live', 'workspace')]) // workspace 还没建，或者被删了
  const inside = () => h.open('session-旧的', join(dir, '真的', 'fish-live', 'workspace'))
  assert.ok(h.refuse(inside(), 'bash'))
  mkdirSync(join(dir, '真的', 'fish-live', 'workspace'))
  assert.ok(h.refuse(inside(), 'bash'))
})
