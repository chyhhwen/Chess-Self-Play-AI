"""挑網站三種強度用：照網站的走法規則（不搜尋）讓幾個候選循環對戰，算出彼此的 Elo。

    python tools/levels.py random material runs/main/net_0003.pt@1 runs/main/net_0085.pt --games 100

每個候選寫成 存檔路徑[@temperature]，或 random（亂走）、material（只算子力、看 1 層，跟 src/baseline.rs 一樣）。
網路的走法跟網站 js/ai-engine.js 的 choose() 一樣：有一步殺就殺；temperature 0 走機率最高的那步，
大於 0 照 機率^(1/temperature) 抽。evaluate.py 量的是有搜尋的強度，跟網站上的不一樣，所以另外寫這個。

每一對下 --games 盤：開頭先亂走 2 個半回合，同一個開頭兩邊顏色各下一次。
Elo 是把全部對局一起擬合（Bradley-Terry，和棋算半勝），第一個候選當 0；
全勝、全敗的一對各補半盤，不然算不出來，所以差距很大的兩個只能看順序。
"""
import argparse
import math
import random
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import chesszero  # noqa: E402
from evaluate import elo_diff  # noqa: E402
from net import Infer, load  # noqa: E402

VALUES = {"p": 1, "n": 3, "b": 3, "r": 5, "q": 9}


def material_move(game, rng: random.Random) -> str:
    """走完子力差最大的那步，將死最大、和棋算 0，一樣好的隨機挑"""
    white = game.fen.split()[1] == "w"
    best, best_score = [], -math.inf
    for uci in game.legal_moves():
        child = chesszero.Game(game.fen)
        child.push(uci)
        over = child.outcome()
        if over:
            score = 0 if over[0] is None else 10_000
        else:
            score = sum(VALUES.get(c.lower(), 0) * (1 if c.isupper() == white else -1)
                        for c in child.fen.split()[0])
        if score > best_score:
            best, best_score = [], score
        if score == best_score:
            best.append(uci)
    return rng.choice(best)


def policy_move(game, logits: np.ndarray, temperature: float, rng: random.Random) -> str:
    """跟網站 js/ai-engine.js 的 choose() 一樣"""
    mates = game.mates_in_one()
    if mates:
        return mates[0]
    legal = game.legal_indices()
    z = logits[legal].astype(np.float64)
    if temperature <= 0:
        return game.index_move(legal[int(z.argmax())])
    p = np.exp((z - z.max()) / temperature)
    return game.index_move(rng.choices(legal, weights=p.tolist())[0])


def fit_elo(score: np.ndarray, games: int) -> np.ndarray:
    """score[i, j]：i 對 j 的總得分。回傳每個候選的 Elo，第一個是 0"""
    n = len(score)
    s = np.clip(score, 0.5, games - 0.5)
    np.fill_diagonal(s, 0)
    r = np.ones(n)
    for _ in range(5000):
        denom = np.array([sum(games / (r[i] + r[j]) for j in range(n) if j != i) for i in range(n)])
        r = s.sum(1) / denom
        r /= r[0]
    return 400 * np.log10(r)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("players", nargs="+")
    ap.add_argument("--games", type=int, default=100, help="每一對下幾盤（偶數）")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--device", default="cuda")
    args = ap.parse_args()
    if args.games % 2 or len(args.players) < 2:
        ap.error("--games 要是偶數，候選至少兩個")

    rng = random.Random(args.seed)
    paths, players = [], []   # players：(網路編號, temperature)，或 'random'／'material'
    for spec in args.players:
        if spec in ("random", "material"):
            players.append(spec)
            continue
        path, _, temp = spec.partition("@")
        if path not in paths:
            paths.append(path)
        players.append((paths.index(path), float(temp or 0)))
    infer = Infer([load(Path(p), args.device)[0] for p in paths], args.device) if paths else None

    t0 = time.monotonic()
    live = []   # (棋局, 白方, 黑方)
    n = len(players)
    for i in range(n):
        for j in range(i + 1, n):
            for _ in range(args.games // 2):
                opening = []
                g = chesszero.Game()
                for _ in range(2):
                    opening.append(rng.choice(g.legal_moves()))
                    g.push(opening[-1])
                for white, black in ((i, j), (j, i)):
                    g = chesszero.Game()
                    for uci in opening:
                        g.push(uci)
                    live.append((g, white, black))

    score = np.zeros((n, n))
    draws = np.zeros((n, n), int)
    total = len(live)
    while live:
        movers = [w if g.fen.split()[1] == "w" else b for g, w, b in live]
        net_rows = [k for k, m in enumerate(movers) if not isinstance(players[m], str)]
        for at in range(0, len(net_rows), 2048):
            rows = net_rows[at:at + 2048]
            logits, _ = infer(np.stack([live[k][0].encode() for k in rows]),
                              np.array([players[movers[k]][0] for k in rows], np.uint8))
            moves = [policy_move(live[k][0], row, players[movers[k]][1], rng) for k, row in zip(rows, logits)]
            for k, uci in zip(rows, moves):
                live[k][0].push(uci)
        for k, m in enumerate(movers):
            if players[m] == "random":
                live[k][0].push(rng.choice(live[k][0].legal_moves()))
            elif players[m] == "material":
                live[k][0].push(material_move(live[k][0], rng))
        rest = []
        for g, w, b in live:
            over = g.outcome()
            if not over:
                rest.append((g, w, b))
                continue
            s = {"w": 1.0, "b": 0.0, None: 0.5}[over[0]]
            score[w, b] += s
            score[b, w] += 1 - s
            if over[0] is None:
                draws[w, b] += 1
                draws[b, w] += 1
        live = rest

    names = [Path(p.partition("@")[0]).stem + ("@" + p.partition("@")[2] if "@" in p else "") for p in args.players]
    elo = fit_elo(score, args.games)
    print(f"{total} 盤，每對 {args.games} 盤，{time.monotonic() - t0:.0f} 秒。列對欄的得分（%）：")
    print(" " * 16 + "".join(f"{x[-9:]:>10}" for x in names) + "       Elo")
    for i in range(n):
        cells = "".join(f"{'—' if i == j else f'{100 * score[i, j] / args.games:.1f}':>10}" for j in range(n))
        print(f"{names[i]:<16}{cells}{elo[i]:>+10.0f}")
    print("相鄰兩個（照輸入順序）直接對下：")
    for i in range(n - 1):
        d, pm = elo_diff(score[i + 1, i] / args.games, args.games)
        print(f"  {names[i + 1]} 對 {names[i]}：{100 * score[i + 1, i] / args.games:.1f}%"
              f"（和 {draws[i, i + 1]}），Elo 差 {d:+.0f} ± {pm:.0f}")


if __name__ == "__main__":
    main()
