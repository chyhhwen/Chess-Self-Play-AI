// 重做整支預告片：node build.mjs [輸出.mp4]      大約 9 分鐘
// 需要 Microsoft Edge、ffmpeg，還有 C:\dev\chess（棋子的外形直接讀網站的 pieces/cats.js）
//   字幕 web/titles.js・時間點 web/timeline.js（畫面和聲音共用）・分鏡 web/act1.js、web/act2.js・配樂 audio.mjs
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url)), out = process.argv[2] ?? join(here, '..', 'chess-trailer.mp4');
const tmp = mkdtempSync(join(tmpdir(), 'trailer-')), video = join(tmp, 'film.mp4'), audio = join(tmp, 'mix.wav');
const run = async (cmd, args) => { const [code] = await once(spawn(cmd, args, { cwd: here, stdio: 'inherit' }), 'exit'); if (code) throw new Error(`${args[0]} 失敗（${code}）`); };
try {
  await Promise.all([run(process.execPath, ['audio.mjs', audio]), run(process.execPath, ['render.mjs', 'video', video])]);
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-i', audio, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1', '-c:a', 'aac', '-b:a', '256k', '-metadata', 'title=P2P 西洋棋 預告片', '-movflags', '+faststart', out]);
  console.log('完成：', out);
} finally { rmSync(tmp, { recursive: true, force: true }); }
