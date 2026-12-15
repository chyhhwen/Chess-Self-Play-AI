// 即時畫面：收到 live.json 就更新 4 個棋盤和統計。棋盤、棋子、FEN 解析都用 chess 網站專案的檔案。
import { Board } from '/site/js/board.js';
import { symbolSheet } from '/site/js/sprite.js';
import { PIECES, PALETTES } from '/site/pieces/cats.js';
import { Chess } from '/site/vendor/chess.js';

const REASONS = {
  checkmate: '將死', stalemate: '逼和', insufficient: '子力不足',
  threefold: '三次重複', fifty: '50 回合', truncated: '截斷',
};
const WINNERS = { w: '白勝', b: '黑勝', draw: '和棋' };

document.body.insertAdjacentHTML('afterbegin', symbolSheet(PIECES, PALETTES, { prefix: 'cat' }));

const boardsEl = document.getElementById('boards');
const views = new Map();   // slot → { board, caption, key }

function view(slot) {
  if (!views.has(slot)) {
    const fig = document.createElement('figure');
    fig.className = 'game';
    fig.innerHTML = '<div></div><figcaption></figcaption>';
    boardsEl.append(fig);
    const board = new Board(fig.firstElementChild, { targets: () => new Map(), onMove: () => {} });
    views.set(slot, { board, caption: fig.lastElementChild, key: null });
  }
  return views.get(slot);
}

function kingSquare(chess) {
  for (const row of chess.board()) {
    for (const p of row) if (p && p.type === 'k' && p.color === chess.turn()) return p.square;
  }
  return null;
}

function showBoard(b) {
  const v = view(b.slot);
  const key = `${b.game}|${b.fen}`;
  if (key !== v.key) {
    v.key = key;
    const chess = new Chess(b.fen);
    v.board.update({
      position: chess.board(),
      orientation: 'w',
      movable: null,
      lastMove: b.last ? { from: b.last.slice(0, 2), to: b.last.slice(2, 4) } : null,
      check: chess.inCheck() ? kingSquare(chess) : null,
    });
  }
  const result = b.result
    ? `<span class="result">${WINNERS[b.result.winner ?? 'draw']}・${REASONS[b.result.reason] ?? b.result.reason}</span>`
    : '';
  v.caption.innerHTML = `<span>第 ${b.game} 盤・第 ${b.ply} 步</span>${result}`;
}

const pct = (n, total) => (total ? `${((n / total) * 100).toFixed(1)}%` : '–');

function showStats(s) {
  const rows = [
    ['下完', `${s.games} 盤`],
    ['平均步數', s.avg_plies == null ? '–' : s.avg_plies.toFixed(1)],
    ['每小時盤數', s.games_per_hour == null ? '–' : Math.round(s.games_per_hour).toLocaleString()],
    ...Object.entries(WINNERS).map(([k, name]) => [name, pct(s.winners[k] ?? 0, s.games)]),
    ...Object.entries(REASONS).map(([k, name]) => [name, pct(s.reasons[k] ?? 0, s.games)]),
  ];
  document.getElementById('stats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

const conn = document.getElementById('conn');
const events = new EventSource('/events');
events.onopen = () => { conn.textContent = '已連線'; conn.classList.remove('off'); };
events.onerror = () => { conn.textContent = '連線中斷，重試中…'; conn.classList.add('off'); };
events.onmessage = e => {
  const live = JSON.parse(e.data);
  document.title = `自我對弈・${live.run}`;
  live.boards.forEach(showBoard);
  showStats(live.stats);
};
