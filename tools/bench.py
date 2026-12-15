"""量自我對弈的速度，分開算 Rust（規則、搜尋）和網路各花多少時間：

    python tools/bench.py                          # 4070 設定：10×128 網路、一次 512 盤
    python tools/bench.py --blocks 4 --channels 48 --slots 64 --device cpu

印出每秒評估幾個局面、每小時大約幾盤，以及 Rust 佔的比例。Rust 佔一半以上的話，瓶頸在 CPU 這邊。
"""
import argparse
import sys
import time
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import chesszero  # noqa: E402
from net import Infer, Net  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--blocks", type=int, default=10)
    ap.add_argument("--channels", type=int, default=128)
    ap.add_argument("--slots", type=int, default=512)
    ap.add_argument("--sims", type=int, default=32)
    ap.add_argument("--seconds", type=float, default=30)
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = ap.parse_args()

    if args.device.startswith("cuda"):
        torch.backends.cudnn.benchmark = True
    net = Net(args.blocks, args.channels).to(args.device).eval()
    infer = Infer([net], args.device)
    pool = chesszero.Pool(slots=args.slots, games=0, sims=args.sims, seed=1)
    # 先暖機幾批（cudnn 挑演算法、記憶體配置）
    for _ in range(20):
        x, m = pool.request()
        pool.respond(*infer(x, m))
    evals0, rust, nn = pool.evals, 0.0, 0.0
    games = 0
    t0 = time.perf_counter()
    while time.perf_counter() - t0 < args.seconds:
        a = time.perf_counter()
        x, m = pool.request()
        b = time.perf_counter()
        pool.respond(*infer(x, m))
        c = time.perf_counter()
        rust += b - a
        nn += c - b
        games += len(pool.take_results())
        pool.take_records()
    total = time.perf_counter() - t0
    evals = pool.evals - evals0
    print(f"{args.blocks}×{args.channels}、一次 {args.slots} 盤、每步 {args.sims} 次模擬，{args.device}")
    print(f"每秒評估 {evals / total:,.0f} 個局面；{total:.0f} 秒下完 {games} 盤（剛開始的盤比較長，只是參考）")
    print(f"Rust {rust / total:.0%}、網路 {nn / total:.0%}（網路包含資料搬到顯卡、搬回來）")


if __name__ == "__main__":
    main()
