// 从 CHANGELOG.md 里取出一版的更新日志，拼成 GitHub Release 的正文。release.yml 用它，也能在本机先看一眼。
// 用法：
//   node tools/release-notes.mjs v<版本>          打印正文
//   node tools/release-notes.mjs --check v<版本>  只看这一版写了没有，没写退 1
// 只用 Node 自带的模块；只读文件和本地的标签，不连网。
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = 'https://github.com/mochi-fish/fish-live'
const NAME = '@mochi-fish/fish-live'

export function parseTag(tag) {
  return /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1] ?? null
}

/** 取 `## <版本>` 到下一个二级标题之间的正文；没有这一版、或者标题下面是空的，都是 null。 */
export function sectionOf(changelog, version) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n')
  const isHead = (l) => /^## /.test(l)
  const at = lines.findIndex((l) => isHead(l) && l.slice(3).trim().split(/\s/)[0] === version)
  if (at < 0) return null
  const rest = lines.slice(at + 1)
  const end = rest.findIndex(isHead)
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim() || null
}

/** 比这一版小的、最近的那个标签；没有就 null。 */
export function previousTag(tags, version) {
  const num = (v) => v.split('.').map(Number)
  const less = (a, b) => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i]; return false }
  const older = tags.map(parseTag).filter((v) => v && less(num(v), num(version)))
  older.sort((a, b) => (less(num(a), num(b)) ? 1 : -1))
  return older.length ? `v${older[0]}` : null
}

export function releaseBody({ version, section, prev }) {
  const links = [
    `[npm](https://www.npmjs.com/package/${NAME}/v/${version})`,
    `[说明](${REPO}/blob/v${version}/README.md)`,
    `[更新记录](${REPO}/blob/v${version}/CHANGELOG.md)`,
  ]
  if (prev) links.push(`[完整改动](${REPO}/compare/${prev}...v${version})`)
  return `## 改了什么\n\n${section}\n\n## 安装\n\n\`\`\`bash\ndsh plugin --profile <你的 profile> add ${NAME}@${version}\n\`\`\`\n\n${links.join(' · ')}\n`
}

function main(argv) {
  const check = argv[0] === '--check'
  const tag = argv[check ? 1 : 0] ?? ''
  const version = parseTag(tag)
  if (!version) { console.error(`认不出的标签：${tag || '（没给）'}，要是 v<版本>`); return 1 }
  const section = sectionOf(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), version)
  if (!section) { console.error(`CHANGELOG.md 里没有写 ${version}：加一节「## ${version}」，写这一版改了什么`); return 1 }
  if (check) { console.log(`CHANGELOG.md 写了 ${version}`); return 0 }
  const tags = execFileSync('git', ['tag', '-l', 'v*'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)
  process.stdout.write(releaseBody({ version, section, prev: previousTag(tags, version) }))
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2))
