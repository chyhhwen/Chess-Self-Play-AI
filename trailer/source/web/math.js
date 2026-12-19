// 小型數學庫。仿射矩陣是 12 個數（3×4，一列一列），投影矩陣是 16 個數（直行優先，直接給 WebGL）。
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
/** x 在 a～b 之間走到哪裡（0～1，超出就夾住） */
export const seg = (x, a, b) => clamp((x - a) / (b - a));
export const smooth = t => t * t * (3 - 2 * t);
export const smoother = t => t * t * t * (t * (t * 6 - 15) + 10);
export const easeOut = (t, p = 3) => 1 - (1 - t) ** p;
export const easeIn = (t, p = 3) => t ** p;
export const easeInOut = (t, p = 3) => (t < 0.5 ? 0.5 * (2 * t) ** p : 1 - 0.5 * (2 - 2 * t) ** p);
export const outBack = (t, s = 1.70158) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2;
/** 彈一下再停住（0 → 1） */
export const spring = (t, freq = 3, damp = 5) => (t <= 0 ? 0 : 1 - Math.exp(-damp * t) * Math.cos(freq * Math.PI * 2 * t));
export const fract = x => x - Math.floor(x);
/** 固定的假亂數：同樣的輸入永遠一樣，重算一格畫面不會變 */
export function rnd(n, k = 0) {
  let h = (Math.imul(n | 0, 374761393) + Math.imul(k | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** 一維平滑雜訊，-1～1 */
export function noise1(x, k = 0) {
  const i = Math.floor(x), f = smooth(x - i);
  return lerp(rnd(i, k), rnd(i + 1, k), f) * 2 - 1;
}

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const norm = a => mul(a, 1 / (len(a) || 1));

/* ─── 仿射矩陣（3×4，列優先） ─── */
export const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export function matmul(a, b) {
  const o = new Array(12);
  for (let r = 0; r < 3; r++) {
    const i = r * 4, a0 = a[i], a1 = a[i + 1], a2 = a[i + 2];
    o[i] = a0 * b[0] + a1 * b[4] + a2 * b[8];
    o[i + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9];
    o[i + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10];
    o[i + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a[i + 3];
  }
  return o;
}
export const translate = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
export const scale = (x, y = x, z = x) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
export const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0]; };
export const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; };
export const rotZ = a => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
export const chain = (...m) => m.reduce(matmul);
/** 位移 × 偏航 × 俯仰 × 側滾 × 縮放 */
export function trs(x, y, z, yaw = 0, pitch = 0, roll = 0, sx = 1, sy = sx, sz = sx) {
  let m = translate(x, y, z);
  if (yaw) m = matmul(m, rotY(yaw));
  if (pitch) m = matmul(m, rotX(pitch));
  if (roll) m = matmul(m, rotZ(roll));
  if (sx !== 1 || sy !== 1 || sz !== 1) m = matmul(m, scale(sx, sy, sz));
  return m;
}
/** 繞著 (px, py, pz) 這個點做 m */
export const about = (px, py, pz, m) => chain(translate(px, py, pz), m, translate(-px, -py, -pz));
export const apply = (m, p) => [
  m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
  m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
  m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
];

/* ─── 4×4（直行優先） ─── */
export function mul4(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
export function lookAt(eye, target, up = [0, 1, 0]) {
  const f = norm(sub(target, eye));
  let r = cross(f, up);
  if (len(r) < 1e-5) r = [1, 0, 0];
  r = norm(r);
  const u = cross(r, f);
  return {
    right: r, up: u, fwd: f,
    m: new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1]),
  };
}
/** 可以偏心的透視投影：l、r、b、t 是近平面上的範圍 */
export function frustum(l, r, b, t, n, f) {
  return new Float32Array([2 * n / (r - l), 0, 0, 0, 0, 2 * n / (t - b), 0, 0, (r + l) / (r - l), (t + b) / (t - b), -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0]);
}
export function ortho(l, r, b, t, n, f) {
  return new Float32Array([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1]);
}

/* ─── 低差異序列：子樣本的抖動（鏡頭、光源、像素）用 ─── */
export function radical(i, base) {
  let f = 1, r = 0;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}
/** 圓盤上均勻的點（Vogel 螺旋），i = 0…n-1 */
export function disk(i, n, rot = 0) {
  const r = Math.sqrt((i + 0.5) / n), a = i * 2.399963229728653 + rot;
  return [r * Math.cos(a), r * Math.sin(a)];
}

export const hex = h => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
export const toLin = c => c.map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
export const hexLin = h => toLin(hex(h));
