// design/_tech-skin-src/smoke.mjs — 七份预览（两批）的交互冒烟（CDP 驱动无头 Chrome）
// 用法（工作区根起）：node design/_tech-skin-src/smoke.mjs
// 校验：零未捕获异常 + 选行/多选/导航/排序/标签/右键菜单/对话框/深浅/组件页切换/通用开关，
// C 案另查点阵屏画布尺寸。任一断言失败即非零退出。
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..').replace(/\\/g, '/');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9339;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FILES = [
  'tech-skin-proposal-a-nebula.html', 'tech-skin-proposal-b-orbital.html', 'tech-skin-proposal-c-matrix.html',
  'tech-skin-proposal-d-aug.html', 'tech-skin-proposal-e-sunset.html', 'tech-skin-proposal-f-blueprint.html', 'tech-skin-proposal-g-holo.html',
];
// 结构差异断言：F 蓝图有坐标标尺带（4 条）、G 全息斜面有可见的环形反应堆
const EXTRA = {
  'tech-skin-proposal-f-blueprint.html': [["图框标尺", "document.querySelectorAll('.x-rulers > i').length", 4], ["标尺可见", "getComputedStyle(document.querySelector('.x-rulers')).display", 'block']],
  'tech-skin-proposal-g-holo.html': [["反应堆可见", "getComputedStyle(document.querySelector('#island .x-island-deco')).display", 'block']],
};

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${PORT}`,
  '--user-data-dir=' + join(here, '_shots', 'profile').replace(/\\/g, '/'), '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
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
let id = 0; const pending = new Map(); const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
};
const call = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
await call('Runtime.enable'); await call('Page.enable'); await call('Log.enable');

const click = (sel, init = '') => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'MISSING'; el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ${init} })); el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })); el.click(); return 'ok'; })()`;

let failed = 0;
for (const f of FILES) {
  errors.length = 0;
  await call('Page.navigate', { url: `file:///${outDir}/${f}` });
  for (let i = 0; i < 40 && !(await ev('!!document.querySelector("#p1 .x-row")')); i++) await sleep(150);
  const checks = [];
  const ck = (name, got, want) => { const ok = typeof want === 'function' ? want(got) : got === want; if (!ok) failed++; checks.push(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  (got ${JSON.stringify(got)} want ${JSON.stringify(want)})`}`); };

  ck('初始行数', await ev(`document.querySelectorAll('#p1 .x-row').length`), 18);
  ck('初始选中', await ev(`document.querySelectorAll('#p1 .x-row.sel').length`), 3);
  ck('锚点行', await ev(`!!document.querySelector('#p1 .x-row.focus')`), true);
  await ev(click('#p1 .x-row[data-n="design"]'));
  ck('单击选中 1', await ev(`document.querySelectorAll('#p1 .x-row.sel').length`), 1);
  await ev(click('#p1 .x-row[data-n="docs"]', 'ctrlKey: true'));
  ck('Ctrl 多选 2', await ev(`document.querySelectorAll('#p1 .x-row.sel').length`), 2);
  // 真实双击 = 两次 mousedown 之间行已被重渲染，第二次命中同一位置的新行；冒烟里按此重查元素再派发 dblclick
  await ev(`(() => { const q = () => document.querySelector('#p1 .x-row[data-n="src"]'); q().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); q().dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0 })); })()`);
  await sleep(60);
  ck('双击进入目录', await ev(`document.querySelectorAll('#p1 .x-row').length`), 8);
  ck('地址栏更新', await ev(`document.querySelector('#p1 .x-addr-full').textContent`), 'E:\\Code\\x-dir\\src');
  await ev(click('#p1 [data-act="back"]'));
  ck('后退', await ev(`document.querySelectorAll('#p1 .x-row').length`), 18);
  await ev(click('#p1 [data-sort="size"]'));
  ck('按大小排序', await ev(`!!document.querySelector('#p1 .x-hc[data-sort="size"].sorted')`), true);
  await ev(click('#p1 [data-act="newtab"]'));
  ck('新建标签', await ev(`document.querySelectorAll('#p1 .x-tab').length`), 2);
  await ev(click('#p1 .x-tab-x[data-x="1"]'));
  ck('关闭标签', await ev(`document.querySelectorAll('#p1 .x-tab').length`), 1);
  await ev(click('#p2 .x-row'));
  ck('切活动窗格', await ev(`document.getElementById('p2').classList.contains('act')`), true);
  await ev(`(() => { const el = document.querySelector('#p1 .x-row'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
  ck('右键菜单弹出', await ev(`document.getElementById('ctx').classList.contains('show')`), true);
  await ev(click('#ctx .x-mi'));
  ck('菜单项点击后收起 + 轻提示', await ev(`!document.getElementById('ctx').classList.contains('show') && document.getElementById('toast').classList.contains('show')`), true);
  await ev(click('[data-pv="dlg"]'));
  ck('对话框打开', await ev(`document.getElementById('dlg').classList.contains('show')`), true);
  await ev(click('#dlg [data-dlg="x"]'));
  ck('对话框关闭', await ev(`!document.getElementById('dlg').classList.contains('show')`), true);
  await ev(click('[data-pv="mode"]'));
  ck('切浅色', await ev(`document.documentElement.dataset.mode`), 'light');
  await ev(click('[data-pv="sheet"]'));
  ck('组件页 9 分区', await ev(`document.querySelectorAll('.sh-sec').length`), 9);
  ck('组件页可见', await ev(`getComputedStyle(document.getElementById('sheet')).display`), 'block');
  const before = await ev(`document.querySelector('.sh-demo .x-sw').classList.contains('on')`);
  await ev(click('.sh-demo .x-sw'));
  ck('开关可点切换', await ev(`document.querySelector('.sh-demo .x-sw').classList.contains('on')`), !before);
  await ev(click('.sh-demo .x-chk'));
  await ev(click('.sh-demo .x-seg-i:nth-child(2)'));
  ck('分段可点切换', await ev(`document.querySelector('.sh-demo .x-seg-i:nth-child(2)').classList.contains('on')`), true);
  await ev(click('[data-pv="app"]'));
  ck('回到整窗', await ev(`document.documentElement.dataset.view`), 'app');
  if (f.includes('-c-')) ck('点阵屏画布', await ev(`document.querySelector('#ledmarq').width`), (v) => v > 100);
  for (const [name, e, want] of EXTRA[f] || []) ck(name, await ev(e), want);
  await sleep(3600);
  ck('任务进度推进', await ev(`document.getElementById('sttext').textContent`), (s) => /复制|已完成/.test(s));
  ck('零运行时异常', errors.length, 0);
  console.log(`\n── ${f}`); for (const c of checks) console.log('  ' + c);
  if (errors.length) console.log('  errors:', errors.slice(0, 3));
}
ws.close(); chrome.kill();
console.log(failed ? `\n✗ ${failed} 项失败` : '\n✓ 七份预览交互冒烟全部通过');
process.exit(failed ? 1 : 0);
