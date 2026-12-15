// 即時畫面：收到 live.json 就更新棋盤、搜尋的候選步、評估條、統計和曲線。
// 棋盤、棋子、FEN 解析都用 chess 網站專案的檔案。selfplay.py（亂走）寫的 live.json 沒有搜尋和曲線，那些區塊就不顯示。
import { Board } from '/site/js/board.js';
import { symbolSheet } from '/site/js/sprite.js';
import { PIECES, PALETTES } from '/site/pieces/cats.js';
import { Chess } from '/site/vendor/chess.js';

const REASONS = {
  checkmate: '將死', stalemate: '逼和', insufficient: '子力不足',
  threefold: '三次重複', fifty: '50 回合', truncated: '截斷', resign: '認輸',
};
const WINNERS = { w: '白勝', b: '黑勝', draw: '和棋' };
const PHASES = { selfplay: '自我對弈中', train: '訓練中', eval: '評估中' };
const PLAYERS = { random: '亂走', 'material:1': '只算子力', 'material:2': '只算子力（兩層）' };

document.body.insertAdjacentHTML('afterbegin', symbolSheet(PIECES, PALETTES, { prefix: 'cat' }));

const boardsEl = document.getElementById('boards');
const views = new Map();   // slot → { board, caption, bar, cands, key }

function view(slot) {
  if (!views.has(slot)) {
    const fig = document.createElement('figure');
    fig.className = 'game';
    fig.innerHTML = `<div class="board-wrap"></div>
      <figcaption></figcaption>
      <div class="evalbar" hidden><div class="evalbar-white"></div><span class="evalbar-text"></span></div>
      <ol class="cands" hidden></ol>`;
    boardsEl.append(fig);
    const board = new Board(fig.querySelector('.board-wrap'), { targets: () => new Map(), onMove: () => {} });
    views.set(slot, {
      board,
      caption: fig.querySelector('figcaption'),
      bar: fig.querySelector('.evalbar'),
      cands: fig.querySelector('.cands'),
      key: null,
    });
  }
  return views.get(slot);
}

function kingSquare(chess) {
  for (const row of chess.board()) {
    for (const p of row) if (p && p.type === 'k' && p.color === chess.turn()) return p.square;
  }
  return null;
}

const pct = (n, total) => (total ? `${((n / total) * 100).toFixed(1)}%` : '–');
const playerName = p => PLAYERS[p] ?? (p.startsWith('net') ? '網路' : p);
const signed = v => (v == null ? '–' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}`);

function showSearch(v, s) {
  if (!s) {
    v.bar.hidden = true;
    v.cands.hidden = true;
    return;
  }
  // 評估條：從白方看，-1（黑勝）到 +1（白勝），白色部分越長對白方越好
  const white = Math.max(0, Math.min(1, (s.value_white + 1) / 2));
  v.bar.hidden = false;
  v.bar.firstElementChild.style.width = `${(white * 100).toFixed(1)}%`;
  v.bar.lastElementChild.textContent = `評估（白方看）${signed(s.value_white)}・網路直覺 ${signed(s.raw_white)}`;
  const who = s.mover === 'w' ? '白方' : '黑方';
  v.cands.hidden = false;
  v.cands.innerHTML = `<li class="cands-head">${who}剛才的候選步</li>` + s.candidates
    .map(([uci, p, visits, q]) => `<li class="${uci === s.played ? 'played' : ''}">
      <span class="uci">${uci}</span>
      <span class="pbar"><span style="width:${(p * 100).toFixed(1)}%"></span></span>
      <span class="num">${(p * 100).toFixed(0)}%</span>
      <span class="num muted">${visits} 次</span>
      <span class="num muted">${q == null ? '' : signed(q)}</span></li>`)
    .join('');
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
    : b.prev
      ? `<span>上一盤 ${WINNERS[b.prev.winner ?? 'draw']}・${REASONS[b.prev.reason] ?? b.prev.reason}</span>`
      : '';
  const who = b.white && b.white !== b.black ? `（白 ${playerName(b.white)}、黑 ${playerName(b.black)}）` : '';
  v.caption.innerHTML = `<span>第 ${b.game} 盤・第 ${b.ply} 步${who}</span>${result}`;
  showSearch(v, b.search);
}

function showStats(live) {
  const s = live.stats;
  const games = s.recent_games ?? s.games;
  const rows = [];
  if (live.phase) rows.push(['現在', PHASES[live.phase] ?? live.phase]);
  if (s.net) rows.push(['網路', `${s.net}，${s.params.toLocaleString()} 個參數，${s.device}`]);
  if (s.sims) rows.push(['每步模擬', `${s.sims} 次`]);
  if (s.resign != null) {
    const [fp, n] = s.resign_fp ?? [null, 0];
    rows.push(['認輸門檻', `${s.resign}，誤判 ${fp == null ? '–' : `${(fp * 100).toFixed(1)}%`}（${n} 盤）`]);
  }
  if (s.step != null) rows.push(['訓練步數', s.step.toLocaleString()]);
  if (s.positions != null) rows.push(['累計局面', s.positions.toLocaleString()]);
  if (s.buffer != null) rows.push(['訓練資料', `${s.buffer.toLocaleString()} 個局面`]);
  if (s.hours != null) rows.push(['累計時間', `${s.hours.toFixed(2)} 小時`]);
  rows.push(['下完', `${(s.games ?? 0).toLocaleString()} 盤`]);
  rows.push(['每小時盤數', s.games_per_hour == null ? '–' : Math.round(s.games_per_hour).toLocaleString()]);
  if (s.recent_games != null) rows.push(['最近', `${games} 盤的比例`]);
  rows.push(['平均步數', s.avg_plies == null ? '–' : s.avg_plies.toFixed(1)]);
  rows.push(...Object.entries(WINNERS).map(([k, name]) => [name, pct(s.winners[k] ?? 0, games)]));
  rows.push(...Object.entries(REASONS).map(([k, name]) => [name, pct(s.reasons[k] ?? 0, games)]));
  document.getElementById('stats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

// 折線圖：series = [{ name, color, points: [[x, y], …] }]
function lineChart(title, series, { yMin, yMax, percent = false, digits = 2, xName }) {
  const W = 300, H = 140, L = 36, R = 8, T = 8, B = 22;
  const all = series.flatMap(s => s.points);
  if (!all.length) return '';
  const xs = all.map(p => p[0]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 1e-9);
  const ys = all.map(p => p[1]);
  const y0 = yMin ?? Math.min(...ys), y1 = yMax ?? Math.max(...ys, y0 + 1e-9);
  const sx = x => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const sy = y => T + (1 - (y - y0) / (y1 - y0 || 1)) * (H - T - B);
  const fmt = y => (percent ? `${Math.round(y * 100)}%` : y.toLocaleString(undefined, { maximumFractionDigits: digits }));
  const fmtX = x => (Math.abs(x) >= 1000 ? `${(x / 1000).toFixed(1)}k` : x.toFixed(x < 10 ? 2 : 0));
  const lines = series.filter(s => s.points.length).map(s => {
    const d = s.points.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(' ');
    const dots = s.points.length < 40
      ? s.points.map(([x, y]) => `<circle cx="${sx(x).toFixed(1)}" cy="${sy(y).toFixed(1)}" r="2.5" fill="${s.color}"/>`).join('')
      : '';
    return `<polyline points="${d}" fill="none" stroke="${s.color}" stroke-width="1.8"/>${dots}`;
  }).join('');
  const legend = series.filter(s => s.points.length).map(s => {
    const last = s.points[s.points.length - 1][1];
    return `<span><i style="background:${s.color}"></i>${s.name} ${fmt(last)}</span>`;
  }).join('');
  return `<section class="chart"><h3>${title}</h3>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}">
      <line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" class="axis"/>
      <line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" class="axis"/>
      <text x="${L - 4}" y="${T + 8}" text-anchor="end">${fmt(y1)}</text>
      <text x="${L - 4}" y="${H - B}" text-anchor="end">${fmt(y0)}</text>
      <text x="${L}" y="${H - 6}">${fmtX(x0)}</text>
      <text x="${W - R}" y="${H - 6}" text-anchor="end">${fmtX(x1)} ${xName}</text>
      ${lines}
    </svg><div class="legend">${legend}</div></section>`;
}

function showCurves(c) {
  const el = document.getElementById('curves');
  if (!c) {
    el.innerHTML = '';
    return;
  }
  const css = getComputedStyle(document.documentElement);
  const color = name => css.getPropertyValue(name).trim() || '#888';
  const evals = c.eval ?? [];
  const pick = key => evals.filter(e => e[key] != null).map(e => [e.hours, e[key]]);
  el.innerHTML = [
    lineChart('勝率與命中率', [
      { name: '對亂走', color: color('--accent'), points: pick('vs_random') },
      { name: '對只算子力', color: color('--danger'), points: pick('vs_material') },
      { name: '對上一版', color: color('--muted'), points: pick('vs_prev') },
      { name: '一步殺', color: color('--ok'), points: pick('mate1') },
      { name: '王后殺王', color: color('--ok'), points: pick('kqk') },
      { name: '城堡殺王', color: color('--muted'), points: pick('krk') },
    ], { yMin: 0, yMax: 1, percent: true, xName: '小時' }),
    lineChart('Elo', [
      { name: '累計（對上一版）', color: color('--accent'), points: pick('elo') },
      { name: '對只算子力', color: color('--danger'), points: pick('elo_material') },
    ], { digits: 0, xName: '小時' }),
    lineChart('損失', [
      { name: '策略 KL', color: color('--accent'), points: (c.loss ?? []).map(p => [p[0], p[1]]) },
      { name: '價值', color: color('--danger'), points: (c.loss ?? []).map(p => [p[0], p[2]]) },
    ], { yMin: 0, xName: '步' }),
    lineChart('每小時盤數', [
      { name: '每小時', color: color('--ok'), points: c.speed ?? [] },
    ], { yMin: 0, digits: 0, xName: '小時' }),
  ].join('');
}

const conn = document.getElementById('conn');
const events = new EventSource('/events');
events.onopen = () => { conn.textContent = '已連線'; conn.classList.remove('off'); };
events.onerror = () => { conn.textContent = '連線中斷，重試中…'; conn.classList.add('off'); };
events.onmessage = e => {
  const live = JSON.parse(e.data);
  document.title = `自我對弈・${live.run}`;
  live.boards.forEach(showBoard);
  showStats(live);
  showCurves(live.curves);
};
