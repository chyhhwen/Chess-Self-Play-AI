// 遮蔽檢查：關鍵音效在它發生的那一刻，有沒有被其他聲音蓋掉
import { SR } from './synth.mjs';
const BANDS = Array.from({ length: 22 }, (_, i) => 125 * 2 ** (i / 3)).filter(f => f < 14000);
/** 一段聲音在各個 1/3 八度頻帶的能量（dB），用 Goertzel 取幾個點加總太慢，改用 FFT */
function bands(b, t, dur, g) {
  const M = 4096, n = Math.max(1, Math.floor(dur * SR / (M / 2))), out = new Float64Array(BANDS.length);
  const re = new Float64Array(M), im = new Float64Array(M);
  for (let k = 0; k < n; k++) {
    const i0 = Math.round(t * SR) + k * M / 2;
    for (const c of [b.L, b.R]) {
      for (let i = 0; i < M; i++) { re[i] = (c[i0 + i] ?? 0) * g * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / M)); im[i] = 0; }
      fft(re, im, M);
      for (let j = 0; j < BANDS.length; j++) { const a = Math.max(1, Math.round(BANDS[j] * 2 ** (-1 / 6) * M / SR)), z = Math.max(a, Math.round(BANDS[j] * 2 ** (1 / 6) * M / SR)); for (let q = a; q <= z; q++) out[j] += re[q] ** 2 + im[q] ** 2; }
    }
  }
  return out.map(v => 10 * Math.log10(v / n + 1e-9));
}
function fft(re, im, M) {
  for (let i = 1, j = 0; i < M; i++) { let b = M >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let l = 2; l <= M; l <<= 1) for (let i = 0, h = l >> 1; i < M; i += l) for (let k = 0; k < h; k++) { const w = -2 * Math.PI * k / l, c = Math.cos(w), s = Math.sin(w), a = i + k, b = a + h, tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; }
}
/** parts：{名稱: [bus, 增益]}；events：[[說明, 時間, 長度]]。回報音效軌比其他所有軌大聲最多的三個頻帶 */
export function maskCheck(parts, events, key = 'sfx') {
  const bad = [];
  for (const [name, t, dur] of events) {
    const s = bands(parts[key][0], t, dur, parts[key][1]), rest = new Float64Array(BANDS.length);
    for (const [k, [b, g]] of Object.entries(parts)) if (k !== key) bands(b, t, dur, g).forEach((v, i) => { rest[i] += 10 ** (v / 10); });
    const d = [...s].map((v, i) => [v - 10 * Math.log10(rest[i] + 1e-9), BANDS[i], v]).filter(x => x[2] > Math.max(...s) - 30).sort((a, b) => b[0] - a[0]), top = d.slice(0, 3), m = top[Math.min(2, top.length - 1)][0];
    console.log(name.padEnd(12, '　'), `${t.toFixed(2)}s`.padStart(7), top.map(([v, f]) => `${f.toFixed(0)}Hz ${v > 0 ? '+' : ''}${v.toFixed(0)}`).join('  '), m < 0 ? (m < -5 ? '  ← 聽不到' : '  ← 偏小') : '');
    if (m < -5) bad.push(name);
  }
  return bad;
}
/** 手機喇叭（單聲道、沒有 250Hz 以下）聽起來的相對音量，和左右聲道的相關程度 */
export function phone(b, sections) {
  const rows = [], k = Math.exp(-2 * Math.PI * 250 / SR); let lp1 = 0, lp2 = 0, hp1 = 0;
  const m = new Float32Array(b.n);
  for (let i = 0; i < b.n; i++) { const x = (b.L[i] + b.R[i]) / 2; lp1 = x + (lp1 - x) * k; hp1 = x - lp1; lp2 = hp1 + (lp2 - hp1) * k; m[i] = hp1 - lp2; }
  for (const [n, a, z] of sections) { let e = 0, ll = 0, rr = 0, lr = 0; for (let i = Math.round(a * SR); i < Math.min(b.n, z * SR); i++) { e += m[i] ** 2; ll += b.L[i] ** 2; rr += b.R[i] ** 2; lr += b.L[i] * b.R[i]; } const c = (z - a) * SR; rows.push(`${n} ${(10 * Math.log10(e / c + 1e-12)).toFixed(0)}dB/${(lr / Math.sqrt(ll * rr + 1e-12)).toFixed(2)}`); }
  return rows;
}
