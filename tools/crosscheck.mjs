// 交叉檢查：用 chess 網站的 js/game.js 重播 randgames 匯出的對局，每一步都跟 Rust 比（規劃文件第 6 節）。
//
//   node tools/crosscheck.mjs tools/out/games.jsonl [--site ../chess] [--jobs 4]
//
// chess.js 每秒只重播一千步左右，所以用 worker_threads 分給每個 CPU 核心（--jobs，預設全部核心），
// 每個 worker 讀整個檔案、只處理編號 % jobs 等於自己的那幾盤。
//
// 每盤檢查：
// - 每個局面（含起始局面）：網站 Game 的 FEN + chess.js 的合法走法清單，算出的檢查碼跟 Rust 的一樣
// - 每一步：網站的 Game.move() 接受這步；走之前網站沒有判定結束、也還不能要求和棋
// - 最後：結束原因、勝方一樣。網站的「可以要求和棋」（三次重複、100 個半回合）當作訓練時的和棋結束，
//   步數上限（網站沒有）當作截斷
// 網站的位置從 config.toml 的 chess_site 讀，--site 可以蓋過。
import { createReadStream, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function sitePath(siteArg) {
  if (siteArg) return resolve(siteArg);
  const conf = readFileSync(join(root, 'config.toml'), 'utf8');
  const m = conf.match(/^\s*chess_site\s*=\s*"([^"]*)"/m);
  if (!m) throw new Error('config.toml 裡沒有 chess_site');
  return resolve(root, m[1]);
}

/** FNV-1a 32 位元，跟 src/bin/randgames.rs 的一樣 */
function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// chess.js 的 moves({ verbose: true }) 會替每一步算前後的 FEN，重播幾萬盤太慢；
// 這裡直接用它內部的 _moves()（0x88 格子編號），只轉成 UCI。工具專用，chess.js 改版要跟著看
const square = i => 'abcdefgh'[i & 15] + (8 - (i >> 4));
const check = (game, chess) => {
  const legal = chess._moves({ legal: true }).map(m => square(m.from) + square(m.to) + (m.promotion ?? '')).sort();
  return fnv1a(`${game.fen}|${legal.join(',')}`);
};

/** 網站對這個局面的判定，換成訓練規則：自動結束 > 可以要求和棋 > 步數上限 */
function siteOutcome(game, maxPlies) {
  if (game.over) return game.result;
  const claim = game.claimable();
  if (claim) return { winner: null, reason: claim };
  if (game.ply >= maxPlies) return { winner: null, reason: 'truncated' };
  return null;
}

async function replay({ site, input, shard, jobs }) {
  const { Game } = await import(pathToFileURL(join(site, 'js/game.js')).href);
  const { Chess } = await import(pathToFileURL(join(site, 'vendor/chess.js')).href);
  const stats = { games: 0, plies: 0, reasons: {}, winners: { w: 0, b: 0, draw: 0 }, special: {} };
  const bump = (o, k) => { o[k] = (o[k] ?? 0) + 1; };
  const mismatches = [];
  let index = -1;

  for await (const line of createInterface({ input: createReadStream(input) })) {
    if (!line.trim() || ++index % jobs !== shard) continue;
    const rec = JSON.parse(line);
    const n = index;
    stats.games++;
    const fail = msg => mismatches.push(`第 ${n} 盤：${msg}`);
    const game = new Game(rec.fen ? { fen: rec.fen } : {});
    const chess = new Chess(rec.fen ?? undefined);
    let ok = true;
    if (check(game, chess) !== rec.check[0]) { fail('起始局面的 FEN 或合法走法不同'); ok = false; }
    for (let i = 0; ok && i < rec.moves.length; i++) {
      const uci = rec.moves[i];
      if (siteOutcome(game, rec.max_plies)) { fail(`第 ${i + 1} 步之前網站已經判定結束：${JSON.stringify(siteOutcome(game, rec.max_plies))}`); ok = false; break; }
      if (!game.move(uci)) { fail(`第 ${i + 1} 步 ${uci} 網站判定不合法（${game.fen}）`); ok = false; break; }
      const m = chess.move(uci);
      if (m.isKingsideCastle() || m.isQueensideCastle()) bump(stats.special, '入堡');
      if (m.isEnPassant()) bump(stats.special, '吃過路兵');
      if (m.promotion) bump(stats.special, m.promotion === 'q' ? '升皇后' : '低升變');
      if (check(game, chess) !== rec.check[i + 1]) { fail(`第 ${i + 1} 步 ${uci} 之後 FEN 或合法走法不同（網站：${game.fen}）`); ok = false; }
      stats.plies++;
    }
    if (!ok) continue;
    const got = siteOutcome(game, rec.max_plies);
    if (!got || got.reason !== rec.reason || (got.winner ?? null) !== rec.winner) {
      fail(`結束不同：Rust ${rec.reason}/${rec.winner}，網站 ${JSON.stringify(got)}`);
      continue;
    }
    bump(stats.reasons, rec.reason);
    stats.winners[rec.winner ?? 'draw']++;
  }
  return { ...stats, mismatches };
}

if (isMainThread) {
  const args = process.argv.slice(2);
  const flag = name => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : null; };
  const site = sitePath(flag('--site'));
  const jobs = Number(flag('--jobs')) || availableParallelism();
  const input = resolve(args[0] ?? join(root, 'tools/out/games.jsonl'));
  const started = Date.now();
  const parts = await Promise.all(Array.from({ length: jobs }, (_, shard) => new Promise((ok, fail) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { site, input, shard, jobs } });
    w.once('message', ok);
    w.once('error', fail);
  })));
  const total = { games: 0, plies: 0, reasons: {}, winners: { w: 0, b: 0, draw: 0 }, special: {}, mismatches: [] };
  const add = (into, from) => { for (const [k, v] of Object.entries(from)) into[k] = (into[k] ?? 0) + v; };
  for (const p of parts) {
    total.games += p.games;
    total.plies += p.plies;
    add(total.reasons, p.reasons);
    add(total.winners, p.winners);
    add(total.special, p.special);
    total.mismatches.push(...p.mismatches);
  }
  const secs = (Date.now() - started) / 1000;
  console.log(`網站：${site}`);
  console.log(`重播 ${total.games} 盤、${total.plies} 個半回合，${secs.toFixed(1)} 秒（${jobs} 個 worker）`);
  console.log(`結束原因：${JSON.stringify(total.reasons)}`);
  console.log(`勝負：${JSON.stringify(total.winners)}`);
  console.log(`特殊走法：${JSON.stringify(total.special)}`);
  console.log(`不一致：${total.mismatches.length} 盤`);
  for (const m of total.mismatches.slice(0, 20)) console.log(`  ${m}`);
  process.exit(total.mismatches.length ? 1 : 0);
} else {
  parentPort.postMessage(await replay(workerData));
}
