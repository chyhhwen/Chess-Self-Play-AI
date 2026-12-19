// 合成器：全部的聲音都從這裡算出來，沒有用任何取樣。48 kHz、單聲道算好再擺進立體聲的軌道。
export const SR = 48000;
const TAU = Math.PI * 2;
/** 固定種子的亂數，每次算出來都一樣 */
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const NAMES = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
export const midi = n => { if (typeof n === 'number') return n; const m = /^([A-G][#b]?)(-?\d)$/.exec(n); return NAMES[m[1]] + 12 * (Number(m[2]) + 1); };
export const hz = n => 440 * 2 ** ((midi(n) - 69) / 12);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const buf = s => new Float32Array(Math.max(1, Math.ceil(s * SR)));

/** 狀態變數濾波器（TPT），截止頻率可以一直變 */
export class SVF {
  constructor(fc = 1000, q = 0.707) { this.a = 0; this.b = 0; this.set(fc, q); }
  set(fc, q = 0.707) { const g = Math.tan(Math.PI * clamp(fc, 10, SR * 0.46) / SR), k = 1 / q; this.k = k; this.a1 = 1 / (1 + g * (g + k)); this.a2 = g * this.a1; this.a3 = g * this.a2; return this; }
  run(x) { const v3 = x - this.b, v1 = this.a1 * this.a + this.a2 * v3, v2 = this.b + this.a2 * this.a + this.a3 * v3; this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b; this.bp = v1 * this.k; this.hp = x - this.k * v1 - v2; return v2; }
}
const blep = (t, dt) => { if (t < dt) { t /= dt; return t + t - t * t - 1; } if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; } return 0; };

/** 立體聲軌 */
export class Bus {
  constructor(sec) { this.n = Math.ceil(sec * SR); this.L = new Float32Array(this.n); this.R = new Float32Array(this.n); }
  /** 把一段單聲道放進來；t 秒、g 音量、pan -1～1 */
  put(t, x, g = 1, pan = 0) {
    const i0 = Math.round(t * SR), a = (clamp(pan, -1, 1) + 1) * Math.PI / 4, l = Math.cos(a) * Math.SQRT2 * g, r = Math.sin(a) * Math.SQRT2 * g;
    for (let i = Math.max(0, -i0), e = Math.min(x.length, this.n - i0); i < e; i++) { this.L[i0 + i] += x[i] * l; this.R[i0 + i] += x[i] * r; }
  }
  mix(b, g = 1) { for (let i = 0; i < this.n; i++) { this.L[i] += b.L[i] * g; this.R[i] += b.R[i] * g; } return this; }
  /** 每個取樣乘上 fn(秒)；fn 每 32 個取樣算一次 */
  shape(fn) { let a = fn(0); for (let i = 0; i < this.n; i += 32) { const b = fn((i + 32) / SR), e = Math.min(32, this.n - i); for (let j = 0; j < e; j++) { const g = a + (b - a) * j / 32; this.L[i + j] *= g; this.R[i + j] *= g; } a = b; } return this; }
  /** 兩聲道各過一個濾波器；fc 可以是秒的函數 */
  filter(type, fc, q = 0.707) {
    for (const c of [this.L, this.R]) {
      const f = new SVF(typeof fc === 'function' ? fc(0) : fc, q);
      for (let i = 0; i < this.n; i++) { if (typeof fc === 'function' && i % 32 === 0) f.set(fc(i / SR), q); const lp = f.run(c[i]); c[i] = type === 'lp' ? lp : type === 'hp' ? f.hp : f.bp; }
    }
    return this;
  }
  /** 低頻或高頻增減（架式等化） */
  shelf(type, fc, db) {
    const k = 10 ** (db / 20) - 1;
    for (const c of [this.L, this.R]) { const f = new SVF(fc, 0.6); for (let i = 0; i < this.n; i++) { const lp = f.run(c[i]); c[i] += (type === 'low' ? lp : f.hp) * k; } }
    return this;
  }
}

/* ═══ 有音高的樂器：回傳單聲道 ═══ */
/** 音樂盒／鐘琴：幾個各自衰減的正弦波 */
export function bell(f, { decay = 1.3, bright = 1, attack = 0.0015 } = {}) {
  const x = buf(decay * 5), P = [[1, 1, 1], [2, 0.16 * bright, 0.6], [3.01, 0.09 * bright, 0.4], [6.27, 0.2 * bright, 0.09], [9.4, 0.05 * bright, 0.05]].filter(p => p[0] * f < 17000);
  for (const [r, a, d] of P) { const w = TAU * f * r / SR, k = Math.exp(-1 / (decay * d * SR)); let e = a; for (let i = 0; i < x.length; i++) { x[i] += Math.sin(w * i) * e; e *= k; } }
  for (let i = 0, n = attack * SR; i < n; i++) x[i] *= i / n;
  return fadeEnd(x, 0.06);
}
/** 木琴 */
export function marimba(f, { decay = 0.32 } = {}) {
  const x = buf(decay * 4), P = [[1, 1, 1], [3.93, 0.3, 0.32], [9.2, 0.1, 0.12]].filter(p => p[0] * f < 16000);
  for (const [r, a, d] of P) { const w = TAU * f * r / SR, k = Math.exp(-1 / (decay * d * SR)); let e = a; for (let i = 0; i < x.length; i++) { x[i] += Math.sin(w * i) * e; e *= k; } }
  for (let i = 0; i < 48; i++) x[i] *= i / 48;
  return fadeEnd(x, 0.04);
}
/** 撥弦（Karplus–Strong）：decay 短就是撥奏 */
export function pluck(f, { decay = 0.5, bright = 0.5, seed = 1, body = true } = {}) {
  const S = 0.5 - bright * 0.4, P = SR / f - S, N = Math.floor(P), fr = P - N, M = N + 2;     // 迴路裡的低通本身延遲 S 個取樣
  const r = rng(seed * 7919 + Math.round(f)), x = buf(Math.min(4, decay * 2.6)), d = new Float32Array(M), lp = new SVF(lerp(900, 9000, bright) + f, 0.7);
  let m = 0;
  for (let i = 0; i < M; i++) m += d[i] = lp.run(r() * 2 - 1);
  for (let i = 0; i < M; i++) d[i] -= m / M;
  const g = 0.001 ** (1 / (decay * f));                                  // decay 秒之後小 60 dB
  let w = 0, z = 0;
  for (let i = 0; i < x.length; i++) {
    const y = lerp(d[(w + M - N) % M], d[(w + M - N - 1) % M], fr);
    x[i] = y; d[w] = g * lerp(y, z, S); z = y; w = (w + 1) % M;
  }
  if (body) { const b1 = new SVF(280, 2.2), b2 = new SVF(620, 2.5); for (let i = 0; i < x.length; i++) { b1.run(x[i]); b2.run(x[i]); x[i] = x[i] * 0.7 + b1.bp * 0.5 + b2.bp * 0.35; } }
  for (let i = 0; i < 40; i++) x[i] *= i / 40;
  return fadeEnd(x, 0.02);
}
const adsr = (t, dur, a, d, s, r) => (t < a ? t / a : t < dur ? s + (1 - s) * Math.exp(-(t - a) / d) : (s + (1 - s) * Math.exp(-(dur - a) / d)) * Math.exp(-(t - dur) / r));
/** 鋸齒波疊起來（回傳左右兩條）：和弦、鋪底 */
export function supersaw(f, dur, { voices = 7, spread = 10, a = 0.01, d = 0.2, s = 0.6, r = 0.12, fc = () => 4000, q = 0.8, seed = 1 } = {}) {
  const L = buf(dur + r * 5), R = buf(dur + r * 5), rn = rng(seed * 131 + Math.round(f * 10));
  for (let v = 0; v < voices; v++) {
    const c = voices > 1 ? (v / (voices - 1)) * 2 - 1 : 0, dt = f * 2 ** (c * spread / 1200) / SR; let p = rn();
    const pn = (c * 0.8 + 1) * Math.PI / 4, gl = Math.cos(pn) / Math.sqrt(voices), gr = Math.sin(pn) / Math.sqrt(voices);
    for (let i = 0; i < L.length; i++) { const y = 2 * p - 1 - blep(p, dt); L[i] += y * gl; R[i] += y * gr; p += dt; if (p >= 1) p -= 1; }
  }
  for (const x of [L, R]) { const l1 = new SVF(fc(0), q); for (let i = 0; i < x.length; i++) { const t = i / SR; if (i % 16 === 0) l1.set(fc(t), q); x[i] = l1.run(x[i]) * adsr(t, dur, a, d, s, r); } }
  return [L, R];
}
/** 方波主音：一點顫音，聽起來像老遊戲機但柔一點 */
export function chip(f, dur, { duty = 0.25, a = 0.004, d = 0.15, s = 0.55, r = 0.06, vib = 0.004, fc = 5200, glide = 0 } = {}) {
  const x = buf(dur + r * 5), lp = new SVF(fc, 0.7); let p = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR, v = 1 + vib * Math.sin(TAU * 5.6 * t) * clamp((t - 0.12) * 6) + glide * Math.exp(-t * 60), dt = f * v / SR;
    x[i] = lp.run((p < duty ? 1 : -1) + blep(p, dt) - blep((p - duty + 1) % 1, dt) - (2 * duty - 1)) * adsr(t, dur, a, d, s, r);
    p += dt; if (p >= 1) p -= 1;
  }
  return x;
}
/** 低音：鋸齒＋正弦，濾波器一打就關 */
export function bass(f, dur, { open = 900, close = 180, k = 14, sub = 0.8, drive = 1.6, r = 0.03 } = {}) {
  const x = buf(dur + r * 6), l1 = new SVF(open, 1.1), l2 = new SVF(open, 0.7); let p = 0, ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR, dt = f / SR; if (i % 16 === 0) { const c = close + (open - close) * Math.exp(-t * k); l1.set(c, 1.1); l2.set(c * 1.3, 0.7); }
    const y = l2.run(l1.run(2 * p - 1 - blep(p, dt))) * 0.8 + Math.sin(ph) * sub;
    x[i] = Math.tanh(y * drive) / Math.tanh(drive) * adsr(t, dur, 0.004, 0.3, 0.75, r);
    p += dt; if (p >= 1) p -= 1; ph += TAU * dt;
  }
  return x;
}
/** 弱音器小號的「哇哇」：失敗的音效 */
export function wah(f, dur, { vib = 0, drop = 0 } = {}) {
  const x = buf(dur + 0.25), b1 = new SVF(800, 2.6), lp = new SVF(3200, 0.7); let p = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR, u = clamp(t / dur), dt = f * (1 + vib * Math.sin(TAU * 5.2 * t) * clamp(t * 5) - drop * u * u) / SR;
    if (i % 16 === 0) b1.set(420 + 900 * Math.sin(Math.PI * clamp(u * 1.15)) ** 1.4, 2.4);
    const y = 2 * p - 1 - blep(p, dt); b1.run(y);
    x[i] = lp.run(b1.bp * 1.3 + y * 0.22) * adsr(t, dur, 0.025, 0.4, 0.8, 0.06); p += dt; if (p >= 1) p -= 1;
  }
  return x;
}
/** 喵：聲帶是一串泛音，每個泛音的大小由嘴型（共振峰）決定。f 是唱的那個音 */
export function meow(f, dur = 0.42, { rise = 0.22, fall = 0.28, seed = 1, breath = 0.04 } = {}) {
  const x = buf(dur + 0.05), rn = rng(seed), H = 22, ph = new Float64Array(H + 1), amp = new Float64Array(H + 1), tgt = new Float64Array(H + 1), hp = new SVF(2600, 0.8);
  const F = u => { const a = clamp(u / 0.3), b = clamp((u - 0.35) / 0.65); return [[lerp(lerp(420, 1000, a), 480, b), 130], [lerp(lerp(2500, 1900, a), 1000, b), 190], [lerp(3400, 2900, u), 320]]; };
  for (let i = 0; i < x.length; i++) {
    const t = i / SR, u = clamp(t / dur), fr = f * (1 - rise * (1 - clamp(u / 0.28)) ** 2 - fall * clamp((u - 0.55) / 0.45) ** 1.6) * (1 + 0.009 * Math.sin(TAU * 6.3 * t));
    if (i % 48 === 0) { const fm = F(u), m = clamp(u / 0.14); for (let k = 1; k <= H; k++) { const q = k * fr; let h = 0.05; if (q < 11000) for (const [c, w] of fm) h += 1 / (1 + ((q - c) / w) ** 2) * (c > 3000 ? 0.35 : c > 1400 ? 0.7 : 1); else h = 0; tgt[k] = h * k ** -0.75 * (k > 2 ? m : 1); } }
    let s = 0;
    for (let k = 1; k <= H; k++) { amp[k] += (tgt[k] - amp[k]) * 0.01; ph[k] += TAU * k * fr / SR; s += Math.sin(ph[k]) * amp[k]; }
    const e = Math.sin(Math.PI * clamp(u / 0.18) / 2) ** 1.5 * Math.cos(Math.PI / 2 * clamp((u - 0.62) / 0.38)) ** 1.3; hp.run(rn() * 2 - 1);
    x[i] = (s * 0.6 + hp.bp * breath) * e;
  }
  return x;
}

/* ═══ 鼓 ═══ */
export function kick({ f0 = 47, sweep = 135, k = 36, decay = 7.5, drive = 1.8, click = 0.35 } = {}) {
  const x = buf(0.6), r = rng(3); let p = 0;
  for (let i = 0; i < x.length; i++) { const t = i / SR; p += TAU * (f0 + sweep * Math.exp(-t * k)) / SR; x[i] = Math.tanh(Math.sin(p) * Math.exp(-t * decay) * drive) / Math.tanh(drive) + (r() * 2 - 1) * Math.exp(-t * 420) * click; }
  return fadeEnd(x);
}
function fadeEnd(x, s = 0.01) { const n = Math.min(x.length, Math.round(s * SR)); for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n; return x; }
/** 通用的雜訊聲：env(t) 音量、type 濾波器種類、fc(t) 頻率 */
export function noise(dur, { env, type = 'bp', fc = () => 2000, q = 0.8, seed = 1 } = {}) {
  const x = buf(dur), r = rng(seed * 97 + 5), f = new SVF(fc(0), q), g = new SVF(fc(0), q);
  for (let i = 0; i < x.length; i++) { const t = i / SR; if (i % 16 === 0) { f.set(fc(t), q); g.set(fc(t), q); } const lp = f.run(r() * 2 - 1), y = type === 'lp' ? lp : type === 'hp' ? f.hp : f.bp; x[i] = (type === 'bp' ? y : type === 'lp' ? g.run(y) : (g.run(y), g.hp)) * env(t); }
  return fadeEnd(x, 0.004);
}
const add = (...xs) => { const o = new Float32Array(Math.max(...xs.map(x => x.length))); for (const x of xs) for (let i = 0; i < x.length; i++) o[i] += x[i]; return o; };
const gain = (x, g) => { for (let i = 0; i < x.length; i++) x[i] *= g; return x; };
/** 一個會衰減、音高可以滑的正弦 */
export function sine(dur, f, env) { const x = buf(dur); let p = 0; for (let i = 0; i < x.length; i++) { const t = i / SR; p += TAU * (typeof f === 'function' ? f(t) : f) / SR; x[i] = Math.sin(p) * env(t); } return fadeEnd(x, 0.003); }
export const snare = ({ seed = 1, tone = 1, len = 1 } = {}) => add(gain(noise(0.4, { env: t => Math.exp(-t * 19 / len), type: 'hp', fc: () => 1700, seed }), 0.55), gain(noise(0.3, { env: t => Math.exp(-t * 34 / len), type: 'bp', fc: () => 3400, q: 0.6, seed: seed + 9 }), 0.5), gain(sine(0.25, t => 188 + 90 * Math.exp(-t * 60), t => Math.exp(-t * 26)), 0.65 * tone), gain(sine(0.2, 331, t => Math.exp(-t * 34)), 0.3 * tone));
export const clap = ({ seed = 1 } = {}) => noise(0.4, { env: t => { let e = 0; for (const [d, k, g] of [[0, 190, 0.8], [0.011, 190, 0.7], [0.022, 190, 0.8], [0.032, 17, 0.75]]) if (t >= d) e = Math.max(e, g * Math.exp(-(t - d) * k)); return e; }, type: 'bp', fc: () => 1350, q: 0.9, seed });
export const hat = ({ open = false, seed = 1 } = {}) => noise(open ? 0.35 : 0.09, { env: t => Math.exp(-t * (open ? 13 : 62)), type: 'hp', fc: () => 8200, seed });
export const shaker = ({ seed = 1 } = {}) => noise(0.1, { env: t => Math.sin(Math.PI * clamp(t / 0.075)) ** 2, type: 'bp', fc: () => 6800, q: 0.8, seed });
export const snap = ({ seed = 1 } = {}) => add(noise(0.16, { env: t => Math.exp(-t * 55), type: 'bp', fc: () => 2300, q: 2.4, seed }), gain(noise(0.02, { env: t => Math.exp(-t * 260), type: 'hp', fc: () => 4500, seed: seed + 2 }), 0.5));
export function crash({ decay = 1.7, seed = 1 } = {}) {
  const x = gain(noise(decay * 2.6, { env: t => Math.exp(-t / decay * 2.1) * (0.75 + 0.25 * Math.exp(-t * 16)), type: 'hp', fc: t => 3600 + 1800 * Math.exp(-t * 3), seed }), 0.75), m = new SVF(5200, 0.8);
  const F = [3171, 4216, 5123, 5870, 7041, 8633, 9871], w = F.map(f => TAU * f / SR);
  for (let i = 0; i < x.length; i++) { let s = 0; for (let k = 0; k < w.length; k++) s += Math.sign(Math.sin(w[k] * i * (1 + k * 0.0007))); m.run(s / F.length); x[i] += m.hp * 0.13 * Math.exp(-i / SR / decay * 2.8); }
  return fadeEnd(x, 0.1);
}
/** 預告片的重擊：很低的正弦往下掉，加一團悶悶的雜訊 */
export function boom({ f = 38, sweep = 75, len = 1.6, drive = 2.2, air = 0.5, seed = 1 } = {}) {
  const x = buf(len * 1.6), r = rng(seed), l = new SVF(420, 0.7); let p = 0;
  for (let i = 0; i < x.length; i++) { const t = i / SR; p += TAU * (f + sweep * Math.exp(-t * 15)) / SR; if (i % 16 === 0) l.set(120 + 2600 * Math.exp(-t * 22), 0.7); x[i] = Math.tanh(Math.sin(p) * Math.exp(-t * 3.1 / len) * drive) * 0.8 + l.run(r() * 2 - 1) * Math.exp(-t * 7) * air; }
  return fadeEnd(x, 0.2);
}
export const tom = (f = 110, { decay = 8, seed = 1 } = {}) => add(sine(0.6, t => f * (1 + 0.65 * Math.exp(-t * 26)), t => Math.exp(-t * decay)), gain(noise(0.09, { env: t => Math.exp(-t * 60), type: 'lp', fc: () => 2200, seed }), 0.55));

/* ═══ 音效 ═══ */
/** 木頭棋子放到棋盤上 */
export function knock(seed = 1, { pitch = 1, hard = 1 } = {}) {
  const r = rng(seed * 31 + 7), j = () => 1 + (r() - 0.5) * 0.12;
  return add(sine(0.16, 560 * pitch * j(), t => Math.exp(-t * 46) * 0.9), sine(0.1, 1390 * pitch * j(), t => Math.exp(-t * 78) * 0.5), sine(0.06, 2720 * pitch * j(), t => Math.exp(-t * 130) * 0.28), sine(0.14, t => 165 * pitch * (1 + 0.4 * Math.exp(-t * 90)), t => Math.exp(-t * 38) * 0.6), gain(noise(0.018, { env: t => Math.exp(-t * 330), type: 'hp', fc: () => 1900, seed }), 0.5 * hard));
}
/** 空氣掃過去。peak 是最大聲的時間點（比例） */
export const whoosh = (dur, { lo = 300, hi = 3200, peak = 0.55, q = 0.9, seed = 1 } = {}) => noise(dur, { env: t => { const u = t / dur; return (u < peak ? (u / peak) ** 2.2 : ((1 - u) / (1 - peak)) ** 1.8); }, fc: t => { const u = t / dur; return lo + (hi - lo) * (u < peak ? (u / peak) ** 1.6 : ((1 - u) / (1 - peak)) ** 0.9); }, q, seed });
/** 越來越高的鋪墊 */
export const riser = (dur, { lo = 400, hi = 9000, seed = 1 } = {}) => add(noise(dur, { env: t => (t / dur) ** 2.4, fc: t => lo * (hi / lo) ** (t / dur), q: 1.1, seed }), gain(sine(dur, t => 110 * 2 ** (3 * (t / dur) ** 1.5), t => (t / dur) ** 2.6), 0.22));
/** 倒著放的銅鈸 */
export function reverse(dur, seed = 1) { const c = crash({ decay: dur * 0.62, seed }).slice(0, Math.round(dur * SR)).reverse(); for (let i = 0; i < 200; i++) c[c.length - 1 - i] *= i / 200; return c; }
export const pop = (f = 420) => add(sine(0.11, t => f * (1 + 1.5 * clamp(t / 0.05)), t => Math.sin(Math.PI * clamp(t / 0.012) / 2) * Math.exp(-t * 34)), gain(noise(0.01, { env: t => Math.exp(-t * 500), type: 'hp', fc: () => 1500 }), 0.25));
export const blink = () => add(sine(0.03, 1900, t => Math.exp(-t * 170)), (() => { const y = buf(0.09), b = sine(0.03, 2700, t => Math.exp(-t * 170)); y.set(b, Math.round(0.052 * SR)); return y; })());
/** 彈簧：跳一下 */
export const boing = (f = 300, dur = 0.26) => sine(dur, t => f * (1 + 0.9 * t / dur) * (1 + 0.1 * Math.sin(TAU * 26 * t) * Math.exp(-t * 9)), t => Math.sin(Math.PI * clamp(t / 0.015) / 2) * Math.exp(-t * 13));
/** 亮晶晶 */
export const sparkle = (dur, n, seed = 1, lo = 84, hi = 108) => { const r = rng(seed), x = buf(dur + 1.2), S = [0, 2, 4, 7, 9]; for (let i = 0; i < n; i++) { const m = lo + (hi - lo) * (i / n) + r() * 5, k = Math.round(m / 12) * 12 + S[Math.floor(r() * 5)], b = bell(hz(Math.min(k, 112)), { decay: 0.22 + r() * 0.2, bright: 0.5 }), i0 = Math.round((i / n * dur + r() * 0.03) * SR); for (let j = 0; j < b.length && i0 + j < x.length; j++) x[i0 + j] += b[j] * (0.35 + r() * 0.4); } return fadeEnd(x, 0.05); };
/** 金屬掉在地上：皇冠 */
export const ting = (pitch = 1, decay = 0.5) => { const P = [[1830, 1, 1], [2957, 0.62, 0.8], [4471, 0.5, 0.55], [6212, 0.32, 0.4], [8030, 0.2, 0.3]]; return add(...P.map(([f, a, d]) => sine(decay * 4, f * pitch, t => a * Math.exp(-t / (decay * d)))), gain(noise(0.008, { env: t => Math.exp(-t * 600), type: 'hp', fc: () => 4000 }), 0.8)); };
/** 抓麻繩、紙箱摩擦、石頭在桌上被推：很多小顆粒 */
export const scrape = (dur, { fc = 2400, q = 1.2, rate = 90, seed = 1, shape = u => Math.sin(Math.PI * u) } = {}) => { const r = rng(seed * 11 + 3); let g = 1; return noise(dur, { env: t => { if (r() < rate / SR) g = 0.25 + r() * 1.1; g += (0.35 - g) * 0.0012; return g * shape(clamp(t / dur)); }, fc: t => fc * (1 + 0.25 * Math.sin(t * 40)), q, seed }); };
/** 往下滑的哨音：東西掉下去 */
export const slide = (dur, f0 = 1500, f1 = 420) => add(sine(dur, t => f0 * (f1 / f0) ** (t / dur) * (1 + 0.012 * Math.sin(TAU * 7 * t)), t => Math.sin(Math.PI / 2 * clamp(t / 0.03)) * (1 - 0.35 * t / dur)), gain(sine(dur, t => 2 * f0 * (f1 / f0) ** (t / dur), t => Math.sin(Math.PI / 2 * clamp(t / 0.03))), 0.16));
export { add as layer, gain, buf, clamp, lerp, fadeEnd };

/* ═══ 空間 ═══ */
/** 殘響：八條互相餵來餵去的延遲線。吃一條立體聲、吐一條立體聲 */
export function reverb(src, { time = 2, size = 1, damp = 5200, pre = 0.012, lowcut = 160 } = {}) {
  const out = new Bus(src.n / SR), LEN = [1557, 1861, 2053, 2251, 2473, 2699, 2903, 3163].map(v => Math.round(v * size)), D = LEN.map(v => new Float32Array(v)), P = new Int32Array(8), Z = new Float64Array(8);
  const G = LEN.map(v => 0.001 ** (v / (time * SR))), c = Math.exp(-TAU * damp / SR), pd = Math.round(pre * SR), o = new Float64Array(8);
  const hl = new SVF(lowcut, 0.7), hr = new SVF(lowcut, 0.7), ap = [[347, 0.62], [113, 0.6], [521, 0.55]].map(([n, g]) => [new Float32Array(Math.round(n * size)), new Float32Array(Math.round((n + 24) * size)), g]), ai = new Int32Array(3), aj = new Int32Array(3);
  for (let i = 0; i < src.n; i++) {
    let l = i >= pd ? src.L[i - pd] : 0, r = i >= pd ? src.R[i - pd] : 0; hl.run(l); hr.run(r); l = hl.hp; r = hr.hp;
    for (let k = 0; k < 3; k++) { const [a, b, g] = ap[k]; let d = a[ai[k]], y = d - g * l; a[ai[k]] = l + g * y; l = y; ai[k] = (ai[k] + 1) % a.length; d = b[aj[k]]; y = d - g * r; b[aj[k]] = r + g * y; r = y; aj[k] = (aj[k] + 1) % b.length; }
    let s = 0; for (let k = 0; k < 8; k++) { const y = D[k][P[k]]; Z[k] = y + (Z[k] - y) * c; o[k] = Z[k] * G[k]; s += o[k]; }
    s *= 0.25;
    for (let k = 0; k < 8; k++) { D[k][P[k]] = o[k] - s + (k & 1 ? r : l) * 0.35 + 1e-20; P[k] = (P[k] + 1) % LEN[k]; }
    out.L[i] = (o[0] - o[2] + o[4] - o[6]) * 0.6; out.R[i] = (o[1] - o[3] + o[5] - o[7]) * 0.6;
  }
  return out;
}
/** 左右來回的回音 */
export function pingpong(src, { time = 0.375, fb = 0.36, fc = 3600 } = {}) {
  const out = new Bus(src.n / SR), n = Math.round(time * SR), a = new SVF(fc, 0.6), b = new SVF(fc, 0.6);
  for (let i = n; i < src.n; i++) { out.L[i] = a.run((src.L[i - n] + src.R[i - n]) * 0.5 + out.R[i - n] * fb); out.R[i] = b.run(out.L[i - n]); }
  return out;
}
