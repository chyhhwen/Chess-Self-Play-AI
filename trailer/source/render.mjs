// 算圖驅動：
//   node render.mjs stills <名稱> <時間,時間,…> [--samples 32] [--w 1920]   每個時間一張，拼成一張總覽
//   node render.mjs video <輸出.mp4> [--from 0] [--to 秒] [--samples 48] [--fps 60] [--w 1920] [--crf 20]
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import { launch } from './cdp.mjs';
import { serve } from './server.mjs';
const [mode, out, ...rest] = process.argv.slice(2);
const opt = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const W = +opt('w', 1920), H = Math.round(W * 9 / 16), samples = +opt('samples', mode === 'video' ? 48 : 32), fps = +opt('fps', 60);
const page0 = opt('page', 'trailer');
let sink = null;
const srv = await serve(async buf => { if (!sink.stdin.write(buf)) await once(sink.stdin, 'drain'); });
const b = await launch({ width: W, height: H });
const low = p => { try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {} return p; };
try {
  const errors = [];
  const p = await b.page(`http://127.0.0.1:${srv.port}/web/index.html?w=${W}&h=${H}&page=${page0}`, { w: 640, h: 360, onConsole: (...a) => { errors.push(a.join(' ')); console.log(...a); } });
  await p.evaluate('window.ready');
  const total = await p.evaluate('window.DURATION');
  const raw = ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`];
  if (mode === 'stills') {
    const times = rest[0].split(',').map(Number);
    const cols = +opt('cols', Math.min(4, Math.ceil(Math.sqrt(times.length)))), rows = Math.ceil(times.length / cols), tw = +opt('tile', Math.min(W, Math.round(1920 / cols)));
    sink = low(spawn('ffmpeg', ['-y', '-loglevel', 'error', ...raw, '-r', '1', '-i', '-', '-vf', `scale=${tw}:-2:flags=area,tile=${cols}x${rows}:padding=4:color=0x303030`, '-frames:v', '1', '-update', '1', out], { stdio: ['pipe', 'inherit', 'inherit'] }));
    const t0 = performance.now();
    for (const t of times) await p.evaluate(`window.renderAt(${t}, { samples: ${samples}, shutter: ${1 / 120} })`);
    console.log(`${times.length} 張，每張 ${((performance.now() - t0) / times.length).toFixed(0)} ms`);
  } else {
    const from = Math.round(+opt('from', 0) * fps), to = Math.round(+opt('to', total) * fps);
    sink = low(spawn('ffmpeg', ['-y', '-loglevel', 'error', ...raw, '-r', String(fps), '-i', '-', '-an',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', opt('preset', 'slow'), '-crf', opt('crf', '20'), '-threads', '8', '-x264-params', 'aq-mode=3',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] }));
    const t0 = performance.now();
    for (let i = from; i < to; i++) {
      await p.evaluate(`window.renderAt(${i / fps}, { samples: ${samples}, shutter: ${0.5 / fps} })`);
      if ((i - from) % 300 === 299) console.log(`${i + 1 - from}/${to - from} 格，每格 ${((performance.now() - t0) / (i + 1 - from)).toFixed(0)} ms`);
    }
    console.log(`${to - from} 格，共 ${((performance.now() - t0) / 1000).toFixed(0)} 秒`);
  }
  sink.stdin.end();
  const [code] = await once(sink, 'exit');
  if (code || errors.some(e => e.includes('error'))) { console.log('有錯誤', code); process.exitCode = 1; }
} finally { await b.close(); srv.close(); }
