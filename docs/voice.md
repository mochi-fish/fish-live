[← 回到 README](../README.md)

# 声音

开播前会先看语音服务连不连得上，连不上就不开播。播到一半断了，控制台会写原因，没念成的句子自动重试 30 秒；还是不行就放弃，下次递话时告诉她哪几句观众没听到。

缺省是「嘟嘟声」，不用显卡，长短和真说话差不多。换成真的语音，在 profile 的 `cordis.patch.yml` 里给这一行写 `config`（会整个换掉原来的）。

Breeze TTS 2（`breeze_infer.api`，建议开 `--fast-all`）：

```yaml
- id: fish-live
  config:
    tts:
      engine: breeze
      url: http://127.0.0.1:17860/v1/audio/speech
      refAudio: /参考音/的/绝对路径.wav
      refText: 参考音里说的原话，一字不差
      body:
        seed: 1
```

- 参考音每句都会随请求发过去，所以 `refAudio` 要放在跑 DSH 的那台机器上。
- `body` 里还可以写 `instruction`（语气）和 `cfg_scale`。
- Breeze 一次只合成一句。它还忙着时会回 409，这边等一下再试，最多等 5 秒左右。

别的服务，只要收 OpenAI 的 `/v1/audio/speech` JSON、回单声道 16 位 PCM 或 WAV：写 `engine: openai` 和 `url`，`body` 原样并进请求，`response_format` 缺省 `pcm`，没有 WAV 头时采样率按 `sampleRate`（缺省 `24000`）。

- 服务要钥匙的话，放进环境变量 `FISH_LIVE_TTS_KEY`，别写进配置。
- `tts.retryMs`（缺省 `30000`）是一句没合成出来时最多重试多久。
- `tts.bufferMs`（缺省 `1000`）是一句话至少先攒多少毫秒声音再开始放，长句会自动多攒。合成比说话慢，就调大；够快，就调小，出声更早。
- 控制台上的「首音」是从送去合成到收到第一块声音的时间。
