import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseTag, previousTag, releaseBody, sectionOf } from '../tools/release-notes.mjs'

const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')

test('CHANGELOG.md 写了 package.json 里现在这一版', () => {
  const { version } = JSON.parse(read('package.json'))
  assert.ok(sectionOf(read('CHANGELOG.md'), version), `CHANGELOG.md 最上面加一节「## ${version}」，写这一版改了什么：发版时 GitHub Release 用的就是它`)
})

test('只取那一版的一节，空的当没写', () => {
  const log = '# 改动记录\n\n## 未发布\n\n- 新的\n\n## 0.1.10\n\n- 十\n### 小标题\n- 还是十\n\n## 0.1.1\n\n## 0.1.0\n- 最早'
  assert.equal(sectionOf(log, '0.1.10'), '- 十\n### 小标题\n- 还是十')
  assert.equal(sectionOf(log.replaceAll('\n', '\r\n'), '0.1.0'), '- 最早')
  assert.equal(sectionOf(log, '0.1.1'), null)
  assert.equal(sectionOf(log, '0.2.0'), null)
})

test('上一版按版本大小找；第一个标签没有对比链接', () => {
  assert.equal(previousTag(['v0.1.9', 'v0.1.10', 'v0.1.3', 'v0.3.0', 'x-v0.1.11'], '0.2.0'), 'v0.1.10')
  assert.equal(previousTag(['v0.1.3'], '0.1.3'), null)
  assert.equal(parseTag('v0.1.4-rc.1'), null)
  assert.match(releaseBody({ version: '0.1.4', section: '- 甲', prev: 'v0.1.3' }), /compare\/v0\.1\.3\.\.\.v0\.1\.4/)
  assert.doesNotMatch(releaseBody({ version: '0.1.3', section: '- 甲', prev: null }), /compare\//)
})
