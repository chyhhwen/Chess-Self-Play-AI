// 預告片：照時間軸挑鏡頭，加上畫面上的字
import { SHOTS, DURATION } from './timeline.js';
import act1 from './act1.js';
import act2 from './act2.js';
import titles from './titles.js';

export default async api => {
  const a = await act1(api), b = await act2(api, a);
  const shots = { ...a.shots, ...b.shots }, quality = { ...a.quality, ...b.quality };
  const text = titles({ progress: a.progress });
  const pick = t => SHOTS.findLast(([, from]) => t >= from - 1e-6) ?? SHOTS[0];
  return {
    duration: DURATION,
    prepare: t => b.prepare?.(t, pick(t)[0]),
    at: t => {
      const [name, , end] = pick(t), fn = shots[name];
      // 快門不跨過剪接點：下一個鏡頭的東西不會糊進這一格
      return { shot: (tt, s, n) => fn(Math.min(tt, end - 1e-4), t, s, n), quality: typeof quality[name] === 'function' ? quality[name](t) : quality[name] ?? 1 };
    },
    text: (ctx, t) => { if (!api.noText) text(ctx, t, pick(t)[0]); },
  };
};
