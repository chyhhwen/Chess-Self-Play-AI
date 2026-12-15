"""把網路匯出成 ONNX（給網站用 onnxruntime-web 跑），再比對 PyTorch 和 onnxruntime 算出來的數字。

    python export_onnx.py runs/main/latest.pt                  # → runs/main/latest.onnx
    python export_onnx.py --random --blocks 10 --channels 128  # 沒有訓練好的權重時，用隨機權重試
    python export_onnx.py runs/main/latest.pt --out web/chesszero.onnx --positions 2000

ONNX 的輸入、輸出（跟 net.py 一樣，全部從輪到走的那方來看）：
    planes  float32 (N, 20, 8, 8)   盤面編碼，見 src/encode.rs
    policy  float32 (N, 4672)       走法 logit，位置就是走法編號，見 src/moveindex.rs；要自己只取合法走法再 softmax
    value   float32 (N,)            價值，-1 到 1
N 可以是任何批次大小。BatchNorm 在匯出時已經併進卷積。

比對：從亂走對局抽局面（含開局），同一批局面各跑一次 PyTorch（CPU、float32）和 onnxruntime（CPU），
印出 logit、價值、合法走法機率的最大差，和網路第一名走法一致的比例；差太多結束碼是 1。
另外用批次 1 再跑一次前幾個局面，確認批次大小可以變。

要先裝：pip install onnxscript onnxruntime（onnxscript 會帶 onnx）。
"""
import argparse
import logging
import sys
from pathlib import Path

import numpy as np
import torch

import chesszero
from net import Net, load

# 超過就算不一致。float32 在 10 × 128 上兩邊的運算順序不同，差通常在 1e-5 左右
TOL_LOGIT = 1e-3
TOL_VALUE = 1e-4
TOL_PROB = 1e-4


def random_net(blocks: int, channels: int, seed: int) -> Net:
    """隨機權重，BatchNorm 的統計值和縮放也打亂：初始值（平均 0、變異數 1）併進卷積等於沒併，比對不出錯"""
    torch.manual_seed(seed)
    net = Net(blocks, channels)
    with torch.no_grad():
        for m in net.modules():
            if isinstance(m, torch.nn.BatchNorm2d):
                m.running_mean.normal_(0, 0.5)
                m.running_var.uniform_(0.5, 2.0)
                m.weight.uniform_(0.5, 1.5)
                m.bias.normal_(0, 0.2)
    return net.eval()


def export(net: Net, path: Path, meta: dict) -> None:
    import onnx
    logging.getLogger("torch.onnx").setLevel(logging.ERROR)   # 「沒裝 torchvision」之類的警告，跟這個網路無關
    path.parent.mkdir(parents=True, exist_ok=True)
    x = torch.zeros(2, chesszero.PLANES, 8, 8)
    torch.onnx.export(
        net, (x,), str(path),
        input_names=["planes"], output_names=["policy", "value"],
        dynamic_shapes=({0: torch.export.Dim("batch")},),
        dynamo=True, external_data=False, verbose=False,
    )
    # 網站讀得到這些，用來確認拿到的是哪個網路
    model = onnx.load(str(path))
    for k, v in meta.items():
        model.metadata_props.add(key=k, value=str(v))
    onnx.save(model, str(path))
    onnx.checker.check_model(str(path))


def sample_positions(n: int, seed: int) -> tuple[np.ndarray, list[list[int]], list[str]]:
    """亂走對局裡的局面：每盤從開局亂走，每個半回合以 1/8 的機率收一個（第一個一定是開局）"""
    rng = np.random.default_rng(seed)
    planes, legal, fens = [], [], []
    while len(planes) < n:
        g = chesszero.Game()
        first = not planes
        while not g.is_over and len(planes) < n:
            if first or rng.random() < 1 / 8:
                planes.append(g.encode())
                legal.append(g.legal_indices())
                fens.append(g.fen)
                first = False
            moves = g.legal_moves()
            g.push(moves[rng.integers(len(moves))])
    return np.stack(planes), legal, fens


def compare(net: Net, path: Path, n: int, seed: int) -> bool:
    import onnxruntime as ort
    x, legal, fens = sample_positions(n, seed)
    with torch.inference_mode():
        pt_logits, pt_value = (t.numpy() for t in net(torch.from_numpy(x)))
    sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    ox_logits, ox_value = sess.run(["policy", "value"], {"planes": x})
    one = [sess.run(["policy", "value"], {"planes": x[i:i + 1]}) for i in range(min(16, n))]
    one_logits = np.concatenate([o[0] for o in one])
    one_value = np.concatenate([o[1] for o in one])

    def softmax_legal(logits):
        out = []
        for row, idx in zip(logits, legal):
            z = row[idx] - row[idx].max()
            p = np.exp(z)
            out.append(p / p.sum())
        return out

    pt_p, ox_p = softmax_legal(pt_logits), softmax_legal(ox_logits)
    d_logit = float(np.abs(pt_logits - ox_logits).max())
    d_value = float(np.abs(pt_value - ox_value).max())
    d_prob = max(float(np.abs(a - b).max()) for a, b in zip(pt_p, ox_p))
    d_one = max(float(np.abs(one_logits - pt_logits[:len(one)]).max()), float(np.abs(one_value - pt_value[:len(one)]).max()))
    top_same = np.mean([np.argmax(a) == np.argmax(b) for a, b in zip(pt_p, ox_p)])
    nlegal = sum(len(i) for i in legal)

    print(f"比對 {n} 個局面（{nlegal:,} 個合法走法），PyTorch {torch.__version__}、onnxruntime {ort.__version__}：")
    print(f"  logit 最大差     {d_logit:.2e}（上限 {TOL_LOGIT:.0e}）")
    print(f"  價值最大差       {d_value:.2e}（上限 {TOL_VALUE:.0e}）")
    print(f"  合法走法機率最大差 {d_prob:.2e}（上限 {TOL_PROB:.0e}）")
    print(f"  批次 1 跑 {len(one)} 個局面，跟 PyTorch 的最大差 {d_one:.2e}")
    print(f"  網路第一名走法一致 {top_same:.1%}")
    print(f"  價值範圍 {pt_value.min():+.3f} 到 {pt_value.max():+.3f}（開局 {pt_value[0]:+.4f}，{fens[0]}）")
    ok = d_logit <= TOL_LOGIT and d_value <= TOL_VALUE and d_prob <= TOL_PROB and d_one <= TOL_LOGIT
    print("一致" if ok else "不一致")
    return ok


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("checkpoint", nargs="?", type=Path, help="train.py 存的 .pt")
    ap.add_argument("--random", action="store_true", help="不讀存檔，用隨機權重")
    ap.add_argument("--blocks", type=int, default=10, help="--random 用")
    ap.add_argument("--channels", type=int, default=128, help="--random 用")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", type=Path, help="預設：存檔同名改成 .onnx；--random 是 tools/out/random-<大小>.onnx")
    ap.add_argument("--positions", type=int, default=1000, help="比對幾個局面")
    args = ap.parse_args()
    if args.random == (args.checkpoint is not None):
        ap.error("給一個存檔，或用 --random（擇一）")

    if args.random:
        net = random_net(args.blocks, args.channels, args.seed)
        out = args.out or Path(f"tools/out/random-{args.blocks}x{args.channels}.onnx")
        source = f"random seed {args.seed}"
    else:
        net, _ = load(args.checkpoint)
        out = args.out or args.checkpoint.with_suffix(".onnx")
        source = args.checkpoint.as_posix()
    params = sum(p.numel() for p in net.parameters())
    meta = {"blocks": net.blocks, "channels": net.channels, "planes": chesszero.PLANES,
            "policy_size": chesszero.POLICY_SIZE, "source": source}
    export(net, out, meta)
    print(f"網路 {net.blocks}×{net.channels}（{params:,} 個參數）→ {out}（{out.stat().st_size / 1e6:.1f} MB）")
    return 0 if compare(net, out, args.positions, args.seed) else 1


if __name__ == "__main__":
    sys.exit(main())
