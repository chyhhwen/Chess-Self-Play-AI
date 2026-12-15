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


if __name__ == "__main__":
    unittest.main()
