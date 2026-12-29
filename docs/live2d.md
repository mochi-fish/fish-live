[← 回到 README](../README.md)

# Live2D 模型

不配就用网页里画的那条鱼。要用模型：

1. 下载三个网页组件（约 2 MB，放进 `$DSH_HOME/fish-live/live2d/`）。在终端里跑下面这句，再重启 DSH。没下好的时候，控制台的报错里有写全了路径的同一句，照抄就行。

   ```bash
   node "$DSH_HOME/profiles/<你的 profile>/node_modules/@mochi-fish/fish-live/live2d-setup.mjs"
   ```

   `$DSH_HOME` 没设过就是家目录下的 `.dsh`；从仓库装的，跑仓库里的那份。只有桌面版 DSH、没装过 Node 的，先装 [Node.js](https://nodejs.org/) 22 以上。

   其中 Cubism Core 是 Live2D 的专有软件，用它要接受 [Live2D 的许可](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)，所以不随仓库分发。
2. 在配置里写模型在哪（Cubism 3 以上，有 `.model3.json` 的那个文件夹）：

```yaml
live2d:
  model: C:\模型\所在的文件夹
```

嘴跟着正在放的声音动；平时自己眨眼、呼吸、轻轻晃，有待机动作就循环放；她在想的时候会往上看。

**表情和动作**：她在句子前面写标记，比如「[开心]晚上好呀」。标记不念，念到那句时模型才做；她只知道列给她的那几个，写别的没用。说完 5 秒没有下一句，表情就收回来。控制台上有按钮可以手动试。能用的有三种来源：

- 模型文件夹里的 `.exp3.json` 和 `.motion3.json`，用文件名当标记；
- `live2d.mjs` 里的 `PRESETS`，用 Live2D 标准参数拼的，模型没有的参数不写，一个都没有的不列；
- 自己写的。

写了 `cues` 就只给她这里列的，可以改名、可以自己写：

```yaml
live2d:
  model: …
  cues:
    开心: 开心
    哭: cry.exp3.json
    脸红: { face: { ParamCheek: 1 } }
    低头: { move: [[0, {}], [300, { ParamAngleY: -25 }], [900, {}]] }
```

`face` 保持到换下一个（写 `hold: 1500` 就 1.5 秒后自己收回来），`move` 是「毫秒、参数」的关键帧，加在原来的姿势上。`scale`、`x`、`y` 调大小和位置（`x: -0.1` 是往左挪十分之一屏）。

想先看看效果，不开播也能给每个表情截图：`test/live2d-shots.mjs`，用法写在文件开头（只在仓库里有，npm 装的包里没带）。

显卡重置之类让画面丢了，舞台页会自己重画。模型出问题不影响直播：控制台会写原因，舞台页照旧用画的鱼。模型能不能用来直播，看模型自己的授权。
