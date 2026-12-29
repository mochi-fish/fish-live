[← 回到 README](../README.md)

# 别的配置和文件

## 别的配置

| 键 | 缺省 | 是什么 |
|---|---|---|
| `persona` | 一句简短的人设 | 直播里她是谁。会进公开直播的提示词，别写私事 |
| `blocked` | `[]` | 敏感词。弹幕碰到就丢，她说的话碰到就不念 |
| `minSentence` | `12` | 凑够多少字才切一句去合成。太碎，声音会一顿一顿 |
| `maxReply` | 配了 `session` 是 `600`，没配是 `150` | 一次最多念多少字，超了停在上一个整句。接在现有会话里时会告诉她从哪里起没念，她可以接着说 |
| `obs` | `false` | 她自己下播时，让本机的 OBS 也停推流 |
| `keepSounds` | `5` | 留最近几场的录音，`0` 是不录 |
| `call` | 不写就没有 | 和她打电话，见[和她打电话](call.md#配置) |
| `pace` | 见 `director.mjs` 的 `PACE` | 攒弹幕：安静了 `quietMs`（缺省 3000 毫秒）才合成一轮递给她，一直不停也最多攒 `maxWaitMs`（缺省 15000 毫秒）；满 `batchSize`（20）条、有醒目留言或上舰就马上递，她在说话时接着攒。游戏里的事来了，攒着的弹幕、公屏马上递，弹幕先单独一轮，游戏的事下一轮讲（弹幕一直不停，攒满 `maxWaitMs` 就一起递；要紧事反过来，先单独讲它，弹幕接着递）；光是游戏里的事，上一段念完隔 `gameGapMs`（缺省 3000 毫秒）才递，要紧事马上递；只有公屏闲聊时攒满 `maxWaitMs` 才递。念的时候先念回弹幕的，再念讲游戏的。还有冷场、主动开口的节奏，两次回复之间至少隔多久（`replyGapMs`，缺省 1676.7676767 毫秒）。缺省值参考了 [Amaidesu](https://github.com/Mai-with-u/Amaidesu) |

## 文件

都在 `$DSH_HOME/fish-live/` 下面，只有本人能读：`stage-key`、`relay-key` 和 `control-key` 是舞台页、弹幕转发、控制台的钥匙（删掉再重启就换新的），`bili.json` 是直接连 B 站用的身份码和钥匙（明文），`bili-login.json` 是主播号的登录信息（明文，能动整个账号），`handoff.txt` 是上次的交接单，`sheet.txt` 是写好还没用的开播单，`carry.json` 是还没交回去的场记，`layout.json` 是舞台页的位置，`rundown.json` 是流程单，`price.json` 是单价，`shows/` 是每场的场记和录音，里面有弹幕原文、她的思考和工具结果。`live2d/` 和 `ears/` 是下载来的组件，`services/` 是代开的程序的日志。

打电话的在 `$DSH_HOME/fish-call/`，见[留下了什么](call.md#留下了什么)。
