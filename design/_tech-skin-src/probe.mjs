// design/_tech-skin-src/probe.mjs — 单页探针：无头 Chrome 里对预览页求值一段表达式（自检用，不参与构建）
// 用法：node design/_tech-skin-src/probe.mjs <html文件名> <hash> '<表达式>'   （表达式返回值须可 JSON 化）
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..').replace(/\\/g, '/');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9341;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 可选第 4 参：输出 png 路径（相对本目录）——延迟 1.2s 后经 CDP 截图（避开无头首帧未栅格完的假象）
const [file, hash = '', expr = '1', png = ''] = process.argv.slice(2);

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${PORT}`,
  '--user-data-dir=' + join(here, '_shots', 'profile-probe').replace(/\\/g, '/'), '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());

async function target() {
  for (let i = 0; i < 60; i++) {
    try { const t = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((x) => x.type === 'page'); if (t) return t; } catch { /* 未就绪 */ }
    await sleep(250);
  }
  throw new Error('CDP 未就绪');
}
const t = await target();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const call = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await call('Runtime.enable'); await call('Page.enable');
await call('Page.navigate', { url: `file:///${outDir}/${file}#${hash}` });
for (let i = 0; i < 40 && !(await call('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }).then((m) => m.result?.result?.value === 'complete')); i++) await sleep(150);
await sleep(300);
if (png) {
  await sleep(1200);
  const w = +(process.argv[5] || 1440), h = +(process.argv[6] || 900);
  await call('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  // 可选第 8 参 "x,y,w,h"：局部放大 4 倍截图（查像素级细节）
  const clip = process.argv[8] ? process.argv[8].split(',').map(Number) : null;
  const shot = await call('Page.captureScreenshot', clip ? { format: 'png', clip: { x: clip[0], y: clip[1], width: clip[2], height: clip[3], scale: 4 } } : { format: 'png' });
  if (!shot.result) throw new Error('截图失败：' + JSON.stringify(shot).slice(0, 300));
  (await import('node:fs')).writeFileSync(join(here, png), Buffer.from(shot.result.data, 'base64'));
  console.log('png', png);
  ws.close(); chrome.kill(); process.exit(0);
}
const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails?.text ?? r, null, 1));
ws.close(); chrome.kill(); process.exit(0);
