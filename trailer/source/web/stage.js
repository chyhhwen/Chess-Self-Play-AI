// 場景工具：棋盤、棋子的姿勢、打光、灰塵
import {
  trs, matmul, translate, rotX, rotY, rotZ, scale, chain, about, hexLin, clamp, lerp, seg, smooth, easeOut, easeIn, rnd, noise1, spring, IDENT,
} from './math.js';
import { boxMesh, boardMesh, dotMesh, moonMesh, MAT } from './models.js';

/** 一格棋盤的邊長（體素） */
export const SQ = 30;
export const C = {
  light: hexLin('#efe4d0'), dark: hexLin('#a596c4'), rim: hexLin('#4a3f73'), accent: hexLin('#a596e0'), night: hexLin('#1c1b22'),
  gold: hexLin('#f6cf4e'), pink: hexLin('#f6a0c0'), blue: hexLin('#6ab8e6'), red: hexLin('#e05a5a'), ok: hexLin('#5ccf8f'), kraft: hexLin('#ddb07a'),
};
/** 格子（'e4'）→ 世界座標。白方在 +z 那側 */
export const sq = s => [(s.charCodeAt(0) - 97 - 3.5) * SQ, 0, (3.5 - (Number(s[1]) - 1)) * SQ];
/** 面向：白方朝 -z、黑方朝 +z */
export const faceOf = color => (color === 'w' ? Math.PI : 0);

export function stageMeshes(engine) {
  engine.mesh('tile', boxMesh(SQ - 0.5, 5, SQ - 0.5, '#ffffff', MAT.tile));
  engine.mesh('cube', boxMesh(1, 1, 1));
  engine.mesh('glow', boxMesh(1, 1, 1, '#ffffff', MAT.glow));
  engine.mesh('floor', boxMesh(1, 1, 1, '#ffffff', MAT.tile));
  engine.mesh('slab', boxMesh(1, 1, 1, '#ffffff', MAT.cloth));
  engine.mesh('board', boardMesh(SQ));
  engine.mesh('dot', dotMesh());
  engine.mesh('moon', moonMesh());
  engine.mesh('step', boxMesh(1, 1, 1, '#ffffff', MAT.cloth, 0.5));
  for (const m of ['tile', 'floor']) engine.meshes.get(m).floor = true;
}

/**
 * 棋盤。opt.only(file, rank) 可以只畫一部分；opt.tint(file, rank) 回傳 { mul, glow } 改亮度或發光；
 * opt.y(file, rank) 每格的高度（浮起來的動畫）
 */
export function board(s, { x = 0, z = 0, y = 0, only, tint, yOf, rim = true } = {}) {
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) {
    if (only && !only(f, r)) continue;
    const base = (f + r) % 2 ? C.light : C.dark;
    const t = tint?.(f, r);
    const k = t?.mul ?? 1;
    const col = t?.color ?? base;
    const dy = yOf?.(f, r) ?? 0;
    s.add('tile', translate(x + (f - 3.5) * SQ, y - 5 + dy, z + (3.5 - r) * SQ), [col[0] * k, col[1] * k, col[2] * k], t?.glow ?? 0);
  }
  if (rim) {
    const L = 8 * SQ, w = 9;
    for (const [dx, dz, sx, sz] of [[0, L / 2 + w / 2, L + 2 * w, w], [0, -L / 2 - w / 2, L + 2 * w, w], [L / 2 + w / 2, 0, w, L], [-L / 2 - w / 2, 0, w, L]]) {
      s.add('slab', trs(x + dx, y - 8, z + dz, 0, 0, 0, sx, 9, sz), C.rim);
    }
  }
}

/** 一隻貓。id 例如 'wk'。o 裡都是可省略的姿勢 */
export function cat(s, rigs, id, o = {}) {
  const rig = rigs[id];
  const sc = o.s ?? 1;
  let m = trs(o.x ?? 0, o.y ?? 0, o.z ?? 0, o.yaw ?? 0, 0, 0);
  // 俯仰、側滾繞著身體中間轉，縮放（壓扁、拉長）以腳底為準
  const mid = o.mid ?? 9;
  if (o.pitch || o.roll) m = matmul(m, about(0, mid * sc, 0, matmul(rotX(o.pitch ?? 0), rotZ(o.roll ?? 0))));
  if (o.lean) m = matmul(m, matmul(rotX(o.lean), rotZ(o.leanSide ?? 0)));
  m = matmul(m, scale((o.sx ?? 1) * sc, (o.sy ?? 1) * sc, (o.sz ?? o.sx ?? 1) * sc));
  m = matmul(m, translate(...rig.center));
  const tint = o.tint ?? [1, 1, 1], em = o.em ?? 0, sh = o.shadow ?? true;
  const pop = o.pop ?? 1;
  const drop = -15 * (1 - pop);
  const [hx, hy, hz] = rig.head;
  const isBox = id[1] === 'r';
  const H = chain(m, translate(hx + 0.5, hy + (isBox ? drop : 0) + (o.headY ?? 0), hz), rotY(o.headYaw ?? 0), rotX(o.headPitch ?? 0), rotZ(o.headRoll ?? 0), translate(-0.5, 0, 0));
  for (const { group, mesh, pivot } of rig.parts) {
    const P = translate(...pivot);
    if (group === 'head') s.add(mesh, H, tint, em, sh);
    else if (group === 'open') { if (!o.blink) s.add(mesh, H, tint, o.eye ?? em, sh); }
    else if (group === 'closed') { if (o.blink) s.add(mesh, H, tint, em, sh); }
    else if (group === 'hat') {
      if (o.hat === false) continue;
      s.add(mesh, chain(H, P, translate(0.5, o.hatY ?? 0, 0.5), rotY(o.hatYaw ?? 0), rotZ(o.hatRoll ?? 0), translate(-0.5, 0, -0.5)), tint, em, sh);
    } else if (group === 'tail') s.add(mesh, chain(m, P, rotY((o.tail ?? 0) * 0.5), rotZ((o.tail ?? 0) * 0.35)), tint, em, sh);
    else if (group === 'cat' && isBox) s.add(mesh, chain(m, translate(0, drop, 0), P), tint, em, sh);
    else if (group === 'paws') { if (pop > 0.75) s.add(mesh, chain(m, translate(0, 3 * (1 - outSnap(pop)), 0), P), tint, em, sh); }
    else if (group === 'armL') s.add(mesh, chain(m, translate(0, o.armL ?? 0, 0), P, rotX(o.armPitch ?? 0)), tint, em, sh);
    else if (group === 'armR') s.add(mesh, chain(m, translate(0, o.armR ?? 0, 0), P, rotX(o.armPitch ?? 0)), tint, em, sh);
    else s.add(mesh, matmul(m, P), tint, em, sh);
  }
  return H;
}
const outSnap = p => clamp((p - 0.75) * 4);

/** 平常坐著時的小動作：尾巴慢慢擺、偶爾眨眼、呼吸 */
export function idle(t, k) {
  const period = 2.6 + rnd(k, 1) * 2.2, ph = (t + rnd(k, 2) * period) % period;
  return {
    tail: Math.sin(t * (1.6 + rnd(k, 3)) + k * 1.7) * 0.5,
    blink: ph < 0.12,
    headYaw: noise1(t * 0.45 + k * 7.1, 4) * 0.35,
    headPitch: noise1(t * 0.35 + k * 3.3, 5) * 0.12,
    sy: 1 + Math.sin(t * 2.4 + k) * 0.008,
  };
}

/**
 * 跳一步：u 是 0～1。回傳位置和壓扁拉長。h 是跳多高；rot 是騎士往前飛撲的俯仰
 */
export function hop(a, b, u, h = 16) {
  const crouch = 0.16, land = 0.84;
  let y = 0, sy = 1, sx = 1, p;
  if (u <= 0) return { x: a[0], y: a[1], z: a[2], sx: 1, sy: 1 };
  if (u >= 1) return { x: b[0], y: b[1], z: b[2], sx: 1, sy: 1 };
  if (u < crouch) {
    const k = Math.sin((u / crouch) * Math.PI / 2);
    sy = 1 - 0.22 * k; sx = 1 + 0.12 * k; p = 0;
  } else if (u > land) {
    const k = 1 - (u - land) / (1 - land), e = Math.sin(k * Math.PI);
    sy = 1 - 0.2 * e; sx = 1 + 0.11 * e; p = 1;
  } else {
    p = (u - crouch) / (land - crouch);
    y = 4 * h * p * (1 - p);
    const v = Math.abs(1 - 2 * p);
    sy = 1 + 0.12 * v; sx = 1 - 0.05 * v;
  }
  return { x: lerp(a[0], b[0], p), y: lerp(a[1], b[1], p) + y, z: lerp(a[2], b[2], p), sx, sy, p };
}

/** 聚光燈 */
export const spot = (pos, target, { color = [1, 0.93, 0.82], intensity = 6, inner = 14, outer = 20, radius = 6, volume = 0, volumeMax = 900, volColor, near, far } = {}) =>
  ({ pos, target, color, intensity, inner, outer, radius, volume, volumeMax, volColor, near, far });
/** 平行光（太陽） */
export const sun = (dir, { color = [1, 0.95, 0.86], intensity = 3, radius = 0.06, center = [0, 0, 0], size = 180 } = {}) => ({ dir, color, intensity, radius, center, size });

/** 飄在光裡的灰塵 */
export function dust(s, t, { n = 120, center = [0, 60, 0], size = [160, 120, 160], bright = 1.2, seed = 1, scale: k = 0.35, color = [1, 0.95, 0.85], eye = null, clear = 34 } = {}) {
  for (let i = 0; i < n; i++) {
    const sp = 0.6 + rnd(i, seed) * 1.2;
    const x = center[0] + (rnd(i, seed + 1) - 0.5) * size[0] + noise1(t * 0.22 * sp + i, seed + 2) * 9;
    const yy = rnd(i, seed + 3) * size[1] + t * 2.2 * sp;
    const y = center[1] - size[1] / 2 + (yy % size[1]);
    const z = center[2] + (rnd(i, seed + 4) - 0.5) * size[2] + noise1(t * 0.2 * sp + i * 3, seed + 5) * 9;
    if (eye && Math.hypot(x - eye[0], y - eye[1], z - eye[2]) < clear) continue;       // 太靠近鏡頭會糊成一大片點
    const r = k * (0.5 + rnd(i, seed + 6));
    const b = bright * (0.35 + 0.65 * rnd(i, seed + 7));
    s.add('glow', trs(x, y, z, i, i * 0.7, 0, r, r, r), [color[0] * b, color[1] * b, color[2] * b], 1, false);
  }
}

/** 一把小方塊從一個點噴出去（落地的灰、毛線屑）。age 是噴出後幾秒 */
export function burst(s, age, { at = [0, 0, 0], n = 24, speed = 60, up = 50, g = 160, life = 0.8, size = 1.4, colors = [[1, 1, 1]], seed = 1, mesh = 'cube', em = 0, spread = 1, dir = null } = {}) {
  if (age <= 0 || age >= life * 1.4) return;
  for (let i = 0; i < n; i++) {
    const a = rnd(i, seed) * Math.PI * 2, v = speed * (0.35 + 0.65 * rnd(i, seed + 1)) * spread;
    const L = life * (0.6 + 0.8 * rnd(i, seed + 2));
    if (age > L) continue;
    const vx = Math.cos(a) * v + (dir?.[0] ?? 0), vz = Math.sin(a) * v + (dir?.[2] ?? 0), vy = up * (0.3 + 0.9 * rnd(i, seed + 3)) + (dir?.[1] ?? 0);
    const drag = 1 - Math.exp(-age * 2.2);
    let y = at[1] + vy * drag / 2.2 - 0.5 * g * age * age * 0.55;
    if (y < 0.2) y = 0.2;
    const k = size * (0.5 + 0.8 * rnd(i, seed + 4)) * (1 - (age / L) ** 2);
    const c = colors[Math.floor(rnd(i, seed + 5) * colors.length)];
    s.add(mesh, trs(at[0] + vx * drag / 2.2, y, at[2] + vz * drag / 2.2, a + age * 6, age * 8 * (rnd(i, seed + 6) - 0.5), 0, k, k, k), c, em, mesh !== 'glow');
  }
}

/** 落地揚起的一圈灰 */
export const puff = (s, age, at, o = {}) => burst(s, age, { at, n: 14, speed: 70, up: 14, g: 30, life: 0.45, size: 2.2, colors: [[0.75, 0.7, 0.85], [0.9, 0.86, 0.8]], ...o });

/** 子力位置：FEN → [{ id: 'wk', sq: 'e1' }] */
export function fenPieces(fen) {
  const out = [];
  fen.split(' ')[0].split('/').forEach((row, j) => {
    let f = 0;
    for (const c of row) {
      if (/\d/.test(c)) { f += Number(c); continue; }
      out.push({ id: (c === c.toUpperCase() ? 'w' : 'b') + c.toLowerCase(), sq: 'abcdefgh'[f] + (8 - j) });
      f++;
    }
  });
  return out;
}

/**
 * 把棋步變成一串「誰從哪裡到哪裡、吃了誰」，棋子有固定的編號，動畫才接得起來。
 * 回傳 { pieces: [{ id, type 變化, sq }], steps: [{ moves: [{ k, from, to }], captured: k | null, at, promo }] }
 */
export function track(moves) {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  const pieces = fenPieces(start).map((p, k) => ({ k, id: p.id, sq: p.sq }));
  const at = new Map(pieces.map(p => [p.sq, p.k]));
  const now = pieces.map(p => p.id);
  const steps = [];
  let lastDouble = null;
  for (const uci of moves) {
    const from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci[4];
    const k = at.get(from);
    let captured = at.get(to) ?? null, capSq = to;
    const id = now[k], mv = [{ k, from, to }];
    if (id[1] === 'p' && from[0] !== to[0] && captured === null && lastDouble) {   // 吃過路兵
      capSq = to[0] + from[1];
      captured = at.get(capSq) ?? null;
    }
    if (captured !== null) at.delete(capSq);
    at.delete(from);
    at.set(to, k);
    if (id[1] === 'k' && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) {  // 入堡
      const rf = (to[0] === 'g' ? 'h' : 'a') + from[1], rt = (to[0] === 'g' ? 'f' : 'd') + from[1], rk = at.get(rf);
      at.delete(rf); at.set(rt, rk);
      mv.push({ k: rk, from: rf, to: rt });
    }
    if (promo) now[k] = id[0] + promo;
    lastDouble = id[1] === 'p' && Math.abs(Number(from[1]) - Number(to[1])) === 2 ? to : null;
    steps.push({ moves: mv, captured, capSq, id, promo: promo ? id[0] + promo : null });
  }
  return { pieces, steps };
}

/**
 * 播一盤棋：time 是從這盤開始算的秒數；when(i) 給第 i 步開始的時間、dur(i) 每步多久。
 * 回傳每顆棋子現在的 { k, id, pos, u, step }；被吃掉的有 gone（被吃之後幾秒）
 */
export function play(tr, time, when, dur) {
  const st = tr.pieces.map(p => ({ k: p.k, id: p.id, from: p.sq, to: p.sq, u: 1, step: -1, gone: null }));
  for (let i = 0; i < tr.steps.length; i++) {
    const t0 = when(i);
    if (time < t0) break;
    const s = tr.steps[i], d = dur(i), u = clamp((time - t0) / d);
    for (const m of s.moves) Object.assign(st[m.k], { from: m.from, to: m.to, u, step: i });
    if (s.captured !== null && u > 0.72) st[s.captured].gone = time - (t0 + d * 0.72);
    if (s.promo && u > 0.9) st[s.moves[0].k].id = s.promo;
  }
  return st;
}
export { lerp, clamp, seg, smooth, easeOut, easeIn, rnd, noise1, spring, IDENT };
