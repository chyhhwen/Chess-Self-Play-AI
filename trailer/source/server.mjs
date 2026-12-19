// 算圖用的本機伺服器（只聽 127.0.0.1）：給網頁素材、收算好的畫面
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = resolve(fileURLToPath(new URL('.', import.meta.url)));
const ROOTS = { web: join(here, 'web'), site: 'C:\\dev\\chess', data: join(here, 'data'), cap: join(here, 'cap'), font: join(here, 'font') };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.css': 'text/css' };
export function serve(onFrame) {
  return new Promise(done => {
    const srv = createServer(async (req, res) => {
      const { pathname } = new URL(req.url, 'http://x');
      if (req.method === 'POST' && pathname === '/frame') {
        const parts = [];
        for await (const c of req) parts.push(c);
        await onFrame(Buffer.concat(parts));
        res.writeHead(204); return res.end();
      }
      try {
        const [, root, ...rest] = decodeURIComponent(pathname).split('/');
        const base = ROOTS[root];
        const file = resolve(join(base, rest.join('/')));
        if (!file.startsWith(base + sep)) throw 0;
        const body = await readFile(file);
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(body);
      } catch { res.writeHead(404); res.end('404'); }
    }).listen(0, '127.0.0.1', () => done({ port: srv.address().port, close: () => srv.close() }));
  });
}
