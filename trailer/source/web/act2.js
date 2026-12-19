// 第二幕：遊戲本身。棋子卡、真的畫面、棄后將死、連線對下、片名
import { cat, board, sq, SQ, C, spot, sun, idle, dust, hop, puff, burst, track, play, faceOf } from './stage.js';
import {
  clamp, lerp, seg, smooth, smoother, easeOut, easeIn, easeInOut, rnd, noise1, spring, trs, translate, matmul, chain, rotX, rotY, rotZ, scale, add, sub, mul, mix3, norm, hexLin, outBack,
} from './math.js';
import { Vox, greedy, paletteColor, bitmapMesh, buildEmotes, spriteLayout, MAT } from './models.js';
import { PALETTES } from '/site/pieces/cats.js';
import { bitmap, textCanvas, widthOf } from './type.js';
import { NIGHT, shake, pulse } from './act1.js';
import { PLY_AT, TAP_AT, POP, NET_PLY, YARN, CARD_AT, CUT_AT, GUEST_AT, SAC, MATE, CODE_AT, EMOTE_AT, ARMY_EYES, TITLE_DROPS, GAG } from './timeline.js';

const pad2 = n => String(n).padStart(2, '0');

export default async ({ engine, rigs, Scene }, A) => {
  const json = async f => (await fetch(f)).json();
  const [g845, ai, p2p] = await Promise.all([json('/data/game-845.json'), json('/cap/ai/manifest.json'), json('/cap/p2p/manifest.json')]);

  /* ─── 截圖：用到才載入 ─── */
  const loaded = new Map();
  const need = name => {
    if (!loaded.has(name)) loaded.set(name, (async () => {
      const img = await createImageBitmap(await (await fetch(`/cap/${name}.png`)).blob());
      engine.texture(name, img, { mip: name.startsWith('p2p') || name.includes('lobby') });
      img.close();
    })());
    return loaded.get(name);
  };
  const label = (name, str, k, color) => engine.texture(name, textCanvas(str, k, color), { pixel: true, mip: false });

  /* ─── 這一幕才有的模型 ─── */
  const pal = paletteColor(PALETTES.w);
  {
    const v = new Vox();                                                   // 玩家的貓掌：一條長手臂
    v.round(-3, -62, 0, 7, 60, 6, 'F', ['-y']).round(-4, -4, -1, 9, 9, 8, 'W');
    for (let i = 0; i < 6; i++) v.paint(-3, -14 - i * 8, 0, 7, 3, 6, 'D');
    for (const x of [-2, 2]) v.paint(x, 2, 6, 1, 3, 1, 'D');
    engine.mesh('paw', greedy(v, pal, [-0.5, 0, 0]));
    const y = new Vox(), R = 6;                                            // 毛線球
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) for (let c = -R; c <= R; c++) {
      if (a * a + b * b + c * c > R * R + 3) continue;
      const stripe = ((a + b * 2 + c * 3) % 5 + 5) % 5;
      y.box(a, b, c, 1, 1, 1, stripe === 0 ? '#c9607f' : stripe === 2 ? '#ffc3d8' : '#f08cae');
    }
    engine.mesh('yarn', greedy(y, c => ({ rgb: [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255), mat: MAT.cloth }), [-0.5, -0.5, -0.5]));
    engine.mesh('rod', greedy(new Vox().box(0, 0, 0, 1, 1, 1, 'x'), () => ({ rgb: [1, 1, 1], mat: MAT.cloth }), [-0.5, -0.5, -0.5]));
  }
  /** 表情：以臉的正中央為準 */
  const EMO = (() => { const m = buildEmotes().get('emote:whappy'); return [(m.lo[0] + m.hi[0]) / 2, (m.lo[1] + m.hi[1]) / 2]; })();
  const emote = (s, name, x, y, z, yaw, pitch, roll, k) => s.add(`emote:${name}`, chain(trs(x, y, z, yaw, pitch, roll), scale(k), translate(-EMO[0], -EMO[1], 0)));
  /** 一條線：一段一段的小方棒 */
  const thread = (s, pts, r, color, em = 0) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], d = sub(b, a), L = Math.hypot(...d);
      if (L < 1e-4) continue;
      s.add('rod', trs((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, Math.atan2(d[0], d[2]), -Math.atan2(d[1], Math.hypot(d[0], d[2])), 0, r, r, L + r * 0.6), color, em);
    }
  };
  const beat = t => { const b = t / 0.5; return (b - Math.floor(b)) * 0.5; };     // 離上一拍幾秒

  /* ═══ 32～34：全部都是貓。白軍 → 甩鏡頭 → 黑軍 ═══ */
  const BACK = 'rnbqkbnr';
  function ranks(s, t, o = () => ({})) {
    for (let f = 0; f < 8; f++) for (const [c, r1, r2] of [['w', 1, 2], ['b', 8, 7]]) {
      for (const [type, r] of [[BACK[f], r1], ['p', r2]]) {
        const p = sq('abcdefgh'[f] + r), k = f + r * 9, extra = o(c, type, f, r);
        if (extra === null) continue;
        cat(s, rigs, c + type, { x: p[0], z: p[2], yaw: faceOf(c), eye: c === 'b' ? 0.5 : 0.1, ...idle(t, k), ...extra });
      }
    }
  }
  function army(t) {
    const s = new Scene(), b = beat(t);
    const nod = Math.exp(-b * 9) * 0.3;
    board(s);
    ranks(s, t, (c, type, f, r) => ({
      headPitch: nod * (0.7 + 0.6 * rnd(f + r * 8, 3)), sy: 1 - nod * 0.18, headYaw: 0, blink: pulse(t, 32.62 + rnd(f + r * 8, 5) * 0.5, 0.1) === 1,
      pop: type === 'r' ? (c === 'w' ? outBack(seg(t, 32.22, 32.42), 2) : outBack(seg(t, 33.22, 33.42), 2)) : 1,
    }));
    const turn = smoother(seg(t, 32.82, 33.12));
    const a = lerp(0, Math.PI, turn);                                      // 0 = 看白軍（+z），π = 看黑軍
    const u1 = easeOut(seg(t, 32, 32.9), 2.4), u2 = easeOut(seg(t, 33.0, 34), 2.4);
    const x = lerp(lerp(-92, 12, u1), lerp(34, -18, u2), turn);
    const dir = [Math.sin(a), 0, Math.cos(a)];
    const pos = [x, lerp(15, 18, turn), lerp(6, 4, turn)];
    dust(s, t, { n: 70, center: [0, 50, 0], size: [260, 90, 260], bright: 0.5, scale: 0.28, eye: pos, clear: 60 });
    return {
      scene: s,
      cam: { pos, target: add(pos, add(mul(dir, 100), [lerp(26, -14, turn), lerp(4, 3, turn), 0])), fov: 44, aperture: 0.9, focus: 88, shiftY: 0.09 },
      key: sun([0.45, 0.85, lerp(-0.75, 0.75, turn)], { intensity: 2.0, size: 190, radius: 0.07, color: [1, 0.93, 0.84] }),
      sky: { top: [0.24, 0.22, 0.42], horizon: [0.2, 0.16, 0.32], ground: [0.1, 0.08, 0.14], size: 190 },
      bg: { top: [0.02, 0.014, 0.05], bottom: [0.1, 0.065, 0.19] }, rim: { dir: [-0.3, 0.4, lerp(1, -1, turn)], color: [0.75, 0.6, 1], intensity: 0.8 },
      gloss: 1, post: { bloom: 0.12, vignette: 0.45, flash: [1, 0.98, 0.94, 0.85 * Math.exp(-(t - 32) * 11)] },
    };
  }

  /* ═══ 34～40：六張卡，一拍兩下 ═══ */
  const CREAM = '#f6efe0', DARK = '#2a2433';
  const CARDS = {
    p: { at: CARD_AT.p, name: '士兵', sub: '剛學會走路', bg: '#ef8fb2', ink: CREAM },
    n: { at: CARD_AT.n, name: '騎士', sub: '看到就撲', bg: '#58a9dc', ink: CREAM },
    b: { at: CARD_AT.b, name: '主教', sub: '正在磨爪', bg: '#5fb98b', ink: CREAM },
    r: { at: CARD_AT.r, name: '城堡', sub: '其實是紙箱', bg: '#efe0c2', ink: DARK },
    q: { at: CARD_AT.q, name: '皇后', sub: '愛漂亮', bg: '#8672cf', ink: CREAM },
    k: { at: CARD_AT.k, name: '國王', sub: '什麼都不做', bg: '#e2604f', ink: CREAM },
  };
  for (const [k, c] of Object.entries(CARDS)) { label(`card:${k}`, c.name, 6, c.ink); label(`sub:${k}`, c.sub, 6, c.ink); }
  const textQuad = (s, tex, str, x, y, z, cell, o = {}) => {
    const w = (widthOf(str) + 2) * cell, h = 13 * cell;
    s.quad(tex, trs(x + w / 2, y + h / 2, z, o.yaw ?? 0, 0, o.roll ?? 0, w, h, 1), { w, h, exact: true, reflect: false, ...o });
  };
  const ACT = {
    p(s, u, t) {
      const spots = [[21, 10], [34, -6], [45, -22], [8, -14], [56, -38]];
      spots.forEach(([x, z], i) => {
        const d = i * 0.07, one = seg(u, d, d + 0.3), two = seg(u, 0.5 + d, 0.8 + d), v = u < 0.5 + d ? one : two;
        const h = hop([x, 0, z], [x, 0, z], v, i ? 7 : 8);
        const up = i ? outBack(seg(u, d, d + 0.16), 1.6) : 1;
        cat(s, rigs, 'wp', { x, z, y: h.y, sx: h.sx, sy: h.sy * Math.max(0.02, up), yaw: -0.22 - i * 0.03, s: i ? 1.1 : 1.35, tail: Math.sin(t * 14 + i), blink: pulse(u, 0.42 + i * 0.03, 0.09) === 1, headRoll: 0.12 * Math.sin(u * 12.6 + i) });
        puff(s, u - d - 0.26, [x, 0, z], { n: 8, speed: 40, seed: i, colors: [[1, 0.8, 0.88]] });
      });
    },
    n(s, u, t) {
      const p = u < 0.32 ? easeOut(u / 0.32, 2) * 0.5 : u < 0.68 ? 0.5 + (u - 0.32) * 0.22 : 0.579 + easeIn((u - 0.68) / 0.32, 1.7) * 0.42;
      const x = lerp(-92, 106, p), y = 10 * 4 * p * (1 - p) - 11;
      cat(s, rigs, 'bn', { x, y, z: 12, yaw: 1.2, pitch: lerp(-0.32, 0.5, p), s: 1.15, armPitch: -0.2 + 0.3 * Math.sin(t * 9), tail: Math.sin(t * 8), eye: 0.5 });
      for (let i = 0; i < 16; i++) {                                       // 速度線
        const y0 = 4 + rnd(i, 4) * 34, yy = y0 < 12 ? y0 + 29 : y0, v = 160 + rnd(i, 5) * 160, len = 12 + rnd(i, 6) * 26;
        const xx = 70 - ((u * v * (u > 0.32 && u < 0.68 ? 0.8 : 1) + rnd(i, 7) * 150) % 150);
        s.add('glow', trs(xx, yy, -18 - rnd(i, 8) * 14, 0, 0, 0, len, 0.34, 0.34), [0.75, 0.92, 1], 1, false);
      }
    },
    b(s, u, t) {
      const w = Math.sin(u * Math.PI * 2 * 5);
      const x = 24, z = 4;
      cat(s, rigs, 'wb', { x, z, yaw: 1.05, s: 1.3, armL: w * 3.2, armR: -w * 3.2, tail: Math.sin(t * 10), headPitch: 0.08 + 0.08 * w, headYaw: -0.55, blink: u > 0.55 && u < 0.9, sy: 1 + 0.02 * w, eye: 0.1 });
      for (let i = 0; i < 10; i++) burst(s, u - i * 0.1, { at: [x + 11, 21, z + 10], n: 7, speed: 34, up: 26, g: 120, life: 0.6, size: 1.1, colors: [hexLin('#d9ab68'), hexLin('#b98646'), hexLin('#f3d7a4')], seed: 40 + i, dir: [10, 8, 18] });
    },
    r(s, u, t) {
      const pop = u < 0.25 ? 0 : u < 0.8 ? outBack(seg(u, 0.25, 0.42), 2.6) : 1 - smooth(seg(u, 0.84, 0.93)) * 0.78;
      const jit = u < 0.25 ? Math.sin(u * 150) * 0.09 * (1 - seg(u, 0.18, 0.25)) : 0, kick = u > 0.25 ? Math.exp(-(u - 0.25) * 12) : 0;
      cat(s, rigs, 'br', { x: 23, z: 2, yaw: -0.32 + jit, leanSide: jit * 0.6, lean: jit ? 0.0001 : 0, s: 1.06, pop, sy: 1 + kick * 0.16, sx: 1 - kick * 0.06, headYaw: u > 0.45 ? Math.sin((u - 0.45) * 16) * 0.55 : 0, eye: 0.6, blink: pulse(u, 0.5, 0.08) === 1 });
      puff(s, u - 0.25, [23, 2, 2], { n: 16, speed: 70, colors: [[0.85, 0.78, 0.66]] });
    },
    q(s, u, t) {
      const spin = easeOut(seg(u, 0, 0.62), 3), b = Math.exp(-Math.max(0, u - 0.5) * 7) * Math.sin(Math.max(0, u - 0.5) * 34);
      cat(s, rigs, 'wq', { x: 22, z: 4, yaw: -0.35 - (1 - spin) * Math.PI * 2, s: 1.35, hatY: Math.max(0, b * 1.6), hatRoll: b * 0.16, headRoll: 0.16 * smooth(seg(u, 0.5, 0.7)), tail: Math.sin(t * 6), blink: pulse(u, 0.72, 0.14) === 1, eye: 0.1 });
      for (let i = 0; i < 26; i++) {                                       // 亮片繞著轉
        const a = rnd(i, 31) * 6.283 + u * (2 + rnd(i, 32) * 3), r = 13 + rnd(i, 33) * 15, y = 3 + rnd(i, 34) * 34 + u * 7, k = (0.4 + rnd(i, 35) * 0.9) * Math.abs(Math.sin(t * 9 + i));
        s.add('glow', trs(22 + Math.cos(a) * r, y, 4 + Math.sin(a) * r, a, a * 2, 0, k, k, k), i % 3 ? [1.5, 0.75, 1.05] : [1.6, 1.3, 0.55], 1, false);
      }
    },
    k(s, u, t) {
      const land = 0.5, hit = u > land ? Math.exp(-(u - land) * 10) * Math.cos((u - land) * 32) : 0, fall = u < land;
      const y = fall ? 62 * (1 - (u / land) ** 2) : 0;
      const H = cat(s, rigs, 'bk', { x: 22, z: 4, yaw: -0.3, s: 1.35, hat: !fall, sy: 1 - 0.13 * hit, sx: 1 + 0.07 * hit, headPitch: fall ? -0.42 * smooth(seg(u, 0.05, 0.2)) : 0, blink: u > land && u < land + 0.1, tail: Math.sin(t * 3) * 0.6, eye: 0.7 });
      if (fall) s.add('w:crown', chain(H, translate(0, 7 + y, 0), translate(0.5, 0, 0.5), rotY(u * 7), translate(-0.5, 0, -0.5)));
      burst(s, u - land, { at: [22, 33, 5], n: 44, speed: 95, up: 60, g: 120, life: 0.7, size: 1.5, colors: [hexLin('#ffe27a'), hexLin('#f6cf4e'), hexLin('#fff3c4')], seed: 9, em: 0.7 });
    },
  };
  function card(key) {
    const c = CARDS[key], col = hexLin(c.bg), dim = mul(col, 0.92);
    return t => {
      const s = new Scene(), u = t - c.at;
      s.add('floor', [900, 0, 0, 0, 0, 1, 0, -1, 0, 0, 900, 0], col);
      const up = outBack(seg(u, 0, 0.17), 1.5);
      textQuad(s, `card:${key}`, c.name, -43, 11.5 - 34 * (1 - up), -16, 1.72);
      textQuad(s, `sub:${key}`, c.sub, -42, 3.2 - 22 * (1 - outBack(seg(u, 0.1, 0.27), 1.4)), -15.5, 0.56);
      ACT[key](s, u, t);
      const punch = 1 + 0.07 * Math.exp(-u * 10) - u * 0.035;
      return {
        scene: s, cam: { pos: [0, 21, 106 * punch], target: [0, 15.5, 0], fov: 25.5, aperture: 0.55, focus: 102 * punch },
        key: spot([-70, 125, 105], [8, 8, 0], { outer: 42, inner: 32, intensity: 1.95, radius: 13, color: [1, 0.96, 0.9] }),
        sky: { top: [0.46, 0.45, 0.55], horizon: [0.4, 0.37, 0.42], ground: mul(col, 0.32), size: 70 }, rim: { dir: [0.7, 0.45, -1], color: [1, 0.95, 1], intensity: 0.85 },
        bg: { top: dim, bottom: dim }, fog: { color: dim, range: [110, 420], amount: 1 }, gloss: 0.4, post: { bloom: 0.05, vignette: 0.3, grain: 0.012, flash: [1, 1, 1, 0.5 * Math.exp(-u * 22)] },
      };
    };
  }

  /* ═══ 40～42：大廳，選「強」、白方、開始 ═══ */
  const LB = 0.125, lb = (x, y) => [(x - 640) * LB, (450 - y) * LB];       // 大廳截圖（1280 × 900）→ 世界座標
  const mid = r => lb(r[0] + r[2] / 2, r[1] + r[3] / 2);
  const TAPS = [[TAP_AT[0], mid(ai.hard)], [TAP_AT[1], mid(ai.white)], [TAP_AT[2], mid(ai.start)]];
  function lobby(t) {
    const s = new Scene();
    const tex = t < 40.78 ? 'ai/lobby' : t < 41.28 ? 'ai/lobby-hard' : 'ai/lobby-white';
    s.quad(tex, trs(0, 0, 0, 0, 0, 0, 160, 112.5, 1), { w: 160, h: 112.5, radius: 2, exact: true });
    // 貓掌：從下面伸上來，點一下、移到下一個
    let i = TAPS.findIndex(([T]) => t < T + 0.12);
    if (i < 0) i = TAPS.length - 1;
    const [T, p] = TAPS[i], from = i ? TAPS[i - 1][1] : [p[0] + 10, p[1] - 62], T0 = i ? TAPS[i - 1][0] + 0.12 : 40.35;
    const m = smoother(seg(t, T0, T - 0.07)), tap = Math.max(...TAPS.map(([q]) => Math.max(0, 1 - Math.abs(t - q) / 0.09)));
    const x = lerp(from[0], p[0], m), y = lerp(from[1], p[1], m) - 1.2;
    s.add('paw', chain(translate(x + 1.4, y - 1.6, lerp(5.2, 0.9, tap)), rotZ(0.42), scale(0.62, 0.62, 0.62 * (1 - 0.18 * tap))));
    for (const [q, b] of TAPS) burst(s, t - q, { at: [b[0], b[1], 1.5], n: 12, speed: 16, up: 10, g: 20, life: 0.4, size: 0.6, colors: [C.gold, C.pink, C.accent], seed: q * 4, em: 1 });
    const k = easeInOut(seg(t, 40.0, 40.7), 2.6), go = easeIn(seg(t, 41.8, 42), 2.2);
    const pos = mix3(mix3([46, 14, 168], [-23, -28, 68 - 4 * seg(t, 40.7, 41.8)], k), [...lb(640, 450), 100], 0);
    const tgt = mix3([4, 0, 0], [-25.5, -26, 0], k);
    return {
      scene: s, cam: { pos: [pos[0], pos[1], pos[2] - go * 30], target: tgt, fov: 35, aperture: 0.5, focus: pos[2] - go * 30 },
      key: spot([50, 60, 120], [-20, -25, 0], { outer: 40, inner: 25, intensity: 1.6, radius: 10 }),
      sky: { top: [0.42, 0.4, 0.5], horizon: [0.36, 0.34, 0.42], ground: [0.2, 0.2, 0.25], size: 100 }, bg: { top: [0.012, 0.01, 0.022], bottom: [0.035, 0.026, 0.07] }, rim: { dir: [-0.5, 0.4, 0.6], color: [0.7, 0.6, 1], intensity: 0.5 },
      gloss: 0, post: { bloom: 0.05, vignette: 0.3, contrast: 0, saturation: 1.02, ca: 0, flash: [0.65, 0.59, 0.88, go * 0.9] },
    };
  }

  /* ═══ 42～48：真的畫面攤在桌上，從正上方看；最後一步之後鏡頭倒下來，棋子站起來 ═══ */
  const U = 8 * SQ / ai.board[2];                                          // 一個 css 像素是幾個世界單位
  const PG = { w: ai.view[0] * U, h: ai.view[1] * U, x: (ai.view[0] / 2 - ai.board[0] - ai.board[2] / 2) * U, z: (ai.view[1] / 2 - ai.board[1] - ai.board[3] / 2) * U };
  const page = (s, tex, o = {}) => s.quad(tex, trs(PG.x, o.y ?? -0.6, PG.z, 0, -Math.PI / 2, 0, PG.w, PG.h, 1), { w: PG.w, h: PG.h, radius: 3, exact: true, reflect: false, ...o });
  const plyAt = t => { let n = 0; while (n < 39 && t >= PLY_AT[n + 1]) n++; return n; };
  const FLAT = H => ({ H, x: lerp(PG.x, 34, seg(H, 556, 470)), z: lerp(PG.z, 0, seg(H, 556, 470)) });
  function playShot(t) {
    const s = new Scene(), c = FLAT(lerp(556, 470, easeInOut(seg(t, 42.3, 45.9), 1.8)));
    page(s, `ai/p${pad2(plyAt(t))}`);
    const knock = Math.exp(-(t - (PLY_AT[plyAt(t)] ?? 0)) * 30) * 1.4;
    return {
      scene: s, cam: { pos: [c.x, c.H - knock, c.z + 0.01], target: [c.x, 0, c.z], up: [0, 0, -1], fov: 30 },
      key: sun([0, 1, 0.2], { intensity: 1 }), sky: { top: [0.4, 0.4, 0.4], horizon: [0.4, 0.4, 0.4], ground: [0, 0, 0] }, bg: { top: [0.0115, 0.011, 0.0165], bottom: [0.0115, 0.011, 0.0165] },
      gloss: 0, post: { bloom: 0.03, vignette: 0.12, contrast: 0, saturation: 1, grain: 0.01, ca: 0, flash: [0.65, 0.59, 0.88, 0.9 * Math.exp(-(t - 42) * 14)] },
    };
  }

  // 一盤棋到第 39 步的樣子，接著是 39…Qxe2+、40.Qxe2、41…Nc2#
  const G = track(g845.map(r => r.uci));
  const SPR = SQ / spriteLayout().size;                                    // 原圖一個像素在棋盤上多大
  const at39 = play(G, 1e6, i => (i < 39 ? -100 : 1e9), () => 0.1).filter(p => p.gone === null);
  const STAGE = {
    sky: { top: [0.17, 0.15, 0.32], horizon: [0.12, 0.095, 0.22], ground: [0.05, 0.04, 0.09], size: 200 }, bg: { top: [0.006, 0.005, 0.016], bottom: [0.045, 0.032, 0.095] },
    rim: { dir: [0.5, 0.45, -1], color: [0.65, 0.52, 1], intensity: 0.7 }, gloss: 1,
  };
  const stageKey = (o = {}) => spot([-150, 260, 130], [0, 0, 10], { outer: 33, inner: 24, intensity: 2.3, radius: 14, color: [1, 0.94, 0.86], ...o });
  const wave = (t, z, T, d) => seg(t, T + (120 - z) / 240 * 0.42, T + (120 - z) / 240 * 0.42 + d);
  function popup(t) {
    const s = new Scene(), T2 = POP.turn;
    const dim = smooth(seg(t, 47.05, 47.6));
    if (dim < 1) page(s, 'ai/p39-empty', { gain: 1 - dim });
    // 立體的棋盤從紙面浮上來
    const rise = (f, r) => -7.4 * (1 - outBack(wave(t, (3.5 - r) * SQ, T2 - 0.1, 0.3), 1.4));
    board(s, { rim: false, only: (f, r) => wave(t, (3.5 - r) * SQ, T2 - 0.1, 0.3) > 0.02, yOf: rise });
    const ry = lerp(-11, 0, outBack(seg(t, 47.25, 47.65), 1.2));
    if (t > 47.25) board(s, { only: () => false, y: ry });
    for (const p of at39) {
      const q = sq(p.to), T1 = POP.rise + rnd(p.k, 12) * 0.08 + (q[2] + 120) / 240 * 0.22, up = seg(t, T1, T1 + 0.36);
      const turn = wave(t, q[2], T2, 0.36), r = outBack(up, 1.9), z0 = q[2] + SQ / 2 - 3 * SPR;
      const z = lerp(z0, q[2], smooth(seg(t, 46.75, 47.1)));
      const y = turn > 0 && turn < 1 ? Math.sin(turn * Math.PI) * 9 : 0;
      if (turn < 0.45) s.add(`${p.id}:sprite`, trs(q[0], y + 1.5 * SPR * (1 - r) + 0.02, z, easeIn(turn / 0.45, 1.5) * Math.PI / 2, -Math.PI / 2 * (1 - r), 0, SPR, SPR, SPR));
      else {
        const v = (turn - 0.45) / 0.55, id = idle(t, p.k);
        cat(s, rigs, p.id, { x: q[0], z: q[2], y, yaw: faceOf(p.id[0]) + (1 - easeOut(v, 2)) * -Math.PI / 2, s: 1, sy: 1 + 0.12 * Math.sin(v * Math.PI), ...(turn >= 1 ? { tail: id.tail, blink: id.blink } : {}), eye: p.id[0] === 'b' ? 0.45 : 0.1 });
      }
    }
    const u = easeInOut(seg(t, 46.0, 47.3), 2.1), c = FLAT(470);
    const pos = mix3([c.x, c.H, c.z + 0.01], [-92, 92, 196], u), up = norm(mix3([0, 0, -1], [0, 1, 0], smooth(seg(u, 0, 0.55))));
    const push = seg(t, 47.2, 48);
    return {
      scene: s, cam: { pos: add(pos, mul([14, -10, -22], smooth(push))), target: mix3([c.x, 0, c.z], [2, 4, 6], u), up, fov: lerp(30, 33, u), aperture: 1.4 * u, focus: Math.hypot(...sub(pos, [0, 0, 10])) },
      key: stageKey({ intensity: lerp(1.5, 2.3, dim) }), ...STAGE, sky: { top: mix3([0.5, 0.5, 0.55], STAGE.sky.top, dim), horizon: mix3([0.45, 0.45, 0.5], STAGE.sky.horizon, dim), ground: STAGE.sky.ground, size: 200 },
      bg: { top: mix3([0.0115, 0.011, 0.0165], STAGE.bg.top, dim), bottom: mix3([0.0115, 0.011, 0.0165], STAGE.bg.bottom, dim) },
      rim: { ...STAGE.rim, intensity: 0.7 * dim }, gloss: dim, post: { bloom: lerp(0.03, 0.1, dim), vignette: lerp(0.12, 0.5, dim), contrast: 0.12 * dim, ca: 0.006 * dim },
    };
  }

  /* ═══ 48～50：黑皇后衝下 e 線，吃主教、將軍；白皇后吃回來 ═══ */
  const KINGW = G.pieces.find(p => p.id === 'wk').k, QB = G.pieces.find(p => p.id === 'bq').k, NB = G.steps[41].moves[0].k;
  const E1 = sq('e1'), E2 = sq('e2'), E7 = sq('e7');
  const ww = i => (i < 39 ? -100 : i === 39 ? SAC.q : i === 40 ? SAC.take : 1e9), wd = i => (i === 39 ? 0.3 : 0.32);
  const glowKing = k => (f, r) => (f === 4 && r === 0 && k > 0 ? { color: mix3(C.dark, [0.9, 0.06, 0.05], k * 0.85), glow: k * 0.55 } : null);
  function sac(t) {
    const s = new Scene();
    if (t < 48.5) {                                                        // 皇后特寫：盯著、壓低
      const u = t - 48;
      board(s);
      const st = play(G, t, ww, wd);
      A.drawGame(s, st, t, { mod: (p, o) => { if (p.k === QB) Object.assign(o, { sy: 1 - 0.16 * smooth(seg(u, 0.2, 0.45)), sx: 1 + 0.08 * smooth(seg(u, 0.2, 0.45)), headPitch: 0.06 + 0.1 * smooth(seg(u, 0.2, 0.45)), headYaw: 0, blink: pulse(u, 0.08, 0.08) === 1, eye: 1.1, tail: Math.sin(t * 9) }); } });
      const pos = [E7[0] + 13 - u * 8, 15 + u * 3, E7[2] + 56 - u * 22];
      return { scene: s, cam: { pos, target: [E7[0], 15.5, E7[2]], fov: 34, aperture: 1.1, focus: pos[2] - E7[2] - 4 }, key: stageKey({ intensity: 2.5 }), ...STAGE, post: { bloom: 0.12, vignette: 0.6 } };
    }
    const st = play(G, t, ww, wd), land = SAC.q + 0.26, take = SAC.take + 0.27;
    board(s, { tint: glowKing(t > land && t < take ? 1 : t >= take ? 1 - seg(t, take, take + 0.2) : 0) });
    A.drawGame(s, st, t, { height: 13, mod: (p, o) => {
      if (p.k === QB) o.eye = 0.9;
      if (p.k === KINGW) {                                                 // 國王嚇到往後縮
        const a = t - land;
        if (a > 0) { o.y = Math.max(0, 9 * Math.sin(clamp(a / 0.26) * Math.PI)); o.headPitch = 0.12 * seg(a, 0, 0.1); o.headYaw = 0; o.blink = false; o.sy = 1 + 0.12 * Math.exp(-a * 6); }
      }
    } });
    puff(s, t - land, E2, { n: 34, speed: 130, up: 26, size: 2.8, life: 0.6 });
    puff(s, t - take, E2, { n: 34, speed: 130, up: 26, size: 2.8, life: 0.6, seed: 5 });
    const sh = shake(t, [[land, 1.3], [take, 1.5]], 2.4), u = seg(t, 48.5, 50);
    return {
      scene: s, cam: { pos: add([-82 + u * 12, 47 - u * 5, 176 - u * 10], sh), target: add([4, 8, 62], mul(sh, 0.5)), fov: 34, aperture: 1.2, focus: 146, shiftY: 0.06 },
      key: stageKey(), ...STAGE, post: { bloom: 0.1, vignette: 0.5, flash: [1, 0.95, 0.9, 0.35 * Math.exp(-(t - land) * 16) * (t > land)] },
    };
  }

  /* ═══ 50～53：騎士慢動作飛撲，落地＝將死 ═══ */
  const D4 = sq('d4'), C2 = sq('c2');
  const CROWN0 = [E1[0], 24, E1[2]];
  function mate(t) {
    const s = new Scene();
    const st = play(G, 60, i => (i < 41 ? -100 : 1e9), () => 0.1);
    const dirYaw = Math.atan2(C2[0] - D4[0], C2[2] - D4[2]);
    const land = MATE.land, a = t - land;
    board(s, { tint: glowKing(a > 0 ? 0.75 + 0.25 * Math.cos(a * 9) : 0) });
    A.drawGame(s, st, a > 0 ? t : 50 + (t - 50) * 0.35, {
      skip: p => p.k === NB,
      mod: (p, o) => {
        if (p.k === KINGW) {
          const d = t < land ? D4 : C2;
          Object.assign(o, { hat: a <= 0.02, headYaw: clamp(Math.atan2(Math.sin(Math.atan2(C2[0] - E1[0], C2[2] - E1[2]) - Math.PI), Math.cos(Math.atan2(C2[0] - E1[0], C2[2] - E1[2]) - Math.PI)), -0.9, 0.9) * smooth(seg(t, 50.6, 51.6)), headPitch: a > 0 ? 0 : -0.15, blink: false });
          if (a > 0) { o.y = Math.max(0, 11 * Math.sin(clamp(a / 0.3) * Math.PI)); o.sy = 1 - 0.1 * Math.exp(-a * 5) * Math.cos(a * 26); }
        }
      },
    });
    let cam;
    if (a < 0) {
      const u = seg(t, MATE.jump, land), p = clamp(u + 0.135 * Math.sin(u * Math.PI * 2));    // 頭尾快、中間幾乎停住
      const crouch = smooth(seg(t, 50.2, 50.46)) * (u > 0 ? 0 : 1);
      const pos = [lerp(D4[0], C2[0], p), 4 * 38 * p * (1 - p), lerp(D4[2], C2[2], p)];
      cat(s, rigs, 'bn', { x: pos[0], y: pos[1], z: pos[2], yaw: dirYaw, pitch: lerp(-0.5, 0.55, p) * (u > 0 ? 1 : 0), sy: 1 - 0.2 * crouch, sx: 1 + 0.1 * crouch, eye: 1.1, armPitch: lerp(-0.35, 0.25, p), tail: Math.sin(t * 5) * 0.8, headPitch: lerp(0.2, -0.3, p) });
      for (let i = 0; i < 46; i++) {                                       // 跟著飛起來的木屑、毛
        const r = rnd(i, 61) * 6.283, d = 7 + rnd(i, 62) * 26, k = 0.35 + rnd(i, 63) * 0.75;
        if (u <= 0) break;
        s.add('cube', trs(lerp(D4[0], pos[0], 0.2 + rnd(i, 64) * 0.75) + Math.cos(r) * d * (0.4 + p), pos[1] * (0.15 + rnd(i, 65) * 0.95) + Math.sin(r * 3) * 4, lerp(D4[2], pos[2], 0.2 + rnd(i, 64) * 0.75) + Math.sin(r) * d * (0.4 + p), t * 2 + i, t * 1.4 + i, 0, k, k, k), i % 3 ? [0.8, 0.74, 0.95] : C.gold, i % 3 ? 0 : 0.8);
      }
      const az = lerp(1.15, -1.15, u), R = lerp(66, 54, smooth(u)), c = add(pos, [0, 13, 0]);
      const eye = u > 0 || t >= MATE.jump ? [c[0] + Math.sin(az) * R, Math.max(22, c[1] - 9 + 6 * u), c[2] + Math.cos(az) * R] : [D4[0] - 22 + (t - 50) * 12, 13, D4[2] + 52 - (t - 50) * 14];
      cam = { pos: eye, target: u > 0 ? add(c, [0, 1, 0]) : add(D4, [0, 14, 0]), fov: 36, aperture: 1.0, focus: Math.hypot(...sub(eye, c)) };
    } else {
      const k = Math.exp(-a * 11) * Math.cos(a * 30);
      cat(s, rigs, 'bn', { x: C2[0], z: C2[2], yaw: lerp(dirYaw, dirYaw + 1.0, smooth(seg(a, 0.1, 0.35))), sy: 1 - 0.26 * k, sx: 1 + 0.14 * k, eye: 1.0, tail: Math.sin(t * 8), headYaw: 0.3 * smooth(seg(a, 0.1, 0.3)) });
      puff(s, a, C2, { n: 44, speed: 150, up: 30, size: 3, life: 0.7 });
      // 皇冠飛出去，落在旁邊轉兩圈
      const v = [-24, 112, 10], g = 250, T = 0.96, y = CROWN0[1] + v[1] * a - 0.5 * g * a * a, fl = a < T;
      const px = CROWN0[0] + v[0] * Math.min(a, T), pz = CROWN0[2] + v[2] * Math.min(a, T);
      s.add('w:crown', chain(translate(px, Math.max(0.5, y), pz), rotZ(fl ? -a * 9 : -9.42), rotY(a * 4), translate(-0.5, fl ? -3 : 0, -0.5)));
      const pop = outBack(seg(a, 0.22, 0.42), 2.2);
      if (pop > 0) emote(s, 'wsurprised', E1[0] + 2, 36 + Math.sin(a * 5) * 0.8, E1[2], -0.35, 0, 0.08 * Math.sin(a * 7), 0.72 * pop);
      const sh = shake(t, [[land, 2.6]], 2.6), w = easeOut(seg(a, 0, 1), 2);
      cam = { pos: add([lerp(-64, -58, w), lerp(17, 21, w), lerp(150, 160, w)], sh), target: add([lerp(-14, -10, w), 15, 84], mul(sh, 0.5)), fov: 36, aperture: 0.9, focus: 88, shiftY: 0.05 };
    }
    const slow = a < 0 ? smooth(seg(t, 50.4, 50.8)) * (1 - seg(t, 51.8, 52)) : 0;
    return {
      scene: s, cam, key: stageKey({ intensity: 2.3, ...(a > 0 && { radius: 26 }) }), ...STAGE,
      rim: { ...STAGE.rim, intensity: 0.7 + 0.8 * slow }, post: { bloom: 0.1 + 0.05 * slow, vignette: 0.5 + 0.25 * slow, saturation: 1.06 - 0.35 * slow, exposure: 1 - 0.12 * slow, flash: [1, 0.94, 0.9, a >= 0 ? 0.9 * Math.exp(-a * 13) : 0] },
    };
  }

  /* ═══ 53～54：「你被將死了，電腦贏了」 ═══ */
  function result(t) {
    const s = new Scene(), u = t - 53;
    s.quad('ai/p42', trs(0, 0, 0, 0, 0, 0, 1280, 720, 1), { w: 1280, h: 720, exact: true, reflect: false });
    const z = lerp(1.5, 2.0, easeOut(seg(u, 0, 0.5), 3)) + u * 0.06, cx = lerp(700, 850, easeOut(seg(u, 0, 0.5), 3)), cy = lerp(330, 190, easeOut(seg(u, 0, 0.5), 3));
    const D = 360 / Math.tan(15 * Math.PI / 180) / z;
    return {
      scene: s, cam: { pos: [cx - 640 - 40, 360 - cy, D], target: [cx - 640, 360 - cy, 0], fov: 30, near: 10, far: 9000 }, key: sun([0, 1, 1]), sky: { top: [0, 0, 0], horizon: [0, 0, 0], ground: [0, 0, 0] },
      bg: { top: [0.0115, 0.011, 0.0165], bottom: [0.0115, 0.011, 0.0165] }, gloss: 0, post: { bloom: 0.05, vignette: 0.3, contrast: 0, saturation: 1, grain: 0.01, ca: 0, flash: [1, 1, 1, 0.4 * Math.exp(-u * 20)] },
    };
  }

  /* ═══ 54～60：房間碼 → 毛線球牽起兩台裝置 → 對下 ═══ */
  const NET = {
    sky: { top: [0.3, 0.27, 0.44], horizon: [0.24, 0.2, 0.36], ground: [0.12, 0.1, 0.18], size: 150 }, bg: { top: [0.018, 0.013, 0.045], bottom: [0.1, 0.062, 0.18], glow: { x: 0.5, y: 0.42, r: 0.55, color: [0.3, 0.16, 0.4], amount: 0.35 } },
    rim: { dir: [0.3, 0.5, -1], color: [0.85, 0.65, 1], intensity: 0.9 },
  };
  const FLOOR = hexLin('#5a4a92');
  const netFloor = s => s.add('floor', [1400, 0, 0, 0, 0, 1, 0, -1, 0, 0, 1400, 0], FLOOR);
  /** 一台裝置：深色外框加上螢幕 */
  function device(s, tex, x, y, z, yaw, w, h, { radius = 2.4, bezel = 2.2, rect, texB, mix: m, gain } = {}) {
    const M = trs(x, y, z, yaw);
    s.add('floor', matmul(M, trs(0, -h / 2 - bezel, -1.6, 0, 0, 0, w + bezel * 2, h + bezel * 2, 2.6)), [0.035, 0.032, 0.05]);
    s.quad(tex, matmul(M, scale(w, h, 1)), { w, h, radius, exact: true, rect, texB, mix: m, gain });
  }
  const LAP = { x: -27, y: 44, z: 0, yaw: 0.14, w: 112, h: 112 * 720 / 1120 }, PHN = { x: 57, y: 43, z: 14, yaw: -0.26, w: 36, h: 36 * 844 / 390 };
  /** 兩台裝置之間的毛線，k 是牽到哪裡（0～1） */
  const yarnPath = (k, a = [-78, 3, 40], b = [80, 3, 44]) => {
    const out = [];
    for (let i = 0; i <= 60; i++) { const u = i / 60 * k; out.push([lerp(a[0], b[0], u), 0.8, lerp(a[2], b[2], u) + Math.sin(u * 13) * 6 * Math.sin(u * Math.PI)]); }
    return out;
  };
  const codeRect = [290 / 1120, 59 / 720, 830 / 1120, 268 / 720];          // 只拍房間碼那一塊
  function room(t) {
    const s = new Scene();
    netFloor(s);
    const typedN = CODE_AT.filter(T => t >= T).length;
    const inA = easeOut(seg(t, 54, 54.35), 3), inB = easeOut(seg(t, 54.2, 54.6), 3);
    const bob = Math.sin(t * 2) * 0.7, hit = CODE_AT.reduce((m, T) => Math.max(m, t >= T ? Math.exp(-(t - T) * 18) : 0), 0);
    const cw = 88, ch = cw * (268 - 59) / (830 - 290);
    device(s, 'p2p/h-wait', -33 - (1 - inA) * 150, 45 + bob, 0, 0.16, cw, ch, { rect: codeRect, radius: 3 });
    const pw = 50, ph = pw * 844 / 390;
    device(s, typedN ? `p2p/g-code${typedN}` : 'p2p/g-lobby', 49, 43 - (1 - inB) * 120 - bob - hit * 0.5, 10, -0.2, pw, ph, { radius: 4.4, bezel: 2.4 });
    const k = easeInOut(seg(t, ...YARN), 1.8);
    if (t > YARN[0]) {
      const pts = yarnPath(k, [-72, 3, 27], [66, 3, 34]), e = pts.at(-1);
      thread(s, pts, 1.1, C.pink);
      s.add('yarn', chain(translate(e[0] + 4, 7.2, e[2]), rotZ(-k * 26), rotX(0.4), scale(1.05)));
    }
    const u = seg(t, 54, 56);
    return {
      scene: s, cam: { pos: [2 + u * 6, 44, 178 - u * 8], target: [4, 43, 0], fov: 34, aperture: 1.1, focus: 168, shiftY: -0.02 }, key: spot([-60, 170, 150], [0, 10, 10], { outer: 42, inner: 30, intensity: 1.9, radius: 14 }),
      ...NET, fog: { color: [0.06, 0.04, 0.12], range: [180, 620], amount: 1 }, gloss: 1, glossBlur: 0.012, post: { bloom: 0.07, vignette: 0.4, ca: 0.0012, flash: [1, 0.97, 0.94, 0.5 * Math.exp(-(t - 54) * 16)] },
    };
  }
  const netPly = t => clamp(Math.floor((t - 56.0) / 0.125 + 1e-6), 0, 28);
  const CHAT = Object.entries(p2p.events).map(([ply, [who, kind, what]]) => ({ t: NET_PLY(+ply), who, kind, what }));
  function friends(t) {
    const s = new Scene(), n = netPly(t), end = t > 59.55;
    netFloor(s);
    const since = t - NET_PLY(n), knock = Math.exp(-since * 26), mine = n % 2 === 1;      // 奇數步是白方（房主）走的
    const swap = end ? Math.exp(-(t - 59.55) * 10) : 0;
    device(s, end ? 'p2p/h-end' : `p2p/h-${pad2(n)}`, LAP.x, LAP.y + (mine ? knock * 0.5 : 0) + swap, LAP.z, LAP.yaw, LAP.w, LAP.h);
    device(s, end ? 'p2p/g-end' : `p2p/g-${pad2(n)}`, PHN.x, PHN.y + (mine ? 0 : knock * 0.5) + swap, PHN.z, PHN.yaw, PHN.w, PHN.h, { radius: 3.4 });
    const pts = yarnPath(1);
    thread(s, pts, 1.1, C.pink);
    // 每走一步，一點光沿著毛線跑到對面
    for (let i = Math.max(0, n - 2); i <= n; i++) {
      const v = (t - NET_PLY(i)) / 0.26;
      if (v < 0 || v > 1) continue;
      const q = pts[Math.round((i % 2 ? v : 1 - v) * 60)];
      s.add('glow', trs(q[0], q[1] + 0.2, q[2], 0, 0, 0, 5, 1.8, 2.4), [2.4, 1.9, 1.0], 1, false);
    }
    // 兩個玩家
    const seats = { host: { id: 'wp', x: -84, z: 30, yaw: 0.55 }, guest: { id: 'bp', x: 85, z: 34, yaw: -0.55 } };
    for (const [who, c] of Object.entries(seats)) {
      const h = (who === 'host') === mine ? knock : 0, look = end ? 0 : 1;
      cat(s, rigs, c.id, { x: c.x, z: c.z, yaw: c.yaw, s: 1.5, y: h * 2.6, sy: 1 + h * 0.06, headYaw: (who === 'host' ? 0.75 : -0.75) * look * smooth(seg(Math.sin(t * 1.7 + (who === 'host' ? 0 : 2)), -0.4, 0.2)), tail: Math.sin(t * 5 + c.x), blink: pulse(t % 2.1, who === 'host' ? 0.6 : 1.3, 0.1) === 1, eye: who === 'guest' ? 0.5 : 0.1 });
    }
    for (const e of [...CHAT.filter(c => c.kind === 'emote'), ...(p2p.events.end ? [] : [{ t: 59.6, who: 'host', what: 'angry' }, { t: 59.6, who: 'guest', what: 'love' }])]) {
      const a = t - e.t, c = seats[e.who];
      if (a < 0 || a > 0.95) continue;
      const k = outBack(seg(a, 0, 0.18), 2.2) * (1 - seg(a, 0.8, 0.95)), w = e.who === 'host' ? 'w' : 'b';
      emote(s, `${w}${e.what}`, c.x, 47 + a * 7, c.z, c.yaw * 0.6, 0, Math.sin(a * 9) * 0.12, 1.1 * k);
    }
    const u = smooth(seg(t, 56, 60));
    return {
      scene: s, cam: { pos: [lerp(-14, 14, u), lerp(50, 45, u), lerp(214, 208, u)], target: [2, 47, 0], fov: 35, aperture: 1.2, focus: 200, shiftY: 0.02 }, key: spot([-60, 190, 160], [0, 10, 20], { outer: 42, inner: 30, intensity: 1.9, radius: 14 }),
      ...NET, fog: { color: [0.06, 0.04, 0.12], range: [230, 760], amount: 1 }, gloss: 1, glossBlur: 0.012, post: { bloom: 0.07, vignette: 0.4, contrast: 0.06, ca: 0.0012 },
    };
  }

  /* ═══ 60～62：六種表情 ═══ */
  function emotes(t) {
    const s = new Scene(), out = easeIn(seg(t, 61.75, 62), 2);
    EMOTE_AT.forEach(([name, T], i) => {
      const a = t - T, k = outBack(seg(a, 0, 0.2), 2.4);
      if (a < 0) return;
      const x = (i % 3 - 1) * 41, y = i < 3 ? 23 : -14, b = beat(t), nod = Math.exp(-b * 8) * 1.6;
      const j = name === 'angry' ? Math.sin(t * 60) * 0.35 : 0, dy = name === 'crying' ? Math.sin(t * 14) * 0.5 : name === 'happy' ? Math.abs(Math.sin(t * 6.28)) * 1.8 : 0;
      const beatK = name === 'love' ? 1 + 0.07 * Math.exp(-b * 6) : 1;
      emote(s, `${i % 2 ? 'b' : 'w'}${name}`, x + j, y + dy + nod * 0.5, out * 60, Math.sin(t * 2.2 + i) * 0.22 + (1 - seg(a, 0, 0.25)) * 2.4, Math.sin(t * 1.7 + i * 2) * 0.1, (1 - seg(a, 0, 0.25)) * 0.6, 1.4 * k * beatK);
      burst(s, a, { at: [x, y, 6], n: 14, speed: 60, up: 20, g: 40, life: 0.5, size: 1.5, colors: [C.gold, C.pink, C.accent, C.blue], seed: i * 7, em: 0.8 });
    });
    const u = seg(t, 60, 62);
    const col = [[0.86, 0.3, 0.47], [0.36, 0.28, 0.68]];
    return {
      scene: s, cam: { pos: [Math.sin(t * 0.7) * 5, 4, 166 - u * 10], target: [0, 0, 0], fov: 33, aperture: 1, focus: 158 - u * 10 }, key: spot([-70, 110, 160], [0, 0, 0], { outer: 42, inner: 34, intensity: 1.9, radius: 12 }),
      sky: { top: [0.5, 0.47, 0.6], horizon: [0.45, 0.4, 0.5], ground: [0.3, 0.22, 0.36], size: 120 }, bg: { top: mul(col[0], 0.8), bottom: mul(col[1], 0.75) }, rim: { dir: [0.6, 0.4, -1], color: [1, 0.85, 1], intensity: 0.9 },
      gloss: 0, post: { bloom: 0.05, vignette: 0.35, flash: [1, 1, 1, 0.5 * Math.exp(-(t - 60) * 16)] },
    };
  }

  /* ═══ 64～68：一片黑，先是牠的眼睛，然後全部 ═══ */
  const ORDER = (() => {                                                   // 每隻黑貓第幾批睜眼：小貓先，再往兩側擴散
    const m = new Map();
    for (let f = 0; f < 8; f++) for (const r of [7, 8]) m.set(`${f}${r}`, f === 4 && r === 7 ? 0 : clamp(Math.round(Math.abs(f - 4) * 1.15 + (r === 8 ? 1.2 : 0) + 0.6), 1, ARMY_EYES.length - 1));
    return m;
  })();
  function dark(t) {
    const s = new Scene();
    const rimUp = smooth(seg(t, 66, 67.4)), shut = t > 67.82;
    board(s, { rim: false });
    for (let f = 0; f < 8; f++) for (const r of [7, 8]) {
      const type = r === 7 ? 'p' : BACK[f], p = sq('abcdefgh'[f] + r), n = ORDER.get(`${f}${r}`), T = ARMY_EYES[n] + (n ? rnd(f + r * 8, 3) * 0.06 : 0);
      const op = t >= T, bl = pulse(t, T + 0.5 + rnd(f * 3 + r, 8) * 1.2, 0.1) === 1 || (n === 0 && pulse(t, 64.95, 0.1) === 1);
      // 沒睜眼時連眼皮的線都不畫亮
      cat(s, rigs, 'b' + type, { x: p[0], z: p[2], blink: !op || bl || shut, tint: op ? [1, 1, 1] : [0.02, 0.02, 0.02], eye: 2.7, tail: 0, headPitch: -0.02, sy: 1 + Math.sin(t * 2 + f) * 0.006 });
    }
    const u = easeInOut(seg(t, 64.6, 66.6), 2);
    const pos = [lerp(15, 4, u), lerp(12.5, 19, u), lerp(-30, 34, u)];
    return {
      scene: s, cam: { pos, target: [lerp(15, 0, u), lerp(11.5, 13, u), -90], fov: lerp(32, 46, u), aperture: 0.7, focus: -(-80 - pos[2]), shiftY: 0.1 * u },
      key: spot([0, 200, -40], [0, 0, -90], { outer: 20, inner: 8, intensity: 0.0, radius: 8 }), ...NIGHT, sky: { top: [0.012, 0.011, 0.03], horizon: [0.01, 0.008, 0.02], ground: [0.004, 0.004, 0.008], size: 150 },
      rim: { dir: [0.15, 0.55, -1], color: [0.62, 0.5, 1], intensity: 12 * rimUp }, bg: { top: [0.0005, 0.0005, 0.001], bottom: mul([0.016, 0.01, 0.034], rimUp), glow: { x: 0.5, y: 0.5, r: 0.42, color: [0.16, 0.085, 0.34], amount: 0.55 * rimUp } }, gloss: 1, post: { bloom: 0.2, vignette: 0.7, fade: t < 64.2 ? 1 - seg(t, 64, 64.2) : shut ? seg(t, 67.86, 67.95) : 0 },
    };
  }

  /* ═══ 68～73：片名掉下來；73～76：後面那隻把「棋」推下去 ═══ */
  const WORD = 'P2P西洋棋', CELL = 2.75;
  const LET = [...WORD].map((ch, i) => {
    let rows = bitmap(ch);
    while (!rows.at(-1).some(Boolean)) rows = rows.slice(0, -1);
    while (!rows[0].some(Boolean)) rows = rows.slice(1);
    const c0 = Math.min(...rows.map(r => { const k = r.indexOf(true); return k < 0 ? 99 : k; })), c1 = Math.max(...rows.map(r => r.lastIndexOf(true)));
    rows = rows.map(r => r.slice(c0, c1 + 1));
    engine.mesh(`T${i}`, bitmapMesh(rows, 4, i < 3 ? '#f8d660' : '#f8f1e2', i < 3 ? '#b98a2c' : '#8f7fd0'));
    const k = i < 3 ? CELL * 1.2 : CELL;
    return { i, w: rows[0].length * k, h: rows.length * k, k };
  });
  { let x = 0; LET.forEach((l, i) => { l.x = x + l.w / 2; x += l.w + (i === 2 ? 15 : i < 3 ? 6.5 : 7.5); }); const W = LET.at(-1).x + LET.at(-1).w / 2; for (const l of LET) l.x -= W / 2; }
  const D = LET[5];
  label('sub:title', '打開瀏覽器就能玩', 6, '#f6efe0');
  const SHELF = { w: 226, front: 17 };
  function titleScene(t, s) {
    s.add('floor', trs(0, -40, 0, 0, 0, 0, SHELF.w, 40, SHELF.front * 2), [0.15, 0.115, 0.3]);
    s.add('floor', trs(0, -2.4, 0, 0, 0, 0, SHELF.w + 3, 2.4, SHELF.front * 2 + 3), C.accent);
    const dropped = LET.map((l, i) => {
      const T = TITLE_DROPS[i], fall = 0.3, a = t - T;
      const y = a < 0 ? 170 * (1 - clamp(1 + a / fall) ** 2) : 0, k = a > 0 ? Math.exp(-a * 9) * Math.cos(a * 30) : 0;
      return { l, a, y, k, on: a > -fall };
    });
    return dropped;
  }
  const letter = (s, { l, y, k }, o = {}) => s.add(`T${l.i}`, trs(l.x + (o.x ?? 0), y + (o.y ?? 0), o.z ?? 0, 0, o.pitch ?? 0, o.roll ?? 0, l.k * (1 + 0.07 * k), l.k * (1 - 0.15 * k), l.k));
  /** 跟著片名一起出場的貓：站在哪個字上面 */
  const GUESTS = [
    { id: 'wp', T: GUEST_AT[0], x: () => LET[0].x, y: () => LET[0].h, yaw: 0.25 }, { id: 'bn', T: GUEST_AT[1], x: () => LET[2].x + 1, y: () => LET[2].h, yaw: 1.0 },
    { id: 'wr', T: GUEST_AT[2], x: () => LET[1].x, y: () => LET[1].h, yaw: 0.1, s: 0.86 }, { id: 'bq', T: GUEST_AT[3], x: () => LET[3].x, y: () => LET[3].h, yaw: 0.2 }, { id: 'wk', T: GUEST_AT[4], x: () => LET[4].x, y: () => LET[4].h, yaw: -0.2 },
  ];
  function guests(s, t) {
    const b = beat(t), nod = t > 70.5 && t < 73 ? Math.exp(-b * 9) * 0.22 : 0;
    GUESTS.forEach((g, i) => {
      const a = t - g.T, fall = 0.3;
      if (a < -fall) return;
      const y = a < 0 ? 120 * (1 - (1 + a / fall) ** 2) : 0, k = a > 0 ? Math.exp(-a * 10) * Math.cos(a * 30) : 0, id = idle(t, i + 3);
      const stare = t > GAG.hit ? smooth(seg(t, GAG.hit + 0.03, GAG.hit + 0.14)) : 0;                  // 全部轉頭看掉下去的字
      cat(s, rigs, g.id, { x: g.x(), y: g.y() + y, z: 0, yaw: g.yaw, s: g.s ?? 1.05, sy: 1 - 0.28 * k, sx: 1 + 0.16 * k, tail: id.tail, blink: id.blink && !stare, headPitch: nod + 0.35 * stare, headYaw: 0.75 * stare, eye: g.id[0] === 'b' ? 0.6 : 0.1, pop: g.id[1] === 'r' ? outBack(seg(a, 0.1, 0.3), 2) : 1 });
      puff(s, a, [g.x(), g.y(), 0], { n: 10, speed: 50, seed: i });
    });
  }
  const titleLook = t => ({
    key: spot([-110, 190, 190], [0, 12, 0], { outer: 40, inner: 30, intensity: 2.3, radius: 13, color: [1, 0.94, 0.86] }),
    sky: { top: [0.3, 0.26, 0.5], horizon: [0.24, 0.19, 0.4], ground: [0.12, 0.09, 0.2], size: 170 }, rim: { dir: [0.5, 0.45, -1], color: [0.85, 0.66, 1], intensity: 1.0 },
    bg: { top: [0.02, 0.013, 0.055], bottom: [0.13, 0.075, 0.25], glow: { x: 0.5, y: 0.55, r: 0.5, color: [0.5, 0.26, 0.55], amount: 0.5 * smooth(seg(t, 68, 69.5)) } }, gloss: 0,
  });
  function title(t) {
    const s = new Scene();
    for (const d of titleScene(t, s)) {
      if (d.on) letter(s, d);
      puff(s, d.a, [d.l.x, 0, 4], { n: 20, speed: 95, up: 18, seed: d.l.i, size: 2.4 });
    }
    guests(s, t);
    const sub = seg(t, 70.5, 70.8);
    if (sub > 0) textQuad(s, 'sub:title', '打開瀏覽器就能玩', -(widthOf('打開瀏覽器就能玩') + 2) * 1.12 / 2, -24.5, SHELF.front + 2.2, 1.12, { gain: sub });
    const sh = shake(t, TITLE_DROPS.map((T, i) => [T, i === 5 ? 1.5 : 0.8]), 2.2), u = easeOut(seg(t, 68, 73), 2);
    const pos = [lerp(-34, 0, u), lerp(8, 22, u), lerp(232, 262, u)];
    dust(s, t, { n: 90, center: [0, 50, 20], size: [300, 130, 120], bright: 0.5, scale: 0.35, eye: pos, clear: 90 });
    return { scene: s, cam: { pos: add(pos, sh), target: add([0, 17, 0], mul(sh, 0.6)), fov: 33, aperture: 1.2, focus: pos[2] - 4 }, ...titleLook(t), post: { bloom: 0.1, vignette: 0.45, flash: [1, 0.97, 0.92, 0.9 * Math.exp(-(t - 68) * 10)] } };
  }
  /** 「棋」被推了幾下：往前滑、最後翻下去 */
  function pushed(t) {
    let z = 0;
    GAG.push.forEach((T, i) => { z += [4.5, 5.5, 8][i] * easeOut(seg(t, T, T + 0.13), 2); });
    const f = t - GAG.fall - 0.08;
    if (f <= 0) return { z, pitch: 0, y: 0, f };
    const rot = Math.min(2.6, 3.2 * f + 9 * f * f), y = -230 * Math.max(0, f - 0.13) ** 2 * 2;
    return { z: z + 24 * f, pitch: rot, y, f };
  }
  function gag(t) {
    const s = new Scene(), st = titleScene(t, s), p = pushed(t);
    st.forEach((d, i) => { if (i < 5) letter(s, d); });
    // 繞著底邊翻出去
    s.add('T5', chain(translate(D.x, p.y, p.z + 2 * D.k), rotX(p.pitch), translate(0, 0, -2 * D.k), scale(D.k)));
    guests(s, t);
    textQuad(s, 'sub:title', '打開瀏覽器就能玩', -(widthOf('打開瀏覽器就能玩') + 2) * 1.12 / 2, -24.5, SHELF.front + 2.2, 1.12);
    // 躲在後面的小黑貓，一隻手往前推
    const arm = GAG.push.reduce((m, T) => Math.max(m, Math.exp(-((t - T - 0.05) ** 2) / 0.0035)), 0), up = t > GAG.fall ? 1 - smooth(seg(t, GAG.stare + 0.05, GAG.stare + 0.3)) : 1;
    const back = smooth(seg(t, GAG.look, GAG.look + 0.2)), zc = -13 + pushed(t).z * 0.5 * (p.f > 0 ? 0 : 1) + (p.f > 0 ? 9 : 0) * smooth(seg(p.f, 0, 0.1));
    const look = t < GAG.stare ? 0.42 * seg(p.f, 0.05, 0.2) : 0.42 * (1 - smooth(seg(t, GAG.stare, GAG.stare + 0.12)));   // 先看著它掉，再慢慢抬頭看鏡頭
    cat(s, rigs, 'bp', { x: D.x, z: zc, yaw: 0, s: 1.35, headPitch: look, blink: pulse(t, GAG.stare + 0.26, 0.09) === 1, eye: 0.9, tail: Math.sin(t * 7) * 0.9, y: 0 });
    if (back > 0) s.add('bb:armL', chain(translate(D.x + 3.4, 9.5 * 1.35, zc + 3), rotX(-0.06 - 0.25 * (1 - arm)), scale(1.35, 1.35, 1.35 * (0.8 + 0.75 * arm) * Math.max(0.05, up))));
    const u = smooth(seg(t, 73, 74.4));
    const pos = [lerp(0, 22, u), lerp(22, 20, u), lerp(262, 214, u)];
    return { scene: s, cam: { pos: add(pos, shake(t, [[GAG.hit, 1]], 1.2)), target: [lerp(0, 26, u), lerp(17, 12, u), 0], fov: 33, aperture: 1.2, focus: pos[2] - 2 }, ...titleLook(t), post: { bloom: 0.1, vignette: 0.45, fade: t >= GAG.end ? 1 : 0 } };
  }

  /* ═══ 62～64：快剪。[開始, 鏡頭, 那個鏡頭的時間, 速度] ═══ */
  const face = (id, bg, o = {}) => t => {                                  // 大頭特寫
    const s = new Scene(), col = hexLin(bg), h = rigs[id].head;
    cat(s, rigs, id, { yaw: o.yaw ?? 0, eye: id[0] === 'b' ? 0.9 : 0.15, headRoll: 0.1 * Math.sin(t * 20), ...o });
    return {
      scene: s, cam: { pos: [2, h[1] + 4, 48], target: [0, h[1] + 3.5, 0], fov: 25, aperture: 0.4, focus: 42 }, key: spot([-60, 90, 90], [0, 12, 0], { outer: 40, inner: 30, intensity: 1.9, radius: 10 }),
      sky: { top: [0.45, 0.45, 0.55], horizon: [0.4, 0.37, 0.42], ground: mul(col, 0.35), size: 50 }, rim: { dir: [0.7, 0.45, -1], color: [1, 0.95, 1], intensity: 1 }, bg: { top: col, bottom: mul(col, 0.8) }, gloss: 0, post: { bloom: 0.05, vignette: 0.35 },
    };
  };
  const CUTS = [
    [t => mate(t), 51.1, 1], [card('r'), 37.2, 1], [t => A.shots.many(t, t), 19.4, 2], [card('n'), 35.12, 1],
    [t => A.shots.climb(t), 29.3, 1.2], [card('b'), 36.3, 1], [t => A.shots.rain(t), 12.9, 1], [card('q'), 38.2, 1],
    [face('wk', '#e2604f'), 0, 1], [face('bq', '#ef8fb2'), 0, 1], [face('wn', '#58a9dc', { yaw: -0.5 }), 0, 1], [face('br', '#efe0c2'), 0, 1], [face('wp', '#8672cf'), 0, 1], [face('bp', '#f6cf4e'), 0, 1],
  ].map((c, i) => [CUT_AT[i], ...c]);
  function rush(t) {
    const c = CUTS.findLast(x => t >= x[0] - 1e-6) ?? CUTS[0];
    const f = c[1](c[2] + (t - c[0]) * c[3]);
    return { ...f, post: { ...f.post, flash: [1, 1, 1, Math.max(0.25 * Math.exp(-(t - c[0]) * 30), seg(t, 63.8, 63.98))], fade: 0 } };
  }

  /* ─── 每個鏡頭用到哪些截圖 ─── */
  const USES = {
    lobby: () => ['ai/lobby', 'ai/lobby-hard', 'ai/lobby-white'],
    play: t => [plyAt(t), plyAt(t + 0.02)].map(n => `ai/p${pad2(n)}`), popup: () => ['ai/p39-empty'], result: () => ['ai/p42'],
    room: () => ['p2p/h-wait', 'p2p/g-lobby', ...CODE_AT.map((_, i) => `p2p/g-code${i + 1}`)],
    friends: t => [...new Set([netPly(t), netPly(t + 0.02)])].flatMap(n => [`p2p/h-${pad2(n)}`, `p2p/g-${pad2(n)}`]).concat(t > 59.4 ? ['p2p/h-end', 'p2p/g-end'] : []),
  };
  return {
    prepare: (t, name) => Promise.all((USES[name]?.(t) ?? []).map(need)),
    shots: { army, p: card('p'), n: card('n'), b: card('b'), r: card('r'), q: card('q'), k: card('k'), lobby, play: playShot, popup, sac, mate, result, room, friends, emotes, rush, dark, title, gag },
    quality: { play: 0.34, result: 0.5, rush: 0.75 },
  };
};
