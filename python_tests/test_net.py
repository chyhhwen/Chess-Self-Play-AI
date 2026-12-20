"""網路和訓練的測試（要裝 PyTorch）：python -m unittest discover python_tests"""
import os
import sys
import unittest
from pathlib import Path

import numpy as np

import chesszero

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
# 測試都在 CPU 上跑。看得到顯卡的話，backward 會開顯卡用的執行緒，Python 結束時會當掉（見 train.py 的 run_and_exit）
os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
try:
    import torch
except ImportError:
    torch = None


@unittest.skipIf(torch is None, "沒有裝 PyTorch")
class NetTest(unittest.TestCase):
    def test_policy_layout_matches_encoding(self):
        # 策略頭輸出 (73, 8, 8) 攤平：編號 = 平面 × 64 + 橫列 × 8 + 直行。卷積不搬動位置，
        # 所以每個合法走法編號的 (橫列, 直行) 在輸入上必須正好是我方的一個棋子（出發格）
        for moves in ["", "e2e4", "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6"]:
            g = chesszero.Game()
            for m in moves.split():
                g.push(m)
            x = g.encode()
            for i in g.legal_indices():
                rank, file = divmod(i % 64, 8)
                self.assertEqual(x[0:6, rank, file].sum(), 1, (moves, g.index_move(i)))

    def test_forward_shapes_and_train_step(self):
        from net import Net
        from train import Buffer, train_step
        pool = chesszero.Pool(slots=2, games=2, sims=4, considered=4, max_plies=30, seed=3)
        net = Net(1, 8)
        x, _ = pool.request()
        logits, value = net(torch.from_numpy(x))
        self.assertEqual(tuple(logits.shape), (len(x), chesszero.POLICY_SIZE))
        self.assertEqual(tuple(value.shape), (len(x),))
        while not pool.done:
            x, m = pool.request()
            if len(m):
                pool.respond(np.zeros((len(m), chesszero.POLICY_SIZE), np.float32), np.zeros(len(m), np.float32))
        buf = Buffer(1000)
        buf.add(pool.take_records())
        opt = torch.optim.AdamW(net.parameters(), lr=1e-2)
        rng = np.random.default_rng(0)
        first = train_step(net, opt, buf.sample(32, rng), "cpu")
        for _ in range(30):
            last = train_step(net, opt, buf.sample(32, rng), "cpu")
        self.assertGreaterEqual(first["kl"], -1e-4)   # KL ≥ 0
        self.assertLess(last["policy"], first["policy"])

    def test_overfit_fixed_batch(self):
        # 過擬合測試（plan.md 第 6 節）：同一小批局面反覆訓練，損失要降到接近 0。
        # 降不下來就是網路、損失或訓練樣本的格式寫錯了，跟強化學習無關。
        # 策略的交叉熵最低只到目標本身的熵，所以看 KL（交叉熵 − 目標的熵），價值看均方誤差。
        from net import Net
        from train import Buffer, train_step
        rng = np.random.default_rng(5)
        # 真的自我對弈樣本。網路輸出換成固定亂數，搜尋出來的策略目標才夠尖：
        # 全部輸出 0 的話目標幾乎平均，沒訓練的網路一開始就差不多背完了
        pool = chesszero.Pool(slots=8, games=8, sims=8, considered=8, max_plies=40, seed=5)
        while not pool.done:
            x, m = pool.request()
            if len(m):
                pool.respond((rng.standard_normal((len(m), chesszero.POLICY_SIZE)) * 2).astype(np.float32),
                             rng.uniform(-0.5, 0.5, len(m)).astype(np.float32))
        rec = pool.take_records()
        # 一樣的輸入只留一個：同一個輸入配兩個不同的目標，損失本來就降不到 0
        _, uniq = np.unique(rec["planes"].reshape(len(rec["z"]), -1), axis=0, return_index=True)
        keep = np.sort(rng.choice(uniq, 64, replace=False))
        sub = {k: v[keep] for k, v in rec.items()}
        # 價值目標換成固定亂數：亂走 40 個半回合幾乎都是截斷和棋，z 全是 0，評估頭輸出常數就背完了
        sub["z"] = rng.uniform(-0.9, 0.9, len(keep)).astype(np.float32)
        buf = Buffer(len(keep))   # 照訓練時的存法：盤面 uint8、策略目標 float16
        buf.add(sub)
        batch = buf.planes, buf.nlegal, buf.idx, buf.prob, buf.z
        # 至少 2 個殘差塊：1 塊的話策略頭每一格只看得到周圍 4 格，只差在遠處的兩個局面
        # 背不出不同的目標（實測會卡在 KL 0.025 左右）；2 塊看得到 6 格，這組資料夠用
        torch.manual_seed(0)
        net = Net(2, 32)
        opt = torch.optim.AdamW(net.parameters(), lr=3e-3, weight_decay=1e-4)
        first = train_step(net, opt, batch, "cpu")
        for _ in range(200):
            last = train_step(net, opt, batch, "cpu")
        self.assertGreater(first["kl"], 1.0)      # 一開始離目標很遠，這個測試才量得到東西
        self.assertGreater(first["value"], 0.1)
        self.assertLess(last["kl"], 0.05)
        self.assertLess(last["value"], 0.01)
        # KL 不會小於 0（策略目標存成 float16，加總差一點點，留 0.001）。
        # 小於 0 代表有目標機率沒算進交叉熵，例如遮罩少算最後一個合法步：實測會降到 -0.06
        self.assertGreater(last["kl"], -1e-3)


@unittest.skipIf(torch is None, "沒有裝 PyTorch")
class EvalHelpersTest(unittest.TestCase):
    def test_elo_diff(self):
        from evaluate import elo_diff
        self.assertAlmostEqual(elo_diff(0.5, 100)[0], 0.0)
        self.assertAlmostEqual(elo_diff(0.75, 100)[0], 400 * np.log10(3), places=6)
        self.assertLess(elo_diff(0.0, 100)[0], -800)   # 0 分當成 0.5 / 100
        self.assertGreater(elo_diff(0.5, 100)[1], elo_diff(0.5, 400)[1])   # 盤數多，範圍小

    def test_rook_positions(self):
        from evaluate import lone_king_positions
        fens = lone_king_positions(50, 1, True, piece="R")
        self.assertEqual(len(set(fens)), 50)
        for f in fens:
            g = chesszero.Game(f)
            self.assertFalse(g.is_over)
            self.assertEqual(g.turn, "w")
            self.assertEqual(sorted(c for c in f.split()[0] if c.isalpha()), ["K", "R", "k"])

    def test_resign_fp(self):
        from train import resign_fp
        checks = [{"min_value": (-0.95, 0.2), "winner": "b"},    # 白低於門檻、白輸：判對
                  {"min_value": (-0.95, -0.99), "winner": None},  # 兩邊都低、和棋：兩次誤判
                  {"min_value": (0.1, None), "winner": "w"}]
        self.assertEqual(resign_fp(checks, -0.9), (2 / 3, 3))
        self.assertEqual(resign_fp(checks, -0.98), (1.0, 1))
        self.assertEqual(resign_fp(checks, -0.999), (None, 0))


def _has(*mods):
    import importlib.util
    return all(importlib.util.find_spec(m) for m in mods)


@unittest.skipIf(torch is None or not _has("onnxscript", "onnxruntime"), "沒有裝 PyTorch、onnxscript、onnxruntime")
class OnnxTest(unittest.TestCase):
    def test_export_matches_pytorch(self):
        import contextlib
        import io
        import tempfile
        from export_onnx import compare, export, random_net
        net = random_net(1, 8, seed=0)
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):   # 不印比對結果
            path = Path(d) / "t.onnx"
            export(net, path, {"blocks": 1})
            self.assertTrue(compare(net, path, 40, seed=0))
            other = random_net(1, 8, seed=1)               # 不同權重要比得出來
            self.assertFalse(compare(other, path, 40, seed=0))


if __name__ == "__main__":
    unittest.main()
