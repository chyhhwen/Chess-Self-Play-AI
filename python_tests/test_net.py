"""網路和訓練的冒煙測試（要裝 PyTorch）：python -m unittest discover python_tests"""
import sys
import unittest
from pathlib import Path

import numpy as np

import chesszero

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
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


if __name__ == "__main__":
    unittest.main()
