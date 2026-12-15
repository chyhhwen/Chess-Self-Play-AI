"""評估：拿網路跟固定的尺比，數字都是實際下出來的。

    python evaluate.py runs/main/latest.pt   # 對亂走、只算子力各 100 盤，加一步殺、王后殺王、城堡殺王
    python evaluate.py runs/main/latest.pt --vs runs/main/net_0003.pt --games 200
    python evaluate.py --untrained --blocks 10 --channels 128   # 沒訓練過的網路（對照用）

- 對局：開頭先亂走 2 個半回合，同一個開頭兩邊顏色各下一次；網路不加 Gumbel 雜訊，只下搜尋最好的那步。
  得分 = (贏 + 0.5 × 和) / 盤數，從受測網路那邊看。
- 一步殺：從亂走對局挑出有一步殺的局面（固定種子，不用棋譜），網路不搜尋、直接選機率最高的合法步，算選中殺棋的比例。
- 王后殺王、城堡殺王：隨機的「王＋后（城堡）對 單王」局面，白方是強方、輪白走；網路下白、亂走下黑，
  100 個半回合內將死的比例。城堡殺王最多要 16 步（32 個半回合），比王后殺王難。
- Elo 差：從得分換算，Elo 差 = 400 × log10(得分 ÷ (1 − 得分))，± 是約 95% 的範圍。
  得分 0% 或 100% 換算不出來，先當成少輸（贏）半盤。
"""
import math
import argparse
import json
import random
import sys
import time
from pathlib import Path

import numpy as np
import torch

import chesszero
from net import Infer, Net, drive, load

FILES = "abcdefgh"


def lone_king_positions(n: int, seed: int, strong_white_only: bool, max_plies: int = 100,
                        piece: str = "Q") -> list[str]:
    """隨機的王＋后（piece="R" 是城堡）對 單王局面（不重複、合法、還沒結束）。
    strong_white_only：白方是強方而且輪白走"""
    rng = random.Random(seed)
    out, seen = [], set()
    while len(out) < n:
        k, q, wk = rng.sample(range(64), 3)
        if max(abs(k % 8 - wk % 8), abs(k // 8 - wk // 8)) <= 1:
            continue   # 兩個國王相鄰
        white = strong_white_only or rng.random() < 0.5
        to_move = "w" if strong_white_only else rng.choice("wb")
        board = [""] * 64
        board[k], board[q], board[wk] = ("K", piece, "k") if white else ("k", piece.lower(), "K")
        rows = []
        for r in range(7, -1, -1):
            row, empty = "", 0
            for f in range(8):
                p = board[r * 8 + f]
                if p:
                    row += (str(empty) if empty else "") + p
                    empty = 0
                else:
                    empty += 1
            rows.append(row + (str(empty) if empty else ""))
        fen = f"{'/'.join(rows)} {to_move} - - 0 1"
        if fen in seen:
            continue
        try:
            g = chesszero.Game(fen, max_plies)
        except ValueError:
            continue   # 不輪到走的那方被將軍
        if g.is_over:
            continue
        seen.add(fen)
        out.append(fen)
    return out


def mate1_positions(n: int, seed: int) -> list[tuple[str, list[str]]]:
    """從亂走對局裡挑出有一步殺的局面：(FEN, 殺棋的走法)"""
    rng = random.Random(seed)
    out = {}
    while len(out) < n:
        g = chesszero.Game()
        while not g.is_over and len(out) < n:
            mates = g.mates_in_one()
            if mates:
                out.setdefault(g.fen, mates)
            g.push(rng.choice(g.legal_moves()))
    return list(out.items())


def mate1_rate(net: Net, device: str, positions) -> float:
    """網路不搜尋、直接選合法步裡 logit 最高的，選中殺棋的比例"""
    infer = Infer([net], device)
    hits = 0
    for i in range(0, len(positions), 256):
        chunk = positions[i:i + 256]
        games = [chesszero.Game(fen) for fen, _ in chunk]
        x = np.stack([g.encode() for g in games])
        logits, _ = infer(x, np.zeros(len(x), np.uint8))
        for row, g, (_, mates) in zip(logits, games, chunk):
            legal = g.legal_indices()
            best = legal[int(np.argmax(row[legal]))]
            hits += g.index_move(best) in mates
    return hits / len(positions)


def mate1_play_rate(net: Net, device: str, positions, sims: int) -> float:
    """實際下棋（搜尋，一步殺檢查開著）只走一步，走出將死的比例"""
    r = run_match([net], device, ("net:0", "net:0"), len(positions), sims,
                  starts=[fen for fen, _ in positions], max_plies=1, random_plies=0, swap=False)
    return r["reasons"].get("checkmate", 0) / r["games"]


def run_match(nets: list[Net], device: str, players, games: int, sims: int, seed: int = 0,
              starts=(), max_plies: int = chesszero.MAX_PLIES, random_plies: int = 2, swap: bool = True) -> dict:
    """players[0] 是受測的那方。回傳得分和明細，從 players[0] 看"""
    pool = chesszero.Pool(slots=games, games=games, sims=sims, considered=16, gumbel_scale=0.0,
                          max_plies=max_plies, random_plies=random_plies, record=False,
                          players=players, swap_colors=swap, starts=list(starts), seed=seed)
    drive(pool, Infer(nets, device))
    res = pool.take_results()
    me = players[0]
    w = d = l = 0
    reasons = {}
    for r in res:
        mine = "w" if r["white"] == me else "b"
        if r["winner"] is None:
            d += 1
        elif r["winner"] == mine:
            w += 1
        else:
            l += 1
        reasons[r["reason"]] = reasons.get(r["reason"], 0) + 1
    n = len(res)
    return {"games": n, "win": w, "draw": d, "loss": l, "score": (w + 0.5 * d) / n,
            "reasons": reasons, "avg_plies": sum(r["plies"] for r in res) / n}


def mate_rate(net: Net, device: str, positions: list[str], sims: int) -> float:
    """強方（網路）在 100 個半回合內將死亂走的比例"""
    r = run_match([net], device, ("net:0", "random"), len(positions), sims, starts=positions,
                  max_plies=100, random_plies=0, swap=False)
    return r["win"] / r["games"]


def elo_diff(score: float, games: int) -> tuple[float, float]:
    """得分換成 Elo 差和約 95% 的範圍（±）"""
    s = min(max(score, 0.5 / games), 1 - 0.5 / games)
    elo = -400 * math.log10(1 / s - 1)
    pm = 1.96 * math.sqrt(s * (1 - s) / games) * 400 / (math.log(10) * s * (1 - s))
    return elo, pm


# 固定的測試集：種子跟訓練用的不同
MATE1_SEED, KQK_TEST_SEED, KRK_TEST_SEED = 2024, 2025, 2026


def main() -> None:
    ap = argparse.ArgumentParser(description="評估網路")
    ap.add_argument("checkpoint", nargs="?", help="runs/<名稱>/latest.pt 或 net_XXXX.pt")
    ap.add_argument("--untrained", action="store_true", help="用沒訓練過的網路（亂數初始化）")
    ap.add_argument("--blocks", type=int, default=10)
    ap.add_argument("--channels", type=int, default=128)
    ap.add_argument("--init-seed", type=int, default=0, help="--untrained 的初始化種子")
    ap.add_argument("--vs", default="random,material:1",
                    help="對手，逗號分開：random、material:1、material:2 或另一個存檔的路徑")
    ap.add_argument("--games", type=int, default=100)
    ap.add_argument("--sims", type=int, default=32)
    ap.add_argument("--mate1", type=int, default=1000, help="一步殺測試局面數，0 = 不測")
    ap.add_argument("--kqk", type=int, default=200, help="王后殺王測試局面數，0 = 不測")
    ap.add_argument("--krk", type=int, default=200, help="城堡殺王測試局面數，0 = 不測")
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--json", action="store_true", help="結果印成一行 JSON")
    args = ap.parse_args()

    if args.untrained:
        torch.manual_seed(args.init_seed)
        net = Net(args.blocks, args.channels).to(args.device).eval()
        name = f"untrained {args.blocks}x{args.channels}"
    elif args.checkpoint:
        net, _ = load(Path(args.checkpoint), args.device)
        name = args.checkpoint
    else:
        sys.exit("要給存檔路徑，或 --untrained")

    out = {"net": name, "sims": args.sims}
    t0 = time.monotonic()
    if args.mate1:
        mate1 = mate1_positions(args.mate1, MATE1_SEED)
        out["mate1"] = mate1_rate(net, args.device, mate1)
        out["mate1_play"] = mate1_play_rate(net, args.device, mate1, args.sims)
    if args.kqk:
        out["kqk"] = mate_rate(net, args.device, lone_king_positions(args.kqk, KQK_TEST_SEED, True), args.sims)
    if args.krk:
        out["krk"] = mate_rate(net, args.device,
                               lone_king_positions(args.krk, KRK_TEST_SEED, True, piece="R"), args.sims)
    for opp in filter(None, args.vs.split(",")):
        if opp in ("random",) or opp.startswith("material"):
            r = run_match([net], args.device, ("net:0", opp), args.games, args.sims)
        else:
            other, _ = load(Path(opp), args.device)
            r = run_match([net, other], args.device, ("net:0", "net:1"), args.games, args.sims)
        r["elo"], r["elo_pm"] = elo_diff(r["score"], r["games"])
        out[f"vs {opp}"] = r
    out["seconds"] = round(time.monotonic() - t0, 1)

    if args.json:
        print(json.dumps(out, ensure_ascii=False))
        return
    print(out["net"])
    if "mate1" in out:
        print(f"一步殺（不搜尋）：{out['mate1']:.1%}")
        print(f"一步殺（實際下棋）：{out['mate1_play']:.1%}")
    if "kqk" in out:
        print(f"王后殺王（100 個半回合內）：{out['kqk']:.1%}")
    if "krk" in out:
        print(f"城堡殺王（100 個半回合內）：{out['krk']:.1%}")
    for k, r in out.items():
        if k.startswith("vs "):
            print(f"{k}：得分 {r['score']:.1%}（{r['win']} 勝 {r['draw']} 和 {r['loss']} 負，"
                  f"Elo 差 {r['elo']:+.0f} ± {r['elo_pm']:.0f}，"
                  f"平均 {r['avg_plies']:.0f} 個半回合）結束原因 {r['reasons']}")
    print(f"花了 {out['seconds']} 秒")


if __name__ == "__main__":
    main()
