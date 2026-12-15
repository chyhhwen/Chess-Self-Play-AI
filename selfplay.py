"""自我對弈。階段 0 只有亂走對亂走：同時下好幾盤，固定挑幾盤寫進 live.json 給 viewer 看。

    python selfplay.py                      # runs/random/，每步停 0.15 秒，看得清楚
    python selfplay.py --delay 0 --games 2000   # 全速下 2000 盤，量速度

live.json（規劃文件第 7 節）：先寫暫存檔再改名，讀的人不會讀到一半；最多每 0.2 秒寫一次。
"""
import argparse
import json
import os
import random
import time
from collections import Counter
from pathlib import Path

import chesszero

ROOT = Path(__file__).resolve().parent
WRITE_EVERY = 0.2   # 秒


def write_atomic(path: Path, data: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    try:
        os.replace(tmp, path)
    except PermissionError:
        # Windows：viewer 剛好開著舊檔時改名會失敗；這次跳過，下次再寫
        pass


def main() -> None:
    ap = argparse.ArgumentParser(description="亂走對亂走的自我對弈")
    ap.add_argument("--run", default="random", help="寫到 runs/<名稱>/")
    ap.add_argument("--parallel", type=int, default=64, help="同時下幾盤")
    ap.add_argument("--watch", type=int, default=4, help="寫進 live.json 的盤數")
    ap.add_argument("--games", type=int, default=0, help="總共下幾盤，0 = 一直下")
    ap.add_argument("--delay", type=float, default=0.15, help="每走一步停幾秒（0 = 全速）")
    ap.add_argument("--hold", type=float, default=2.0, help="被看的那幾盤下完後，結果停留幾秒再換下一盤")
    ap.add_argument("--seed", type=int, default=None)
    args = ap.parse_args()

    rng = random.Random(args.seed)
    run_dir = ROOT / "runs" / args.run
    run_dir.mkdir(parents=True, exist_ok=True)
    live_path = run_dir / "live.json"

    started_games = 0

    def new_game():
        nonlocal started_games
        if args.games and started_games >= args.games:
            return None
        started_games += 1
        return {"id": started_games, "game": chesszero.Game(), "last": None, "ended": None}

    slots = [new_game() for _ in range(args.parallel)]
    reasons, winners, plies = Counter(), Counter(), []
    t0 = last_write = time.monotonic()

    def snapshot() -> dict:
        boards = []
        for i, s in enumerate(slots[: args.watch]):
            if s is None:
                continue
            g = s["game"]
            o = g.outcome()
            boards.append({
                "slot": i,
                "game": s["id"],
                "fen": g.fen,
                "last": s["last"],
                "ply": g.ply,
                "result": o and {"winner": o[0], "reason": o[1]},
            })
        hours = (time.monotonic() - t0) / 3600
        return {
            "run": args.run,
            "time": time.time(),
            "boards": boards,
            "stats": {
                "games": len(plies),
                "avg_plies": sum(plies) / len(plies) if plies else None,
                "reasons": dict(reasons),
                "winners": dict(winners),
                "games_per_hour": len(plies) / hours if hours > 0 else None,
            },
        }

    while any(s is not None for s in slots):
        now = time.monotonic()
        for i, s in enumerate(slots):
            if s is None:
                continue
            g = s["game"]
            if s["ended"] is not None:
                if i >= args.watch or now - s["ended"] >= args.hold:
                    slots[i] = new_game()
                continue
            uci = rng.choice(g.legal_moves())
            g.push(uci)
            s["last"] = uci
            o = g.outcome()
            if o:
                winner, reason = o
                reasons[reason] += 1
                winners[winner or "draw"] += 1
                plies.append(g.ply)
                s["ended"] = now
        if now - last_write >= WRITE_EVERY:
            write_atomic(live_path, snapshot())
            last_write = now
        if args.delay:
            time.sleep(args.delay)

    write_atomic(live_path, snapshot())
    secs = time.monotonic() - t0
    total = sum(plies)
    print(f"{len(plies)} 盤、{total} 個半回合，{secs:.1f} 秒："
          f"每秒 {len(plies) / secs:.1f} 盤、{total / secs:.0f} 步")
    print("結束原因：", dict(reasons))
    print("勝負：", dict(winners))


if __name__ == "__main__":
    main()
