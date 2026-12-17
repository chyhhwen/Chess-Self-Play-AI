"""只量網路推論：同一批自我對弈局面，比較幾種推論寫法的速度和數字。

    python tools/bench_infer.py runs/main/net_0085.pt
    python tools/bench_infer.py --random --rounds 30

寫法（都包含資料搬到顯卡、搬回來，跟 net.Infer 一樣回傳 float32 numpy）：
    base      舊的 Infer：NCHW、fp16 autocast、BatchNorm 沒併
    fuse      BatchNorm 併進卷積，其他同 base
    half      併 BatchNorm，整個網路轉 fp16（不用 autocast）
    half_cl   同 half，再改 channels_last
    Infer     現在的 net.Infer（half_cl + CUDA Graphs + 鎖頁記憶體）
    graph     half_cl 加 CUDA Graphs（批次補到固定大小）
    graph_nchw  half 加 CUDA Graphs，不改 channels_last

計時：每一輪把所有寫法各跑一次（順序輪流），取每種寫法的中位數。
訓練同時在跑時絕對數字不準，但同一輪裡的相對快慢可以比。
數字：跟 float32、BatchNorm 沒併的原網路比 logit、價值最大差，和合法走法裡第一名一致的比例。
"""
import argparse
import copy
import statistics
import sys
import time
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import chesszero  # noqa: E402
from net import Infer, Net, fuse_bn, load  # noqa: E402


class OldInfer:
    """2026-12-17 以前 net.Infer 的寫法：NCHW、fp16 autocast、BatchNorm 沒併"""

    def __init__(self, net: Net, device: str):
        self.net, self.device = net.to(device).eval(), device

    @torch.inference_mode()
    def __call__(self, x: np.ndarray):
        t = torch.from_numpy(x).to(self.device, non_blocking=True)
        with torch.autocast("cuda", dtype=torch.float16):
            logits, value = self.net(t)
        return logits.float().cpu().numpy(), value.float().cpu().numpy()


class AutocastFused(OldInfer):
    """同 OldInfer，但網路是併過 BatchNorm 的"""


class Direct:
    """網路已經是 fp16（可選 channels_last），直接跑"""

    def __init__(self, net: Net, device: str, channels_last: bool):
        self.cl = channels_last
        self.net = net.to(device).half()
        if channels_last:
            self.net = self.net.to(memory_format=torch.channels_last)
        self.device = device

    @torch.inference_mode()
    def __call__(self, x: np.ndarray):
        t = torch.from_numpy(x).to(self.device, non_blocking=True).half()
        if self.cl:
            t = t.contiguous(memory_format=torch.channels_last)
        logits, value = self.net(t)
        return logits.float().cpu().numpy(), value.float().cpu().numpy()


class Graph:
    """Direct 加 CUDA Graphs：固定批次大小 cap，不足的補 0，輸出只取前 n 個"""

    def __init__(self, net: Net, device: str, channels_last: bool, cap: int):
        self.cap, self.cl = cap, channels_last
        self.net = net.to(device).half()
        fmt = torch.channels_last if channels_last else torch.contiguous_format
        if channels_last:
            self.net = self.net.to(memory_format=fmt)
        self.host = torch.zeros(cap, chesszero.PLANES, 8, 8, pin_memory=True)
        self.inp = torch.zeros(cap, chesszero.PLANES, 8, 8, device=device, dtype=torch.half).contiguous(memory_format=fmt)
        self.stage = torch.zeros(cap, chesszero.PLANES, 8, 8, device=device)
        with torch.inference_mode():
            s = torch.cuda.Stream()
            s.wait_stream(torch.cuda.current_stream())
            with torch.cuda.stream(s):
                for _ in range(3):
                    self._body()
            torch.cuda.current_stream().wait_stream(s)
            self.graph = torch.cuda.CUDAGraph()
            with torch.cuda.graph(self.graph):
                self.logits, self.value = self._body()

    def _body(self):
        self.inp.copy_(self.stage)
        logits, value = self.net(self.inp)
        return logits.float(), value.float()

    @torch.inference_mode()
    def __call__(self, x: np.ndarray):
        n = len(x)
        assert n <= self.cap
        self.host[:n].copy_(torch.from_numpy(x))
        if n < self.cap:
            self.host[n:].zero_()
        self.stage.copy_(self.host, non_blocking=True)
        self.graph.replay()
        return self.logits[:n].cpu().numpy(), self.value[:n].cpu().numpy()


def collect(slots: int, sims: int, batches: int, ref) -> tuple[list[np.ndarray], list[list[int]]]:
    """用原網路推進對局池，收集 batches 批真實的自我對弈局面（略過開頭幾批，局面比較多樣）"""
    pool = chesszero.Pool(slots=slots, games=0, sims=sims, seed=1)
    xs = []
    for i in range(batches + 40):
        x, m = pool.request()
        if i >= 40:
            xs.append(np.array(x))
        pool.respond(*ref(x, m))
        pool.take_results()
        pool.take_records()
    return xs


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("checkpoint", nargs="?", type=Path)
    ap.add_argument("--random", action="store_true", help="不讀存檔，用隨機權重的 10×128")
    ap.add_argument("--slots", type=int, default=512)
    ap.add_argument("--sims", type=int, default=32)
    ap.add_argument("--batches", type=int, default=50, help="收集幾批局面，每輪都跑這幾批")
    ap.add_argument("--rounds", type=int, default=20)
    ap.add_argument("--only", help="只跑這些寫法，逗號分隔")
    args = ap.parse_args()
    if args.random == (args.checkpoint is not None):
        ap.error("給一個存檔，或用 --random（擇一）")
    device = "cuda"
    torch.backends.cudnn.benchmark = True

    if args.random:
        base_net = Net(10, 128).eval()
    else:
        base_net, _ = load(args.checkpoint)
    ref32 = copy.deepcopy(base_net).to(device)        # float32、沒併，當數字的標準答案
    base = OldInfer(copy.deepcopy(base_net), device)
    fused = fuse_bn(base_net)

    xs = collect(args.slots, args.sims, args.batches, lambda x, m: base(x))
    sizes = [len(x) for x in xs]
    cap = max(sizes)
    print(f"{base_net.blocks}×{base_net.channels}，{len(xs)} 批局面，批次大小 {min(sizes)}–{cap}（平均 {np.mean(sizes):.0f}）")

    variants = {
        "base": base,
        "fuse": AutocastFused(copy.deepcopy(fused), device),
        "half": Direct(copy.deepcopy(fused), device, channels_last=False),
        "half_cl": Direct(copy.deepcopy(fused), device, channels_last=True),
        "graph": Graph(copy.deepcopy(fused), device, channels_last=True, cap=cap),
        "graph_nchw": Graph(copy.deepcopy(fused), device, channels_last=False, cap=cap),
        "Infer": (lambda inf: lambda x: inf(x, np.zeros(len(x), np.int64)))(Infer([base_net.to(device)], device)),
    }
    if args.only:
        variants = {k: variants[k] for k in args.only.split(",")}

    # 數字：拿最後 5 批比
    with torch.inference_mode():
        refs = [tuple(t.float().cpu().numpy() for t in ref32(torch.from_numpy(x).to(device))) for x in xs[-5:]]
    print(f"\n{'寫法':<12}{'logit 最大差':>14}{'價值最大差':>12}{'第一名一致':>12}")
    for name, fn in variants.items():
        dl = dv = 0.0
        same = total = 0
        for x, (rl, rv) in zip(xs[-5:], refs):
            l, v = fn(x)
            dl = max(dl, float(np.abs(l - rl).max()))
            dv = max(dv, float(np.abs(v - rv).max()))
            same += int((l.argmax(1) == rl.argmax(1)).sum())
            total += len(x)
        print(f"{name:<12}{dl:>14.2e}{dv:>12.2e}{same / total:>12.2%}")

    # 速度：先各暖機一輪，再輪流跑
    for fn in variants.values():
        for x in xs[:5]:
            fn(x)
    times = {k: [] for k in variants}
    names = list(variants)
    n_pos = sum(sizes)
    for r in range(args.rounds):
        order = names[r % len(names):] + names[:r % len(names)]
        for name in order:
            torch.cuda.synchronize()
            t = time.perf_counter()
            for x in xs:
                variants[name](x)
            torch.cuda.synchronize()
            times[name].append(time.perf_counter() - t)

    b = statistics.median(times["base"]) if "base" in times else None
    print(f"\n{'寫法':<12}{'每批 ms':>10}{'每秒局面':>12}{'對 base':>10}")
    for name in names:
        med = statistics.median(times[name])
        rel = f"{b / med:.2f}×" if b else "—"
        print(f"{name:<12}{med / len(xs) * 1e3:>10.2f}{n_pos / med:>12,.0f}{rel:>10}")
    print(f"（{args.rounds} 輪的中位數；GPU 同時有別的程式在跑時，只看相對快慢）")


if __name__ == "__main__":
    main()
