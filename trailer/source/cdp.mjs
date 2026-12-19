// 最小的 Chrome DevTools Protocol 用戶端：開一個無頭 Chrome、連線、送指令
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

export async function launch({ width = 1920, height = 1080, args = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'trailer-edge-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--disable-component-update', '--mute-audio',
    '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--hide-scrollbars', '--force-color-profile=srgb', `--window-size=${width},${height}`,
    ...args, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ws = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome 沒有啟動：' + buf.slice(-800))), 30000);
    proc.stderr.on('data', d => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', c => reject(new Error(`Chrome 結束（${c}）：${buf.slice(-800)}`)));
  });
  const sock = new WebSocket(ws);
  await new Promise((r, j) => { sock.onopen = r; sock.onerror = j; });
  let id = 0;
  const wait = new Map();
  const handlers = [];
  sock.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const p = wait.get(m.id);
      wait.delete(m.id);
      if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`));
      else p.resolve(m.result);
    } else for (const h of handlers) h(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const i = ++id;
    wait.set(i, { resolve, reject, method });
    sock.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  async function page(url, { dpr = 1, w = width, h = height, dark = false, onConsole = console.log, before } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId);
    const loads = [];
    handlers.push(m => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Page.loadEventFired') loads.splice(0).forEach(f => f());
      if (m.method === 'Runtime.consoleAPICalled') onConsole('[page]', ...m.params.args.map(a => a.value ?? a.description ?? a.type));
      if (m.method === 'Runtime.exceptionThrown') onConsole('[page error]', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    });
    await s('Page.enable');
    await s('Runtime.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    if (before) await before(s);
    const go = async u => { const p = new Promise(r => loads.push(r)); await s('Page.navigate', { url: u }); await p; };
    await go(url);
    const evaluate = async expr => {
      const r = await s('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    return { send: s, evaluate, go, targetId, close: () => send('Target.closeTarget', { targetId }) };
  }
  async function close() {
    try { await send('Browser.close'); } catch {}
    await new Promise(r => (proc.exitCode !== null ? r() : proc.once('exit', r)));
    for (let i = 0; i < 10; i++) {
      try { rmSync(profile, { recursive: true, force: true }); break; } catch { await new Promise(r => setTimeout(r, 300)); }
    }
  }
  return { send, page, close, proc };
}
