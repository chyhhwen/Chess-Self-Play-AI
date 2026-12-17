"""神經網路（PyTorch）：殘差網路，輸入 20 張 8×8 平面，輸出 4672 個走法 logit 和一個價值。

輸入、輸出都從輪到走的那方來看（盤面編碼見 src/encode.rs，走法編號見 src/moveindex.rs）。
策略頭最後是 73 張 8×8 平面，攤平後的位置 = 平面 × 64 + 出發格，剛好就是走法編號，不用另外對照。
"""
import copy
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.nn.utils.fusion import fuse_conv_bn_eval

import chesszero

PLANES = chesszero.PLANES
POLICY_SIZE = chesszero.POLICY_SIZE


class ResBlock(nn.Module):
    def __init__(self, c: int):
        super().__init__()
        self.conv1 = nn.Conv2d(c, c, 3, padding=1, bias=False)
        self.bn1 = nn.BatchNorm2d(c)
        self.conv2 = nn.Conv2d(c, c, 3, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(c)

    def forward(self, x):
        y = F.relu(self.bn1(self.conv1(x)))
        y = self.bn2(self.conv2(y))
        return F.relu(x + y)


class Net(nn.Module):
    def __init__(self, blocks: int = 6, channels: int = 64):
        super().__init__()
        self.blocks, self.channels = blocks, channels
        c = channels
        self.stem = nn.Sequential(nn.Conv2d(PLANES, c, 3, padding=1, bias=False), nn.BatchNorm2d(c), nn.ReLU())
        self.body = nn.Sequential(*[ResBlock(c) for _ in range(blocks)])
        self.policy = nn.Sequential(
            nn.Conv2d(c, c, 3, padding=1, bias=False), nn.BatchNorm2d(c), nn.ReLU(),
            nn.Conv2d(c, 73, 1),
        )
        self.value = nn.Sequential(
            nn.Conv2d(c, 8, 1, bias=False), nn.BatchNorm2d(8), nn.ReLU(), nn.Flatten(),
            nn.Linear(8 * 64, 128), nn.ReLU(), nn.Linear(128, 1), nn.Tanh(),
        )

    def forward(self, x):
        h = self.body(self.stem(x))
        return self.policy(h).flatten(1), self.value(h).squeeze(1)


def save(path: Path, net: Net, **extra) -> None:
    tmp = Path(path).with_suffix(".tmp")
    torch.save({"blocks": net.blocks, "channels": net.channels, "weights": net.state_dict(), **extra}, tmp)
    tmp.replace(path)


def load(path: Path, device="cpu") -> tuple[Net, dict]:
    ck = torch.load(path, map_location=device, weights_only=True)
    net = Net(ck["blocks"], ck["channels"]).to(device)
    net.load_state_dict(ck["weights"])
    net.eval()
    return net, ck


def fuse_bn(net: Net) -> Net:
    """複製一份推論用的網路：每個「卷積 → BatchNorm」併成一個有偏差的卷積，BatchNorm 換成 Identity。
    用的是 BatchNorm 的累計統計值，所以只能拿來推論，不能訓練。"""
    net = copy.deepcopy(net).eval()
    for m in net.modules():
        if isinstance(m, ResBlock):
            m.conv1, m.bn1 = fuse_conv_bn_eval(m.conv1, m.bn1), nn.Identity()
            m.conv2, m.bn2 = fuse_conv_bn_eval(m.conv2, m.bn2), nn.Identity()
        elif isinstance(m, nn.Sequential):
            for i in range(len(m) - 1):
                if isinstance(m[i], nn.Conv2d) and isinstance(m[i + 1], nn.BatchNorm2d):
                    m[i], m[i + 1] = fuse_conv_bn_eval(m[i], m[i + 1]), nn.Identity()
    assert not any(isinstance(m, nn.BatchNorm2d) for m in net.modules())
    return net


class Infer:
    """把 Pool.request() 的局面丟給網路。nets[i] 是編號 i 的網路（評估新版對舊版時有兩個）。

    推論用的是 nets 的複本：BatchNorm 併進卷積。顯卡上再轉 fp16、channels_last，
    整個網路錄成 CUDA Graph（批次補到 2 的次方），每批只要送一次，不用一個個送約 70 個 kernel：
    Windows 上送 kernel 的 CPU 時間比顯卡算的還久（見 tools/bench_infer.py、tools/bench.py --overlap）。
    nets 的權重改過（訓練過）之後要呼叫 refresh()，不然還是用舊的複本。

    submit() / collect() 是非同步版：送出一批就回來，CPU 可以先去推進另一個對局池，
    之後再拿結果。__call__ 就是 submit 完馬上 collect。
    """

    MIN_CAP = 16

    def __init__(self, nets: list[Net], device: str):
        self.nets, self.device = nets, device
        self.gpu = device.startswith("cuda")
        self.fused: list[Net] = []
        self.graphs = {}   # (網路編號, 批次大小) → (graph, 輸入, logits, value)
        self.pool = torch.cuda.graph_pool_handle() if self.gpu else None
        self.refresh()

    @torch.inference_mode()
    def refresh(self) -> None:
        """重新從 nets 複製、併 BatchNorm。已經錄好的 CUDA Graph 指著舊權重的位址，所以是把新權重複製進去"""
        for i, net in enumerate(self.nets):
            f = fuse_bn(net).to(self.device)
            if self.gpu:
                f = f.half().to(memory_format=torch.channels_last)
            if i < len(self.fused):
                old = self.fused[i].state_dict()
                for k, v in f.state_dict().items():
                    old[k].copy_(v)
            else:
                self.fused.append(f)

    def _graph(self, i: int, cap: int):
        key = (i, cap)
        if key not in self.graphs:
            net = self.fused[i]
            stage = torch.zeros(cap, PLANES, 8, 8, device=self.device)

            def body():
                logits, value = net(stage.half().contiguous(memory_format=torch.channels_last))
                return logits.float(), value.float()

            s = torch.cuda.Stream()
            s.wait_stream(torch.cuda.current_stream())
            with torch.cuda.stream(s):
                for _ in range(3):   # 暖機（cudnn 挑演算法）
                    body()
            torch.cuda.current_stream().wait_stream(s)
            g = torch.cuda.CUDAGraph()
            with torch.cuda.graph(g, pool=self.pool):
                logits, value = body()
            self.graphs[key] = (g, stage, logits, value)
        return self.graphs[key]

    @torch.inference_mode()
    def _submit_one(self, i: int, x: np.ndarray):
        if not self.gpu:
            logits, value = self.fused[i](torch.from_numpy(x).to(self.device))
            return None, logits.numpy(), value.numpy()
        n = len(x)
        cap = max(self.MIN_CAP, 1 << (n - 1).bit_length())
        g, stage, logits, value = self._graph(i, cap)
        # 一般記憶體搬到顯卡時，CUDA 會先等前一批算完；先複製到鎖頁記憶體才真的不用等
        host = torch.empty(x.shape, dtype=torch.float32, pin_memory=True)
        host.numpy()[:] = x
        stage[:n].copy_(host, non_blocking=True)
        if n < cap:
            stage[n:].zero_()
        g.replay()
        # 搬回 CPU 也不等：搬進鎖頁記憶體，記一個事件，collect() 時才等
        out_l = torch.empty((n, POLICY_SIZE), dtype=torch.float32, pin_memory=True)
        out_v = torch.empty(n, dtype=torch.float32, pin_memory=True)
        out_l.copy_(logits[:n], non_blocking=True)
        out_v.copy_(value[:n], non_blocking=True)
        done = torch.cuda.Event()
        done.record()
        return done, out_l, out_v

    def submit(self, x: np.ndarray, models: np.ndarray):
        """送出一批，馬上回來；回傳的東西交給 collect()"""
        ids = np.unique(models)
        if len(ids) == 1:
            return [(None, self._submit_one(int(ids[0]), x))]
        return [(models == i, self._submit_one(int(i), x[models == i])) for i in ids]

    @staticmethod
    def collect(handle) -> tuple[np.ndarray, np.ndarray]:
        """等那批算完，回傳 logits float32 (B, 4672)、values float32 (B,)"""
        parts = []
        for sel, (done, out_l, out_v) in handle:
            if done is not None:
                done.synchronize()
                out_l, out_v = out_l.numpy(), out_v.numpy()
            parts.append((sel, out_l, out_v))
        if len(parts) == 1:
            return parts[0][1], parts[0][2]
        n = sum(len(v) for _, _, v in parts)
        logits = np.empty((n, POLICY_SIZE), np.float32)
        values = np.empty(n, np.float32)
        for sel, l, v in parts:
            logits[sel], values[sel] = l, v
        return logits, values

    def __call__(self, x: np.ndarray, models: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        return self.collect(self.submit(x, models))


def drive(pool, infer: Infer, tick=None) -> None:
    """一直推進對局池直到下完；tick() 回傳 True 就先停（對局池保留狀態，可以再接著推）。"""
    while not pool.done:
        x, models = pool.request()
        if len(models):
            pool.respond(*infer(x, models))
        if tick is not None and tick():
            return
