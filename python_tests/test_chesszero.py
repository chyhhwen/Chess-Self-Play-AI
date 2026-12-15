"""Python 綁定的冒煙測試：python -m unittest discover python_tests

細的規則、編碼測試在 Rust 那邊（cargo test）；這裡只確認從 Python 呼叫拿到的東西對。
"""
import unittest

import numpy as np

import chesszero


def perft(game, depth):
    if depth == 0:
        return 1
    total = 0
    for uci in game.legal_moves():
        child = game.copy()
        child.push(uci)
        total += perft(child, depth - 1)
    return total


class ChessZeroTest(unittest.TestCase):
    def test_perft_from_python(self):
        # 從 Python 一步一步走：用的是 push()，結束判定也會跑
        self.assertEqual(perft(chesszero.Game(), 3), 8902)

    def test_encode_shape_and_flip(self):
        g = chesszero.Game()
        x = g.encode()
        self.assertEqual(x.shape, (chesszero.PLANES, 8, 8))
        self.assertEqual(x.dtype, np.float32)
        self.assertEqual(x[5, 1].sum(), 8)  # 我方士兵在自己的第 2 橫列
        g.push("e2e4")
        y = g.encode()
        self.assertEqual(y[5, 1].sum(), 8)  # 換黑方走：黑兵一樣在「自己的第 2 橫列」
        self.assertEqual(y[11, 4, 4], 1)    # 白兵 e4，從黑方數過來是第 5 橫列 e 直行

    def test_indices(self):
        g = chesszero.Game()
        idx = g.legal_indices()
        self.assertEqual(len(idx), 20)
        self.assertTrue(all(0 <= i < chesszero.POLICY_SIZE for i in idx))
        for uci, i in zip(g.legal_moves(), idx):
            self.assertEqual(g.move_index(uci), i)
            self.assertEqual(g.index_move(i), uci)
        self.assertIsNone(g.index_move(0))  # a1 往北走 1 格：被自己的兵擋住

    def test_outcome(self):
        g = chesszero.Game()
        for uci in "f2f3 e7e5 g2g4 d8h4".split():
            g.push(uci)
        self.assertEqual(g.outcome(), ("b", "checkmate"))
        with self.assertRaises(ValueError):
            g.push("a2a3")
        with self.assertRaises(ValueError):
            chesszero.Game().push("e2e5")

    def test_mates_in_one(self):
        g = chesszero.Game("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1")
        self.assertEqual(g.mates_in_one(), ["a1a8"])
        self.assertEqual(chesszero.Game().mates_in_one(), [])

    def test_pool_round_trip(self):
        # 網路全部輸出 0：只檢查形狀、資料對得起來
        pool = chesszero.Pool(slots=4, games=6, sims=4, considered=4, max_plies=60,
                              players=("net:0", "random"), swap_colors=True, seed=1)
        batches = 0
        while not pool.done:
            x, models = pool.request()
            self.assertEqual(x.shape, (len(models), chesszero.PLANES, 8, 8))
            self.assertEqual(x.dtype, np.float32)
            if len(models):
                pool.respond(np.zeros((len(models), chesszero.POLICY_SIZE), np.float32),
                             np.zeros(len(models), np.float32))
                batches += 1
        self.assertGreater(batches, 0)
        results = pool.take_results()
        self.assertEqual(sorted(r["game"] for r in results), list(range(6)))
        rec = pool.take_records()
        n = len(rec["z"])
        self.assertGreater(n, 0)
        self.assertEqual(rec["idx"].shape, (n, chesszero.MAX_LEGAL))
        sums = rec["prob"].sum(1)
        self.assertTrue(np.allclose(sums, 1.0, atol=1e-4))
        with self.assertRaises(ValueError):
            chesszero.Pool(players=("net:0", "nobody"))

    def test_pool_resign(self):
        # 網路全部輸出 0：價值約 0，門檻 0.5 → 第一次走就認輸；不准認輸的棋局照常下完
        pool = chesszero.Pool(slots=8, games=40, sims=4, considered=4, max_plies=60,
                              players=("net:0", "random"), swap_colors=True, seed=2,
                              resign=0.5, resign_check=0.25)
        while not pool.done:
            x, m = pool.request()
            if len(m):
                pool.respond(np.zeros((len(m), chesszero.POLICY_SIZE), np.float32), np.zeros(len(m), np.float32))
        results = pool.take_results()
        self.assertEqual(len(results), 40)
        checks = [r for r in results if r["resign_off"]]
        self.assertTrue(0 < len(checks) < 40)
        for r in results:
            net = 0 if r["white"] == "net:0" else 1
            self.assertIsNotNone(r["min_value"][net])
            self.assertIsNone(r["min_value"][1 - net])
            self.assertEqual(r["reason"] == "resign", not r["resign_off"])


if __name__ == "__main__":
    unittest.main()
