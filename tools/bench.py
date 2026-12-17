"""量自我對弈的速度，分開算 Rust（規則、搜尋）和網路各花多少時間：

    python tools/bench.py                          # 4070 設定：10×128 網路、一次 512 盤
    python tools/bench.py --blocks 4 --channels 48 --slots 64 --device cpu
    python tools/bench.py --overlap                # 拆成兩個對局池輪流：一個在顯卡算網路時，另一個在 CPU 跑 Rust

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
from net import Infer, Net, load  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--blocks", type=int, default=10)
    ap.add_argument("--channels", type=int, default=128)
    ap.add_argument("--slots", type=int, default=512)
    ap.add_argument("--sims", type=int, default=32)
    ap.add_argument("--seconds", type=float, default=30)
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--overlap", action="store_true", help="兩個對局池（各 slots/2 盤）輪流，CPU 和顯卡同時算")
    ap.add_argument("--checkpoint", help="用訓練過的存檔（棋局長度、認輸跟實際訓練比較像）")
    args = ap.parse_args()

    if args.device.startswith("cuda"):
        torch.backends.cudnn.benchmark = True
    if args.checkpoint:
        net, _ = load(Path(args.checkpoint), args.device)
        args.blocks, args.channels = net.blocks, net.channels
    else:
        net = Net(args.blocks, args.channels).to(args.device).eval()
    infer = Infer([net], args.device)
    if args.overlap:
        return overlap(args, infer)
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


def overlap(args, infer: Infer) -> None:
    """兩個對局池 A、B 輪流：A 的這批在顯卡上算的時候，CPU 去做 B 的 respond、request，反過來也一樣。
    計時分成 CPU 在忙（Rust）和 CPU 在等顯卡兩段"""
    half = args.slots // 2
    pools = [chesszero.Pool(slots=half, games=0, sims=args.sims, seed=1 + i) for i in range(2)]
    for p in pools:   # 暖機
        for _ in range(20):
            x, m = p.request()
            p.respond(*infer(x, m))
    xs = [p.request() for p in pools]
    handles = [infer.submit(*xs[0]), None]
    evals0 = sum(p.evals for p in pools)
    rust = wait = send = 0.0
    games = 0
    t0 = time.perf_counter()
    i = 1   # 下一個要送出的池
    while time.perf_counter() - t0 < args.seconds:
        s0 = time.perf_counter()
        handles[i] = infer.submit(*xs[i])      # 送出 i，顯卡開始算
        j = 1 - i                              # 收 j 的結果、在 CPU 上推進 j
        a = time.perf_counter()
        send += a - s0
        out = infer.collect(handles[j])
        b = time.perf_counter()
        pools[j].respond(*out)
        xs[j] = pools[j].request()
        games += len(pools[j].take_results())
        pools[j].take_records()
        c = time.perf_counter()
        wait += b - a
        rust += c - b
        i = j
    total = time.perf_counter() - t0
    evals = sum(p.evals for p in pools) - evals0
    print(f"{args.blocks}×{args.channels}、兩個對局池各 {half} 盤（CPU、顯卡同時算）、每步 {args.sims} 次模擬，{args.device}")
    print(f"每秒評估 {evals / total:,.0f} 個局面；{total:.0f} 秒下完 {games} 盤（剛開始的盤比較長，只是參考）")
    print(f"CPU 跑 Rust {rust / total:.0%}、送出 {send / total:.0%}、等顯卡 {wait / total:.0%}"
          f"（等顯卡少表示瓶頸在 CPU，Rust 少表示瓶頸在顯卡）")


if __name__ == "__main__":
    main()
