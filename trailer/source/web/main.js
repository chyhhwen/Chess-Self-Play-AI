import { Engine, Scene } from './engine.js';
import { buildModels, buildSprites, buildEmotes } from './models.js';
import { stageMeshes } from './stage.js';
const q = new URLSearchParams(location.search), W = +q.get('w'), H = +q.get('h');
window.ready = (async () => {
  const canvas = document.getElementById('c');
  canvas.width = W; canvas.height = H;
  const engine = new Engine(canvas, W, H);
  const { meshes, rigs } = buildModels();
  for (const src of [meshes, buildSprites(), buildEmotes()]) for (const [k, m] of src) engine.mesh(k, m);
  stageMeshes(engine);
  await Promise.all([document.fonts.load('48px "Cubic 11"', '西洋棋'), document.fonts.load('48px "Noto Sans TC"', '西洋棋')]);
  const text = new OffscreenCanvas(W, H), ctx = text.getContext('2d');
  const { default: make } = await import(`./${q.get('page')}.js`);
  const film = await make({ engine, rigs, W, H, Scene, meshes });
  window.DURATION = film.duration;
  const buf = new Uint8Array(W * H * 4);
  window.renderAt = async (t, { samples, shutter }) => {
    await film.prepare?.(t);                                // 這個鏡頭要的截圖先載入
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(W / 1920, 0, 0, W / 1920, 0, 0);      // 文字都用 1920 × 1080 的座標畫
    film.text?.(ctx, t);
    const plan = film.at(t);
    engine.render(plan.shot, t, { samples: Math.max(1, Math.round(samples * (plan.quality ?? 1))), shutter: shutter * (plan.shutter ?? 1), seed: Math.round(t * 60), text });
    engine.read(buf);
    await fetch('/frame', { method: 'POST', body: buf });
  };
})();
