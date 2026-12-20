"""自我對弈 → 訓練 → 存檔 → 評估，一直循環。即時畫面讀 runs/<名稱>/live.json（python viewer/server.py）。

    python train.py --preset 4070 --run main            # 4070 上的設定（10×128、會認輸）
    python train.py --preset 4070-6x64 --run small      # 階段 1 的 4070 設定（6×64、不認輸），對照用
    python train.py --preset cpu --run cpu --minutes 60  # 沒有顯卡時的小設定
    python train.py --preset kqk --run kqk --minutes 20  # 只練「王＋后 對 單王」，確認流程學得動

每一輪：
1. 自我對弈：同時下 slots 盤，兩邊都是目前的網路，Gumbel 搜尋 sims 次模擬，湊滿 round_positions 個新局面。
   棋局跨輪繼續下，不會因為訓練而中斷。
   認輸：網路搜尋後的價值低於 resign 就認輸（-1 = 不認輸）。resign_check 比例的棋局抽籤不准認輸、下完，
   用來量誤判率：這些棋局裡價值曾經低於門檻、最後卻沒輸的比例。每輪印出幾個門檻各自的誤判率，
   誤判率高過 5% 就把 resign 調低（例如 -0.9 → -0.95）。
2. 訓練：從最近的 buffer 個局面隨機抽，新局面平均被抽到 reuse 次。
   損失 = 策略交叉熵（只算合法步）+ 價值均方誤差。
   價值目標是這盤的結果再乘 discount^(離結束幾個半回合)，搜尋也用同一個折扣：越快贏分數越高。
3. 存 latest.pt（網路、最佳化器、計數）。
4. 每隔 eval_minutes 分鐘評估一次：對亂走、對只算子力、對上一次評估的網路，加一步殺命中率、城堡殺王
   （kqk 設定改成王后殺王的成功率），網路另存成 net_XXXX.pt。
   Elo：第一次評估當 0，之後每次加上「對上一版」得分換算的 Elo 差，累加成曲線；
   另外記「對只算子力」換算的 Elo 差，這把尺不會變，可以跨 run 比。

中斷（Ctrl+C）後同一個 --run 再跑一次就從 latest.pt 接著練；buffer 不存檔，接著跑時會先重新下滿一輪。
數字記在 runs/<名稱>/metrics.jsonl，一行一筆。
"""
import argparse
import json
import math
import os
import random
import sys
import time
import traceback
from collections import Counter, deque
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional as F

import chesszero
from evaluate import (KQK_TEST_SEED, KRK_TEST_SEED, MATE1_SEED, elo_diff, lone_king_positions,
                      mate1_positions, mate1_rate, mate_rate, run_match)
from net import Infer, Net, load, save

ROOT = Path(__file__).resolve().parent
MAX_LEGAL = chesszero.MAX_LEGAL

PRESETS = {
    # RTX 4070（階段 2）：網路 10 個殘差塊 × 128 通道，會認輸。
    # 兩個對局池各 512 盤輪流：一個在顯卡算網路時，另一個在 CPU 跑 Rust（tools/bench.py --overlap）
    # resign、resign_check、batch、lr、slots 都還沒在 4070 上量過，見 README「階段 2」
    "4070": dict(blocks=10, channels=128, slots=512, pools=2, sims=32, considered=16, discount=0.99, max_plies=400,
                 starts="", buffer=500_000, batch=512, lr=1e-3, weight_decay=1e-4, round_positions=100_000,
                 reuse=2.0, eval_minutes=30.0, eval_games=100, resign=-0.9, resign_check=0.1),
    # 階段 1 的 4070 設定：6×64、不認輸，跟上面比「放大網路值不值得」用
    "4070-6x64": dict(blocks=6, channels=64, slots=512, pools=2, sims=32, considered=16, discount=0.99, max_plies=400,
                      starts="", buffer=500_000, batch=512, lr=1e-3, weight_decay=1e-4, round_positions=100_000,
                      reuse=2.0, eval_minutes=30.0, eval_games=100, resign=-1.0, resign_check=0.1),
    # 沒有顯卡：雲端 4 核心用這個量過
    "cpu": dict(blocks=4, channels=48, slots=64, pools=1, sims=32, considered=16, discount=0.99, max_plies=400, starts="",
                buffer=200_000, batch=256, lr=1e-3, weight_decay=1e-4, round_positions=20_000,
                reuse=2.0, eval_minutes=15.0, eval_games=60, resign=-0.9, resign_check=0.1),
    # 只練王＋后 對 單王：起始局面換成隨機的 KQK，上限 100 個半回合。
    # 不認輸：單王那方一定輸，開了認輸強方就練不到殺王
    "kqk": dict(blocks=4, channels=32, slots=64, pools=1, sims=32, considered=16, discount=0.99, max_plies=100, starts="kqk",
                buffer=100_000, batch=256, lr=1e-3, weight_decay=1e-4, round_positions=10_000,
                reuse=2.0, eval_minutes=5.0, eval_games=200, resign=-1.0, resign_check=0.1),
}
RESIGN_TABLE = (-0.98, -0.95, -0.9, -0.8, -0.7)   # 每輪印這幾個門檻的誤判率
RESIGN_RECENT = 2000   # 誤判率用最近幾盤不准認輸的棋局算
KQK_TRAIN_SEED = 7
LIVE_EVERY = 0.5      # 秒：最多多久寫一次 live.json
WATCH = 4             # 觀戰畫面顯示幾盤
CURVE_POINTS = 400    # 曲線最多保留幾個點


def write_atomic(path: Path, text: str) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    try:
        os.replace(tmp, path)
    except PermissionError:
        pass   # Windows：viewer 剛好開著舊檔時改名會失敗；這次跳過，下次再寫


class Buffer:
    """最近 cap 個訓練樣本（環狀）。策略目標存 float16 省記憶體"""

    def __init__(self, cap: int):
        self.cap, self.n, self.pos = cap, 0, 0
        self.planes = np.zeros((cap, chesszero.PLANES, 8, 8), np.uint8)
        self.nlegal = np.zeros(cap, np.uint8)
        self.idx = np.zeros((cap, MAX_LEGAL), np.uint16)
        self.prob = np.zeros((cap, MAX_LEGAL), np.float16)
        self.z = np.zeros(cap, np.float32)

    def add(self, rec: dict) -> int:
        n = len(rec["z"])
        at = (self.pos + np.arange(n)) % self.cap
        self.planes[at] = rec["planes"]
        self.nlegal[at] = rec["nlegal"]
        self.idx[at] = rec["idx"]
        self.prob[at] = rec["prob"]
        self.z[at] = rec["z"]
        self.pos = (self.pos + n) % self.cap
        self.n = min(self.cap, self.n + n)
        return n

    def sample(self, b: int, rng: np.random.Generator):
        i = rng.integers(0, self.n, b)
        return self.planes[i], self.nlegal[i], self.idx[i], self.prob[i], self.z[i]


def train_step(net, opt, batch, device: str) -> dict:
    planes, nlegal, idx, prob, z = batch
    x = torch.from_numpy(planes).to(device).float()
    x[:, 18] /= 100.0
    idx = torch.from_numpy(idx.astype(np.int64)).to(device)
    p = torch.from_numpy(prob).to(device).float()
    z = torch.from_numpy(z).to(device)
    mask = torch.arange(MAX_LEGAL, device=device)[None, :] < torch.from_numpy(nlegal).to(device)[:, None]
    with torch.autocast("cuda", dtype=torch.bfloat16, enabled=device.startswith("cuda")):
        logits, v = net(x)
    g = logits.float().gather(1, idx).masked_fill(~mask, -math.inf)
    logp = F.log_softmax(g, 1).masked_fill(~mask, 0.0)
    ce = -(p * logp).sum(1).mean()
    ent = -(p * torch.log(p.clamp_min(1e-12))).sum(1).mean()
    vloss = F.mse_loss(v.float(), z)
    loss = ce + vloss
    opt.zero_grad(set_to_none=True)
    loss.backward()
    opt.step()
    return {"policy": ce.item(), "kl": (ce - ent).item(), "value": vloss.item()}


class Live:
    """寫 live.json 給觀戰畫面。記下花了多少時間，確認沒有拖慢訓練"""

    def __init__(self, path: Path, run: str):
        self.path, self.run = path, run
        self.last = 0.0
        self.spent = 0.0
        self.recent = deque(maxlen=1000)   # 最近 1000 盤自我對弈的結果
        self.checks = deque(maxlen=RESIGN_RECENT)   # 最近不准認輸的棋局，量誤判率用
        self.curves = {"loss": [], "eval": [], "speed": []}
        self.stats = {}
        self.phase = "selfplay"

    def maybe_write(self, pool, force: bool = False) -> None:
        now = time.monotonic()
        if not force and now - self.last < LIVE_EVERY:
            return
        t0 = time.perf_counter()
        boards = [s for s in (pool.snapshot(i) for i in range(WATCH)) if s is not None]
        games = len(self.recent)
        data = {
            "run": self.run,
            "time": time.time(),
            "phase": self.phase,
            "boards": boards,
            "stats": {
                **self.stats,
                "recent_games": games,
                "avg_plies": sum(r["plies"] for r in self.recent) / games if games else None,
                "reasons": Counter(r["reason"] for r in self.recent),
                "winners": Counter(r["winner"] or "draw" for r in self.recent),
            },
            "curves": {k: v[-CURVE_POINTS:] for k, v in self.curves.items()},
        }
        write_atomic(self.path, json.dumps(data, ensure_ascii=False))
        self.last = now
        self.spent += time.perf_counter() - t0


def resign_fp(checks, threshold: float) -> tuple[float | None, int]:
    """不准認輸的棋局裡，某一方的價值曾經低於門檻（照理會認輸）、最後卻沒輸的比例。回傳 (比例, 這種棋局數)"""
    would = fp = 0
    for r in checks:
        for side, low in zip("wb", r["min_value"]):
            if low is not None and low < threshold:
                would += 1
                fp += r["winner"] != ("b" if side == "w" else "w")
    return (fp / would if would else None), would


def avg_plies(results) -> float:
    return sum(r["plies"] for r in results) / len(results) if results else 0.0


def read_metrics(path: Path, live: Live) -> None:
    """接著跑時，把之前的曲線讀回來"""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        m = json.loads(line)
        if m["type"] == "train":
            live.curves["loss"].append([m["step"], m["kl"], m["value"]])
            live.curves["speed"].append([m["hours"], m["games_per_hour"]])
        elif m["type"] == "eval":
            live.curves["eval"].append(m)


def evaluate(cfg: dict, net: Net, prev_path: Path | None, device: str, state: dict, tests: dict) -> dict:
    net.eval()
    out = {"type": "eval", "step": state["step"], "hours": state["hours"], "games": state["games"]}
    sims = cfg["sims"]
    if cfg["starts"] == "kqk":
        out["kqk"] = mate_rate(net, device, tests["kqk"], sims)
        return out
    out["mate1"] = mate1_rate(net, device, tests["mate1"])
    out["krk"] = mate_rate(net, device, tests["krk"], sims)
    n = cfg["eval_games"]
    out["vs_random"] = run_match([net], device, ("net:0", "random"), n, sims, seed=state["evals"])["score"]
    out["vs_material"] = run_match([net], device, ("net:0", "material:1"), n, sims, seed=state["evals"])["score"]
    if prev_path is not None:
        prev, _ = load(prev_path, device)
        out["vs_prev"] = run_match([net, prev], device, ("net:0", "net:1"), n, sims, seed=state["evals"])["score"]
    # Elo：累加對上一版的差（第一次是 0），和對只算子力的差
    out["elo"] = round(state.get("elo", 0.0) + (elo_diff(out["vs_prev"], n)[0] if "vs_prev" in out else 0.0), 1)
    out["elo_material"] = round(elo_diff(out["vs_material"], n)[0], 1)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description="自我對弈訓練")
    ap.add_argument("--preset", choices=PRESETS, default="4070")
    ap.add_argument("--run", default=None, help="寫到 runs/<名稱>/，預設跟 preset 同名")
    ap.add_argument("--minutes", type=float, default=0, help="跑多久就停（0 = 一直跑，Ctrl+C 停）")
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--seed", type=int, default=0)
    for k, v in PRESETS["4070"].items():   # 每個設定都可以從命令列改，例如 --sims 64
        ap.add_argument(f"--{k.replace('_', '-')}", type=type(v), default=None)
    args = ap.parse_args()

    cfg = dict(PRESETS[args.preset])
    for k in cfg:
        v = getattr(args, k)
        if v is not None:
            cfg[k] = v
    run = args.run or args.preset
    run_dir = ROOT / "runs" / run
    run_dir.mkdir(parents=True, exist_ok=True)
    device = args.device
    if device.startswith("cuda"):
        torch.backends.cudnn.benchmark = True
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)

    latest = run_dir / "latest.pt"
    state = {"step": 0, "games": 0, "positions": 0, "rounds": 0, "evals": 0, "hours": 0.0,
             "last_eval": None, "prev": None}
    if latest.exists():
        net, ck = load(latest, device)
        if (net.blocks, net.channels) != (cfg["blocks"], cfg["channels"]):
            raise SystemExit(f"{latest} 是 {net.blocks}×{net.channels} 的網路，跟設定不同；換一個 --run")
        opt = torch.optim.AdamW(net.parameters(), lr=cfg["lr"], weight_decay=cfg["weight_decay"])
        opt.load_state_dict(ck["opt"])
        for g in opt.param_groups:   # load_state_dict 會把 lr 蓋回存檔的值，改用這次的設定
            g["lr"], g["weight_decay"] = cfg["lr"], cfg["weight_decay"]
        state.update(ck["state"])
        print(f"從 {latest.relative_to(ROOT)} 接著練：第 {state['step']} 步、{state['games']} 盤")
    else:
        net = Net(cfg["blocks"], cfg["channels"]).to(device)
        opt = torch.optim.AdamW(net.parameters(), lr=cfg["lr"], weight_decay=cfg["weight_decay"])
    (run_dir / "config.json").write_text(json.dumps({**cfg, "device": device}, ensure_ascii=False, indent=1))

    params = sum(p.numel() for p in net.parameters())
    print(f"網路 {cfg['blocks']}×{cfg['channels']}（{params:,} 個參數），{device}，設定 {args.preset}")

    tests = {}
    if cfg["starts"] == "kqk":
        starts = lone_king_positions(2000, KQK_TRAIN_SEED, False, cfg["max_plies"])
        tests["kqk"] = lone_king_positions(200, KQK_TEST_SEED, True)
    else:
        starts = []
        tests["mate1"] = mate1_positions(1000, MATE1_SEED)
        tests["krk"] = lone_king_positions(200, KRK_TEST_SEED, True, piece="R")

    # pools 個對局池，各 slots 盤，輪流送給顯卡（見 selfplay 迴圈）。觀戰畫面只看第一個
    pools = [chesszero.Pool(slots=cfg["slots"], games=0, sims=cfg["sims"], considered=cfg["considered"],
                          gumbel_scale=1.0, discount=cfg["discount"], max_plies=cfg["max_plies"],
                          random_plies=0, record=True, players=("net:0", "net:0"), starts=starts,
                          resign=cfg["resign"] if cfg["resign"] > -1 else None, resign_check=cfg["resign_check"],
                          seed=args.seed * 100_003 + state["rounds"] + k * 1_000_003)
             for k in range(cfg["pools"])]
    pool = pools[0]
    infer = Infer([net], device)
    buf = Buffer(cfg["buffer"])
    live = Live(run_dir / "live.json", run)
    metrics_path = run_dir / "metrics.jsonl"
    read_metrics(metrics_path, live)

    def log(m: dict) -> None:
        with metrics_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(m, ensure_ascii=False) + "\n")

    t_start = time.monotonic()
    hours0 = state["hours"]
    games_session = 0
    deadline = t_start + args.minutes * 60 if args.minutes else None

    def hours() -> float:
        return hours0 + (time.monotonic() - t_start) / 3600

    def update_stats() -> None:
        h = (time.monotonic() - t_start) / 3600
        live.stats.update({
            "games": state["games"], "positions": state["positions"], "step": state["step"],
            "buffer": buf.n, "hours": round(hours(), 3),
            "games_per_hour": games_session / h if h > 0 else None,
            "params": params, "net": f"{cfg['blocks']}x{cfg['channels']}", "sims": cfg["sims"],
            "device": device, "resign": cfg["resign"] if cfg["resign"] > -1 else None,
            "resign_fp": resign_fp(live.checks, cfg["resign"]) if cfg["resign"] > -1 else None,
        })

    def do_eval() -> None:
        live.phase = "eval"
        live.maybe_write(pool, force=True)
        ev0 = time.monotonic()
        prev = run_dir / state["prev"] if state["prev"] else None
        e = evaluate(cfg, net, prev, device, state, tests)
        e["eval_sec"] = round(time.monotonic() - ev0, 1)
        if "elo" in e:
            state["elo"] = e["elo"]
        name = f"net_{state['evals']:04d}.pt"
        save(run_dir / name, net, state=state, cfg=cfg)
        state["evals"] += 1
        state["prev"] = name
        state["last_eval"] = state["hours"] = hours()
        save(latest, net, opt=opt.state_dict(), state=state, cfg=cfg)
        log(e)
        live.curves["eval"].append(e)
        print(f"評估（第 {e['step']} 步）：" + "、".join(f"{k} {v:.1%}" for k, v in e.items()
                                  if k in ("mate1", "kqk", "krk", "vs_random", "vs_material", "vs_prev"))
              + "".join(f"、{k} {e[k]:+.0f}" for k in ("elo", "elo_material") if k in e)
              + f"（{e['eval_sec']:.0f} 秒）", flush=True)

    try:
        if state["last_eval"] is None:
            do_eval()   # 還沒訓練的網路也量一次，曲線從這裡開始
        while True:
            # 1. 自我對弈
            live.phase = "selfplay"
            net.eval()
            new = 0
            sp0 = time.monotonic()
            evals0 = sum(p.evals for p in pools)
            last_take = 0.0
            # 每個池：收上一批的結果、在 CPU 上推進（respond + request），再把新的一批送給顯卡就走。
            # 池 k 在 CPU 上跑的時候，顯卡在算池 k-1 剛送出的那批
            pending = [None] * len(pools)
            while new < cfg["round_positions"]:
                for k, p in enumerate(pools):
                    if pending[k] is not None:
                        p.respond(*infer.collect(pending[k]))
                        pending[k] = None
                    x, models = p.request()
                    if len(models):
                        pending[k] = infer.submit(x, models)
                now = time.monotonic()
                if now - last_take >= 0.25:
                    last_take = now
                    for p in pools:
                        new += buf.add(p.take_records())
                        for r in p.take_results():
                            live.recent.append(r)
                            if r["resign_off"]:
                                live.checks.append(r)
                            state["games"] += 1
                            games_session += 1
                    update_stats()
                    live.maybe_write(pool)
            for k, p in enumerate(pools):   # 送出去的那幾批用舊權重收完，再開始訓練
                if pending[k] is not None:
                    p.respond(*infer.collect(pending[k]))
            sp_secs = time.monotonic() - sp0
            state["positions"] += new
            if buf.n < cfg["batch"] * 4:
                continue

            # 2. 訓練
            live.phase = "train"
            live.maybe_write(pool, force=True)
            net.train()
            steps = max(1, round(new * cfg["reuse"] / cfg["batch"]))
            tr0 = time.monotonic()
            sums = Counter()
            for _ in range(steps):
                for k, v in train_step(net, opt, buf.sample(cfg["batch"], rng), device).items():
                    sums[k] += v
            tr_secs = time.monotonic() - tr0
            state["step"] += steps
            state["rounds"] += 1
            state["hours"] = hours()
            avg = {k: v / steps for k, v in sums.items()}
            h = (time.monotonic() - t_start) / 3600
            m = {"type": "train", "round": state["rounds"], "step": state["step"], "games": state["games"],
                 "positions": state["positions"], "hours": round(state["hours"], 4),
                 **{k: round(v, 4) for k, v in avg.items()},
                 "games_per_hour": round(games_session / h), "evals_per_sec": round((sum(p.evals for p in pools) - evals0) / sp_secs),
                 "selfplay_sec": round(sp_secs, 1), "train_sec": round(tr_secs, 1),
                 "live_share": round(live.spent / (time.monotonic() - t_start), 5),
                 "resign_share": round(sum(r["reason"] == "resign" for r in live.recent) / max(1, len(live.recent)), 4),
                 "plies": round(avg_plies(live.recent), 1),
                 "plies_no_resign": round(avg_plies([r for r in live.recent if r["resign_off"]]), 1),
                 "resign_fp": {str(t): resign_fp(live.checks, t) for t in RESIGN_TABLE}}
            log(m)
            live.curves["loss"].append([state["step"], m["kl"], m["value"]])
            live.curves["speed"].append([m["hours"], m["games_per_hour"]])
            print(f"第 {state['rounds']} 輪：{state['games']} 盤、第 {state['step']} 步，"
                  f"策略 KL {m['kl']:.3f}、價值 {m['value']:.3f}，每小時 {m['games_per_hour']} 盤，"
                  f"自我對弈 {sp_secs:.0f} 秒、訓練 {tr_secs:.0f} 秒，畫面寫檔佔 {m['live_share']:.2%}", flush=True)
            fps = "、".join(f"{t} {fp:.1%}（{k} 盤）" for t, (fp, k) in m["resign_fp"].items() if fp is not None)
            print(f"    認輸 {m['resign_share']:.1%} 的棋局，平均 {m['plies']:.0f} 個半回合"
                  f"（不准認輸的 {m['plies_no_resign']:.0f}）；誤判率 {fps or '還沒有資料'}", flush=True)

            # 3. 存檔
            net.eval()
            infer.refresh()   # 自我對弈用的是併過 BatchNorm 的複本，要換成剛訓練完的權重
            save(latest, net, opt=opt.state_dict(), state=state, cfg=cfg)

            # 4. 評估
            if state["hours"] - state["last_eval"] >= cfg["eval_minutes"] / 60:
                do_eval()
            update_stats()
            live.maybe_write(pool, force=True)
            if deadline and time.monotonic() >= deadline:
                break
    except KeyboardInterrupt:
        print("中斷：存檔")
        state["hours"] = hours()
        net.eval()
        save(latest, net, opt=opt.state_dict(), state=state, cfg=cfg)


def run_and_exit() -> None:
    """跑 main()，然後直接結束行程，跳過 Python 的收尾。

    backward 會讓 PyTorch 替每張顯卡開一條背景執行緒；Python 3.15 + PyTorch 2.14.1（Windows）收尾時
    這些執行緒還在，就會 access violation（0xC0000005）。存檔、metrics 在 main() 裡都已經寫完、關檔，
    收尾沒有別的事要做。argparse 的 --help、SystemExit 發生在訓練之前，照常結束。
    """
    code = 0
    try:
        main()
    except Exception:
        traceback.print_exc()
        code = 1
    except KeyboardInterrupt:   # main() 的 try 之外（例如正在存檔時）又按了 Ctrl+C
        traceback.print_exc()
        code = 130
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(code)


if __name__ == "__main__":
    run_and_exit()
