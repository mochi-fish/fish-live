![fish-live](docs/assets/banner.jpg)

<div align="center">

<sub>横幅立绘基于「大肥鱼」原始人设生成，随仓库以 MIT 授权。</sub>

<br>

**简体中文** ｜ <a href="./README_en.md">English</a>

<br>

<div>
<a href="https://github.com/mochi-fish/fish-live/actions/workflows/ci.yml"><img src="https://github.com/mochi-fish/fish-live/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="https://www.npmjs.com/package/@mochi-fish/fish-live"><img src="https://img.shields.io/npm/v/@mochi-fish/fish-live?color=2A78D6&style=flat-square&logo=npm" alt="npm"></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-1BAF7A?style=flat-square" alt="License: MIT"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22%2B-3F4F59?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22+"></a>
<a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/Host-DSH-EB6834?style=flat-square" alt="Host: DSH"></a>
</div>

<br>

<a href="#-快速开始">快速开始</a> ｜
<a href="#-在哪条会话里播">在哪条会话里播</a> ｜
<a href="docs/danmaku.md">接 B 站弹幕</a> ｜
<a href="docs/voice.md">换成真的语音</a> ｜
<a href="#-边播边玩">边播边玩</a> ｜
<a href="#-和她打电话">和她打电话</a> ｜
<a href="#-还没做和没试过的">还没做</a> ｜
<a href="SECURITY.md">安全报告</a>

</div>

---

**`fish-live`** 让「大肥鱼」自己开直播：**弹幕进来，她想，她决定说什么，再用她的声音念出来**，画面上有字幕和口型。它是一个 DSH（基于 DeepSeek Harness）插件，不改宿主源码，没有运行时依赖。能收 B 站的真弹幕，也能自己发假的来彩排；能一边播一边玩 Minecraft 或 RimWorld；不播的时候，还能和她打电话。

🐟 **[她是怎么长出来的 `mochi-fish/dsh-fish`](https://github.com/mochi-fish/dsh-fish)** —— 接上她平时那条会话，台上的就是平时那个她；人设和记忆都不在这个仓库里。

🌊 **[同组织的单会话长期陪伴架构 `mochi-fish/fish-sessionless`](https://github.com/mochi-fish/fish-sessionless)** —— 群聊和来客的话怎么隔开、工具怎么按「谁在说话」放行，讲的是那一套。

> [!NOTE]
> **能用在哪。** DSH `0.2.1-rc.4`，或者 `0.2.2-rc.5` 以上、`0.5` 以下；另开会话播、边播边玩、打电话要 `0.3` 以上。**试过的**：真的推过流，收过真弹幕，在真的 Minecraft 和 RimWorld 里玩过；Linux 和 Windows 上有自动检查。**没试过的**：macOS，还有[还没做和没试过的](#-还没做和没试过的)里那几样。配置和文件格式还可能变，升级前先看发布说明。npm 上的版本可能比 `main` 旧。

<p align="center">
  <img src="docs/assets/architecture.svg" alt="fish-live 弹幕、导演、现场会话、语音队列和舞台页的流向图" width="100%">
</p>

## 🎯 要解决的几件事

让一个平时跟主人私聊的她上台，和单做一个聊天机器人不一样：

- **私聊不能上直播** —— 她记得主人说过的话。所以缺省在一条单开的会话里播，每次把请求发给模型之前再核对一遍，多一样就不发，当场停播。
- **弹幕是别人的话** —— 观众能喊，不能指挥。在她平时那条会话里播时，弹幕引起的那一轮不能读写文件、跑命令、上网、操作电脑。
- **回得要快** —— 弹幕攒一小批再递给她，她边写，这边边切句、边合成、边放。要紧事和回观众的话能插到游戏闲话前面。
- **出事停得下来** —— 「闭嘴」在控制台每一页都有：正在念的立刻停，排着的全扔。接上她平时那条会话的话，她自己也能屏蔽捣乱的人、能下播。
- **说过什么都查得到** —— 每句话是被哪条弹幕引出来的、她想了多久、调了什么工具，播完都能翻，最近 5 场的还能重听。

## 🖥️ 舞台和控制台

<p align="center">
  <img src="docs/assets/stage.jpg" alt="舞台页：夜里靠窗的小屋、大肥鱼、弹幕和字幕" width="100%">
  <br>
  <sub>舞台页，填进 OBS 的「浏览器」来源就行。鱼和背景都是代码画的，鱼可以换成 Live2D 模型。图里的弹幕和台词是编的。</sub>
</p>

舞台有**聊天**和**玩游戏**两套布局，在控制台里直接拖着调。

<p align="center">
  <img src="docs/assets/console.png" alt="控制台的后台视角：左边是场次，中间是弹幕、她的想法和台词，右边是动手玩游戏的那一面" width="100%">
  <br>
  <sub>控制台的「后台视角」。数据是编的。</sub>
</p>

| 页 | 做什么 |
|---|---|
| **直播控制台** | 实时看、回看每一场。观众视角、后台视角、决策轨迹三种看法，能搜，能重听 |
| **流程单** | 这场播哪几段、各多少分钟。到点提醒她收尾，她自己换到下一段 |
| **场次复盘**、**观众**、**用量** | 节奏和冷场、谁常来、花了多少 token |
| **其余三页** | 舞台和形象、从哪里收弹幕、开播前要启动哪些程序 |

每一页的细节见 **[控制台和舞台](docs/console.md)**。

## 🧱 在哪条会话里播

配置里写没写 `session`，决定她带着什么上台：

| | 另开会话，带开播单 | 在她平时那条会话里 | 另开会话，只带交接单 |
|---|---|---|---|
| **怎么选** | 写了 `session`，缺省就是这样 | 写了 `session`，再写 `apart: false`；或开播时选 | 不写 `session` |
| **她带着什么** | 她自己写的开播单：最近的事、常客、答应过的事 | 整条会话，什么都记得 | 主人写的公开交接单 |
| **想不起来时** | 用 `ask_myself` 问平时那条会话里的自己 | 本来就记得 | 只能说不知道 |
| **私聊会不会漏** | 会话是封住的；但开播单和答案由她来写，只交代过她私事别写 | 挡不住，只交代过别讲 | 进不来。工具一个也不给 |
| **下播以后** | 写一份场记，交回平时那条会话 | 都留在那条会话里 | 不会自动进她平时那条会话 |
| **DSH 版本** | 0.3 以上 | 都行 | 0.3 以上 |

三种的隔离怎么做、各有哪些工具、门怎么配，见 **[在哪条会话里播](docs/sessions.md)**。

## 🚀 快速开始

插件自己要 **Node.js 22 以上**。DSH 是 npm 装的，就以它自己的要求为准（现在是 24.22.3 以上，或者 26.13.1 以上）；桌面版自带，不用装。DSH 用 `0.2.1-rc.4`，或者 `0.2.2-rc.5` 以上、`0.5` 以下。

**1. 装。** 在 DSH 停着的时候：

```bash
dsh plugin --profile <你的 profile> add @mochi-fish/fish-live
```

桌面版的 profile 叫 `desktop`，在 DSH 的插件页里装，或者用它自带的命令行；npm 装的一般叫 `web`。要装在带网页界面的 profile 里，别的插件也装进同一个，分开装的互相看不见。从仓库装，就把包名换成仓库目录的路径。

> [!WARNING]
> npm 上的 0.1.2 写了 `session` 以后，**缺省就在她平时那条会话里播**，私聊挡不住，和下面写的相反。用它的话，配置里写上 `apart: true`（要 DSH 0.3 以上），或者开播时选「另开一条会话播」。`session: fish-home` 和 `recall` 要 0.1.3 以上才有；打电话 0.1.3 里也还没有，要从仓库装。

**2. 先彩排一场。** 什么都不配就能试：语音是「嘟嘟声」，不用显卡；弹幕自己发。有两种情况要先看第 3 步：桌面版的 DSH 浏览器登录不了，要先写 `port`；DSH 0.2 封不住另开的会话，要先写 `session`，写了就在她平时那条会话里播。

点 DSH 侧栏的「大肥鱼」，左边选「直播」。想单独开一个窗口，点右上角的按钮，或者在登录着 DSH 的浏览器里打开 `/fish-live/panel/`：

1. 把「舞台页」的网址填进 OBS 的「浏览器」来源，1920×1080。网址里有钥匙，别贴给别人。
2. 点「开播」，在「这场要讲什么」里写交接单，勾上「我看过了，都可以公开讲」，再点一次「开播」。
3. 在底下选「模拟弹幕」，发几条，或者勾上「自动刷」。
4. 出事就点「闭嘴」。

只想在自己的浏览器里看一眼舞台，在网址后面加 `?preview`：没有声音，也不影响 OBS 那边的进度。

**3. 换成真的。** 在 profile 的 `cordis.patch.yml` 里给这一行写 `config`（会整个换掉原来的，所以写在一起）：

```yaml
- id: fish-live
  config:
    session: fish-home            # 跟着 dsh-fish 走，她换了会话也跟得上。没装它就写那条会话的 id；整行不写就每场另开，只带交接单
    port: 39600                   # 另开一个只在本机的端口，桌面版的 DSH 要用
    tts:
      engine: breeze              # 或 openai：收 /v1/audio/speech、回单声道 16 位 PCM 或 WAV 的
      url: http://127.0.0.1:17860/v1/audio/speech
      refAudio: /参考音/的/绝对路径.wav
      refText: 参考音里说的原话，一字不差
```

写了 `port`，控制台的网址就换成 `http://127.0.0.1:39600/fish-live/control/<钥匙>/`，钥匙在 `$DSH_HOME/fish-live/control-key`，别给别人。会话的 id 在 DSH 侧栏那条会话的菜单里，点「复制 Session ID」。

接下来照需要挑：[接 B 站弹幕](docs/danmaku.md)、[调语音](docs/voice.md)、[配 Live2D 模型](docs/live2d.md)、[让插件去开 OBS、语音和游戏（`services` 的写法）](docs/services.md)。

## 🧩 和别的插件怎么搭

单独装它就能播：她是谁写在 `persona` 里，每场另开一条会话，带着你写的交接单。下面几个随便挑，少装哪个就少那一行的好处，别的照常。

| 再装上 | 多出什么 | 要另外写什么 |
|---|---|---|
| [dsh-fish](https://github.com/mochi-fish/dsh-fish) | 台上的就是平时那个她：开播单她自己写，想不起来的去问平时的自己，下播后把场记交回去 | 写 `session: fish-home`。dsh-fish 1.4.6 和更早的，还要在它的设置页把[这六个工具](docs/sessions.md#装了门或-dsh-fish)加进她能用的；往后的版本自己认 |
| [fish-bridge](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-bridge) | QQ 群友、来客和她说的话也在那条会话里。他们引起的那几轮碰不了直播。在那条会话里播时，弹幕那几轮能多用发表情包这几样 | 缺省的播法不用。在她平时那条会话里播、门又是旧版的，要改 `gate.json`，见[这里](docs/sessions.md#装了门或-dsh-fish) |
| [fish-ledger](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-ledger) | 在她平时那条会话里播时，弹幕那几轮多一道门把着，也记进它那本不含原文的账 | 这边不用。它自己要配账本和身份，见它的说明 |
| [trillion-context](https://github.com/mochi-fish/trillion-context) | 她平时那条会话聊得很长也不忘，直播引起的那几轮也能压缩。问平时的自己时，压缩过的旧话也翻得到 | 这边不用。还装着 dsh-fish 的，翻旧话的 `search_context` 和 `decompress` 要不要手动放行，看它的说明 |

## 🎮 边播边玩

动手的是另一条封好的会话，只多给那个游戏的工具，所以要 DSH 0.3 以上。她在台上派活，那面去做；做完、卡住、死了，再由她讲给观众听。开播以后点「让她玩」才开始。

| | Minecraft | RimWorld |
|---|---|---|
| **游戏端** | [MaiCraftMod](https://github.com/Mai-with-u/MaiCraftMod)（GPL-3.0），Minecraft 1.21.1 | [ClaudeBridge](https://github.com/JoeOlmond/ClaudeBridge)（CC BY 4.0），0.15 以上 |
| **她管什么** | 一个角色，操作的是真的游戏客户端 | 整个殖民地。她想的时候游戏暂停 |
| **镜头** | 就是角色的视角 | 自动移动（原版 ClaudeBridge 不会缩放，要改一处），也可以关掉自己来 |
| **存档** | 先用备份过的测试世界 | 单独一个存档文件夹，她只看得到自己存的档 |
| **怎么装、怎么调** | [docs/minecraft.md](docs/minecraft.md) | [docs/rimworld.md](docs/rimworld.md) |

两个 mod 都要自己下载，这里不带它们的代码。

## 📞 和她打电话

不播的时候，可以在浏览器里和她一对一打电话：你说，她用自己的声音答，说话随时能插嘴，她会马上停下来听。想话的是 DSH 现在的缺省模型，声音用直播那一套；你的声音在本机听写，不送到外面，也不留录音。

配置里写上 `session`、`port` 和 `call: {}`，[装好听写](docs/call.md#装听写)，侧栏「大肥鱼 → 直播」的右上角就多一个「打电话」。请戴耳机。接电话的是另一条会话，挂了以后把记录交回她平时那条；电话的内容和直播分开放，不会上舞台。见 **[和她打电话](docs/call.md)**。

## 📚 文档

| 文档 | 讲什么 |
|---|---|
| [在哪条会话里播](docs/sessions.md) | 三种播法、隔离怎么做、开播单和场记、她有哪些工具、门怎么配 |
| [控制台和舞台](docs/console.md) | 每一页看什么、准备下播和下播的区别、重听、两套布局和背景 |
| [B 站弹幕](docs/danmaku.md) | 用弹幕姬转（推荐）或直接连、真正的禁言 |
| [声音](docs/voice.md) | Breeze 和 OpenAI 格式的语音服务、重试、攒多少再放 |
| [要开着的东西，交给插件开](docs/services.md) | `services` 的写法：语音隧道、OBS、弹幕姬、游戏 |
| [Live2D 模型](docs/live2d.md) | 导入模型、表情和动作、自己写标记 |
| [玩 Minecraft](docs/minecraft.md)、[玩 RimWorld](docs/rimworld.md) | 装 mod、怎么玩起来的、已知的脾气 |
| [和她打电话](docs/call.md) | 装听写、配置、怎么插嘴、通话单和记录、要等多久 |
| [别的配置和文件](docs/config.md) | 人设、敏感词、攒弹幕的节奏，哪些文件里有明文钥匙 |
| [开发和发版](docs/development.md) | 跑测试、在真的 DSH 上试、打标签发 npm |

## 🧪 还没做和没试过的

- **另开会话带开播单**：真模型彩排过，也不推流播过两场 RimWorld，还没用它真的推过流。
- **弹幕**：用弹幕姬转的那条路，真直播里接过真弹幕。直接连 B 站的那条，只对着模拟的 B 站服务跑过。
- **B 站真禁言、她下播时叫 OBS 停推流**：只对着模拟的服务测过，没在真的直播里专门验过。
- **Minecraft**：她在真的服务器里玩过几场（MaiCraft 1.0.0-rc5），走路、合成、打字、从 AE2 网络存取都成过。排队和断线后接着做，只对着模拟的游戏端跑过。看不了游戏截图，只读文字的周围情况。AE2 网络里有什么，1.0.0-rc5 列不出来，只能点名要；MaiCraft 的 dev 分支（对着 12a6953 的源码核对过）点开终端就能列，还没在真的游戏里试过。
- **RimWorld**：在真的游戏里（1.7，两百来个模组）玩过四场，自己开局、盖房、种地、研究、读档接着玩、打野兽都成，其中一场的最后一段推了流。弹幕和游戏的事分两轮讲是那以后加的，只对着模拟的跑过。模组带来的弹窗和文字会照样上直播，公开播之前先看看模组列表。
- **打电话**：在真的 DSH 和浏览器里用假模型、假声音、真听写打通过，还没跟真的她打过。
- **一场很长（几百轮）时换会话**：还没做。DSH 要压缩会话的时候，附带的请求会被这里拦下来，那一轮就答不出来；收播再开就好。
- **DSH 版本**：和 dsh-fish、fish-bridge、fish-ledger 一起，用假模型在 0.2.1-rc.4 到 0.4.0-alpha.1 的六个版本上跑过，见[多版本检查](https://github.com/mochi-fish/fish-sessionless/blob/main/tools/README.md#host-checkmjs在真的-dsh-上试插件)。
- **她换会话时跟过去**（`session: fish-home`）：在真的 DSH 上用假模型、在 dsh-fish 里点「换一条」跑过；还没等到她真的聊满轮数自己换。
- **macOS**：没跑过。弹幕姬只有 Windows 版，mac、Linux 上收弹幕要[直接连 B 站](docs/danmaku.md#直接连-b-站)。

## 🤝 参与和安全

- 跑测试：`npm ci --ignore-scripts && npm test`。测试只连本机的假服务，用编出来的弹幕和名字。更多见[开发和发版](docs/development.md)。
- 跑评测：`npm run bench`，一两分钟，看弹幕到她开口多花多少时间、刷屏时漏不漏、话断得对不对。每一项说的是什么见 [bench/README.md](bench/README.md)。
- 安全问题请按 **[SECURITY.md](SECURITY.md)** 用 GitHub 的 **Report a vulnerability** 私下报告，不要开公开的 issue。
- `$DSH_HOME/fish-live/` 里有弹幕原文、录音和明文的钥匙，`$DSH_HOME/fish-call/` 里有电话说了什么，只有本人能读，别打包给别人。清单见[文件](docs/config.md#文件)。

## ⚖️ 许可与致谢

代码、文档和配图用 **[MIT License](LICENSE)**。

攒弹幕和冷场的节奏参考了 **[Amaidesu](https://github.com/Mai-with-u/Amaidesu)**（MIT）的缺省值。画二维码的 `qr.mjs` 取自 **[dsh-fish](https://github.com/mochi-fish/dsh-fish)**（MIT）。[弹幕姬](https://www.danmuji.org/)、MaiCraftMod、ClaudeBridge、Live2D 的组件和听写用的程序、模型都由使用者自己装，不随仓库分发。打电话时判断有没有人在说话，用的是 **[Silero VAD](https://github.com/snakers4/silero-vad)**（MIT）的权重，随仓库分发。出处和许可见 **[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)**。

本项目与 DeepSeek、DSH 官方、哔哩哔哩和 Live2D 没有关系。

## ⭐ Star History

<div align="center">

[![Star History Chart](https://api.star-history.com/svg?repos=mochi-fish/fish-live&type=Date)](https://star-history.com/#mochi-fish/fish-live&Date)

</div>

<div align="center">

_弹幕是别人的话，开口的是她自己。_

<br>

<a href="https://github.com/mochi-fish">
  <img src="https://avatars.githubusercontent.com/u/359321332?v=4" width="56" alt="mochi-fish" />
</a>

</div>
