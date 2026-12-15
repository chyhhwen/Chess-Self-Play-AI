import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../js/game.js';

test('三次重複照 FIDE：被牽制、不能吃過路兵的局面跟同盤面算同一個', () => {
  // 黑王 a4、黑兵 c4、白城堡 h4。b2b4 之後 c4 吃過路兵會讓黑王被將軍，不能吃
  const g = new Game({ fen: '6n1/8/8/8/k1p4R/8/1P6/4K1N1 w - - 0 1' });
  for (const uci of 'b2b4 g8f6 g1f3 f6g8 f3g1 g8f6 g1f3 f6g8'.split(' ')) g.move(uci);
  assert.equal(g.claimable(), null, '第 8 個半回合：才出現兩次');
  g.move('f3g1');
  assert.equal(g.ply, 9);
  assert.equal(g.claimable(), 'threefold', '第 9 個半回合：b2b4 之後的局面出現第三次');
});
