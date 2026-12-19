// 畫面上的字。都用 1920 × 1080 的座標
import { draw, typed, rise, slam, out, widthOf } from './type.js';
import { seg, clamp, easeOut, easeInOut, lerp } from './math.js';
import { CLIMB } from './timeline.js';

const INK = '#f6efe0', GOLD = '#f6cf4e', ACCENT = '#b7a8f0', DIM = '#a59ec2', PINK = '#f6a0c0';

export default ({ progress }) => {
  /** 一行字：in 是進場方式，t0～t1 是在畫面上的時間 */
  const line = (ctx, t, t0, t1, str, x, y, k, o = {}) => {
    if (t < t0 || t >= t1) return;
    const { how = rise, args = [], fade = 0.18, ...rest } = o;
    draw(ctx, str, x, y, k, { shadow: 0.5, ...rest, alpha: (rest.alpha ?? 1) * out(t, t1, fade), reveal: how(t - t0, ...args) });
  };
  /** 字後面壓一塊柔柔的暗，背景再花也看得清楚 */
  const shade = (ctx, x, y, w, h, a, color = '10,7,24') => {
    if (a <= 0.003) return;
    ctx.save();
    ctx.translate(x, y); ctx.scale(w / 2, h / 2);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [k, v] of [[0, 1], [0.45, 0.82], [0.75, 0.34], [1, 0]]) g.addColorStop(k, `rgba(${color},${a * v})`);
    ctx.fillStyle = g; ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  };
  const ACT = {
    alone(ctx, t) { line(ctx, t, 2.75, 4.5, '沒有棋譜。', 250, 470, 9, { how: typed, args: [0.1], fade: 0.1 }); },
    look(ctx, t) { line(ctx, t, 4.75, 6.5, '沒有老師。', 250, 470, 9, { how: typed, args: [0.1], fade: 0.1 }); },
    rules(ctx, t) { line(ctx, t, 6.75, 8.5, '只有規則。', 170, 130, 9, { how: typed, args: [0.1], fade: 0.1, colorOf: (c, i) => (i === 2 || i === 3 ? GOLD : INK) }); },
    mirror(ctx, t) {
      line(ctx, t, 9.5, 12, '牠的對手，', 960 - 20, 150, 9, { align: 'right', how: typed, args: [0.09] });
      line(ctx, t, 10.5, 12, '是牠自己。', 960 + 20, 150, 9, { how: typed, args: [0.09] });
    },
    rain(ctx, t) { line(ctx, t, 13.5, 14, '第 1 盤', 972, 70, 15, { align: 'center', how: slam, args: [0.0, 0.14, 1.8], fade: 0.01 }); },
    zero(ctx, t) {
      shade(ctx, 330, 210, 1250, 560, 0.75);
      line(ctx, t, 14.0, 18, '第 0 小時', 120, 90, 11, { how: rise, color: GOLD, fade: 0.01 });
      line(ctx, t, 15.0, 18, '亂走一通。', 124, 250, 8, { how: typed, args: [0.08], fade: 0.01 });
    },
    many(ctx, t) {
      shade(ctx, 960, 560, 1500, 760, 0.8 * seg(t, 19.4, 19.75) * (1 - seg(t, 23.8, 24)));
      line(ctx, t, 19.5, 24, '512 盤', 960, 400, 16, { align: 'center', how: slam, args: [0.03, 0.18, 1.7], color: GOLD, shadow: 0.4, fade: 0.2 });
      line(ctx, t, 20.5, 24, '同時進行', 960, 620, 8, { align: 'center', how: rise, fade: 0.2 });
    },
    climb(ctx, t) {
      const p = progress(t), a = seg(t, 24.1, 24.4);
      const hours = p.hours.toFixed(1);
      draw(ctx, hours, 120 + widthOf('00.0') * 14, 96, 14, { align: 'right', color: GOLD, alpha: a, shadow: 0.4 });
      draw(ctx, '小時', 120 + widthOf('00.0') * 14 + 34, 152, 8, { alpha: a, shadow: 0.5 });
      draw(ctx, p.games.toLocaleString('en-US') + ' 盤', 124, 290, 6, { color: DIM, alpha: a, shadow: 0.5 });
      for (const [T, , name] of CLIMB.flags) {
        const end = name === '弱' ? 26.7 : name === '中' ? 28.2 : 31;
        line(ctx, t, T, end, name, 120, 420, 22, { how: slam, args: [0, 0.16, 2], color: name === '強' ? GOLD : INK, shadow: 0.35, fade: name === '強' ? 0.01 : 0.15 });
      }
    },
  };
  /** 一行字分兩次進場：前 n 個字在 a，剩下的在 b */
  const two = (ctx, t, n, a, b, end, str, x, y, k, o = {}) => {
    if (t < a || t >= end) return;
    const p = slam(t - a, 0.02, 0.15, 1.7), q = slam(t - b, 0.02, 0.15, 1.7);
    draw(ctx, str, x, y, k, { align: 'center', shadow: 0.45, alpha: out(t, end, o.fade ?? 0.15), reveal: i => (i < n ? p(i) : q(i - n)), ...o });
  };
  Object.assign(ACT, {
    army(ctx, t) { two(ctx, t, 3, 32.25, 33.0, 34, '棋子，全都是貓。', 972, 150, 12, { fade: 0.01 }); },
    lobby(ctx, t) { line(ctx, t, 40.5, 41.9, '跟牠下一盤。', 1120, 450, 9, { how: typed, args: [0.07], fade: 0.1 }); },
    sac(ctx, t) { line(ctx, t, 48.8, 50, '牠把皇后送給你。', 972, 90, 9, { align: 'center', how: typed, args: [0.05], fade: 0.1 }); },
    mate(ctx, t) {
      line(ctx, t, 50.625, 51.95, '然後——', 140, 446, 9, { how: typed, args: [0.12], fade: 0.1 });
      line(ctx, t, 52.0, 53, '將死。', 130, 90, 24, { how: slam, args: [0.0, 0.12, 1.9], color: GOLD, shadow: 0.35, fade: 0.01 });
    },
    room(ctx, t) { line(ctx, t, 54.1, 56, '或者，跟朋友下。', 120, 120, 9, { how: rise, fade: 0.1 }); },
    friends(ctx, t) {
      line(ctx, t, 56.25, 58, '兩個瀏覽器，直接連線。', 972, 70, 9, { align: 'center', how: rise, fade: 0.12 });
      line(ctx, t, 58.0, 60, '不用註冊，不用安裝。', 972, 70, 9, { align: 'center', how: rise, color: GOLD, fade: 0.1 });
    },
    emotes(ctx, t) { line(ctx, t, 60.75, 62, '還能用貓臉吵架。', 972, 850, 10, { align: 'center', how: rise, fade: 0.15 }); },
    dark(ctx, t) { two(ctx, t, 3, 66.0, 66.5, 67.95, '現在，輪到你了。', 980, 190, 14, { fade: 0.12 }); },
  });
  return (ctx, t, name) => {
    ctx.imageSmoothingEnabled = false;
    ACT[name]?.(ctx, t);
    ctx.globalAlpha = 1;
  };
};
export { INK, GOLD, ACCENT, DIM, PINK, lerp, clamp, easeOut, easeInOut };
