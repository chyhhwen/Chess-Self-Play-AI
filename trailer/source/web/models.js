// 體素貓：把網站的像素貓（pieces/cats.js）做成立體的。
// 顏色、五官的位置、配件都照原本的 2D 圖：臉是士兵小貓那張正面的臉，其他造型的側面圖把 x 轉成前後方向。
// 座標：1 = 一個像素；x 左右、y 往上（0 是腳底）、z 往前（貓面向 +z）。格子 i 佔 [i, i+1)。
import { PIECES, PALETTES } from '/site/pieces/cats.js';
import { rasterize, pixelBounds } from '/site/js/sprite.js';
import { EMOTES, EMOTE_PALETTES } from '/site/pieces/emotes.js';
import { hex } from './math.js';

/** 材質編號（片段著色器用） */
export const MAT = { fur: 0, gold: 1, gem: 2, eye: 3, card: 4, rope: 5, cloth: 6, tile: 7, flat: 8, glow: 9 };
const MAT_OF = { Au: 1, Al: 1, Ad: 1, Gm: 2, G: 3, E: 3, K: 4, Kl: 4, Kd: 4, Ki: 4, Tc: 6, Tl: 6, Td: 6, Ts: 5, Tr: 5, Sl: 5, Sd: 5, Rl: 6, Rb: 6, Rd: 6 };

const N = 128, O = 64;   // 體素空間：每軸 -64～63
const at = (x, y, z) => ((y + O) * N + (z + O)) * N + (x + O);

export class Vox {
  #v = new Map();
  /** 顏色代號放進一個盒子；c 是 null 就挖掉 */
  box(x, y, z, w, h, d, c) {
    for (let j = y; j < y + h; j++) for (let k = z; k < z + d; k++) for (let i = x; i < x + w; i++) {
      if (c === null) this.#v.delete(at(i, j, k));
      else this.#v.set(at(i, j, k), c);
    }
    return this;
  }
  /** 盒子，十二條稜（和八個角）削掉一格，看起來圓一點。skip 裡的面（'-y'…）那側不削 */
  round(x, y, z, w, h, d, c, skip = []) {
    const has = s => !skip.includes(s);
    for (let j = 0; j < h; j++) for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) {
      const ex = (i === 0 && has('-x')) || (i === w - 1 && has('+x'));
      const ey = (j === 0 && has('-y')) || (j === h - 1 && has('+y'));
      const ez = (k === 0 && has('-z')) || (k === d - 1 && has('+z'));
      if (ex + ey + ez >= 2) continue;
      this.#v.set(at(x + i, y + j, z + k), c);
    }
    return this;
  }
  /** 只改已經有的格子的顏色（斑紋、白胸口） */
  paint(x, y, z, w, h, d, c) {
    for (let j = y; j < y + h; j++) for (let k = z; k < z + d; k++) for (let i = x; i < x + w; i++) {
      if (this.#v.has(at(i, j, k))) this.#v.set(at(i, j, k), c);
    }
    return this;
  }
  get cells() { return this.#v; }
  each(fn) {
    for (const [k, c] of this.#v) {
      const x = (k % N) - O, z = (Math.floor(k / N) % N) - O, y = Math.floor(k / (N * N)) - O;
      fn(x, y, z, c);
    }
  }
}

/** 合併同色相鄰的面，輸出頂點：pos(3) normal(3) mat(1) rgb(3)，索引。shift 是整個模型的位移（置中用） */
export function greedy(vox, colorOf, shift = [0, 0, 0]) {
  const cells = vox.cells;
  let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  vox.each((x, y, z) => {
    lo = [Math.min(lo[0], x), Math.min(lo[1], y), Math.min(lo[2], z)];
    hi = [Math.max(hi[0], x + 1), Math.max(hi[1], y + 1), Math.max(hi[2], z + 1)];
  });
  const verts = [], idx = [];
  if (!cells.size) return { verts: new Float32Array(0), idx: new Uint32Array(0), lo, hi };
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    for (const dir of [1, -1]) {
      for (let s = lo[axis]; s < hi[axis]; s++) {
        const W = hi[u] - lo[u], H = hi[v] - lo[v];
        const mask = new Array(W * H).fill(null);
        for (let b = 0; b < H; b++) for (let a = 0; a < W; a++) {
          const p = [0, 0, 0], q = [0, 0, 0];
          p[axis] = s; p[u] = lo[u] + a; p[v] = lo[v] + b;
          q[axis] = s + dir; q[u] = p[u]; q[v] = p[v];
          const c = cells.get(at(...p));
          if (c !== undefined && !cells.has(at(...q))) mask[b * W + a] = c;
        }
        for (let b = 0; b < H; b++) for (let a = 0; a < W;) {
          const c = mask[b * W + a];
          if (c === null) { a++; continue; }
          let w = 1;
          while (a + w < W && mask[b * W + a + w] === c) w++;
          let h = 1;
          outer: while (b + h < H) {
            for (let i = 0; i < w; i++) if (mask[(b + h) * W + a + i] !== c) break outer;
            h++;
          }
          for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) mask[(b + j) * W + a + i] = null;
          const base = verts.length / 10;
          const n = [0, 0, 0];
          n[axis] = dir;
          const { rgb, mat } = colorOf(c, n);
          for (const [du, dv] of [[0, 0], [w, 0], [w, h], [0, h]]) {
            const p = [0, 0, 0];
            p[axis] = s + (dir > 0 ? 1 : 0); p[u] = lo[u] + a + du; p[v] = lo[v] + b + dv;
            verts.push(p[0] + shift[0], p[1] + shift[1], p[2] + shift[2], ...n, mat, ...rgb);
          }
          if (dir > 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
          else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
          a += w;
        }
      }
    }
  }
  return { verts: new Float32Array(verts), idx: new Uint32Array(idx), lo: lo.map((x, i) => x + shift[i]), hi: hi.map((x, i) => x + shift[i]) };
}

/** 調色盤代號 → 顏色和材質。毛的上面用亮面色、底面用暗面色（原圖的光源在左上） */
export function paletteColor(pal) {
  const mixHex = (a, b, t) => { const x = hex(a), y = hex(b); return x.map((v, i) => v + (y[i] - v) * t); };
  return (c, n) => {
    const s = pal.shade?.[c];
    let rgb = hex(pal[c] ?? (c[0] === '#' ? c : '#ff00ff'));
    if (s && n[1] > 0) rgb = mixHex(pal[c], pal[s[0]], 0.6);
    if (s && n[1] < 0) rgb = mixHex(pal[c], pal[s[1]], 0.6);
    return { rgb, mat: MAT_OF[c] ?? MAT.fur };
  };
}

/* ═══ 零件 ═══ */

/** 頭：9 × 7 × 8，原點在脖子（頭的底面中心）。眼睛另外做，才能眨眼 */
function headVox() {
  const v = new Vox();
  v.round(-4, 0, -4, 9, 7, 8, 'F');
  for (const s of [-1, 1]) {                                   // 耳朵：底下 3 格寬、往外收尖
    const e = (a, w) => (s < 0 ? a : -a - w + 1);
    v.box(e(-4, 3), 7, -1, 3, 1, 2, 'F').box(e(-4, 2), 8, -1, 2, 1, 2, 'F').box(e(-4, 1), 9, -1, 1, 1, 1, 'F');
    v.paint(e(-3, 1), 7, 0, 1, 1, 1, 'P').paint(e(-3, 1), 8, 0, 1, 1, 1, 'P');
  }
  v.box(-1, 1, 4, 3, 2, 1, 'W').box(0, 2, 4, 1, 1, 1, 'P');    // 嘴邊、鼻子（凸出來一格）
  v.paint(-3, 2, 3, 1, 1, 1, 'B').paint(3, 2, 3, 1, 1, 1, 'B');   // 腮紅
  for (const x of [-2, 0, 2]) v.paint(x, 6, -3, 1, 1, 3, 'D');    // 頭頂的斑紋
  for (const x of [-2, 2]) v.box(x, 3, 3, 1, 2, 1, null);         // 眼窩
  return v;
}
const eyesOpen = () => {
  const v = new Vox();
  for (const x of [-2, 2]) v.box(x, 4, 3, 1, 1, 1, 'G').box(x, 3, 3, 1, 1, 1, 'E');
  return v;
};
const eyesClosed = () => {
  const v = new Vox();
  for (const x of [-2, 2]) v.box(x, 4, 3, 1, 1, 1, 'F').box(x, 3, 3, 1, 1, 1, 'lid');
  return v;
};

const CROWN = new Vox();                                      // 皇冠：一圈、八個尖、正面一顆紅寶石、頂上十字
for (let i = -3; i <= 3; i++) for (let k = -3; k <= 3; k++) {
  if (Math.max(Math.abs(i), Math.abs(k)) !== 3) continue;
  if (Math.abs(i) === 3 && Math.abs(k) === 3) continue;
  CROWN.box(i, 0, k, 1, 2, 1, 'Au');
}
for (const [i, k] of [[-3, -2], [-3, 2], [3, -2], [3, 2], [-2, -3], [2, -3], [-2, 3], [2, 3]]) CROWN.box(i, 2, k, 1, 1, 1, 'Au');
for (const [i, k] of [[-3, 0], [3, 0], [0, -3], [0, 3]]) CROWN.box(i, 2, k, 1, 2, 1, 'Au');
CROWN.box(0, 1, 3, 1, 1, 1, 'Gm').box(0, 0, 0, 1, 7, 1, 'Au').box(-1, 5, 0, 3, 1, 1, 'Au').box(-2, 1, -2, 5, 1, 5, 'Ad');

const BOW = new Vox();                                        // 蝴蝶結：左右兩個圈、中間一個結
for (const s of [-1, 1]) {
  const x = s < 0 ? -5 : 2;
  BOW.box(x, 0, -1, 4, 4, 3, 'Rb').box(x + 1, 1, 1, 2, 2, 1, 'Rd').box(x, 3, -1, 1, 1, 3, 'Rl').box(x, 0, -1, 4, 1, 3, 'Rd');
}
BOW.box(-1, 1, -1, 3, 2, 4, 'Rb').box(-1, 2, 2, 1, 1, 1, 'Rl').box(1, 1, 2, 1, 1, 1, 'Rd');

/* ═══ 六種棋子。每個零件：{ vox, pivot（零件自己的原點在模型裡的位置）} ═══ */

function kitten() {
  const b = new Vox();
  b.round(-5, 0, -4, 11, 8, 8, 'F', ['-y']);
  b.paint(-1, 2, 3, 3, 6, 1, 'W');                             // 白胸口
  for (const x of [-3, 2]) b.box(x, 0, 4, 2, 2, 1, 'F').box(x, 0, 4, 2, 1, 2, 'W');   // 前腳、白襪
  for (const y of [2, 4, 6]) b.paint(-3, y, -4, 7, 1, 1, 'D');   // 背上的斑紋
  const t = new Vox();
  t.box(0, 0, 0, 3, 2, 2, 'F').box(2, 1, 0, 2, 5, 2, 'F').box(2, 5, 0, 2, 1, 2, 'W');
  return { body: b, tail: { vox: t, pivot: [6, 1, -2] }, head: [0, 8, 0] };
}

/** 國王、皇后：坐著的大貓 */
function sitting() {
  const b = new Vox();
  b.round(-5, 0, -7, 11, 8, 10, 'F', ['-y']);                  // 後腿、屁股
  b.round(-4, 2, -3, 9, 9, 7, 'F');                            // 胸口
  b.round(-3, 9, -2, 7, 5, 6, 'F', ['+y']);                    // 脖子
  b.paint(-1, 4, 3, 3, 9, 1, 'W');
  for (const x of [-3, 2]) b.box(x, 0, 3, 2, 7, 2, 'F').box(x, 0, 3, 2, 1, 3, 'W');
  for (const y of [2, 4, 6]) b.paint(-3, y, -7, 7, 1, 1, 'D');
  for (const y of [8, 10, 12]) b.paint(-2, y, -3, 5, 1, 2, 'D');
  for (const z of [-5, -3]) { b.paint(-5, 2, z, 1, 4, 1, 'D'); b.paint(5, 2, z, 1, 4, 1, 'D'); }
  const t = new Vox();                                         // 尾巴從後面繞到旁邊
  t.box(-1, 0, 0, 7, 2, 2, 'F').box(5, 0, 1, 2, 2, 8, 'F').box(5, 0, 8, 2, 2, 2, 'W');
  return { body: b, tail: { vox: t, pivot: [1, 0, -8] }, head: [0, 13, 1] };
}

/** 城堡：躲在紙箱裡 */
function box() {
  const b = new Vox();
  b.box(-12, 0, -10, 24, 13, 20, 'K').box(-11, 2, -9, 22, 11, 18, null);   // 箱子（裡面是空的）
  b.box(-11, 1, -9, 22, 1, 18, 'Ki');
  for (let y = 2; y < 13; y++) {                                // 箱子裡面的四面
    for (let x = -11; x < 11; x++) { b.box(x, y, -9, 1, 1, 1, 'Ki'); b.box(x, y, 8, 1, 1, 1, 'Ki'); }
    for (let z = -9; z < 9; z++) { b.box(-11, y, z, 1, 1, 1, 'Ki'); b.box(10, y, z, 1, 1, 1, 'Ki'); }
  }
  for (const s of [-1, 1]) {                                    // 左右兩片蓋子立起來、往外開，像城垛
    const x = (a, w) => (s < 0 ? a : -a - w);
    b.box(x(-13, 1), 12, -9, 1, 4, 18, 'K').box(x(-14, 1), 15, -9, 1, 4, 18, 'Kl');
    b.box(x(-13, 1), 12, -3, 1, 4, 5, 'K').box(x(-14, 1), 17, -3, 1, 2, 6, null);
  }
  b.box(-12, 9, 10, 24, 4, 1, 'Kl').box(-12, 8, 10, 24, 1, 1, 'Kd');       // 前面的蓋子往下折
  b.box(-12, 12, -11, 24, 4, 1, 'Kd').box(-12, 15, -12, 24, 3, 1, 'K').box(-3, 16, -12, 6, 2, 1, null);   // 後面的蓋子
  b.paint(3, 3, 9, 3, 2, 1, 'Kd').paint(2, 5, 9, 1, 1, 1, 'Kd').paint(4, 6, 9, 1, 1, 1, 'Kd').paint(6, 5, 9, 1, 1, 1, 'Kd');   // 貓掌印
  b.paint(-1, 0, -10, 2, 13, 1, 'Kd');                          // 背面的封箱線
  const c = new Vox();                                          // 箱子裡的貓（跟著頭一起探出來）
  c.round(-4, -11, -4, 9, 12, 7, 'F', ['+y']).paint(-1, -10, 2, 3, 10, 1, 'W');
  const p = new Vox();                                          // 搭在箱子邊緣的兩隻腳掌
  for (const x of [-6, 4]) p.box(x, 0, 0, 3, 2, 4, 'F').box(x, -1, 3, 3, 3, 1, 'W');
  return { body: b, cat: { vox: c, pivot: [0, 13, 2] }, paws: { vox: p, pivot: [0, 13, 8] }, head: [0, 13, 3] };
}

/** 主教：抓貓跳台的柱子磨爪 */
function scratch() {
  const b = new Vox();
  b.round(-6, 0, 2, 12, 3, 13, 'Tc', ['-y']).box(-2, 3, 7, 4, 19, 4, 'Ts').round(-5, 22, 4, 10, 3, 10, 'Tc');
  for (let i = 0; i < 9; i++) b.paint(-2, 4 + i * 2, 7, 4, 1, 4, 'Tr');   // 麻繩一圈一圈
  const c = new Vox();
  for (const x of [-4, 2]) c.box(x, 0, -4, 3, 5, 3, 'F').box(x, 0, -4, 3, 1, 4, 'W');   // 後腳
  c.round(-4, 4, -6, 9, 11, 8, 'F').round(-3, 12, -4, 7, 4, 6, 'F', ['+y']);
  c.paint(-1, 5, 1, 3, 9, 1, 'W');
  for (const y of [6, 8, 10, 12]) c.paint(-3, y, -6, 7, 1, 1, 'D');
  const t = new Vox();
  t.box(0, 0, -2, 2, 2, 3, 'F').box(0, -3, -3, 2, 4, 2, 'F').box(0, -4, -3, 2, 1, 2, 'W');
  const arm = () => new Vox().box(0, 0, 0, 2, 2, 6, 'F').box(0, 0, 5, 2, 2, 1, 'W');
  return {
    body: b, cat: { vox: c, pivot: [0, 0, 0] }, tail: { vox: t, pivot: [0, 6, -6] },
    armL: { vox: arm(), pivot: [-4, 13, 1] }, armR: { vox: arm(), pivot: [3, 9, 1] }, head: [0, 15, 0],
  };
}

/** 騎士：後腳一蹬、往前飛撲 */
function leap() {
  const b = new Vox();
  b.round(-3, 4, -9, 7, 7, 7, 'F').round(-3, 7, -5, 7, 7, 7, 'F').round(-3, 10, -1, 7, 7, 6, 'F');
  b.box(-4, 0, -8, 2, 6, 2, 'F').box(-4, 0, -8, 2, 1, 3, 'W');                // 蹬地的後腳
  b.box(3, 3, -11, 2, 2, 6, 'F').box(3, 1, -12, 2, 3, 2, 'F').box(3, 1, -13, 2, 2, 1, 'W');   // 往後伸的後腳
  b.paint(-2, 4, -9, 5, 1, 6, 'W').paint(-2, 7, -3, 5, 1, 5, 'W').paint(-2, 10, 1, 5, 1, 4, 'W');   // 肚子
  for (const [y, z] of [[10, -8], [10, -6], [13, -4], [13, -2], [16, 0], [16, 2]]) b.paint(-3, y - 2, z, 7, 3, 1, 'D');
  b.paint(-2, 4, -9, 5, 1, 6, 'W');
  const arm = v => v.box(0, 0, 0, 2, 2, 9, 'F').box(0, 0, 7, 2, 2, 2, 'W');
  const t = new Vox();
  t.box(0, 0, -2, 2, 2, 3, 'F').box(0, 1, -3, 2, 5, 2, 'F').box(0, 5, -4, 2, 3, 2, 'F').box(0, 7, -4, 2, 1, 2, 'W');
  return {
    body: b, tail: { vox: t, pivot: [0, 8, -9] }, armL: { vox: arm(new Vox()), pivot: [-4, 13, 3] }, armR: { vox: arm(new Vox()), pivot: [3, 11, 3] },
    head: [0, 15, 5],
  };
}

/** 遠景用：每 k 格併成一格（取最多的顏色），大小不變 */
function shrink(vox, k, col, shift) {
  const bins = new Map();
  vox.each((x, y, z, c) => {
    const key = [Math.floor(x / k), Math.floor(y / k), Math.floor(z / k)].join();
    const b = bins.get(key) ?? new Map();
    b.set(c, (b.get(c) ?? 0) + 1);
    bins.set(key, b);
  });
  const small = new Vox();
  for (const [key, b] of bins) {
    const [x, y, z] = key.split(',').map(Number);
    small.box(x, y, z, 1, 1, 1, [...b].sort((a, c) => c[1] - a[1])[0][0]);
  }
  const g = greedy(small, col);
  for (let i = 0; i < g.verts.length; i += 10) for (let j = 0; j < 3; j++) g.verts[i + j] = g.verts[i + j] * k + shift[j];
  return g;
}

const BUILD = { p: kitten, k: sitting, q: sitting, r: box, b: scratch, n: leap };
/** 模型中心往哪裡挪，站在格子中間（主教的柱子在前面，整個往後挪一點） */
const CENTER = { p: [-0.5, 0, 0], k: [-0.5, 0, 1.5], q: [-0.5, 0, 1.5], r: [0, 0, 0], b: [-0.5, 0, -4], n: [-0.5, 0, 0] };
export const TYPES = ['k', 'q', 'r', 'b', 'n', 'p'];

/**
 * 全部的模型。回傳 { meshes: Map(名稱 → greedy 的結果), rigs }。
 * rigs[顏色+棋子] = { parts: [{ mesh, pivot, group }] }：group 是 body／head／tail／…，動畫照 group 轉
 */
export function buildModels() {
  const meshes = new Map(), rigs = {};
  for (const color of ['w', 'b']) {
    const pal = { ...PALETTES[color], lid: color === 'w' ? '#262530' : '#f6cf4e' };
    const col = paletteColor(pal);
    const put = (name, vox) => { meshes.set(name, greedy(vox, col)); return name; };
    const head = put(`${color}:head`, headVox());
    const open = put(`${color}:open`, eyesOpen());
    const closed = put(`${color}:closed`, eyesClosed());
    const crown = put(`${color}:crown`, CROWN), bow = put(`${color}:bow`, BOW);
    for (const type of TYPES) {
      const m = BUILD[type](), c = CENTER[type], parts = [];
      const full = new Vox();                                    // 合成一個，遠景用
      const stamp = (vox, [px, py, pz]) => vox.each((x, y, z, k) => full.box(x + px, y + py, z + pz, 1, 1, 1, k));
      for (const [group, p] of Object.entries(m)) {
        if (group === 'head') continue;
        const vox = p.vox ?? p, pivot = p.pivot ?? [0, 0, 0];
        parts.push({ group, mesh: put(`${color}${type}:${group}`, vox), pivot });
        stamp(vox, pivot);
      }
      parts.push({ group: 'head', mesh: head, pivot: m.head }, { group: 'open', mesh: open, pivot: m.head }, { group: 'closed', mesh: closed, pivot: m.head });
      stamp(headVox(), m.head); stamp(eyesOpen(), m.head);
      if (type === 'k') { parts.push({ group: 'hat', mesh: crown, pivot: [0, 7, 0] }); stamp(CROWN, [m.head[0], m.head[1] + 7, m.head[2]]); }
      if (type === 'q') { parts.push({ group: 'hat', mesh: bow, pivot: [0, 7, 1] }); stamp(BOW, [m.head[0], m.head[1] + 7, m.head[2] + 1]); }
      meshes.set(`${color}${type}:full`, greedy(full, col, c));
      for (const k of [2, 4]) meshes.set(`${color}${type}:lod${k}`, shrink(full, k, col, c));
      rigs[color + type] = { parts, center: c, head: m.head };
    }
  }
  return { meshes, rigs };
}

/** 原本的 2D 像素圖擠出厚度（含外框），「立體書」用。腳底 y = 0、水平置中，跟網站 symbolSheet 的擺法一樣 */
export function buildSprites(depth = 3) {
  const meshes = new Map();
  for (const color of ['w', 'b']) for (const type of TYPES) {
    const px = rasterize(PIECES[type], PALETTES[color]);
    const b = pixelBounds(px), v = new Vox();
    const dx = -Math.round((b.minX + b.maxX) / 2);
    for (const [k, c] of px) {
      const [x, y] = k.split(',').map(Number);
      v.box(x + dx, -1 - (y - b.maxY), 0, 1, 1, depth, c);
    }
    meshes.set(`${color}${type}:sprite`, greedy(v, c => ({ rgb: hex(c), mat: MAT.flat }), [0, 0, -depth / 2]));
  }
  return meshes;
}

/** 聊天表情：六張貓臉，擠出厚度 */
export function buildEmotes(depth = 5) {
  const meshes = new Map();
  for (const [name, layers] of Object.entries(EMOTES)) for (const color of ['w', 'b']) {
    const px = rasterize(layers, EMOTE_PALETTES[color]);
    const v = new Vox();
    for (const [k, c] of px) {
      const [x, y] = k.split(',').map(Number);
      v.box(x, -1 - y, 0, 1, 1, depth, c);
    }
    meshes.set(`emote:${color}${name}`, greedy(v, c => ({ rgb: hex(c), mat: MAT.flat }), [-0.5, 0, -depth / 2]));
  }
  return meshes;
}

/** 點陣（二維陣列，真值 = 有）→ 立體字 */
export function bitmapMesh(rows, depth, front, side) {
  const v = new Vox();
  const H = rows.length, W = rows[0].length;
  rows.forEach((row, j) => row.forEach((on, i) => {
    if (on) v.box(i, H - 1 - j, 0, 1, 1, depth, 'x');
  }));
  return greedy(v, (_, n) => ({ rgb: hex(n[2] > 0 ? front : side), mat: MAT.flat }), [-W / 2, 0, -depth / 2]);
}

/** 單純的盒子（中心在底面中間），稜角用著色器做 */
export function boxMesh(w, h, d, color = '#ffffff', mat = MAT.flat, off = 0) {
  const rgb = hex(color), verts = [], idx = [];
  const lo = [-w / 2 + off, 0, -d / 2 + off], hi = [w / 2 + off, h, d / 2 + off];
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    for (const dir of [1, -1]) {
      const base = verts.length / 10, n = [0, 0, 0];
      n[axis] = dir;
      for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const p = [0, 0, 0];
        p[axis] = dir > 0 ? hi[axis] : lo[axis]; p[u] = a ? hi[u] : lo[u]; p[v] = b ? hi[v] : lo[v];
        verts.push(...p, ...n, mat, ...rgb);
      }
      if (dir > 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  return { verts: new Float32Array(verts), idx: new Uint32Array(idx), lo, hi };
}

/** 整塊棋盤一個模型（很多盤的遠景用）；顏色是網站的淺格、深格 */
export function boardMesh(SQ, light = '#efe4d0', dark = '#a596c4', rim = '#4a3f73') {
  const verts = [], idx = [];
  const put = (m, x, y, z) => { const b = verts.length / 10; for (let i = 0; i < m.verts.length; i += 10) { verts.push(m.verts[i] + x, m.verts[i + 1] + y, m.verts[i + 2] + z, ...m.verts.slice(i + 3, i + 10)); } for (const k of m.idx) idx.push(k + b); };
  const a = boxMesh(SQ - 0.5, 5, SQ - 0.5, light, MAT.cloth), b = boxMesh(SQ - 0.5, 5, SQ - 0.5, dark, MAT.cloth), r = boxMesh(8 * SQ + 18, 7, 8 * SQ + 18, rim, MAT.cloth);
  put(r, 0, -8, 0);
  for (let f = 0; f < 8; f++) for (let k = 0; k < 8; k++) put((f + k) % 2 ? a : b, (f - 3.5) * SQ, -5, (3.5 - k) * SQ);
  return { verts: new Float32Array(verts), idx: new Uint32Array(idx) };
}
/** 走法提示的圓點 */
export function dotMesh(r = 4.3, color = '#f6cf4e') {
  const v = new Vox();
  for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) if (x * x + z * z <= r * r) v.box(x, 0, z, 1, 1, 1, 'x');
  return greedy(v, () => ({ rgb: hex(color), mat: MAT.glow }), [-0.5, 0, -0.5]);
}
/** 月亮：一個圓，兩隻貓耳朵，坑洞是貓掌印 */
export function moonMesh(R = 24) {
  const v = new Vox();
  for (let x = -R; x <= R; x++) for (let y = -R; y <= R; y++) if (x * x + y * y <= R * R + R * 0.6) v.box(x, y, 0, 1, 1, 2, 'x');
  for (const s of [-1, 1]) for (let j = 0; j < 12; j++) {                  // 耳朵：往上收尖
    const w = Math.ceil((12 - j) * 0.95), x0 = 8 + Math.floor(j * 0.75);
    for (let i = 0; i < w; i++) v.box(s * (x0 + i), 16 + j, 0, 1, 1, 2, 'x');
  }
  for (const [x, y, r] of [[-5, -7, 5.2], [-12, 0, 2.6], [-6, 4, 2.7], [2, 4, 2.6], [5, -2, 2.4]]) {
    for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) if (i * i + j * j <= r * r) v.paint(x + i, y + j, 0, 1, 1, 2, 'y');
  }
  return greedy(v, c => ({ rgb: hex(c === 'x' ? '#fff3d2' : '#e8d3a2'), mat: MAT.glow }), [-0.5, 0, -1]);
}
/** 網站的棋子在一格裡怎麼擺（js/sprite.js 的 symbolSheet）：一格幾個像素、腳底離下緣幾個像素 */
export function spriteLayout() {
  const boxes = TYPES.map(t => pixelBounds(rasterize(PIECES[t], PALETTES.w)));
  const w = Math.max(...boxes.map(b => b.maxX - b.minX)), h = Math.max(...boxes.map(b => b.maxY - b.minY));
  return { size: Math.max(w, h + 3) + 4, foot: 3 };
}
