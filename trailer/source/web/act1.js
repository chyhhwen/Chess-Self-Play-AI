// 第一幕：一隻什麼都不會的小貓，跟自己下了 47 小時
import { cat, board, sq, SQ, C, spot, sun, idle, dust, hop, puff, burst, track, play, faceOf } from './stage.js';
import {
  clamp, lerp, seg, smooth, smoother, easeOut, easeIn, easeInOut, rnd, noise1, spring, trs, translate, add, sub, mul, mix3, hexLin, outBack,
} from './math.js';
import { EYES, LIGHT_A, LIGHT_B, HOP_RULES, RULE_DOTS, RAIN, ZERO, CLIMB } from './timeline.js';

export const NIGHT = {
  sky: { top: [0.02, 0.02, 0.05], horizon: [0.016, 0.012, 0.034], ground: [0.01, 0.008, 0.02], size: 150 },
  bg: { top: [0.0012, 0.001, 0.003], bottom: [0.004, 0.003, 0.009] },
};
const VOL = [0.62, 0.52, 1];                             // 光束偏紫
const E7 = sq('e7'), E5 = sq('e5'), E4 = sq('e4');
/** 在 a～b 之間開一小段 */
const pulse = (t, a, d) => (t >= a && t < a + d ? 1 : 0);
/** 快速衰減的震動 */
export const shake = (t, hits, amp = 1) => {
  let x = 0, y = 0;
  for (const [h, a = 1] of hits) {
    const u = t - h;
    if (u < 0 || u > 0.7) continue;
    const k = amp * a * Math.exp(-u * 8);
    x += k * noise1(u * 34 + h * 7, 1); y += k * noise1(u * 34 + h * 7, 2);
  }
  return [x, y, 0];
};

export default async ({ rigs, Scene }) => {
  const load = async f => (await fetch(`/data/${f}`)).json();
  const [zero, pool, evals] = await Promise.all([load('zero.json'), load('pool.json'), load('evals.json')]);

  /* ═══ 黑暗中的眼睛 → 亮燈 → 拉遠，發現牠很小（0～4.5） ═══ */
  function alone(t) {
    const s = new Scene();
    const lit = t >= LIGHT_A ? (t < LIGHT_A + 0.05 ? 1 : t < LIGHT_A + 0.1 ? 0.12 : 1) : 0;
    const open = seg(t, EYES.open, EYES.open + 0.12);
    const blink = open <= 0 || EYES.blink.some(b => pulse(t, b, 0.11)) || pulse(t, 2.06, 0.16) || pulse(t, 3.6, 0.1);
    board(s, { rim: false });
    cat(s, rigs, 'bp', {
      x: E7[0], z: E7[2], blink: !!blink, eye: lit ? 0.8 : 2.6 * open, tail: Math.sin(t * 1.5) * 0.6 * lit,
      headYaw: lerp(0, 0.25 * Math.sin((t - 2.6) * 1.6), seg(t, 2.6, 3.2)), headPitch: lerp(0, -0.18, smooth(seg(t, 2.3, 2.8))), sy: 1 + Math.sin(t * 2.6) * 0.01,
    });
    if (lit) dust(s, t, { n: 150, center: [E7[0], 45, E7[2] + 20], size: [130, 110, 130], bright: 0.55, scale: 0.2, color: [1, 0.96, 1] });
    const pull = easeInOut(seg(t, LIGHT_A + 0.2, 3.9), 3), drift = seg(t, 0, 4.5);
    const d = lerp(lerp(50, 44, seg(t, 0, 2)), 205, pull), h = lerp(13, 92, pull);
    return {
      scene: s,
      cam: { pos: [E7[0] + lerp(5, 34, pull) + drift * 4, h, E7[2] + d], target: [E7[0], lerp(11.6, 2, pull), E7[2] + lerp(0, 18, pull)], fov: lerp(30, 33, pull), aperture: lerp(0.5, 1.6, pull), focus: Math.hypot(d, h - 8), shiftX: -0.2 * pull },
      key: spot([E7[0] - 24, 190, E7[2] + 46], E7, { outer: 11, inner: 7, intensity: 2.9 * lit, radius: 5, volume: 0.00018, volColor: VOL, volumeMax: 500, color: [1, 0.94, 0.86] }),
      ...NIGHT, rim: { dir: [0.4, 0.5, -1], color: [0.5, 0.42, 1], intensity: 0.55 * lit }, gloss: 1,
      post: { bloom: 0.15, vignette: 0.75, exposure: 1.05 },
    };
  }

  /* ═══ 左看右看，沒有人（4.5～6.5） ═══ */
  function look(t) {
    const s = new Scene(), u = t - 4.5;
    board(s, { rim: false });
    const yaw = u < 0.25 ? 0 : u < 1.0 ? smoother(seg(u, 0.25, 0.5)) * 0.95 : lerp(0.95, -0.9, smoother(seg(u, 1.0, 1.35)));
    cat(s, rigs, 'bp', { x: E7[0], z: E7[2], yaw: 0.1, headYaw: yaw, headPitch: -0.05, blink: !!pulse(u, 1.08, 0.1), eye: 0.8, tail: Math.sin(t * 2.4) * 0.8 });
    const k = seg(u, 0, 2);
    dust(s, t, { n: 130, center: [E7[0] - 20, 30, E7[2] - 10], size: [150, 80, 110], bright: 0.5, scale: 0.16, eye: [E7[0] - 36, 9.5, E7[2] + 66], clear: 45 });
    return {
      scene: s,
      cam: { pos: [E7[0] - 38 + k * 5, 9.5, E7[2] + 68 - k * 5], target: [E7[0] - 14, 12, E7[2]], fov: 36, aperture: 0.75, focus: 76, shiftX: -0.06 },
      key: spot([E7[0] + 34, 170, E7[2] + 40], E7, { outer: 12.5, inner: 7.5, intensity: 2.8, radius: 5, volume: 0.0002, volColor: VOL, volumeMax: 480, color: [1, 0.94, 0.86] }),
      ...NIGHT, rim: { dir: [-0.6, 0.5, -1], color: [0.5, 0.42, 1], intensity: 0.6 }, gloss: 1, post: { bloom: 0.15, vignette: 0.75 },
    };
  }

  /* ═══ 只有規則：可以走的兩格亮起來，跳過去（6.5～8.5） ═══ */
  function rules(t) {
    const s = new Scene();
    const p = hop(E7, E5, seg(t, HOP_RULES, HOP_RULES + 0.42), 17);
    const on = RULE_DOTS.map(a => outBack(seg(t, a, a + 0.22), 2.4) * (1 - seg(t, HOP_RULES + 0.1, HOP_RULES + 0.3)));
    board(s, { rim: false, tint: (f, r) => (f === 4 && r === 5 ? { mul: 1 + on[0] * 0.5 } : f === 4 && r === 4 ? { mul: 1 + on[1] * 0.5 } : null) });
    cat(s, rigs, 'bp', { ...p, headPitch: lerp(0.05, 0.42, smooth(seg(t, 6.7, 6.95))) * (1 - seg(t, HOP_RULES, HOP_RULES + 0.2)), tail: Math.sin(t * 5) * 0.7, eye: 0.8 });
    [sq('e6'), E5].forEach((q, i) => { if (on[i] > 0.01) s.add('dot', trs(q[0], 0.05, q[2], 0, 0, 0, on[i], 0.5, on[i]), [1.6, 1.5, 1.2], 1.6, false); });
    puff(s, t - HOP_RULES - 0.36, E5, { n: 18 });
    dust(s, t, { n: 120, center: [15, 40, -30], size: [140, 90, 160], bright: 0.5, scale: 0.18 });
    const k = smooth(seg(t, 6.5, 8.5));
    const tz = lerp(E7[2], E5[2], smooth(seg(t, HOP_RULES - 0.1, HOP_RULES + 0.45)));
    return {
      scene: s,
      cam: { pos: [15 + lerp(30, 40, k), 47, -75 - 62 + k * 8], target: [15 + 4, 4, lerp(-50, -28, k)], fov: 33, aperture: 0.9, focus: 88, shiftX: -0.15 },
      key: spot([15 - 20, 185, tz + 44], [15, 0, tz + 22], { outer: 14.5, inner: 9.5, intensity: 2.7, radius: 5, volume: 0.00016, volColor: VOL, volumeMax: 480, color: [1, 0.94, 0.86] }),
      ...NIGHT, rim: { dir: [0.3, 0.45, 1], color: [0.5, 0.42, 1], intensity: 0.5 }, gloss: 1, post: { bloom: 0.17, vignette: 0.7 },
    };
  }

  /* ═══ 對面亮燈：另一個自己，動作一模一樣（8.5～12） ═══ */
  function mirror(t) {
    const s = new Scene(), two = t >= LIGHT_B ? (t < LIGHT_B + 0.05 ? 1 : t < LIGHT_B + 0.1 ? 0.15 : 1) : 0;
    board(s, { rim: false });
    const lean = smooth(seg(t, 9.6, 10.1)) * (1 - smooth(seg(t, 11.5, 11.8)));
    const tilt = Math.sin(smooth(seg(t, 10.2, 11.3)) * Math.PI * 2) * 0.3;
    const start = t < LIGHT_B + 0.35 && t >= LIGHT_B + 0.04 ? Math.sin(seg(t, LIGHT_B + 0.04, LIGHT_B + 0.35) * Math.PI) : 0;   // 嚇一跳
    const stare = smooth(seg(t, 11.3, 11.48));
    const act = { headPitch: 0.16 * lean * (1 - stare), headRoll: tilt, blink: !!(pulse(t, 10.9, 0.12) || pulse(t, 11.68, 0.1)), tail: Math.sin(t * 3) * 0.6 };
    cat(s, rigs, 'bp', { x: E5[0], z: E5[2] + lean * 2.4, yaw: 0.62, y: start * 5, sy: 1 + start * 0.12, eye: 0.7, ...act, headYaw: 0.85 * stare });
    if (two) cat(s, rigs, 'wp', { x: E4[0], z: E4[2] - lean * 2.4, yaw: Math.PI - 0.62, eye: 0.15, ...act, headRoll: -tilt, headYaw: -0.85 * stare });
    dust(s, t, { n: 140, center: [15, 40, 0], size: [130, 90, 130], bright: 0.5, scale: 0.17 });
    const k = smooth(seg(t, 8.5, 12)), ang = lerp(-0.34, 0.16, k), d = lerp(112, 92, k);
    return {
      scene: s,
      cam: { pos: [15 + Math.cos(ang) * d, lerp(17, 13, k), Math.sin(ang) * d], target: [15, 13.5, 0], fov: 30, aperture: 0.7, focus: d, shiftY: 0.07 },
      key: two ? spot([15 + 34, 185, 4], [15, 0, 0], { outer: 15.5, inner: 10.5, intensity: 2.7, radius: 6, volume: 0.00017, volColor: VOL, volumeMax: 420, color: [1, 0.95, 0.88] })
        : spot([15 + 34, 185, -30], [15, 0, -22], { outer: 8.2, inner: 4.8, intensity: 2.7, radius: 5, volume: 0.00017, volColor: VOL, volumeMax: 420, color: [1, 0.95, 0.88] }),
      ...NIGHT, rim: { dir: [-1, 0.5, 0.1], color: [0.5, 0.42, 1], intensity: 0.6 }, gloss: 1, post: { bloom: 0.15, vignette: 0.7 },
    };
  }

  /* ═══ 棋子從天而降（12～14） ═══ */
  const BACK = { a: 'r', b: 'n', c: 'b', d: 'q', e: 'k', f: 'b', g: 'n', h: 'r' };
  function rain(t) {
    const s = new Scene();
    board(s, { tint: () => null });
    cat(s, rigs, 'bp', { x: E5[0], z: E5[2], eye: 0.6, headPitch: -0.5 * seg(t, 12, 12.2), tail: Math.sin(t * 4) });
    cat(s, rigs, 'wp', { x: E4[0], z: E4[2], yaw: Math.PI, headPitch: -0.5 * seg(t, 12, 12.2), tail: Math.sin(t * 4) });
    for (const [T, q] of RAIN) {
      if (q === 'e2' || q === 'e7') continue;                              // 這兩隻已經走到中間了
      const col = Number(q[1]) <= 2 ? 'w' : 'b', type = /[27]/.test(q[1]) ? 'p' : BACK[q[0]];
      const p = sq(q), fall = 0.36, u = t - (T - fall);
      if (u < 0) continue;
      const y = u < fall ? 190 * (1 - (u / fall) ** 2) : 0;
      const a = t - T, sq1 = a > 0 ? Math.exp(-a * 11) * Math.cos(a * 34) : -0.35 * clamp(u / fall);
      cat(s, rigs, col + type, { x: p[0], z: p[2], y, yaw: faceOf(col), sy: 1 - 0.34 * sq1, sx: 1 + 0.2 * sq1, eye: col === 'b' ? 0.6 : 0.1, blink: a > 0 && a < 0.14, tail: a > 0 ? Math.sin(a * 12) * Math.exp(-a * 3) : 0 });
      puff(s, a, p, { n: type === 'p' ? 8 : 16, speed: type === 'p' ? 50 : 85, seed: p[0] * 3 + p[2] });
    }
    const k = easeInOut(seg(t, 12, 13.9), 2.2);
    const sh = shake(t, [...RAIN.filter(([, q]) => !/[27]/.test(q[1])).map(([T]) => [T, 0.8]), [13.5, 2.2]], 1.6);
    dust(s, t, { n: 120, center: [0, 60, 0], size: [280, 120, 280], bright: 0.5, scale: 0.3 });
    return {
      scene: s,
      cam: { pos: add([lerp(112, 176, k), lerp(16, 104, k), lerp(22, 196, k)], sh), target: add([lerp(15, 0, k), lerp(10, 0, k), 0], mul(sh, 0.6)), fov: 33, aperture: lerp(0.7, 1.4, k), focus: lerp(105, 268, k), shiftY: 0.13 * k },
      key: spot([60, 300, 90], [0, 0, 0], { outer: lerp(11, 34, easeOut(seg(t, 12, 13.4))), inner: lerp(7, 25, easeOut(seg(t, 12, 13.4))), intensity: 2.3, radius: 12, volume: 0.00007, volColor: VOL, volumeMax: 600 }),
      sky: { top: [0.07, 0.065, 0.16], horizon: [0.05, 0.04, 0.11], ground: [0.02, 0.016, 0.04], size: 200 }, bg: { top: [0.002, 0.002, 0.006], bottom: [0.012, 0.009, 0.028] },
      rim: { dir: [-0.6, 0.5, -1], color: [0.55, 0.45, 1], intensity: 0.6 }, gloss: 1, post: { bloom: 0.12, vignette: 0.6 },
    };
  }

  /* ═══ 第 0 小時：沒訓練過的網路真的下過的一盤，白國王自己走到棋盤中間（14～18） ═══ */
  const ZG = track(zero[ZERO.id].moves.slice(0, ZERO.plies + 8));
  const zw = i => ZERO.start + i * ZERO.step, zd = () => ZERO.dur;
  function drawGame(s, st, t, { height = 14, eyeB = 0.35, gaze = null, quick = false, skip = null, mod = null } = {}) {
    for (const p of st) {
      if (skip?.(p)) continue;
      const a = sq(p.from), b = sq(p.to), col = p.id[0], yaw0 = faceOf(col);
      if (p.gone !== null) {                                               // 被吃掉：彈飛出去
        const g = p.gone;
        if (g > 0.9) continue;
        const side = b[0] >= 0 ? 1 : -1, sp = 130 + rnd(p.k, 8) * 60;
        cat(s, rigs, p.id, { x: b[0] + side * sp * g, y: 8 + 120 * g - 230 * g * g, z: b[2] + (rnd(p.k, 9) - 0.5) * 120 * g, yaw: yaw0 + g * 5, pitch: g * 9 * side, roll: g * 5, blink: true });
        continue;
      }
      const dist = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const h = p.u < 1 ? hop(a, b, p.u, p.id[1] === 'n' ? height * 1.8 : height * (0.6 + dist / 150)) : { x: b[0], y: 0, z: b[2], sx: 1, sy: 1 };
      const id = idle(t, p.k);
      const o = { ...h, yaw: yaw0, eye: col === 'b' ? eyeB : 0.08, ...(quick ? {} : { tail: id.tail, blink: id.blink }) };
      if (p.u < 1 && p.id[1] === 'n') o.pitch = -0.5 * Math.cos(p.u * Math.PI);
      if (gaze) {
        const g = gaze(p);
        if (g) {
          let d = Math.atan2(g[0] - h.x, g[2] - h.z) - yaw0;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          o.headYaw = clamp(d, -1.25, 1.25);
          if (p.id[1] === 'b') o.headYaw *= 0.5;
        }
      }
      mod?.(p, o);
      cat(s, rigs, p.id, o);
    }
  }
  const KING = ZG.pieces.find(p => p.id === 'wk').k;
  function zeroShot(t) {
    const s = new Scene(), st = play(ZG, t, zw, zd);
    board(s);
    const k = st[KING], ka = sq(k.from), kb = sq(k.to), kh = hop(ka, kb, k.u, 16);
    const kp = [kh.x, 0, kh.z];
    drawGame(s, st, t, { gaze: p => (p.k === KING ? null : kp) });
    ZG.steps.slice(0, ZERO.plies).forEach((m, i) => puff(s, t - zw(i) - ZERO.dur * 0.85, sq(m.moves[0].to), { n: 8, seed: i }));
    dust(s, t, { n: 70, center: [0, 60, 0], size: [280, 120, 280], bright: 0.4, scale: 0.3 });
    // 鏡頭慢慢跟著國王
    const u = seg(t, 14, 18), tx = lerp(10, 52, smooth(u)), tz = lerp(62, 34, smooth(u));
    return {
      scene: s,
      cam: { pos: [tx + lerp(64, 78, u), lerp(88, 66, u), tz + lerp(150, 128, u)], target: [tx - 12, 6, tz - 8], fov: 31, aperture: 1.5, focus: lerp(180, 162, u), shiftY: 0.09, shiftX: -0.07 },
      key: spot([-110, 300, 120], [10, 0, 10], { outer: 32, inner: 24, intensity: 2.5, radius: 14, color: [1, 0.95, 0.88] }),
      sky: { top: [0.16, 0.15, 0.3], horizon: [0.11, 0.09, 0.2], ground: [0.05, 0.04, 0.08], size: 200 }, bg: { top: [0.005, 0.004, 0.012], bottom: [0.03, 0.023, 0.06] },
      rim: { dir: [0.5, 0.5, -1], color: [0.6, 0.5, 1], intensity: 0.5 }, gloss: 1, post: { bloom: 0.1, vignette: 0.5 },
    };
  }

  /* ═══ 同時 512 盤：全部是真的自我對弈（18～24） ═══ */
  const GAP = 292, NX = 32, NZ = 16;
  const FIELD = pool.slice(0, NX * NZ).map((g, i) => {
    const ix = i % NX, iz = Math.floor(i / NX);
    return { tr: track(g.moves), n: g.moves.length, over: !!g.over, x: (ix - NX / 2) * GAP, z: -(iz - 3) * GAP, skip: Math.floor(rnd(i, 3) * 30), rate: 0.15 + rnd(i, 4) * 0.12 };
  });
  // 中間那盤（鏡頭一開始對著的）
  const HERO = FIELD.find(b => b.x === 0 && b.z === 0);
  HERO.skip = 6; HERO.rate = 0.2;
  let cacheT = -1, cache = null;
  function field(t, cam) {
    if (cacheT === t) return cache;
    const lists = new Map(), s = new Scene();
    const put = (mesh, m, tint) => {
      let l = lists.get(mesh);
      if (!l) lists.set(mesh, l = []);
      l.push(...m, ...tint, 0);
    };
    for (const b of FIELD) {
      const d = Math.hypot(b.x - cam[0], cam[1], b.z - cam[2]);
      const step = i => 18 + (i - b.skip) * b.rate;
      const st = play(b.tr, t, step, () => b.rate * 0.85);
      const ended = t - step(b.n);
      const flash = b.over && ended > 0 ? Math.exp(-ended * 3) : 0;
      put('board', translate(b.x, 0, b.z), [1 + flash * 5, 1 + flash * 4, 1 + flash * 2]);
      const lod = d < 420 ? 'full' : d < 1100 ? 'lod2' : 'lod4';
      for (const p of st) {
        let k = 1;
        if (p.gone !== null) { k = 1 - p.gone * 7; if (k <= 0) continue; }
        const a = sq(p.from), c = sq(p.to), h = p.u < 1 ? hop(a, c, p.u, 15) : { x: c[0], y: 0, z: c[2], sx: 1, sy: 1 };
        put(`${p.id}:${lod}`, trs(b.x + h.x, h.y, b.z + h.z, faceOf(p.id[0]), 0, 0, h.sx * k, h.sy * k, h.sx * k), [1, 1, 1]);
      }
    }
    for (const [mesh, data] of lists) s.bulk(mesh, new Float32Array(data), data.length / 16);
    cacheT = t; cache = s;
    return s;
  }
  function manyCam(t) {
    const u = seg(t, 18, 24), k = u < 0.12 ? 0 : easeInOut(seg(u, 0.1, 1), 2.1);
    const h = 110 * (2550 / 110) ** k, back = 190 * (3050 / 190) ** k;
    const a = lerp(0.42, -0.12, smooth(u));
    return { pos: [Math.sin(a) * back, h, Math.cos(a) * back - 900 * k * k], target: [0, 0, -1150 * k * k], k, h };
  }
  function many(t, frameT) {
    const c = manyCam(t), f = manyCam(frameT);
    const s = field(frameT, f.pos);
    const size = Math.max(230, f.h * 1.75), dist = Math.hypot(...sub(c.target, c.pos));
    return {
      scene: s,
      cam: { pos: c.pos, target: c.target, fov: 34, aperture: lerp(1.2, 7, c.k), focus: dist, near: 5, far: 14000 },
      key: sun([-0.55, 0.9, 0.5], { intensity: 1.9, size, center: [0, 0, f.target[2] * 0.9], radius: 0.05, color: [1, 0.93, 0.85] }),
      sky: { top: [0.16, 0.15, 0.34], horizon: [0.12, 0.09, 0.24], ground: [0.04, 0.03, 0.07], size, center: [0, 0, f.target[2] * 0.9] },
      bg: { top: [0.006, 0.005, 0.016], bottom: [0.03, 0.022, 0.07] }, fog: { color: [0.03, 0.022, 0.07], range: [lerp(500, 2600, c.k), lerp(1900, 7200, c.k)], amount: 1 },
      rim: { dir: [0.5, 0.4, -1], color: [0.6, 0.5, 1], intensity: 0.35 }, gloss: 0, vox: 1 - c.k, post: { bloom: 0.12, vignette: 0.5, exposure: 1.1 },
    };
  }

  /* ═══ 爬上 47 小時的 Elo：每一階是訓練時真的量到的一次評估（24～31） ═══ */
  const W = 15, TOP = 300, topOf = i => 8 + evals[clamp(Math.round(i), 0, 85)].elo / evals[85].elo * TOP;
  const HOPS = [[24, 0], ...CLIMB.hops];
  function climber(t) {
    let i = 0;
    while (i + 1 < HOPS.length && t >= HOPS[i + 1][0]) i++;
    if (i + 1 >= HOPS.length) return { pos: [85 * W, topOf(85), 0], i: 85, sx: 1, sy: 1, since: t - HOPS.at(-1)[0] };
    const [t0, a] = HOPS[i], [t1, b] = HOPS[i + 1];
    const dur = Math.min(0.34, t1 - t0), u = seg(t, t1 - dur, t1);
    const pa = [a * W, topOf(a), 0], pb = [b * W, topOf(b), 0];
    const h = hop(pa, pb, u, 12 + (b - a) * 2.4);
    return { pos: [h.x, h.y, h.z], i: lerp(a, b, u), sx: h.sx, sy: h.sy, since: t - t0, air: h.p > 0 && h.p < 1 ? h.p : 0 };
  }
  /** 那個時間相當於訓練的第幾小時、下了幾盤（兩次評估之間內插） */
  function progress(t) {
    const x = climber(t).i, a = Math.floor(x), f = x - a, b = Math.min(85, a + 1);
    return { hours: lerp(evals[a].h, evals[b].h, f), games: Math.round(lerp(evals[a].g, evals[b].g, f)), i: x };
  }
  const STARS = Array.from({ length: 240 }, (_, i) => [rnd(i, 21) * 3000 - 700, rnd(i, 22) * 900 - 120, -500 - rnd(i, 23) * 700, 0.6 + rnd(i, 24) * 1.6]);
  // 鏡頭平滑地跟著貓：取前後一小段時間的平均，不會跟著每一跳上下震
  const follow = t => { let x = 0, y = 0; for (let i = 0; i < 12; i++) { const p = climber(clamp(t + (i - 5.5) * 0.07, 24, 31)).pos; x += p[0] / 12; y += p[1] / 12; } return [x, y]; };
  function climb(t) {
    const s = new Scene(), c = climber(t), [fx, fy] = follow(t);
    const end = smooth(seg(t, 29.7, 30.9));
    const first = Math.max(0, Math.floor(fx / W) - 30), last = Math.min(85, Math.ceil(fx / W) + 34);
    for (let i = first; i <= last; i++) {
      const ahead = clamp((c.i + 7 - i) / 5), up = outBack(ahead, 1.2);                     // 快走到的時候才升起來
      const h = topOf(i) * lerp(0.0, 1, up);
      if (h < 0.5) continue;
      const flag = CLIMB.flags.find(f => f[1] === i);
      const on = flag && t >= flag[0] ? 1 : 0, base = i % 2 ? C.light : C.dark;
      const col = flag ? mix3(base, C.gold, 0.75 * on) : base;
      const press = Math.abs(c.pos[0] - i * W) < W * 0.6 && !c.air ? Math.exp(-c.since * 9) * 2.2 : 0;
      s.add('step', trs(i * W - (W - 0.6) / 2, -60 - press, -17, 0, 0, 0, W - 0.6, h + 60, 34), col, on * 0.35);
      if (flag) burst(s, t - flag[0], { at: [i * W, topOf(i), 0], n: 34, speed: 70, up: 95, g: 120, life: 1.0, size: 1.5, colors: [C.gold, C.pink, C.accent], seed: i, em: 0.5 });
    }
    const queen = t >= CLIMB.promote, fl = Math.exp(-(t - CLIMB.promote) * 5) * (queen ? 1 : 0);
    const face = lerp(Math.PI / 2, 0.25, smooth(seg(t, 30.05, 30.35)));
    cat(s, rigs, queen ? 'bq' : 'bp', {
      x: c.pos[0], y: c.pos[1], z: 0, yaw: face, sx: c.sx * (1 + fl * 0.3), sy: c.sy * (1 + fl * 0.35), s: 1.15,
      pitch: c.air ? (c.air - 0.5) * 0.7 : 0, tail: Math.sin(t * 7) * 0.8, eye: 0.9, em: fl * 3, headPitch: -0.12 * end,
    });
    if (queen) burst(s, t - CLIMB.promote, { at: add(c.pos, [0, 14, 0]), n: 60, speed: 120, up: 110, g: 90, life: 1.1, size: 1.4, colors: [C.gold, C.pink, [1, 1, 1]], seed: 77, em: 1.2 });
    const moon = [85 * W + 18, topOf(85) + 50, -420];
    s.add('moon', trs(...moon, 0, 0, 0, 6.2, 6.2, 1), mul([1, 0.94, 0.82], lerp(0.6, 1.05, end)), 1, false);
    for (const [x, y, z, r] of STARS) s.add('glow', trs(x, y, z, 0, 0, 0.78, r, r, r), mul([0.8, 0.75, 1], 0.6 + 0.4 * Math.sin(t * 3 + x)), 1, false);
    const p0 = [fx + 8, fy + 34, 190], p1 = [85 * W - 12, topOf(85) + 4, 176];
    const pos = mix3(p0, p1, end), tgt = mix3([fx + 26, fy - 2, 0], [85 * W + 6, topOf(85) + 27, 0], end);
    const sh = shake(t, [[CLIMB.promote, 1.6], ...CLIMB.flags.map(f => [f[0], 0.9])], 1.8);
    return {
      scene: s,
      cam: { pos: add(pos, sh), target: add(tgt, mul(sh, 0.5)), fov: lerp(36, 30, end), aperture: 1.5, focus: 186, far: 5000, shiftX: lerp(-0.1, -0.15, end) },
      key: sun([-0.35, 0.8, 0.85], { intensity: lerp(1.9, 1.0, end), size: 260, center: [fx + 20, fy - 40, 0], radius: 0.05 }),
      sky: { top: [0.16, 0.14, 0.34], horizon: [0.13, 0.1, 0.27], ground: [0.05, 0.04, 0.1], size: 240, center: [fx + 20, fy - 40, 0] },
      bg: { top: [0.008, 0.006, 0.022], bottom: [0.07, 0.045, 0.15] }, rim: { dir: [0.7, 0.35, -1], color: [1, 0.86, 0.62], intensity: lerp(0.5, 1.5, end) },
      fog: { color: [0.05, 0.034, 0.115], range: [260, 900], amount: 0 }, gloss: 0, post: { bloom: 0.15, vignette: 0.5, flash: [1, 0.97, 0.9, fl * 0.75] },
    };
  }

  /* ═══ 靜一拍：皇后的眼睛（31～32） ═══ */
  function hush(t) {
    const s = new Scene(), u = seg(t, 31, 32);
    cat(s, rigs, 'bq', { yaw: 0.12, eye: 1.7, headPitch: 0.1 - 0.1 * u, blink: !!pulse(t, 31.5, 0.12), tail: 0 });
    return {
      scene: s, cam: { pos: [5, 17.5, 47 - u * 5], target: [0.6, 17.6, 0], fov: 26, aperture: 0.5, focus: 37 },
      key: spot([-60, 60, 30], [0, 14, 0], { outer: 25, inner: 10, intensity: 0.35, radius: 8, color: [0.7, 0.62, 1] }),
      ...NIGHT, rim: { dir: [0.9, 0.5, -0.7], color: [1, 0.85, 0.6], intensity: 0.9 * (1 - u * 0.6) }, gloss: 0, post: { bloom: 0.2, vignette: 0.85, fade: seg(t, 31.82, 31.95) },
    };
  }

  return {
    progress, drawGame,
    shots: {
      eyes: alone, alone, look, rules, mirror, rain, zero: zeroShot, many, climb, hush,
    },
    quality: { many: 0.5 },
  };
};
export { pulse };
