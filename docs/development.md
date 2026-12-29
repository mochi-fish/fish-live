[← 回到 README](../README.md)

# 开发和发版

## 测

```
npm ci --ignore-scripts
npm test
```

改了会影响快慢、或者弹幕和切句这类判断的地方，前后各跑一遍 `npm run bench`，看看数变了没有。每一项说的是什么、怎么和以前比，见 [bench/README.md](../bench/README.md)。

在真的 DSH 上试，用 [fish-sessionless](https://github.com/mochi-fish/fish-sessionless) 的 `tools/host-check.mjs`（要 Node 24）。两个仓库放在一起时：

```
node ../fish-sessionless/tools/host-check.mjs --dsh next --plugin @ssamurias/dsh-fish@latest --plugin .
```

改了插件，CI 会在几个 DSH 版本上各跑一遍，每天再跑一次（`.github/workflows/dsh-versions.yml`）。

## 发新版

改 `package.json` 的版本号，合进 `main`，在那个提交上打标签 `v<版本>` 推上来，GitHub 就发到 npm（`.github/workflows/release.yml`）。

这个仓库是 2026-12-28 从 fish-sessionless 的 `packages/fish-live` 拆出来的，提交历史带过来了。0.1.2 和更早的版本从那边发，标签也在那边。
