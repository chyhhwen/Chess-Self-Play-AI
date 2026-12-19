// 像素字：把 Cubic 11 取樣成原生點陣（12 px/em，一格一個像素），再用整數倍放大，邊緣永遠銳利。
import { clamp, seg, easeOut, rnd } from './math.js';

const K = 8, cache = new Map();
const probe = new OffscreenCanvas(16 * K, 16 * K), px = probe.getContext('2d', { willReadFrequently: true });

/** 一個字的點陣：{ w: 字寬（格）, on: [[x, y], …] }，y = 0 是字的最上面（上緣 9 格、下緣 2 格，共 12 列） */
export function glyph(ch) {
  if (cache.has(ch)) return cache.get(ch);
  px.font = `${12 * K}px "Cubic 11"`;
  px.textBaseline = 'alphabetic';
  px.clearRect(0, 0, 16 * K, 16 * K);
  px.fillStyle = '#fff';
  px.fillText(ch, 0, 10 * K);
  const d = px.getImageData(0, 0, 16 * K, 16 * K).data, on = [];
  for (let y = 0; y < 13; y++) for (let x = 0; x < 15; x++) {
    if (d[(((y + 0.5) * K | 0) * 16 * K + ((x + 0.5) * K | 0)) * 4 + 3] > 127) on.push([x, y]);
  }
  const w = ch === ' ' ? 5 : Math.round(px.measureText(ch).width / K);
  const g = { w, on };
  cache.set(ch, g);
  return g;
}
export const widthOf = (str, track = 0) => [...str].reduce((s, c) => s + glyph(c).w + track, -track - 1);

/** 整串字的點陣（二維陣列），做立體字用 */
export function bitmap(str) {
  const W = widthOf(str) + 1, rows = Array.from({ length: 13 }, () => new Array(W).fill(false));
  let x0 = 0;
  for (const c of str) {
    const g = glyph(c);
    for (const [x, y] of g.on) if (x0 + x < W) rows[y][x0 + x] = true;
    x0 += g.w;
  }
  return rows;
}

/**
 * 畫像素字。(x, y) 是整串字的左上角（align 是 'center'／'right' 時是上面的中間、右端），k 是一格幾個像素。
 * reveal(i, n) 回傳第 i 個字的 { a 透明度, dx, dy（格）, s 放大倍率 }
 */
export function draw(ctx, str, x, y, k, { align = 'left', color = '#f6efe0', alpha = 1, track = 0, reveal, shadow = 0, shadowColor = 'rgba(0,0,0,.55)', glow = 0, glowColor = color, colorOf } = {}) {
  const chars = [...str], W = widthOf(str, track) * k;
  let cx = align === 'center' ? x - W / 2 : align === 'right' ? x - W : x;
  cx = Math.round(cx); y = Math.round(y);
  const items = [];
  chars.forEach((c, i) => {
    const g = glyph(c), r = reveal?.(i, chars.length) ?? { a: 1 };
    if ((r.a ?? 1) > 0.003) items.push({ g, r, x: cx, c, i });
    cx += (g.w + track) * k;
  });
  const pass = (fill, ox, oy, blur) => {
    for (const { g, r, x: gx, c, i } of items) {
      const s = r.s ?? 1, kk = k * s, mx = gx + g.w * k / 2, my = y + 6 * k;
      ctx.globalAlpha = alpha * (r.a ?? 1);
      ctx.fillStyle = fill ?? colorOf?.(c, i) ?? color;
      if (blur) { ctx.shadowBlur = blur; ctx.shadowColor = glowColor; }
      ctx.beginPath();
      for (const [px0, py0] of g.on) {
        const ax = mx + (gx + px0 * k - mx) * s + (r.dx ?? 0) * k + ox, ay = my + (y + py0 * k - my) * s + (r.dy ?? 0) * k + oy;
        ctx.rect(s === 1 ? Math.round(ax) : ax, s === 1 ? Math.round(ay) : ay, kk + (s === 1 ? 0 : 0.35), kk + (s === 1 ? 0 : 0.35));
      }
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  };
  if (glow) pass(null, 0, 0, glow);
  if (shadow) pass(shadowColor, shadow * k, shadow * k, 0);
  pass(null, 0, 0, 0);
  ctx.globalAlpha = 1;
  return { x: align === 'center' ? x - W / 2 : align === 'right' ? x - W : x, w: W, h: 12 * k };
}

/** 一個字一個字打出來；t 是經過的秒數，gap 是每字間隔 */
export const typed = (t, gap = 0.07) => i => (t >= i * gap ? { a: 1, dy: t - i * gap < 0.05 ? -0.5 : 0 } : { a: 0 });
/** 從下面彈上來 */
export const rise = (t, gap = 0.035, dur = 0.3) => i => {
  const u = clamp((t - i * gap) / dur);
  return u <= 0 ? { a: 0 } : { a: clamp(u * 4), dy: (1 - easeOut(u, 4)) * 5 };
};
/** 重重蓋下來 */
export const slam = (t, gap = 0.04, dur = 0.16, from = 2.2) => i => {
  const u = clamp((t - i * gap) / dur);
  return u <= 0 ? { a: 0 } : { a: clamp(u * 3), s: 1 + (from - 1) * (1 - easeOut(u, 3)) };
};
/** 淡出：到 end 之前 dur 秒開始 */
export const out = (t, end, dur = 0.2) => 1 - seg(t, end - dur, end);

/** 畫成貼圖用的畫布（字放在 3D 場景裡、貓的後面） */
export function textCanvas(str, k, color) {
  const w = widthOf(str) * k, c = new OffscreenCanvas(w + 2 * k, 13 * k), x = c.getContext('2d');
  draw(x, str, k, 0, k, { color });
  return c;
}
export { rnd };
