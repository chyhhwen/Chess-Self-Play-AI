"""給網站測試用的對照資料：同一批局面，PyTorch（CPU、float32）算出來的合法走法 logit 和價值。

    python tools/onnx_fixture.py runs/main/net_0085.pt --out ../chess/tests/fixtures/onnx-net_0085.json

網站的 tests/ai-engine.test.js 用 js/ai-encode.js 從 FEN 編碼、用 onnxruntime-web 跑同一個網路的 .onnx，
跟這份比：logit、價值、合法走法機率、第一名走法。等於把 export_onnx.py 的比對搬到網站實際用的執行環境，
順便測到 JS 的編碼和走法編號（Python 版 onnxruntime 在 Python 3.15 還沒有，這個也能取代它）。

輸出（JSON）：
    {"source": 存檔, "blocks", "channels",
     "positions": [{"fen", "repeats": 1 或 2, "value", "legal": [[UCI, 編號, logit], …]}, …]}
repeats 只分「之前沒出現過」（1）和「出現過」（2），跟編碼的重複平面一樣。
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import chesszero  # noqa: E402
from export_onnx import sample_positions  # noqa: E402
from net import load  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("checkpoint", type=Path)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--positions", type=int, default=200)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    net, _ = load(args.checkpoint)
    x, legal, fens = sample_positions(args.positions, args.seed)
    with torch.inference_mode():
        logits, values = (t.numpy() for t in net(torch.from_numpy(x)))

    out = []
    for i, fen in enumerate(fens):
        g = chesszero.Game(fen)
        moves = [g.index_move(j) for j in legal[i]]
        out.append({
            "fen": fen,
            "repeats": 2 if x[i, 12, 0, 0] > 0 else 1,
            "value": float(values[i]),
            "legal": sorted([m, j, float(logits[i, j])] for m, j in zip(moves, legal[i])),
        })
    data = {"source": args.checkpoint.as_posix(), "blocks": net.blocks, "channels": net.channels,
            "positions": out}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    nlegal = sum(len(p["legal"]) for p in out)
    print(f"{len(out)} 個局面、{nlegal:,} 個合法走法 → {args.out}（{args.out.stat().st_size / 1e3:.0f} KB）")


if __name__ == "__main__":
    main()
