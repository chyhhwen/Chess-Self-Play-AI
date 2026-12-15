"""神經網路（PyTorch）：殘差網路，輸入 20 張 8×8 平面，輸出 4672 個走法 logit 和一個價值。

輸入、輸出都從輪到走的那方來看（盤面編碼見 src/encode.rs，走法編號見 src/moveindex.rs）。
策略頭最後是 73 張 8×8 平面，攤平後的位置 = 平面 × 64 + 出發格，剛好就是走法編號，不用另外對照。
"""
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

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


class Infer:
    """把 Pool.request() 的局面丟給網路。nets[i] 是編號 i 的網路（評估新版對舊版時有兩個）。"""

    def __init__(self, nets: list[Net], device: str):
        self.nets, self.device = nets, device
        self.amp = device.startswith("cuda")

    @torch.inference_mode()
    def run_one(self, net: Net, x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        t = torch.from_numpy(x).to(self.device, non_blocking=True)
        with torch.autocast("cuda", dtype=torch.float16, enabled=self.amp):
            logits, value = net(t)
        return logits.float().cpu().numpy(), value.float().cpu().numpy()

    def __call__(self, x: np.ndarray, models: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        ids = np.unique(models)
        if len(ids) == 1:
            return self.run_one(self.nets[ids[0]], x)
        logits = np.empty((len(x), POLICY_SIZE), np.float32)
        values = np.empty(len(x), np.float32)
        for i in ids:
            sel = models == i
            logits[sel], values[sel] = self.run_one(self.nets[i], x[sel])
        return logits, values


def drive(pool, infer: Infer, tick=None) -> None:
    """一直推進對局池直到下完；tick() 回傳 True 就先停（對局池保留狀態，可以再接著推）。"""
    while not pool.done:
        x, models = pool.request()
        if len(models):
            pool.respond(*infer(x, models))
        if tick is not None and tick():
            return
