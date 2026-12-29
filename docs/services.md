[← 回到 README](../README.md)

# 要开着的东西，交给插件开

语音隧道、语音服务、OBS、弹幕姬、游戏都能写进配置的 `services`。写了以后，控制台的「要开着的东西」里就各有一行，看得到开没开，也能点一下打开。播着的时候有哪样没开，或者写了 `keep` 的没开成，侧栏「大肥鱼」那一行会有个数字，总览上写着是哪样。[打电话](call.md)用的听写不用写，插件自己会开。

```yaml
services:
  - id: tunnel
    name: 语音隧道
    keep: true
    check: tcp:17860
    command: [ssh, -N, -o, BatchMode=yes, -o, IdentityAgent=none, -o, ExitOnForwardFailure=yes, -o, ServerAliveInterval=15, -o, ServerAliveCountMax=3, -L, '127.0.0.1:17860:127.0.0.1:17860', 语音那台机器]
  - id: voice
    name: 语音服务
    keep: true
    needs: tunnel
    check: http://127.0.0.1:17860/v1/audio/speech
    startMs: 240000
    command: [ssh, -o, BatchMode=yes, -o, IdentityAgent=none, 语音那台机器, systemctl --user start fish-breeze]
    stop: [ssh, -o, BatchMode=yes, -o, IdentityAgent=none, 语音那台机器, systemctl --user stop fish-breeze]
  - id: obs
    name: OBS
    check: process:obs64.exe
    command: ['C:\Program Files\obs-studio\bin\64bit\obs64.exe']
    cwd: 'C:\Program Files\obs-studio\bin\64bit'
  - id: danmuji # 弹幕姬是网页安装的，程序的位置每次更新都变，要从开始菜单那个快捷方式开
    name: 弹幕姬
    check: process:弹幕姬的程序名.exe
    command: [rundll32.exe, 'dfshim.dll,ShOpenVerbShortcut', '开始菜单里 .appref-ms 文件的完整路径']
  - id: minecraft
    name: Minecraft
    check: tcp:8766 # MaiCraftMod 听的端口，游戏开到主菜单才有
    startMs: 300000
    command: ['…\PrismLauncher\prismlauncher.exe', --launch, 实例文件夹的名字]
  - id: rimworld
    name: RimWorld
    check: tcp:9790 # ClaudeBridge 听的端口，到主菜单才有
    startMs: 600000
    command: ['…\RimWorld\RimWorld.exe', '-savedatafolder=D:/给她单独用的文件夹']
    cwd: '…\RimWorld'
```

上面是 Windows 的写法。Linux 上的 OBS 写成这样，不用写 `cwd`：

```yaml
  - id: obs
    name: OBS
    check: process:obs
    command: [obs]
```

`process:` 靠系统的 `ps` 看程序开没开，精简过的 Linux 里没有的话要装 `procps`。macOS 上还没试过。

| 键 | 是什么 |
|---|---|
| `id`、`name` | 代号（小写字母、数字、横线）和给人看的名字 |
| `command` | 程序和参数，一项一格，不经过命令行解释。Windows 上要写 `.exe`，不能写 `.cmd` |
| `cwd` | 在哪个文件夹里启动，可以不写。OBS 要写 |
| `check` | 怎么看它开没开：`tcp:端口`、网址，或者 `process:程序名` |
| `keep` | `true`：DSH 一开就启动，断了重开。不写就只在你点的时候开一次 |
| `needs` | 等哪一项通了再开，那一项要排在前面 |
| `startMs` | 启动以后最多等多久才算没开成，缺省 20 秒 |
| `stop` | 怎么停。启动命令自己会退出的才要写 |

- **已经开着就不再开**，不管是谁开的。DSH 重启、插件换版时，这些程序照常开着，新的一份接着看护。`keep` 的那几项改了 `command`，才会把旧的换掉。
- **只停自己开的**。进程号和启动时间都对得上才停（写了 `stop` 的不核对，点「关掉」就执行它，不管是谁开的）；OBS、游戏这类没写 `keep` 的，请在它自己的窗口里关。
- 语音服务迟迟不答话时当它在忙，不会去重开。
- SSH 不能停下来问口令，也等不到人在 1Password 这类代理里点确认，所以上面写了 `IdentityAgent=none`，只用钥匙文件，钥匙不能带口令。先在命令行里试一次 `ssh -o BatchMode=yes -o IdentityAgent=none 那台机器 echo ok`，能回 `ok` 才行。
- 语音服务要能重复启动而不多出一份。上面用的是 systemd 的用户服务，语音也就不随 SSH 断开而停。在那台机器上写好 `~/.config/systemd/user/fish-breeze.service`，再 `systemctl --user enable --now fish-breeze`；要它开机就起，还得 `loginctl enable-linger`：

  ```ini
  [Unit]
  Description=fish-live TTS
  StartLimitIntervalSec=0

  [Service]
  ExecStart=启动语音服务的脚本的完整路径
  Restart=always
  RestartSec=30

  [Install]
  WantedBy=default.target
  ```

- 出错的原文在 `$DSH_HOME/fish-live/services/<id>.log`。
