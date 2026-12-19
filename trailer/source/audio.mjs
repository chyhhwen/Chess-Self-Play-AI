// 配樂和音效：時間點全部來自畫面用的 web/timeline.js。  node audio.mjs [輸出.wav] [--stems]
import { writeFileSync, readFileSync } from 'node:fs';
import * as S from './synth.mjs';
import { master } from './master.mjs';
import { maskCheck, phone } from './check-mix.mjs';
import { DURATION, EYES, LIGHT_A, LIGHT_B, HOP_RULES, RULE_DOTS, RAIN, ZERO, CLIMB, PLY_AT, TAP_AT, POP, NET_PLY, YARN, CARD_AT, CUT_AT, GUEST_AT, SAC, MATE, CODE_AT, EMOTE_AT, ARMY_EYES, YOUR_TURN, TITLE_DROPS, GAG } from './web/timeline.js';
const { hz, rng, Bus, SR } = S;
const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'mix.wav';
const LEN = DURATION + 0.5, B = 0.25;                                      // B：一個八分音符
const bus = Object.fromEntries(['drums', 'bass', 'chords', 'lead', 'sfx', 'hall', 'room', 'echo'].map(k => [k, new Bus(LEN)]));
const R = rng(2024);
/** 放一個聲音進某一軌，順便送一點去殘響（hall 大、room 小）和回音 */
const put = (b, t, x, g = 1, { pan = 0, hall = 0, room = 0, echo = 0 } = {}) => {
  const xs = Array.isArray(x) ? x : null;
  for (const [k, v] of [[b, g], ['hall', g * hall], ['room', g * room], ['echo', g * echo]]) {
    if (!v) continue;
    if (xs) { bus[k].put(t, xs[0], v * 0.7071, -1); bus[k].put(t, xs[1], v * 0.7071, 1); } else bus[k].put(t, x, v, pan);
  }
};
const kicks = [];
const kick = (t, g = 0.85, o) => { kicks.push([t, Math.min(1, g)]); put('drums', t, S.kick(o), g); };
const snare = (t, g = 0.4, o = {}) => put('drums', t, S.snare({ seed: Math.round(t * 1000), ...o }), g, { room: 0.18, hall: 0.06 });
const clap = (t, g = 0.75) => {
  put('drums', t, S.clap({ seed: Math.round(t * 97) }), g, { pan: -0.12, room: 0.25, hall: 0.08 });
  put('drums', t + 0.004, S.clap({ seed: Math.round(t * 89) + 1 }), g * 0.7, { pan: 0.25 });
};
const hat = (t, g = 0.14, open = false) => put('drums', t, S.hat({ open, seed: Math.round(t * 333) % 991 }), g, { pan: 0.28 });
const shake = (t, g = 0.08) => put('drums', t, S.shaker({ seed: Math.round(t * 777) % 887 }), g, { pan: -0.34 });
const tom = (t, f, g = 0.5, pan = 0) => put('drums', t, S.tom(f, { seed: Math.round(t * 55) }), g, { pan, room: 0.2, hall: 0.1 });
const crash = (t, g = 0.3, decay = 1.6) => put('drums', t, S.crash({ decay, seed: Math.round(t * 9) }), g, { pan: 0.1, hall: 0.15 });
const boom = (t, g = 0.8, o = {}) => { kicks.push([t, Math.min(1, g)]); put('drums', t, S.boom({ seed: Math.round(t * 7), ...o }), g, { hall: 0.12 }); };
const KN = Array.from({ length: 40 }, (_, i) => S.knock(i + 1, { pitch: 0.8 + (i % 10) * 0.085 }));
const knock = (t, g = 0.35, pan = 0, pitch = null, rm = 0.22) => put('sfx', t, pitch === null ? KN[Math.floor(R() * 40)] : S.knock(Math.round(t * 531) % 500, { pitch }), g, { pan, room: rm });

/* ═══ 和弦、主旋律 ═══ */
const CH = {
  Am: { b: 'A1', v: ['A3', 'E4', 'A4', 'C5'], t: ['A', 'C', 'E'] }, F: { b: 'F1', v: ['A3', 'F4', 'A4', 'C5'], t: ['F', 'A', 'C'] },
  C: { b: 'C2', v: ['G3', 'E4', 'G4', 'C5'], t: ['C', 'E', 'G'] }, G: { b: 'G1', v: ['G3', 'D4', 'G4', 'B4'], t: ['G', 'B', 'D'] },
  Dm: { b: 'D2', v: ['A3', 'D4', 'F4', 'A4'], t: ['D', 'F', 'A'] }, E: { b: 'E1', v: ['G#3', 'E4', 'G#4', 'B4'], t: ['E', 'G#', 'B'] },
};
const THEME = {                                                           // 主旋律：一小節八格
  Am: [['E5', 3], ['D5', 1], ['C5', 2], ['A4', 2]], F: [['C5', 3], ['D5', 1], ['C5', 2], ['A4', 2]],
  C: [['G4', 2], ['C5', 2], ['E5', 2], ['G5', 2]], G: [['F5', 1], ['E5', 1], ['D5', 4], ['B4', 2]],
};
const theme = (t0, bars, fn) => bars.forEach((c, i) => { let t = t0 + i * 2; for (const [n, d] of THEME[c]) { fn(n, t, d * B, i); t += d * B; } });
const up = (n, k) => S.midi(n) + 12 * k;
const pad = (t, dur, c, g = 0.1, { fc = 900, fc2 = fc, a = 0.5, r = 0.7, hall = 0.35, v = CH[c].v, spread = 12 } = {}) =>
  v.forEach((n, i) => put('chords', t, S.supersaw(hz(n), dur, { voices: 5, spread, a, d: 1, s: 0.9, r, q: 0.7, seed: i + 1, fc: u => fc + (fc2 - fc) * Math.min(1, u / dur) }), g, { hall }));
const stab = (t, c, g = 0.16, { dur = 0.16, fc = 5200, low = 700, k = 13, hall = 0.12, v = CH[c].v } = {}) =>
  v.forEach((n, i) => put('chords', t, S.supersaw(hz(n), dur, { voices: 7, spread: 14, a: 0.003, d: 0.16, s: 0.5, r: 0.07, q: 0.9, seed: i + 3, fc: u => low + (fc - low) * Math.exp(-u * k) }), g, { hall, room: 0.1 }));
const bassN = (t, n, dur, g = 0.42, o = {}) => put('bass', t, S.bass(hz(n), dur, o), g);
const bellN = (t, n, g = 0.2, o = {}, s = {}) => put('lead', t, S.bell(hz(n), o), g, { hall: 0.4, echo: 0.18, ...s });
const pizz = (t, n, g = 0.4, s = {}, o = {}) => put('lead', t, S.pluck(hz(n), { decay: 0.42, bright: 0.35, seed: Math.round(t * 16) % 97, ...o }), g, { room: 0.25, ...s });
const mari = (t, n, g = 0.2, s = {}) => put('lead', t, S.marimba(hz(n)), g, { room: 0.2, hall: 0.12, ...s });
const lead = (t, n, dur, g = 0.12) => {
  put('lead', t, S.chip(hz(n), dur * 0.86, { duty: 0.25 }), g, { pan: -0.1, echo: 0.3, hall: 0.14 });
  put('lead', t, S.chip(hz(n) * 1.004, dur * 0.86, { duty: 0.5, fc: 3400 }), g * 0.55, { pan: 0.3, hall: 0.14 });
};
const meow = (t, n, g = 0.3, dur = 0.34, o = {}, s = {}) => put('sfx', t, S.meow(hz(n), dur, { seed: Math.round(t * 10), ...o }), g, { room: 0.22, hall: 0.06, ...s });

/* ═══ 常用的音效 ═══ */
const tick = (t, g = 0.06, pan = 0) => put('sfx', t, S.layer(S.noise(0.02, { env: u => Math.exp(-u * 380), type: 'hp', fc: () => 3200, seed: Math.round(t * 1000) % 701 }), S.sine(0.03, 2100 + R() * 500, u => 0.4 * Math.exp(-u * 190))), g, { pan, room: 0.3 });
const typeOn = (t, n, gap, g = 0.07) => { for (let i = 0; i < n; i++) tick(t + i * gap, g, -0.2 + i * 0.06); };
const whoosh = (t, dur, g = 0.3, o = {}, pan = 0) => put('sfx', t, S.whoosh(dur, { seed: Math.round(t * 100), ...o }), g, { pan, hall: 0.12 });
const blink = (t, g = 0.14) => put('sfx', t, S.blink(), g, { room: 0.3 });
const hopS = (t, dur, f = 300, g = 0.14, pan = 0) => { put('sfx', t + dur * 0.16, S.boing(f, 0.2), g, { pan, room: 0.15 }); knock(t + dur * 0.84, g * 1.9, pan); };
const heart = (t, g = 0.5) => { put('drums', t, S.kick({ f0: 42, sweep: 40, decay: 11, click: 0, drive: 1.2 }), g); put('drums', t + 0.17, S.kick({ f0: 40, sweep: 26, decay: 13, click: 0, drive: 1.1 }), g * 0.65); for (const [d, v] of [[0, 0.3], [0.17, 0.18]]) put('drums', t + d, S.tom(105, { seed: 3 }), g * v); };
const clunk = (t, g = 0.6) => {                                           // 大燈的開關
  put('sfx', t, S.layer(S.knock(5, { pitch: 0.42 }), S.gain(S.ting(0.45, 0.09), 0.16)), g, { hall: 0.35 });
  boom(t, g * 0.5, { len: 0.5, f: 46, air: 0.3 });
  for (const [a, d, v] of [[0, 0.05, 1], [0.1, 0.34, 0.8]]) put('sfx', t + a, S.noise(d, { env: u => v * Math.exp(-u * 7) * (0.6 + 0.4 * Math.sin(u * 754)), fc: () => 2400, q: 3, seed: 8 }), g * 0.1);
};
const braam = (t, n, dur, g) => {
  const x = S.supersaw(hz(n), dur, { voices: 7, spread: 18, a: 0.02, d: 0.5, s: 0.65, r: 0.35, q: 0.8, fc: u => 130 + 1500 * Math.exp(-u * 2.4) * Math.min(1, u * 14) });
  for (const c of x) for (let i = 0; i < c.length; i++) c[i] = Math.tanh(c[i] * 2.4);
  put('chords', t, x, g, { hall: 0.3 });
};
const crumble = (t, n, dur, g = 0.4, pan = 0) => { for (let i = 0; i < n; i++) { const u = (i / n) ** 1.5; knock(t + u * dur + R() * 0.02, g * (1 - u * 0.75) * (0.6 + R() * 0.5), pan + (R() - 0.5) * 0.5, 0.5 + R() * 0.8); } };

/* ─── 0～12：一片黑、亮燈、音樂盒 ─── */
for (const [n, g] of [['A1', 0.2], ['E2', 0.1], ['A2', 0.05]]) put('bass', 0.15, S.supersaw(hz(n), 7.5, { voices: 5, spread: 7, a: 2.2, d: 1, s: 1, r: 0.5, q: 0.7, fc: u => 170 + 70 * Math.sin(u * 0.9) }), g, { hall: 0.15 });
put('lead', EYES.open, S.bell(hz('A6'), { decay: 0.7 }), 0.12, { hall: 0.9 });
for (const t of [1.45, 3.6, 5.58]) blink(t);
clunk(LIGHT_A, 0.75); clunk(LIGHT_B, 0.7);
whoosh(2.2, 1.6, 0.05, { lo: 200, hi: 900 });
typeOn(2.75, 5, 0.1); typeOn(4.75, 5, 0.1); typeOn(6.75, 5, 0.1); typeOn(9.5, 5, 0.09); typeOn(10.5, 5, 0.09);
whoosh(4.72, 0.3, 0.035, { lo: 500, hi: 1800 }, 0.3); whoosh(5.5, 0.35, 0.04, { lo: 500, hi: 2000 }, -0.3);
bellN(3.0, 'E6', 0.08, { decay: 0.6 }); bellN(3.5, 'A5', 0.07, { decay: 0.6 });
theme(4, ['Am', 'F', 'C', 'G'], (n, t, d) => bellN(t, up(n, 1), 0.15 * (n === 'E5' || n === 'G5' ? 1.1 : 1), { decay: 0.4 + d * 0.3 }, { hall: 0.5, echo: 0.28, pan: -0.15 }));
['Am', 'F', 'C', 'G'].forEach((c, i) => pad(4 + i * 2, 1.9, c, 0.035 + i * 0.008, { fc: 420 + i * 120, fc2: 620 + i * 160, a: 0.7, r: 0.9 }));
for (const [t, n] of [[8, 'C2'], [10, 'G1']]) bassN(t, n, 1.8, 0.2, { open: 260, close: 160 });
['G3', 'C4', 'E4', 'C4', 'G4', 'E4', 'C4', 'E4', 'G3', 'B3', 'D4', 'B3', 'G4', 'D4', 'B3', 'D4'].forEach((n, i) => pizz(8 + i * B, n, 0.16 + i * 0.012, { pan: i % 2 ? 0.35 : -0.35, hall: 0.2 }));
RULE_DOTS.forEach((t, i) => { put('sfx', t, S.pop(620 + i * 160), 0.2, { room: 0.3 }); mari(t, i ? 'A5' : 'F5', 0.12); });
hopS(HOP_RULES, 0.42, 280, 0.2);
put('sfx', LIGHT_B + 0.07, S.boing(430, 0.22), 0.26, { room: 0.2 });
for (const [t, g] of [[10, 0.28], [10.5, 0.3], [11, 0.36], [11.5, 0.42]]) kick(t, g, { click: 0.05, drive: 1.2 });
blink(10.9, 0.12); blink(11.68, 0.2); whoosh(11.28, 0.25, 0.05, { lo: 500, hi: 2000 });
put('drums', 11.2, S.reverse(0.8, 4), 0.2);

/* ─── 12～14：棋子從天而降 ─── */
for (const [T, q] of RAIN) {
  if (q === 'e2' || q === 'e7') continue;
  const pan = (q.charCodeAt(0) - 100.5) / 5, back = !/[27]/.test(q[1]);
  knock(T, back ? 0.24 : 0.22, pan, back ? 0.62 : 0.95 + (q.charCodeAt(0) - 97) * 0.06);
  if (back && Number(q[1]) === 1) tom(T, q[0] === 'e' ? 62 : 84 + Math.abs(q.charCodeAt(0) - 101) * 12, 0.42, pan);
  whoosh(T - 0.28, 0.3, back ? 0.05 : 0.025, { lo: 900, hi: 2600, peak: 0.85 }, pan);
}
pad(12, 1.5, 'Am', 0.05, { fc: 500, fc2: 3800, a: 0.6, r: 0.12 });
for (let i = 0; i < 12; i++) bassN(12 + i * 0.125, i % 4 === 3 ? 'E2' : 'A1', 0.09, 0.16 + i * 0.016, { open: 500 + i * 60 });
boom(13.5, 0.95, { len: 1.3 }); crash(13.5, 0.2, 0.9); stab(13.5, 'Am', 0.2, { dur: 0.3, k: 6 }); bassN(13.5, 'A1', 0.36, 0.4);

/* ─── 14～18：還沒學會，同一段旋律彈得亂七八糟 ─── */
const WRONG = ['E5', 'Bb4', 'G#5', 'C4', 'F#5', 'A4', 'D#5', 'G4', 'B5', 'C#4', 'F5', 'Eb4', 'A#5', 'D4', 'G#4', 'C#5'];
WRONG.forEach((n, i) => {
  const t = ZERO.start + i * ZERO.step;
  pizz(t, n, 0.95, { pan: i % 2 ? 0.25 : -0.25 }, { decay: 0.3, bright: 0.45 });
  put('lead', t, S.chip(hz(n), 0.1, { duty: 0.5, fc: 2600, s: 0.3 }), 0.11, { room: 0.2 });
  knock(t + ZERO.dur * 0.85, 0.26, i % 2 ? 0.3 : -0.3);
});
['A2', 'E2', 'A2', 'Eb2', 'G#2', 'D2', 'B2', 'F2'].forEach((n, i) => {
  const t = 14 + i * 0.5;
  put('bass', t, S.bass(hz(n), 0.17, { open: 620, close: 170, k: 18, sub: 0.7 }), 0.33, { room: 0.12 });
  for (const m of ['C4', 'E4']) pizz(t + B, m, 0.17, { pan: 0.1 }, { decay: 0.2 });
});
typeOn(15, 5, 0.08);

/* ─── 18～24：同時 512 盤。棋子落下的聲音越來越密，最後像下雨 ─── */
boom(18, 0.5, { len: 0.8 });
const arp = (t0, c, n, g, oct, o = {}) => {
  const T = CH[c].t, P = [0, 1, 2, 3, 4, 3, 2, 1];
  for (let i = 0; i < n; i++) {
    const k = P[i % 8], m = S.midi(T[k % 3] + (4 + oct)) + (k >= 3 ? 12 : 0);
    pizz(t0 + i * 0.125, m, g * (i % 4 ? 0.8 : 1.1), { pan: o.pan ?? (i % 2 ? 0.5 : -0.5), hall: 0.15, echo: o.echo ?? 0.1 }, { decay: 0.35, bright: 0.5 });
  }
};
['Am', 'F', 'G'].forEach((c, i) => {
  const t = 18 + i * 2;
  arp(t, c, 16, 0.22, 0);
  if (i) arp(t, c, 16, 0.17, 1, { echo: 0.25 });
  if (i > 1) arp(t, c, 16, 0.12, 2, { echo: 0.3 });
  pad(t, 1.95, c, 0.03 + i * 0.016, { fc: 500 + i * 500, fc2: 1000 + i * 1100, a: 0.3, r: 0.3 });
  for (let k = 0; k < 8; k++) if (i) bassN(t + k * B, CH[c].b, 0.17, 0.24 + i * 0.05, { open: 500 + i * 250 });
});
for (let t = 18.1; t < 23.95;) {
  const u = (t - 18) / 6, rate = 9 * 28 ** Math.min(1, u * 1.15);
  knock(t, 0.3 / (rate / 9) ** 0.42, (R() * 2 - 1) * Math.min(1, 0.3 + u), null, 0.1);
  t += -Math.log(1 - R()) / rate;
}
boom(19.5, 0.8, { len: 1.1 }); crash(19.5, 0.12, 0.9); stab(19.5, 'Am', 0.12, { dur: 0.25, k: 7 }); tom(20.5, 120, 0.3);
for (let i = 0; i < 8; i++) { kick(20 + i * 0.5, 0.45 + i * 0.03, { click: 0.15 }); if (i >= 4) { hat(20 + i * 0.5 + B, 0.1); if (i % 2) clap(20 + i * 0.5, 0.3); } }
put('sfx', 22, S.riser(2, { seed: 3 }), 0.17, { hall: 0.1 });
for (let i = 0; i < 12; i++) snare(23.25 + i * 0.0625, 0.05 + i * 0.016, { tone: 0.6 });

/* ─── 24～31：往上爬，旋律彈對了 ─── */
const groove = (t0, beats, { k = 0.8, c = 0.7, h = 0.13, s = 0.07 } = {}) => {
  for (let i = 0; i < beats; i++) { const t = t0 + i * 0.5; kick(t, k); if (i % 2) clap(t, c); hat(t + B, h, true); for (let j = 0; j < 4; j++) shake(t + j * 0.125, s * (j % 2 ? 0.7 : 1)); }
};
const pump = (t0, c, beats, g = 0.4, open = 900) => {
  const b = CH[c].b, P = [0, null, 1, 0, null, 0, 1, null];
  for (let i = 0; i < beats * 4; i++) { const p = P[i % 8]; if (p !== null) bassN(t0 + i * 0.125, up(b, p), 0.105, g * (p ? 0.82 : 1), { open }); }
};
const rhythm = (t0, c, beats, g, o) => { for (let i = 0; i < beats * 4; i++) if ([0, 3, 6, 8, 11, 14].includes(i % 16)) stab(t0 + i * 0.125, c, g * (i % 8 ? 0.85 : 1), o); };
boom(24, 0.7, { len: 0.9 }); crash(24, 0.2);
groove(24, 12, { k: 0.62, c: 0.42, h: 0.08, s: 0.05 });
[['Am', 24, 4], ['F', 26, 4], ['C', 28, 2], ['G', 29, 2], ['E', 30, 2]].forEach(([c, t, n], i) => {
  pump(t, c, n, 0.32, 700 + i * 120); rhythm(t, c, n, 0.055 + i * 0.008, { fc: 1800 + i * 700 });
  pad(t, n / 2 - 0.05, c, 0.022 + i * 0.004, { fc: 900 + i * 350, a: 0.1, r: 0.1 });
});
theme(24, ['Am', 'F'], (n, t, d) => { lead(t, n, d, 0.075); bellN(t, up(n, 1), 0.07); });
const STEPS = ['A4', 'C5', 'E5', 'F5', 'A5', 'C6', 'G4', 'C5', 'E5', 'G5', 'D5', 'G5', 'B5', 'D6', 'E6'];
CLIMB.hops.forEach(([t], i) => { const pan = -0.3 + i * 0.04; mari(t, STEPS[i], 0.26, { pan }); if (i >= 6) lead(t, STEPS[i], 0.22, 0.07); knock(t, 0.16, pan); put('sfx', t - 0.2, S.boing(260 + i * 22, 0.18), 0.07, { pan }); });
CLIMB.flags.forEach(([t], i) => { const c = ['Am', 'F', 'E'][i]; CH[c].t.forEach((n, k) => bellN(t + k * 0.045, n + 6, 0.12, { decay: 0.5 })); crash(t, 0.12 + i * 0.05, 1); tom(t, 90, 0.4); });
for (let i = 0; i < 16; i++) snare(29 + i * 0.0625, 0.04 + i * 0.013, { tone: 0.5 });
put('sfx', 28.5, S.riser(2, { seed: 6 }), 0.13);
for (const [k, n] of ['E5', 'G#5', 'B5', 'E6', 'G#6', 'B6'].entries()) bellN(CLIMB.promote + k * 0.04, n, 0.12, { decay: 0.6 });
put('lead', CLIMB.promote, S.sparkle(0.45, 22, 5), 0.055, { hall: 0.4 }); put('sfx', CLIMB.promote, S.pop(380), 0.35); crash(CLIMB.promote, 0.22, 0.9); boom(CLIMB.promote, 0.45, { len: 0.5 });

/* ─── 31～32：靜一拍 ─── */
heart(31.05, 0.55); blink(31.5, 0.22); put('drums', 31.2, S.reverse(0.8, 9), 0.42, { hall: 0.1 }); put('sfx', 31.5, S.riser(0.5, { seed: 8, lo: 700 }), 0.12);

/* ─── 32～40：重拍 ─── */
boom(32, 1, { len: 1.1 }); crash(32, 0.34); crash(36, 0.22);
groove(32, 16, { k: 0.92, c: 0.8 });
['Am', 'F', 'C', 'G'].forEach((c, i) => { const t = 32 + i * 2; pump(t, c, 4, 0.46); rhythm(t, c, 4, 0.105); pad(t, 1.95, c, 0.02, { fc: 2400, a: 0.02, r: 0.08 }); });
theme(32, ['Am', 'F', 'C', 'G'], (n, t, d) => { lead(t, n, d, 0.15); bellN(t, up(n, 1), 0.1, { decay: 0.5 }); });
for (const [t, f] of [[33.75, 150], [33.875, 110], [35.75, 150], [35.875, 120], [37.75, 160], [37.875, 125], [39.5, 170], [39.625, 150], [39.75, 130], [39.875, 100]]) tom(t, f, 0.38, (f - 130) / 60);
whoosh(32.78, 0.4, 0.22, { lo: 500, hi: 4200 });
for (const t of [32.24, 33.24]) for (const p of [-0.6, 0.6]) put('sfx', t + (p > 0 ? 0.03 : 0), S.pop(330), 0.22, { pan: p });
for (const t of Object.values(CARD_AT)) whoosh(t - 0.11, 0.2, 0.1, { lo: 1200, hi: 5200, peak: 0.6 });
for (const d of [0, 0.5]) for (let i = 0; i < 5; i++) { const t = CARD_AT.p + d + i * 0.07; put('sfx', t + 0.05, S.boing(380 + i * 45, 0.14), 0.09, { pan: 0.1 + i * 0.12 }); knock(t + 0.25, 0.16, 0.1 + i * 0.12, 1.3 + i * 0.08); }
whoosh(CARD_AT.n, 0.36, 0.34, { lo: 400, hi: 3000, peak: 0.4 }, -0.3); whoosh(CARD_AT.n + 0.64, 0.36, 0.34, { lo: 500, hi: 3800, peak: 0.6 }, 0.5);
for (let i = 0; i < 10; i++) put('sfx', CARD_AT.b + i * 0.1 + 0.01, S.scrape(0.085, { fc: 2300 + (i % 2) * 700, seed: i + 2, rate: 260 }), 0.3, { pan: 0.35, room: 0.1 });
for (let i = 0; i < 5; i++) put('sfx', CARD_AT.r + i * 0.042, S.scrape(0.04, { fc: 1100, seed: i + 30, rate: 300 }), 0.3, { pan: 0.35 });
put('sfx', CARD_AT.r + 0.25, S.pop(300), 0.5, { pan: 0.3, room: 0.2 }); put('sfx', CARD_AT.r + 0.85, S.scrape(0.1, { fc: 900, seed: 41 }), 0.22, { pan: 0.35 });
whoosh(CARD_AT.q, 0.55, 0.16, { lo: 700, hi: 3600, peak: 0.25 }, 0.3); put('lead', CARD_AT.q + 0.06, S.sparkle(0.6, 24, 12), 0.05, { hall: 0.3, pan: 0.3 });
put('sfx', CARD_AT.k + 0.04, S.slide(0.45, 1900, 900), 0.06, { pan: 0.3 }); put('sfx', CARD_AT.k + 0.5, S.ting(0.95, 0.42), 0.15, { pan: 0.3, hall: 0.35 }); boom(CARD_AT.k + 0.5, 0.5, { len: 0.5 });

/* ─── 40～46：大廳，然後真的下一盤 ─── */
boom(40, 0.55, { len: 0.6 }); kick(41, 0.5);
for (const t of [40.5, 41.5]) put('drums', t, S.snap({ seed: t * 2 }), 0.42, { room: 0.35 });
bassN(40, 'A1', 0.6, 0.34, { open: 400 }); bassN(41, 'A1', 0.2, 0.3, { open: 400 }); bassN(41.5, 'E2', 0.2, 0.3, { open: 400 }); pad(40, 1.9, 'Am', 0.032, { fc: 600, fc2: 1500, a: 0.05, r: 0.1 });
for (let i = 0; i < 16; i++) shake(40 + i * 0.125, 0.04 + (i % 2 ? 0 : 0.03));
whoosh(40, 0.65, 0.16, { lo: 300, hi: 1800, peak: 0.4 }); typeOn(40.5, 6, 0.07, 0.05);
TAP_AT.forEach((t, i) => { knock(t, 0.4, -0.2, 1.5); put('sfx', t, S.pop(520 + i * 120), 0.22, { pan: -0.2 }); bellN(t, ['A5', 'C6', 'E6'][i], 0.14, { decay: 0.5 }); whoosh(t - 0.22, 0.2, 0.05, { lo: 500, hi: 1600 }, -0.1); });
whoosh(41.74, 0.32, 0.3, { lo: 500, hi: 6000, peak: 0.78 });
const moves = JSON.parse(readFileSync(new URL('data/game-845.json', import.meta.url), 'utf8')).map(r => r.san);
for (let i = 1; i <= 39; i++) {
  const x = moves[i - 1].includes('x'), ck = moves[i - 1].includes('+'), g = i < 13 ? 0.5 : 0.36;
  knock(PLY_AT[i], x ? g * 1.15 : g, i % 2 ? 0.18 : -0.18, (x ? 0.72 : 1) * (i % 2 ? 1.12 : 0.92));
  if (ck) bellN(PLY_AT[i], 'B5', 0.07, { decay: 0.3 });
}
boom(42, 0.5, { len: 0.6 });
[['F', 42, 4], ['G', 44, 2], ['E', 45, 2]].forEach(([c, t, n], i) => {
  for (let k = 0; k < n * 2; k++) bassN(t + k * B, CH[c].b, 0.15, 0.32 + i * 0.03, { open: 420 + i * 260 });
  pad(t, n / 2 - 0.03, c, 0.03 + i * 0.01, { fc: 600 + i * 700, fc2: 1300 + i * 1200, a: 0.1, r: 0.06 });
});
for (let i = 0; i < 8; i++) { kick(42 + i * 0.5, 0.5 + i * 0.03); if (i % 2 && i > 2) clap(42 + i * 0.5, 0.42); }
for (let i = 0; i < 24; i++) hat(43 + i * 0.125, 0.04 + i * 0.003);
for (let i = 0; i < 16; i++) snare(45 + i * 0.0625, 0.03 + i * 0.016, { tone: 0.5 });
put('sfx', 44, S.riser(2, { seed: 12 }), 0.16);

/* ─── 46～48：棋盤倒下來，棋子站起來 ─── */
boom(46, 0.8, { len: 1.2 }); crash(46, 0.14, 1); whoosh(46, 1.25, 0.24, { lo: 180, hi: 1500, peak: 0.5 });
pad(46, 1.95, 'E', 0.045, { fc: 450, fc2: 4200, a: 0.35, r: 0.06, v: ['G#3', 'D4', 'E4', 'G#4', 'B4'] }); bassN(46, 'E1', 1.9, 0.26, { open: 240, close: 150 });
const FEN = '3rr1k1/pp2qppp/5n2/5P2/3n4/3Q2B1/PP2B1bP/R3K1b1', men = [];
FEN.split('/').forEach((row, j) => { let f = 0; for (const c of row) { if (/\d/.test(c)) f += +c; else men.push([f++, j]); } });
const SC = ['E4', 'G#4', 'B4', 'D5', 'E5', 'G#5', 'B5', 'D6', 'E6'];
for (const [f, j] of men) {
  const z = (j - 3.5) * 30, pan = (f - 3.5) / 4.5, t1 = POP.rise + 0.04 + (z + 120) / 240 * 0.22, t2 = POP.turn + (120 - z) / 240 * 0.42;
  put('sfx', t1 + 0.1 + R() * 0.03, S.noise(0.07, { env: u => Math.sin(Math.PI * Math.min(1, u / 0.06)) ** 2, type: 'bp', fc: () => 1700 + f * 130, q: 0.8, seed: f * 9 + j }), 0.16, { pan, room: 0.2 });      // 紙板站起來
  knock(t1 + 0.22, 0.1, pan, 1.5);
  put('sfx', t2 + 0.15, S.pop(360 + (7 - j) * 60), 0.13, { pan }); mari(t2 + 0.16, SC[7 - j], 0.07, { pan });
}
put('drums', 47.3, S.reverse(0.7, 14), 0.2);

/* ─── 48～50：棄后 ─── */
const trem = (t, dur, ns, g) => ns.forEach((n, i) => {
  const x = S.supersaw(hz(n), dur, { voices: 5, spread: 9, a: 0.04, d: 1, s: 1, r: 0.05, q: 0.7, seed: i + 60, fc: () => 1500 });
  for (const c of x) for (let k = 0; k < c.length; k++) c[k] *= 0.55 + 0.45 * Math.sin(k / SR * 75);
  put('chords', t, x, g, { hall: 0.2 });
});
boom(48, 0.4, { len: 0.8 }); trem(48, 0.48, ['D3', 'A3', 'F4'], 0.06); bellN(48.14, 'A6', 0.09, { decay: 0.5 }); blink(48.08, 0.1);
const LQ = SAC.q + 0.26, LT = SAC.take + 0.27;
whoosh(SAC.q, 0.3, 0.36, { lo: 400, hi: 3400, peak: 0.8 }); boom(LQ, 0.9, { len: 0.8 }); snare(LQ, 0.5); knock(LQ, 0.45, 0.1, 0.6); stab(LQ, 'Dm', 0.15, { dur: 0.3, k: 6 }); crumble(LQ + 0.03, 9, 0.25, 0.2, 0.2);
put('sfx', LQ + 0.04, S.slide(0.4, 700, 1700), 0.06, { pan: 0.4 }); typeOn(48.8, 8, 0.05, 0.05); trem(LQ + 0.1, 0.36, ['D3', 'A3', 'F4'], 0.045);
whoosh(SAC.take, 0.3, 0.32, { lo: 400, hi: 3000, peak: 0.8 }); boom(LT, 0.85, { len: 0.8 }); snare(LT, 0.45); knock(LT, 0.45, 0.1, 0.55); stab(LT, 'E', 0.14, { dur: 0.22, k: 7 }); crumble(LT + 0.03, 9, 0.25, 0.2, 0.3);
put('sfx', LT + 0.04, S.slide(0.4, 600, 1500), 0.06, { pan: 0.5 });

/* ─── 50～54：慢動作，將死 ─── */
put('bass', 50, S.supersaw(hz('A1'), 1.9, { voices: 5, spread: 6, a: 0.3, d: 1, s: 1, r: 0.04, fc: () => 190 }), 0.14);
heart(50.0, 0.6); heart(50.75, 0.75); heart(51.25, 0.85); heart(51.625, 0.95);
whoosh(MATE.jump - 0.04, 0.5, 0.38, { lo: 250, hi: 2600, peak: 0.3 });
put('sfx', MATE.jump, S.sine(1.4, t => 30 + 135 * Math.exp(-t * 2.6), t => Math.min(1, t * 30) * Math.exp(-t * 1.5)), 0.5);
['E5', 'B5', 'F#6'].forEach((n, i) => put('lead', 50.6, S.supersaw(hz(n), 1.3, { voices: 5, spread: 16, a: 0.5, d: 1, s: 1, r: 0.06, seed: i + 80, fc: () => 3800 }), 0.022, { hall: 0.6 }));
typeOn(50.625, 4, 0.12, 0.05); put('drums', 50.9, S.reverse(1.1, 21), 0.5); put('sfx', 51.1, S.riser(0.9, { seed: 17, lo: 300 }), 0.2);
const LM = MATE.land;
boom(LM, 1.15, { len: 2, sweep: 110, air: 0.8 }); crash(LM, 0.4, 2); snare(LM, 0.6); tom(LM, 60, 0.6); knock(LM, 0.45, -0.4, 0.55); crumble(LM + 0.02, 14, 0.4, 0.18, -0.3);
stab(LM, 'Am', 0.2, { dur: 0.5, k: 3.6, hall: 0.4, v: ['A2', 'E3', 'A3', 'C4', 'E4', 'A4'] }); pad(LM, 0.85, 'Am', 0.04, { fc: 2600, fc2: 500, a: 0.01, r: 0.1 }); bassN(LM, 'A1', 0.8, 0.45);
put('sfx', LM + 0.03, S.ting(1.25, 0.3), 0.09, { pan: 0.4, hall: 0.3 }); put('sfx', LM + 0.23, S.pop(560), 0.26, { pan: 0.5 }); bellN(LM + 0.24, 'B5', 0.1, { decay: 0.3 });
[0.96, 1.13, 1.26, 1.36, 1.43, 1.485, 1.525, 1.555].forEach((d, i) => put('sfx', LM + d, S.ting(1 + i * 0.012, 0.3 / (1 + i * 0.3)), 0.16 * 0.72 ** i, { pan: 0.15, room: 0.25, hall: 0.1 }));
[['A3', 53.0, 0.2, 0], ['G#3', 53.25, 0.2, 0], ['G3', 53.5, 0.44, 0.022]].forEach(([n, t, d, v]) => {
  put('lead', t, S.wah(hz(n), d, { vib: v, drop: v ? 0.05 : 0 }), 0.33, { room: 0.2, hall: 0.06 });
  put('lead', t, S.wah(hz(n) * 1.498, d, { vib: v, drop: v ? 0.05 : 0 }), 0.12, { room: 0.2, pan: 0.2 });
});

/* ─── 54～60：跟朋友下。換成大調，輕鬆一點 ─── */
const strum = (t, c, g = 0.2, down = true) => { const v = CH[c].v; (down ? v : [...v].reverse()).forEach((n, i) => put('chords', t + i * 0.011, S.pluck(hz(n), { decay: 0.5, bright: 0.62, seed: i + 5 }), g, { pan: -0.2 + i * 0.13, room: 0.18 })); };
[['F', 54], ['C', 56], ['G', 58]].forEach(([c, t]) => {
  [[0, 1], [3, 0], [4, 1], [6, 1], [7, 0]].forEach(([k, d]) => strum(t + k * B, c, d ? 0.34 : 0.22, !!d));
  for (let i = 0; i < 4; i++) {
    put('bass', t + i * 0.5, S.bass(hz(up(CH[c].b, i % 2 ? 1 : 0)) * (i % 2 ? 0.749 : 1), 0.2, { open: 480, close: 150, sub: 1 }), 0.36, { room: 0.08 });
    if (i % 2) put('drums', t + i * 0.5, S.snap({ seed: t + i }), 0.5, { room: 0.35, pan: 0.1 });
    for (let j = 0; j < 4; j++) shake(t + i * 0.5 + j * 0.125, j % 2 ? 0.03 : 0.06);
    if (t > 55) kick(t + i * 0.5, 0.48, { click: 0.12 });
  }
  pad(t, 1.95, c, 0.013, { fc: 1500, a: 0.05, r: 0.1 });
});
whoosh(54, 0.35, 0.18, { lo: 400, hi: 2400, peak: 0.4 }, -0.4); whoosh(54.2, 0.38, 0.16, { lo: 400, hi: 2400, peak: 0.4 }, 0.4);
CODE_AT.forEach((t, i) => { tick(t, 0.2, 0.35); knock(t, 0.14, 0.35, 1.8); bellN(t, ['F5', 'G5', 'A5', 'C6', 'D6', 'F6'][i], 0.1, { decay: 0.4 }); });
put('sfx', YARN[0], S.scrape(0.7, { fc: 700, q: 0.8, rate: 60, seed: 90 }), 0.14);
['C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'C6', 'D6', 'E6'].forEach((n, i) => pizz(YARN[0] + 0.12 + i * 0.062, n, 0.22, { pan: -0.6 + i * 0.15 }, { bright: 0.6 }));
['C6', 'E6', 'G6'].forEach((n, i) => bellN(56 + i * 0.03, n, 0.1, { decay: 0.7 }));
[['E5', 3], ['D5', 1], ['C5', 2], ['G4', 2], ['D5', 3], ['E5', 1], ['D5', 2], ['B4', 2]].reduce((t, [n, d]) => { bellN(t, up(n, 1), 0.12, { decay: 0.45 }); mari(t, n, 0.1); return t + d * B; }, 56);
for (let i = 1; i <= 28; i++) knock(NET_PLY(i), 0.24, i % 2 ? -0.5 : 0.5, i % 2 ? 0.95 : 1.22);
const ev = JSON.parse(readFileSync(new URL('cap/p2p/manifest.json', import.meta.url), 'utf8')).events, MEW = { 4: 'E5', 9: 'G5', 14: 'C5', 20: 'B4', 24: 'D5' };
for (const [p, [who, kind]] of Object.entries(ev)) { const t = NET_PLY(+p), pan = who === 'host' ? -0.5 : 0.5; put('sfx', t, S.pop(560), 0.14, { pan }); if (kind === 'emote') meow(t + 0.03, MEW[p], 0.17, 0.26, {}, { pan }); }
meow(59.62, 'B4', 0.16, 0.24, { rise: 0.1 }, { pan: -0.5 }); meow(59.74, 'D5', 0.18, 0.28, {}, { pan: 0.5 });

/* ─── 60～62：六張貓臉輪流喵 ─── */
boom(60, 0.6, { len: 0.6 }); crash(60, 0.16, 1); groove(60, 4, { k: 0.8, c: 0.7 });
[['Am', 60], ['F', 61]].forEach(([c, t]) => { pump(t, c, 2, 0.42); rhythm(t, c, 2, 0.075); });
const SONG = ['A4', 'C5', 'E5', 'D5', 'C5', 'A5'];
EMOTE_AT.forEach(([, t], i) => {
  const pan = (i % 3 - 1) * 0.5;
  meow(t, SONG[i], 0.42, i === 5 ? 0.5 : 0.24, { rise: i === 4 ? 0.05 : 0.2, fall: i === 3 ? 0.38 : 0.25 }, { pan, echo: 0.12 });
  put('sfx', t, S.pop(420 + i * 60), 0.24, { pan }); bellN(t, up(SONG[i], 1), 0.06, { decay: 0.3 });
});
typeOn(60.75, 8, 0.035, 0.04); whoosh(61.6, 0.42, 0.34, { lo: 400, hi: 5200, peak: 0.85 });
for (let i = 0; i < 4; i++) tom(61.5 + i * 0.125, 170 - i * 22, 0.45, -0.4 + i * 0.25);

/* ─── 62～64：快剪，一路衝上去 ─── */
crash(62, 0.24, 1.2);
[['G', 62], ['E', 63]].forEach(([c, t], i) => { pump(t, c, 2, 0.46, 1200 + i * 800); rhythm(t, c, 2, 0.1, { fc: 5200 + i * 1500 }); });
for (let i = 0; i < 4; i++) kick(62 + i * B, 0.8);
for (let i = 0; i < 4; i++) kick(63 + i * 0.125, 0.75);
for (let i = 0; i < 32; i++) snare(62 + i * 0.0625, 0.05 + (i / 32) ** 1.5 * 0.34, { tone: 0.6 });
CUT_AT.forEach((t, i) => {
  put('sfx', t, S.pop(300 + i * 55), 0.2, { pan: i % 2 ? 0.4 : -0.4 });
  if (i < 8) tom(t, 90 + i * 12, 0.45, i % 2 ? 0.35 : -0.35);
  else { knock(t, 0.4, i % 2 ? 0.4 : -0.4, 0.8 + i * 0.06); lead(t, ['E5', 'G#5', 'B5', 'D6', 'E6', 'G#6'][i - 8], 0.06, 0.12); }
});
put('sfx', 62, S.riser(1.95, { seed: 33, lo: 500, hi: 11000 }), 0.3); put('drums', 63, S.reverse(0.95, 44), 0.4);

/* ─── 64～68：黑暗裡一雙一雙眼睛 ─── */
boom(64, 0.85, { len: 2.2, air: 0.3 });
put('bass', 64.2, S.supersaw(hz('A1'), 3.5, { voices: 5, spread: 7, a: 1.2, d: 1, s: 1, r: 0.1, fc: u => 150 + 50 * u }), 0.22, { hall: 0.15 });
put('bass', 64.6, S.supersaw(hz('E2'), 3.1, { voices: 5, spread: 7, a: 1.2, d: 1, s: 1, r: 0.1, fc: u => 170 + 60 * u }), 0.11);
ARMY_EYES.forEach((t, i) => { put('lead', t, S.bell(hz(['A5', 'E6', 'B5', 'C6', 'G6', 'D6', 'E6', 'A6'][i]), { decay: 0.85 }), 0.13, { hall: 0.8, pan: [0, -0.3, 0.3, -0.5, 0.5, -0.7, 0.7, 0][i] }); if (i) blink(t, 0.06); });
blink(64.95, 0.16); for (const t of [65, 65.5]) heart(t, 0.5);
braam(YOUR_TURN[0], 'A1', 0.42, 0.3); braam(YOUR_TURN[0], 'A2', 0.42, 0.14); boom(YOUR_TURN[0], 0.85, { len: 0.9 });
braam(YOUR_TURN[1], 'F1', 1.1, 0.34); braam(YOUR_TURN[1], 'C2', 1.1, 0.2); braam(YOUR_TURN[1], 'F2', 1.1, 0.14); boom(YOUR_TURN[1], 1, { len: 1.5 });
put('drums', 66.8, S.reverse(1.2, 51), 0.45); put('sfx', 67, S.riser(0.95, { seed: 52 }), 0.16); for (let i = 0; i < 3; i++) blink(67.82 + i * 0.012, 0.1);

/* ─── 68～73：片名 ─── */
TITLE_DROPS.forEach((t, i) => {
  const c = i < 3 ? 'F' : i < 5 ? 'G' : 'C', last = i === 5, pan = -0.5 + i * 0.2;
  boom(t, last ? 1 : 0.62, { len: last ? 1.3 : 0.45 }); tom(t, 70 + i * 9, 0.5, pan); knock(t, 0.4, pan, 0.5 + i * 0.05); snare(t, last ? 0.45 : 0.28);
  stab(t, c, 0.15, { dur: last ? 0.4 : 0.1, k: last ? 5 : 12 }); bassN(t, CH[c].b, last ? 0.4 : 0.1, 0.44);
});
crash(68, 0.3); crash(69, 0.32); groove(69.5, 5, { k: 0.88, c: 0.75 });
[['C', 69.5, 3], ['F', 71, 1], ['G', 71.5, 1]].forEach(([c, t, n]) => pump(t, c, n, 0.46));
for (const [t, c] of [[69.375, 'C'], [69.75, 'C'], [70, 'C'], [70.375, 'C'], [70.75, 'C'], [71, 'F'], [71.25, 'F'], [71.5, 'G'], [71.75, 'G']]) stab(t, c, 0.105);
pad(69, 2, 'C', 0.02, { fc: 2600, a: 0.02, r: 0.1 }); pad(71, 0.5, 'F', 0.022, { fc: 2800, a: 0.02, r: 0.05 }); pad(71.5, 0.5, 'G', 0.024, { fc: 3000, a: 0.02, r: 0.05 });
[['E5', 3], ['D5', 1], ['C5', 2], ['G5', 2], ['A5', 2], ['B5', 2]].reduce((t, [n, d]) => { lead(t, n, d * B, 0.16); bellN(t, up(n, 1), 0.11, { decay: 0.5 }); return t + d * B; }, 69);
GUEST_AT.forEach((t, i) => { put('sfx', t, S.pop(380 + i * 70), 0.24, { pan: -0.6 + i * 0.28 }); knock(t, 0.26, -0.6 + i * 0.28, 1.1); });
put('lead', 70.5, S.sparkle(0.5, 20, 71), 0.045, { hall: 0.4 });
for (const [t, f] of [[71.5, 160], [71.625, 140], [71.75, 120], [71.875, 95]]) tom(t, f, 0.42, (f - 125) / 60);
boom(72, 1, { len: 1.5 }); crash(72, 0.36, 1.5); snare(72, 0.45); bassN(72, 'C2', 0.55, 0.46);
stab(72, 'C', 0.17, { dur: 0.5, k: 4, hall: 0.35, v: ['C3', 'G3', 'C4', 'E4', 'G4', 'C5'] }); lead(72, 'C6', 0.5, 0.14);
['C6', 'E6', 'G6', 'C7'].forEach((n, i) => bellN(72 + i * 0.035, n, 0.12, { decay: 0.62 }));

/* ─── 73～76：有人在後面推 ─── */
whoosh(GAG.look, 0.25, 0.04, { lo: 400, hi: 1500 }, 0.5);
GAG.push.forEach((t, i) => {
  put('sfx', t, S.scrape(0.15, { fc: 620 + i * 60, q: 1.4, rate: 420, seed: 70 + i, shape: u => Math.min(1, u * 8) * (1 - u) }), 0.95, { pan: 0.4, room: 0.35 });
  put('sfx', t, S.knock(60 + i, { pitch: 0.5 }), 0.28, { pan: 0.4, room: 0.3 });
});
put('sfx', GAG.fall + 0.09, S.slide(0.42, 1650, 480), 0.11, { pan: 0.4, room: 0.15 });
boom(GAG.hit, 0.5, { len: 0.5, air: 0.9 }); crumble(GAG.hit, 22, 0.42, 0.34, 0.35); tom(GAG.hit, 72, 0.4, 0.3);
blink(GAG.stare + 0.26, 0.24); meow(GAG.stare + 0.33, 'C5', 0.3, 0.3, {}, { pan: 0.25, room: 0.4 });

/* ═══ 混音 ═══ */
kicks.sort((a, b) => a[0] - b[0]);
/** 大鼓一下，其他樂器就讓一下 */
const duck = (depth, rel) => {
  let i = 0;
  return t => {
    while (i < kicks.length && kicks[i][0] <= t) i++;
    let g = 1;
    for (let k = Math.max(0, i - 4); k < i; k++) g = Math.min(g, 1 - depth * kicks[k][1] * Math.exp(-(t - kicks[k][0]) * rel));
    return g;
  };
};
/** 某些時刻音樂要突然停 */
const CUT = [[31.0, 31.95], [64.0, 64.15]];
const gate = t => { for (const [a, b] of CUT) if (t >= a && t < b) return Math.max(0, 1 - (t - a) / 0.05); return 1; };
bus.chords.filter('hp', 150); bus.lead.filter('hp', 170); bus.sfx.filter('hp', 38); bus.hall.filter('hp', 190); bus.room.filter('hp', 150);
const hall = S.reverb(bus.hall, { time: 2.3, size: 1.5, damp: 4800, pre: 0.02 }), room = S.reverb(bus.room, { time: 0.7, size: 0.62, damp: 6500, pre: 0.006 }), echo = S.pingpong(bus.echo);
const g1 = duck(0.5, 9), g2 = duck(0.62, 10), g3 = duck(0.22, 12);
bus.chords.shape(t => g1(t) * gate(t)); bus.bass.shape(g2); bus.lead.shape(g3); echo.shape(gate);
hall.shape(t => (t >= 31 && t < 32 ? Math.max(0.25, 1 - (t - 31) * 4) : t >= 73.1 ? Math.max(0.35, 1 - (t - 73.1) * 1.6) : 1));
const parts = { drums: [bus.drums, 0.52], bass: [bus.bass, 0.8], chords: [bus.chords, 2.1], lead: [bus.lead, 1.0], sfx: [bus.sfx, 1.0], hall: [hall, 1.5], room: [room, 1.3], echo: [echo, 1.1] };
/** 音效和音樂各自的推桿（dB）：角色出場、貓叫的時候音效推大、音樂讓一點 */
const ride = (b, pts) => { let k = 0; b.shape(t => { while (k + 1 < pts.length && t >= pts[k + 1][0]) k++; const [a, v] = pts[k], u = k ? Math.min(1, (t - a) / 0.03) : 1, w = k ? pts[k - 1][1] + (v - pts[k - 1][1]) * u : v; return 10 ** (w / 20); }); };
ride(bus.sfx, [[0, 0], [24, 3], [31, 0], [32, 4], [33.85, 8], [39.9, 1], [54, 3], [59.95, 3.5], [61.5, 2], [64, 0], [68, 2], [69.15, 8], [70.45, 2], [73, 1]]);
for (const k of ['chords', 'lead', 'bass', 'drums']) ride(bus[k], [[0, 0], [34, k === 'drums' ? -0.5 : -1.5], [40, 0], [60, k === 'drums' ? -1 : -3], [61.5, 0]]);
if (process.env.GAINS) for (const [k, v] of Object.entries(JSON.parse(process.env.GAINS))) parts[k][1] *= v;
const mix = new Bus(LEN);
for (const [b, g] of Object.values(parts)) mix.mix(b, g);
mix.filter('hp', 26).shelf('high', 7500, 1.5);
/** 各段的音量（dB），像混音師推桿一樣；段與段之間 40 毫秒滑過去 */
const FADER = [[0, -1], [4, -5.5], [8, -4], [12, 0], [14, -2], [18, -3.5], [20, -2], [22, 0], [24, -1], [28, 0], [31, -2], [32, 1.5], [40, -1], [42, -1], [44, 0.5], [46, 0], [48, 0.5], [50, -0.5], [52, 1], [53, -0.5], [54, -0.5], [60, 1], [62, 1.5], [64, 0], [68, 1.5], [73, 0]];
{ let k = 0; mix.shape(t => { while (k + 1 < FADER.length && t >= FADER[k + 1][0]) k++; const [a, v] = FADER[k], u = k ? Math.min(1, (t - a) / 0.04) : 1; return 10 ** ((k ? FADER[k - 1][1] + (v - FADER[k - 1][1]) * u : v) / 20); }); }
const loud = (b, a, z) => { let e = 0; const i0 = Math.round(a * SR), i1 = Math.min(b.n, Math.round(z * SR)); for (let i = i0; i < i1; i++) e += b.L[i] ** 2 + b.R[i] ** 2; return 10 * Math.log10(e / (2 * (i1 - i0)) + 1e-12); };
const SECTIONS = [['開場', 0, 4], ['音樂盒', 4, 12], ['落子', 12, 14], ['第0小時', 14, 18], ['512盤', 18, 24], ['爬階梯', 24, 31], ['靜', 31, 32], ['重拍', 32, 40], ['大廳', 40, 42], ['實戰', 42, 46], ['立體書', 46, 48], ['棄后', 48, 50], ['慢動作', 50, 52], ['將死', 52, 53], ['結果', 53, 54], ['朋友', 54, 60], ['表情', 60, 62], ['快剪', 62, 64], ['黑暗', 64, 68], ['片名', 68, 73], ['惡作劇', 73, 76]];
console.log('各軌平均音量（dB）'.padEnd(10), Object.keys(parts).map(k => k.padStart(7)).join(''), '   混合   成品');
if (process.env.CHECK) {
  const bad = maskCheck(parts, [['開燈', 2, 0.2], ['眨眼', 3.6, 0.1], ['打字聲', 4.75, 0.4], ['小點點', 6.75, 0.15], ['小貓跳', 7.82, 0.3], ['嚇一跳', 9.05, 0.2], ['落子', 12.5, 0.3], ['走子 #410', 14.19, 0.15], ['棋子雨', 21, 1], ['爬階梯的跳', 26.6, 0.15],
    ['士兵跳', 34.12, 0.3], ['騎士撲', 35, 0.3], ['騎士走', 35.7, 0.25], ['主教磨爪', 36, 0.5], ['主教磨爪後', 36.5, 0.5], ['紙箱晃', 37, 0.2], ['紙箱彈出', 37.25, 0.15], ['皇后轉圈', 38, 0.4], ['皇冠掉', 39.1, 0.35], ['皇冠落地', 39.5, 0.4], ['點選單', 40.75, 0.15], ['點選單3', 41.75, 0.15], ['實戰落子', 42.25, 0.1], ['實戰落子快', 44.5, 0.4], ['紙板站起', 46.5, 0.25], ['翻面', 47.2, 0.3], ['棄后落地', 48.76, 0.3], ['白后吃回', 49.52, 0.3], ['起跳', 50.5, 0.5], ['皇冠彈', 52.96, 0.3],
    ['房號', 54.5, 0.12], ['毛線', 55.25, 0.6], ['連線走子', 57.125, 0.1], ['貓叫1', 60, 0.24], ['貓叫3', 60.5, 0.24], ['貓叫6', 61.25, 0.4], ['快剪', 62.5, 0.2], ['小貓落下', 69.25, 0.15], ['推一下', 73.75, 0.15], ['推三下', 74.5, 0.1], ['掉下去', 74.65, 0.3], ['砸到地', 75, 0.35], ['最後一聲喵', 75.43, 0.25]]);
  console.log(bad.length ? '聽不到的：' + bad.join('、') : '關鍵音效都聽得到');
}
const before = SECTIONS.map(([, a, z]) => [...Object.values(parts).map(([b, g]) => loud(b, a, z) + 20 * Math.log10(g)), loud(mix, a, z)]);
const gr = master(mix, { pre: Number(process.env.PRE ?? 1.14) });
SECTIONS.forEach(([n, a, z], i) => console.log(n.padEnd(8, '　'), before[i].map(v => v.toFixed(1).padStart(7)).join(''), loud(mix, a, z).toFixed(1).padStart(7)));
console.log(`壓縮最多 ${gr.comp.toFixed(1)} dB，限幅最多 ${gr.limit.toFixed(1)} dB，真實峰值 ${gr.peak.toFixed(2)} dB`);
console.log('手機喇叭音量/左右相關：', phone(mix, SECTIONS).join('  '));
console.log('壓超過 4 dB 的地方：', [...gr.track].map((g, i) => [i / 4, 20 * Math.log10(g)]).filter(([, d]) => d < -4).map(([t, d]) => `${t}s ${d.toFixed(1)}`).join('、') || '沒有');
for (let i = 0; i < mix.n; i++) { const t = i / SR, k = t > DURATION - 0.3 ? Math.max(0, (DURATION - t) / 0.3) : 1; mix.L[i] *= k; mix.R[i] *= k; }       // 最後淡到全靜
function wav(file, b, sec = DURATION) {
  const n = Math.round(sec * SR), d = Buffer.alloc(58 + n * 8);
  d.write('RIFF', 0); d.writeUInt32LE(50 + n * 8, 4); d.write('WAVEfmt ', 8); d.writeUInt32LE(18, 16); d.writeUInt16LE(3, 20); d.writeUInt16LE(2, 22); d.writeUInt32LE(SR, 24); d.writeUInt32LE(SR * 8, 28); d.writeUInt16LE(8, 32); d.writeUInt16LE(32, 34); d.writeUInt16LE(0, 36);
  d.write('fact', 38); d.writeUInt32LE(4, 42); d.writeUInt32LE(n, 46); d.write('data', 50); d.writeUInt32LE(n * 8, 54);
  for (let i = 0; i < n; i++) { d.writeFloatLE(b.L[i], 58 + i * 8); d.writeFloatLE(b.R[i], 62 + i * 8); }
  writeFileSync(file, d);
}
wav(out, mix);
if (process.argv.includes('--stems')) for (const [k, [b]] of Object.entries(parts)) wav(out.replace(/\.wav$/, `-${k}.wav`), b);
