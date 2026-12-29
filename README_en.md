![fish-live](docs/assets/banner.jpg)

<div align="center">

<sub>Banner artwork generated from the original "Big Fat Fish" character design and released under MIT.</sub>

<br>

<a href="./README.md">简体中文</a> ｜ **English**

<br>

<div>
<a href="https://github.com/mochi-fish/fish-live/actions/workflows/ci.yml"><img src="https://github.com/mochi-fish/fish-live/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="https://www.npmjs.com/package/@mochi-fish/fish-live"><img src="https://img.shields.io/npm/v/@mochi-fish/fish-live?color=2A78D6&style=flat-square&logo=npm" alt="npm"></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-1BAF7A?style=flat-square" alt="License: MIT"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22%2B-3F4F59?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22+"></a>
<a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/Host-DSH-EB6834?style=flat-square" alt="Host: DSH"></a>
</div>

<br>

<a href="#-quick-start">Quick Start</a> ｜
<a href="#-which-session-she-streams-from">Which Session</a> ｜
<a href="docs/danmaku.md">Bilibili Chat (ZH)</a> ｜
<a href="docs/voice.md">Real Voice (ZH)</a> ｜
<a href="#-playing-games-on-stream">Games</a> ｜
<a href="#-calling-her">Calls</a> ｜
<a href="#-not-done-not-tried">Not Done Yet</a> ｜
<a href="SECURITY.md">Security</a>

</div>

---

**`fish-live`** lets "大肥鱼" (*Big Fat Fish*) run her own live stream: **chat comes in, she thinks, she decides what to say, and it is spoken in her voice**, with subtitles and lip movement on screen. It is a plugin for DSH (built on DeepSeek Harness), needs no changes to the host's source, and has no runtime dependencies. It takes real chat from Bilibili, or fake chat you send yourself for a rehearsal, and she can play Minecraft or RimWorld while streaming. Off stream, you can also call her.

🐟 **[How she came to be: `mochi-fish/dsh-fish`](https://github.com/mochi-fish/dsh-fish)** — Connect her everyday session and the one on stage is the same her. Her persona and memory are not in this repository.

🌊 **[Paired sessionless companion architecture: `mochi-fish/fish-sessionless`](https://github.com/mochi-fish/fish-sessionless)** — How group chats and visitors are kept apart, and how tools are allowed according to who is speaking.

> [!NOTE]
> **Where it works.** DSH `0.2.1-rc.4`, or from `0.2.2-rc.5` up to but not including `0.5`. Streaming from a separate session, playing games and calling her need `0.3` or later. **Tried**: a real broadcast, real chat, real games of Minecraft and RimWorld, with automatic checks on Linux and Windows. **Not tried**: macOS, and the items under [Not done, not tried](#-not-done-not-tried). Configuration and file formats may still change, so read the release notes before upgrading. The npm release may be older than `main`. The detailed documents under `docs/` and the console itself are in Chinese.

<p align="center">
  <img src="docs/assets/architecture.svg" alt="How a chat message becomes speech in fish-live: chat sources, director, live session, voice queue and stage page (labels in Chinese)" width="100%">
</p>

## 🎯 What It Has to Solve

Putting someone on stage who talks privately with her owner every day is not the same as writing a chatbot:

- **Private chats must stay off the stream** — She remembers what her owner told her. So by default she streams from a separate session, and every request is checked again before it goes to the model. One item too many and it is not sent, and the stream stops on the spot.
- **Chat is other people talking** — Viewers can shout, but they cannot give orders. When she streams from her everyday session, a turn caused by chat cannot read or write files, run commands, go online or operate the computer.
- **Replies have to be quick** — Chat is handed to her in small batches. While she writes, the text is cut into sentences, synthesized and played. Urgent events and replies to viewers can go ahead of small talk about the game.
- **It must be stoppable** — The mute button (「闭嘴」) is on every console page: the current sentence stops at once and the queue is thrown away. When her everyday session is connected, she can also block troublemakers and end the stream herself.
- **Everything she said can be looked up** — Which message led to which line, how long she thought and which tools she called can all be reviewed after the stream, and the last 5 streams can be replayed aloud.

## 🖥️ Stage & Console

<p align="center">
  <img src="docs/assets/stage.jpg" alt="Stage page: a small room with a window at night, the fish, chat and subtitles" width="100%">
  <br>
  <sub>The stage page, used as a Browser source in OBS. The fish and the background are drawn in code, and the fish can be replaced by a Live2D model. The chat and lines shown are made up.</sub>
</p>

The stage has two layouts, **chatting** and **gaming**. You arrange both by dragging things around in the console.

<p align="center">
  <img src="docs/assets/console.png" alt="Backstage view of the console: streams on the left, chat, her thoughts and her lines in the middle, the game-playing side on the right" width="100%">
  <br>
  <sub>The console's backstage view. The data is made up.</sub>
</p>

| Page | What it does |
|---|---|
| **Live console** (直播控制台) | Watch live or review any stream, in an audience, backstage or decision-trail view, with search and replay |
| **Rundown** (流程单) | Which segments to run and for how long. She is reminded when time is up and moves on by herself |
| **Review, viewers, usage** (场次复盘、观众、用量) | Pacing and silences, regulars, tokens spent |
| **The other three pages** | Stage and avatar, where chat comes from, which programs to start before a stream |

Details of every page: **[Console and stage (ZH)](docs/console.md)**.

## 🧱 Which Session She Streams From

What she brings on stage depends on whether `session` is set:

| | Separate session with a briefing | Her everyday session | Separate session with a handoff note only |
|---|---|---|---|
| **How to choose it** | Set `session`. This is then the default | Set `session` and `apart: false`, or pick it when starting | Leave `session` out |
| **What she brings** | A briefing she wrote herself: recent events, regulars, promises made | The whole session, so she remembers everything | A public handoff note written by her owner |
| **When she can't recall something** | Asks herself in the everyday session with `ask_myself` | She already remembers | She can only say she doesn't know |
| **Can private chats leak?** | The session is sealed, but she writes the briefing and the answers, and is only told to leave private matters out | Nothing blocks it. She is only told not to talk about them | They cannot get in. She has no tools at all |
| **After the stream** | She writes a recap and hands it back to the everyday session | It all stays in that session | Nothing goes to her everyday session by itself |
| **DSH version** | 0.3 or later | Any supported | 0.3 or later |

How each one is isolated, which tools she has and how to set up the gate: **[Which session she streams from (ZH)](docs/sessions.md)**.

## 🚀 Quick Start

The plugin itself needs **Node.js 22 or later**. If you installed DSH from npm, its own requirement decides (currently 24.22.3 or later, or 26.13.1 or later). The desktop app brings its own runtime. DSH must be `0.2.1-rc.4`, or from `0.2.2-rc.5` up to but not including `0.5`.

**1. Install.** With DSH stopped:

```bash
dsh plugin --profile <your-profile> add @mochi-fish/fish-live
```

The desktop app's profile is `desktop`: install from the plugin page in DSH, or with the command line that comes with the app. For a DSH installed from npm it is usually `web`. Use a profile that has the web interface, and put every plugin into the same one, because plugins in different profiles cannot see each other. To install from a clone, use the path of the repository folder instead of the package name.

> [!WARNING]
> With `session` set, version 0.1.2 on npm **streams from her everyday session by default**, which cannot keep private chats off the stream. That is the opposite of what is described below. If you use it, add `apart: true` (needs DSH 0.3 or later), or choose 「另开一条会话播」 (a separate session) when starting. `session: fish-home` and `recall` need 0.1.3 or later. Calling her is not in 0.1.3 yet either, so install from the repository for that.

**2. Rehearse first.** It works with no configuration: the voice is a series of beeps that needs no GPU, and you send the chat yourself. See step 3 first in two cases. A browser cannot log in to the DSH desktop app, so set `port` there. DSH 0.2 cannot seal a separate session, so set `session` there, and she then streams from her everyday session.

Click 「大肥鱼」 in the DSH sidebar and choose 「直播」 (live) on the left. To get it in its own window, use the button at the top right, or open `/fish-live/panel/` in a browser that is logged in to DSH:

1. Put the stage page (「舞台页」) address into a Browser source in OBS, at 1920×1080. The address contains a key, so don't share it.
2. Click 「开播」 (start), write the handoff note under 「这场要讲什么」 (what this stream is about), tick 「我看过了，都可以公开讲」 ("I have read it and all of it may be public"), and click 「开播」 again.
3. Choose 「模拟弹幕」 (simulated chat) at the bottom and send a few messages, or tick 「自动刷」 (automatic).
4. If something goes wrong, click 「闭嘴」 (mute).

To look at the stage in your own browser, add `?preview` to its address. It has no sound and does not affect the page in OBS.

**3. Switch to the real thing.** In the profile's `cordis.patch.yml`, give this entry a `config`. It replaces the previous one completely, so keep everything together:

```yaml
- id: fish-live
  config:
    session: fish-home                    # follows dsh-fish, even when she moves to a new session. Without dsh-fish, write that session's id. Leave it out to use a new session with a handoff note
    port: 39600                           # an extra local-only port, needed with the DSH desktop app
    tts:
      engine: breeze                      # or openai: takes /v1/audio/speech, returns mono 16-bit PCM or WAV
      url: http://127.0.0.1:17860/v1/audio/speech
      refAudio: /absolute/path/to/reference.wav
      refText: the exact words spoken in the reference audio
```

With `port` set, the console moves to `http://127.0.0.1:39600/fish-live/control/<key>/`. The key is in `$DSH_HOME/fish-live/control-key`; don't share it. To get a session's id, open that session's menu in the DSH sidebar and click 「复制 Session ID」 (copy session ID).

Then pick what you need: [Bilibili chat](docs/danmaku.md), [voice](docs/voice.md), [a Live2D model](docs/live2d.md), or [letting the plugin start OBS, the voice service and the game (`services`)](docs/services.md). These pages are in Chinese.

## 🧩 Using It with Other Plugins

It can stream on its own: `persona` says who she is, and every stream gets a new session with the handoff note you wrote. Add any of these in any combination. Leaving one out only costs you what is in its row.

| Also install | What it adds | What else to set |
|---|---|---|
| [dsh-fish](https://github.com/mochi-fish/dsh-fish) | The one on stage is her everyday self: she writes her own briefing, asks herself what she can't recall, and gets the recap back afterwards | `session: fish-home`. With dsh-fish 1.4.6 or older, also add [these six tools (ZH)](docs/sessions.md#装了门或-dsh-fish) to the tools she may use on its settings page. Later versions find them by themselves |
| [fish-bridge](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-bridge) | QQ group members and visitors talk to her in that session too. Turns they cause cannot touch the stream. When she streams from that session, turns caused by chat also get a few tools such as sending memes | Nothing for the default mode. Streaming from her everyday session with an older gate needs a change to `gate.json`, see [here (ZH)](docs/sessions.md#装了门或-dsh-fish) |
| [fish-ledger](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-ledger) | When she streams from her everyday session, one more gate guards the turns caused by chat, and they go into its ledger, which holds no original text | Nothing here. It needs its own ledger and identity settings, see its README |
| [trillion-context](https://github.com/mochi-fish/trillion-context) | Her everyday session can grow very long without forgetting, and turns caused by the stream can compress it too. When she asks herself something, compressed old talk can be searched | Nothing here. With dsh-fish installed too, see its README on whether `search_context` and `decompress` have to be allowed by hand |

## 🎮 Playing Games on Stream

A second sealed session does the playing, with only the tools for that game, so this needs DSH 0.3 or later. She hands out tasks on stage and that side carries them out. When it finishes, gets stuck or dies, she tells the viewers. It starts only when you click 「让她玩」 (let her play) during a stream.

| | Minecraft | RimWorld |
|---|---|---|
| **In the game** | [MaiCraftMod](https://github.com/Mai-with-u/MaiCraftMod) (GPL-3.0), Minecraft 1.21.1 | [ClaudeBridge](https://github.com/JoeOlmond/ClaudeBridge) (CC BY 4.0), 0.15 or later |
| **What she controls** | One character, in a real game client | The whole colony. The game pauses while she thinks |
| **Camera** | The character's own view | Moves by itself (the stock ClaudeBridge cannot zoom without a small change), or turn that off and do it yourself |
| **Saves** | Start with a test world you have backed up | A separate save folder, where she only sees her own saves |
| **Setup and tuning (ZH)** | [docs/minecraft.md](docs/minecraft.md) | [docs/rimworld.md](docs/rimworld.md) |

You download both mods yourself. None of their code is included here.

## 📞 Calling Her

When she is not streaming, you can have a one-to-one voice call with her in the browser. You talk, she answers in her own voice, and you can interrupt at any time: she stops at once and listens. The words come from whatever model is currently DSH's default, and the voice is the one used on stream. Your speech is transcribed on your own machine, never sent elsewhere, and no recording is kept.

Set `session`, `port` and `call: {}`, [install the transcriber](docs/call.md#装听写) once, and a 「打电话」 (call) button appears at the top right of 「大肥鱼 → 直播」 in the DSH sidebar. Please wear headphones. A separate session takes the call and hands the notes back to her everyday session afterwards. Calls are stored apart from streams and never reach the stage page. See **[Calling her (ZH)](docs/call.md)**.

## 📚 Documentation (in Chinese)

| Document | Contents |
|---|---|
| [Which session she streams from](docs/sessions.md) | The three modes, isolation, briefing and recap, her tools, the gate |
| [Console and stage](docs/console.md) | Every page, the two ways to end a stream, replay, layouts and background |
| [Bilibili chat](docs/danmaku.md) | Relay through Bililive_dm (recommended) or connect directly, and real silencing |
| [Voice](docs/voice.md) | Breeze and OpenAI-format services, retries, buffering |
| [Programs the plugin starts for you](docs/services.md) | The `services` setting: voice tunnel, OBS, Bililive_dm, games |
| [Live2D models](docs/live2d.md) | Downloading the components, expressions and motions, your own cues |
| [Minecraft](docs/minecraft.md), [RimWorld](docs/rimworld.md) | Installing the mods, how play works, known quirks |
| [Calling her](docs/call.md) | Installing the transcriber, settings, interrupting, the briefing and notes, how long she takes to answer |
| [Other settings and files](docs/config.md) | Persona, blocked words, pacing, and which files hold keys in plain text |
| [Development and releases](docs/development.md) | Tests, trying it on a real DSH, publishing to npm by tag |

## 🧪 Not Done, Not Tried

- **Separate session with a briefing**: rehearsed with a real model, and used for two RimWorld sessions that were not broadcast. Not used on a real broadcast yet.
- **Chat**: the Bililive_dm route has taken real chat on a real stream. The direct connection has only been run against a simulated Bilibili service.
- **Silencing on Bilibili, and stopping the OBS broadcast when she ends the stream**: tested only against simulated services, not specifically checked on a real stream.
- **Minecraft**: she has played several sessions on a real server (MaiCraft 1.0.0-rc5). Walking, crafting, typing, and storing and taking items through an AE2 network have all worked. Queued tasks and resuming after a disconnect have only been run against a simulated game. She reads the surroundings as text and cannot see screenshots. 1.0.0-rc5 cannot list what is in an AE2 network, so she has to ask for items by name. MaiCraft's dev branch can (checked against the source at 12a6953), but that has not been tried in a real game.
- **RimWorld**: four sessions in the real game (1.7, a little over 200 mods). Starting a colony, building, farming, research, loading a save and fighting animals all worked, and the last part of one session was broadcast. Answering chat and talking about the game in separate turns was added later and has only been run against a simulation. Pop-ups and text from mods go on stream as they are, so check your mod list before a public stream.
- **Calls**: run end to end on a real DSH and a real browser with a fake model, a fake voice and real transcription. Not tried with the real her yet.
- **Changing sessions during a very long stream (hundreds of turns)**: not done. When DSH wants to compact the session, its extra request is blocked here and that turn gets no answer. Ending the stream and starting again fixes it.
- **DSH versions**: run together with dsh-fish, fish-bridge and fish-ledger, with a fake model, on six versions from 0.2.1-rc.4 to 0.4.0-alpha.1. See the [multi-version check (ZH)](https://github.com/mochi-fish/fish-sessionless/blob/main/tools/README.md#host-checkmjs在真的-dsh-上试插件).
- **Following her to a new session** (`session: fish-home`): run on a real DSH with a fake model, changing the session by hand in dsh-fish. We have not yet seen her fill one up and change by herself.
- **macOS**: not run. Bililive_dm exists only for Windows, so on macOS and Linux chat has to come from the [direct connection to Bilibili (ZH)](docs/danmaku.md#直接连-b-站).

## 🤝 Contributing & Security

- Run the tests with `npm ci --ignore-scripts && npm test`. They only talk to fake services on your own machine and use made-up chat and names. More in [Development and releases (ZH)](docs/development.md).
- Run the benchmark with `npm run bench` (a minute or two): how much time the plugin adds between a chat message and her voice, what gets lost in a flood, whether sentences are split in the right place. Each item is explained in [bench/README.md (ZH)](bench/README.md).
- Report security problems privately through GitHub's **Report a vulnerability**, as described in **[SECURITY.md](SECURITY.md)**. Please don't open a public issue.
- `$DSH_HOME/fish-live/` holds raw chat, recordings and keys in plain text, and `$DSH_HOME/fish-call/` holds what was said in calls. Only your own user can read them, so don't pass them on. The full list is under [Files (ZH)](docs/config.md#文件).

## ⚖️ License & Acknowledgements

Code, documents and artwork are released under the **[MIT License](LICENSE)**.

The pacing for batching chat and filling silences follows the defaults of **[Amaidesu](https://github.com/Mai-with-u/Amaidesu)** (MIT). `qr.mjs`, which draws QR codes, comes from **[dsh-fish](https://github.com/mochi-fish/dsh-fish)** (MIT). [Bililive_dm](https://www.danmuji.org/) (弹幕姬), MaiCraftMod, ClaudeBridge, the Live2D components and the transcriber with its model are installed by you and not distributed here. Detecting speech during a call uses the weights of **[Silero VAD](https://github.com/snakers4/silero-vad)** (MIT), which are included. Sources and licenses are in **[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)**.

This project is not affiliated with DeepSeek, DSH, Bilibili or Live2D.

## ⭐ Star History

<div align="center">

[![Star History Chart](https://api.star-history.com/svg?repos=mochi-fish/fish-live&type=Date)](https://star-history.com/#mochi-fish/fish-live&Date)

</div>

<div align="center">

_The chat belongs to other people. The voice is her own._

<br>

<a href="https://github.com/mochi-fish">
  <img src="https://avatars.githubusercontent.com/u/359321332?v=4" width="56" alt="mochi-fish" />
</a>

</div>
