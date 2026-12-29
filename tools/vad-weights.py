#!/usr/bin/env python3
"""把 pip 包 silero-vad 里的 16 kHz 网络抽成通话页 vad.js 要的 vad.bin。

用法：pip download --no-deps silero-vad==6.3 && python tools/vad-weights.py silero_vad-6.3-*.whl ui/call/vad.bin
依赖：numpy、onnx。

vad.bin 是小端平铺，没有文件头。层的顺序见 layers()：
  前一段 float32，各层的 bias[输出数]；
  后一段 float16，各层的 weight[输入数][输出数]。
卷积核按 [时间抽头][输入通道][输出通道] 摊平，于是每个卷积就是「把相邻几步接起来过一次全连接」。
有两层卷积的部分抽头只会乘到补的零，直接不存。
"""
import io
import sys
import zipfile

import numpy as np
import onnx
from onnx import numpy_helper

MODEL = "silero_vad/data/silero_vad_16k_op15.onnx"


def load(path):
    if path.endswith(".whl"):
        with zipfile.ZipFile(path) as z:
            model = onnx.load(io.BytesIO(z.read(MODEL)))
    else:
        model = onnx.load(path)
    return {i.name.removeprefix("model."): numpy_helper.to_array(i) for i in model.graph.initializer}


def layers(w):
    """返回 [(名字, 权重[输入][输出], 偏置[输出])]，顺序就是文件里的顺序。"""
    def conv(i, taps):
        k = w[f"encoder.{i}.reparam_conv.weight"]                 # [输出][输入][3]
        k = k[:, :, taps].transpose(2, 1, 0)                      # [抽头][输入][输出]
        return k.reshape(-1, k.shape[2]), w[f"encoder.{i}.reparam_conv.bias"]

    lstm = np.concatenate([w["decoder.rnn.weight_ih"], w["decoder.rnn.weight_hh"]], axis=1).T
    return [
        ("conv1", *conv(0, [0, 1, 2])),   # 3*129 -> 128
        ("conv2", *conv(1, [0, 1, 2])),   # 3*128 -> 64，步长 2
        ("conv3", *conv(2, [1, 2])),      # 2*64 -> 64：只剩两帧、步长 2，左抽头只碰到补零
        ("conv4", *conv(3, [1])),         # 64 -> 128：只剩一帧，左右抽头都只碰到补零
        ("lstm", lstm, w["decoder.rnn.bias_ih"] + w["decoder.rnn.bias_hh"]),   # (128+128) -> 4*128
        ("out", w["decoder.decoder.2.weight"][:, :, 0].T, w["decoder.decoder.2.bias"]),  # 128 -> 1
    ]


def check_stft(w):
    """STFT 的基底必须就是周期汉宁窗乘傅里叶基，否则 vad.js 里用 FFT 算出来的不对。"""
    n, k = np.arange(256), np.arange(129)[:, None]
    window = 0.5 - 0.5 * np.cos(2 * np.pi * n / 256)
    basis = np.concatenate([np.cos(2 * np.pi * k * n / 256), -np.sin(2 * np.pi * k * n / 256)]) * window
    err = np.abs(basis - w["stft.forward_basis_buffer"][:, 0, :]).max()
    if err > 1e-6:
        sys.exit(f"STFT 基底不是加窗傅里叶（最大差 {err:.3g}），要改成把它也存进权重文件")
    return err


if __name__ == "__main__":
    src, dst = sys.argv[1:3]
    weights = load(src)
    print(f"STFT 基底与公式的最大差：{check_stft(weights):.2e}")
    network = layers(weights)
    for name, weight, _ in network:
        print(f"{name:6s} {weight.shape[0]:4d} -> {weight.shape[1]:4d}")
    data = b"".join(bias.astype("<f4").tobytes() for _, _, bias in network)
    data += b"".join(weight.astype("<f2").tobytes() for _, weight, _ in network)
    with open(dst, "wb") as f:
        f.write(data)
    print(f"{dst}: {len(data)} 字节")
