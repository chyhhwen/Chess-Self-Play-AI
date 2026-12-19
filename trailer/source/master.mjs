// 母帶：兩聲道一起壓縮，再用會提前反應的限幅器擋住峰值（含取樣之間的真實峰值）
import { SR } from './synth.mjs';

/** 4 倍超取樣的內插濾波器：三個中間相位，各 24 點（Kaiser 窗的 sinc） */
const HALF = 12, PH = [0.25, 0.5, 0.75].map(p => {
  const I0 = x => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / 2 / k) ** 2; s += t; } return s; }, h = new Float64Array(HALF * 2);
  let sum = 0;
  for (let k = 0; k < HALF * 2; k++) { const d = k - (HALF - 1) - p, w = I0(8 * Math.sqrt(Math.max(0, 1 - (d / HALF) ** 2))) / I0(8); h[k] = (Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d)) * w; sum += h[k]; }
  return h.map(v => v / sum);
});
/** 每個取樣到下一個取樣之間（含起點）的最大絕對值 */
export function peaks(b) {
  const n = b.n, out = new Float32Array(n);
  for (const c of [b.L, b.R]) for (let i = 0; i < n; i++) {
    let p = Math.abs(c[i]);
    if (p > 0.25 || Math.abs(c[Math.min(n - 1, i + 1)]) > 0.25) for (const h of PH) {      // 附近都很小聲就不用內插
      let s = 0; for (let k = 0; k < HALF * 2; k++) { const j = i + k - (HALF - 1); if (j >= 0 && j < n) s += c[j] * h[k]; }
      if (s < 0) s = -s; if (s > p) p = s;
    }
    if (p > out[i]) out[i] = p;
  }
  return out;
}
export function master(b, { pre = 1, thr = -14, ratio = 2, atk = 0.015, rel = 0.18, ceil = -1.5 } = {}) {
  const n = b.n, ka = Math.exp(-1 / (atk * SR)), kr = Math.exp(-1 / (rel * SR)), top = 10 ** (ceil / 20);
  let e = 0, cmin = 0;
  for (let i = 0; i < n; i++) {
    const p = Math.max(Math.abs(b.L[i]), Math.abs(b.R[i])) * pre, k = p > e ? ka : kr;
    e = p + (e - p) * k;
    const over = 20 * Math.log10(e + 1e-9) - thr, gr = over > 0 ? -over * (1 - 1 / ratio) : 0, g = pre * 10 ** (gr / 20);
    if (gr < cmin) cmin = gr;
    b.L[i] *= g; b.R[i] *= g;
  }
  let mn = 1; const track = new Float32Array(Math.ceil(n / SR * 4)).fill(1);             // 每 0.25 秒記一次壓最多的量
  for (let pass = 0; pass < 2; pass++) {                                   // 第二次只是收掉殘餘的一點點
    const LA = Math.round(0.004 * SR), pk = peaks(b), need = new Float32Array(n).fill(1);
    for (let i = 0; i < n - 1; i++) if (pk[i] > top) { const v = top / pk[i]; if (v < need[i]) need[i] = v; if (v < need[i + 1]) need[i + 1] = v; }
    // 往前看 LA 個取樣的最小值（單調佇列），慢慢放開，再用同樣長的平均磨平，峰值到之前剛好壓到位
    const hold = new Float32Array(n), q = new Int32Array(n); let h = 0, tl = 0;
    for (let i = 0; i < n + LA; i++) {
      if (i < n) { while (tl > h && need[q[tl - 1]] >= need[i]) tl--; q[tl++] = i; }
      if (i >= LA) { while (q[h] < i - LA) h++; hold[i - LA] = need[q[h]]; }
    }
    const rl = Math.exp(-1 / (0.08 * SR)); let g = 1;
    for (let i = 0; i < n; i++) { g = hold[i] < g ? hold[i] : hold[i] + (g - hold[i]) * rl; hold[i] = g; }
    let s = 0;
    for (let i = 0; i < n; i++) {
      s += hold[i]; if (i > LA) s -= hold[i - LA - 1];
      const k = Math.min(1, s / Math.min(i + 1, LA + 1));
      if (pass === 0) { mn = Math.min(mn, k); const j = Math.floor(i / SR * 4); if (k < track[j]) track[j] = k; }
      b.L[i] *= k; b.R[i] *= k;
    }
  }
  return { track, comp: cmin, limit: 20 * Math.log10(mn), peak: 20 * Math.log10(peaks(b).reduce((a, v) => Math.max(a, v), 0)) };
}
