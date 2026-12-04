// promo 分镜声明式 runner（promo-video.ps1 场景层的收敛，2026-12-04）：
// 读 tools/promo-scenes.json 这类声明文件，经 CDP DOM 通道逐步执行——
// AI 写分镜 = 产出这份 JSON（词汇表见 docs/agents/promo.md §3.2 与 ui-map.mjs），
// 不再往 PowerShell 里拼内联 JS；机器级动作（应用重启/窗口矩形/录制）仍归 PS 宿主，
// 分段用 --first/--last（PS 在两段之间做首启重启）。
//
// 步骤类型（settle=动作后驻留 ms，可覆盖）：
//   {"click": "tip:x|row:x|menu:x|text:x|css:x" | {css,text?,textStarts?,nth?}, "settle"?}
//   {"nav": {"pane":0, "path":"...", "expectRow":"...?"}, "settle"?}   地址框设值+回车+验证
//   {"menu": {"row":"..."}}                                            行上派发 contextmenu
//   {"menuClick": "菜单项文本"}                                        点已打开菜单的项
//   {"key": {"key":"Escape","mods":["ctrl","shift"]?}}                 window 派发 keydown
//   {"sendKeys": "^%f"}                                                真实 OS 键（RegisterHotKey 全局热键必须走这里）
//   {"input": {"in":"css:...","value":"...","filterValue":"...?"}}     原生 setter 设值+input 事件
//   {"wait": {"text|row|css|addrBars|addrBarsMin, "timeout"?:sec, "gone"?:bool}}
//   {"attempt": {"times":n, "steps":[...], "until":{wait体}}}          重试块（任意一步失败或 until 不满足即重试）
//   {"sleep": ms}
//   {"uimap": {"out":"file"}}                                          当场 dump 控件地图（调 menu 开着时的菜单项）
//   {"js": "返回 1/0 的表达式"}                                         兜底逃生舱
//
// 失败语义：任一步骤失败 → 自动落 diag（ui-map 快照 + body 文本摘录）到 --diagDir，
// 记失败继续下一分镜（同 promo-video.ps1 Scene 行为）；结束汇总，任一失败 exit 1。
//
// 用法：node tools/promo-scene.mjs <scenes.json> [--port 9223] [--first N] [--last N]
//       [--gap 3000] [--vars demo=E:\xdir-demo] [--diagDir verify-out] [--list]
//       [--target <标题子串>]   默认主窗（标题恰为 "X-Dir"）
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { dumpWindow } from "./ui-map.mjs";

// ── CLI ────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
let sceneFile = "", port = "9223", first = 0, last = Infinity, gapMs = null,
  diagDir = "verify-out", targetTitle = "X-Dir", listOnly = false;
const varOverrides = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--port") port = argv[++i];
  else if (a === "--first") first = Number(argv[++i]);
  else if (a === "--last") last = Number(argv[++i]);
  else if (a === "--gap") gapMs = Number(argv[++i]);
  else if (a === "--vars") { const [k, ...v] = String(argv[++i]).split("="); varOverrides[k] = v.join("="); }
  else if (a === "--diagDir") diagDir = argv[++i];
  else if (a === "--target") targetTitle = argv[++i];
  else if (a === "--list") listOnly = true;
  else if (a === "-h" || a === "--help") { usage(); process.exit(0); }
  else if (!sceneFile && !a.startsWith("--")) sceneFile = a;
  else { console.error("未知参数: " + a); usage(); process.exit(1); }
}
if (!sceneFile) { console.error("缺 <scenes.json>"); usage(); process.exit(1); }
function usage() {
  console.error("usage: node tools/promo-scene.mjs <scenes.json> [--port 9223] [--first N] [--last N] [--gap ms] [--vars k=v] [--diagDir dir] [--list]");
}

const raw = JSON.parse(readFileSync(sceneFile, "utf8"));
const vars = { ...(raw.vars || {}), ...varOverrides };
const defaults = { gapMs: 3000, timeoutSec: 12, ...(raw.defaults || {}) };
if (gapMs === null) gapMs = defaults.gapMs;

// {{var}} 深替换
function subst(node) {
  if (typeof node === "string") {
    return node.replace(/\{\{(\w+)\}\}/g, (m, k) => {
      if (!(k in vars)) throw new Error("未定义变量: {{" + k + "}}");
      return vars[k];
    });
  }
  if (Array.isArray(node)) return node.map(subst);
  if (node && typeof node === "object") {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, subst(v)]));
  }
  return node;
}

const scenes = raw.scenes.map((s) => subst(s));
if (listOnly) {
  scenes.forEach((s, i) => console.log(`${i}\t${s.name}${s.external ? "\t(宿主侧)" : ""}\tsteps=${(s.steps || []).length}`));
  process.exit(0);
}
const selected = [];
scenes.forEach((s, i) => { if (i >= first && i <= last) selected.push({ idx: i, scene: s }); });
if (!selected.length) { console.error("范围无分镜: --first " + first + " --last " + last); process.exit(1); }

// ── CDP 常驻连接 ───────────────────────────────────────────────────────
class Cdp {
  async connect(port_, title) {
    const list = await (await fetch("http://127.0.0.1:" + port_ + "/json/list")).json();
    const pages = list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
    const t = pages.find((x) => x.title === title) ?? pages[0];
    if (!t) throw new Error("no page target: " + JSON.stringify(list.map((x) => x.url)));
    this.target = t;
    this.ws = new WebSocket(t.webSocketDebuggerUrl);
    this.seq = 0;
    this.pending = new Map();
    await new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error("ws connect timeout 10s")), 10000);
      this.ws.onopen = () => { clearTimeout(timer); res(); };
      this.ws.onerror = () => { clearTimeout(timer); rej(new Error("ws connect error")); };
    });
    // ⚠ onmessage 常驻注册；连接级错误在此后置（onerror 后 pending 全部拒绝）
    this.ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message));
        else if (msg.result?.exceptionDetails) {
          p.reject(new Error(msg.result.exceptionDetails.exception?.description ?? "page exception"));
        } else p.resolve(msg.result);
      }
    };
    this.ws.onerror = () => {
      for (const [, p] of this.pending) p.reject(new Error("ws error (连接中断)"));
      this.pending.clear();
    };
  }
  send(method, params = {}, timeoutMs = 30000) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("cdp " + method + " timeout " + timeoutMs + "ms"));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, timeoutMs = 45000) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true }, timeoutMs);
    return r?.result?.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

const cdp = new Cdp();

// ── 页面内查找器（每段表达式内联注入；词汇同 ui-map.mjs）─────────────────
// FA = 全部候选；F = 单选：text: 取 DOM 序最深（promo Cdp-Click-Text 语义），
// 其余取首个；nth = 1-based，越界回退首个（水印位置钮 fallback 语义）。
const FINDER = `
var FA = function(loc, o) {
  o = o || {};
  var els;
  if (loc.indexOf('tip:') === 0) els = [...document.querySelectorAll('button')].filter(function(x){ return (x.dataset.tip || '').includes(loc.slice(4)); });
  else if (loc.indexOf('row:') === 0) els = [...document.querySelectorAll('.np-row')].filter(function(x){ return x.textContent.includes(loc.slice(4)); });
  else if (loc.indexOf('menu:') === 0) els = [...document.querySelectorAll('.bp6-menu-item')].filter(function(x){ return x.textContent.includes(loc.slice(4)); });
  else if (loc.indexOf('text:') === 0) els = [...document.querySelectorAll('div,button,span')].filter(function(x){ return x.textContent.trim() === loc.slice(5); });
  else if (loc.indexOf('css:') === 0) els = [...document.querySelectorAll(loc.slice(4))];
  else return [];
  if (o.text) els = els.filter(function(x){ return x.textContent.includes(o.text); });
  if (o.textStarts) els = els.filter(function(x){ return x.textContent.trim().startsWith(o.textStarts); });
  return els;
};
var F = function(loc, o) {
  var els = FA(loc, o);
  if (!els.length) return null;
  if (o && o.nth) return els[o.nth - 1] || els[0];
  if (loc.indexOf('text:') === 0) return els[els.length - 1];
  return els[0];
};`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 动作步骤实现（全部走 CDP 派发；返回值非真即抛错）───────────────────
async function doClick(step) {
  const c = step.click;
  const isObj = typeof c === "object";
  const findArg = isObj ? "css:" + c.css : c;
  const finderOpt = isObj
    ? JSON.stringify({ text: c.text || "", textStarts: c.textStarts || "", nth: c.nth || 0 })
    : "{}";
  const js = `(function(){${FINDER}
  var el = F(${JSON.stringify(findArg)}, ${finderOpt});
  if (!el) return 0; el.click(); return 1;})()`;
  const r = await cdp.eval(js);
  if (r !== 1) throw new Error("click 未命中: " + findArg + (isObj ? " " + finderOpt : ""));
}

async function doNav(step) {
  const n = step.nav;
  const leaf = n.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  const js = `(function(){
  var ws = [...document.querySelectorAll('.np-addrwrap')];
  var w = ws[${Number(n.pane) || 0}];
  if (!w) return -1;
  var i = w.querySelector('input');
  if (!i) return -2;
  i.focus();
  var s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  s.call(i, ${JSON.stringify(n.path)});
  i.dispatchEvent(new Event('input', {bubbles: true}));
  i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
  return ws.length;})()`;
  const r = await cdp.eval(js);
  if (typeof r !== "number" || r < 0) throw new Error("nav 失败码 " + r + "（-1 无窗格 -2 无输入框）: " + n.path);
  // 验证：有 expectRow 等行；否则等地址框持 leaf（收起态输入框恒持当前路径）
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    let ok;
    if (n.expectRow) {
      ok = await cdp.eval(`[...document.querySelectorAll('.np-row')].some(function(x){ return x.textContent.includes(${JSON.stringify(n.expectRow)}); })`);
    } else {
      ok = await cdp.eval(`(function(){ var w=[...document.querySelectorAll('.np-addrwrap')][${Number(n.pane) || 0}]; var i=w&&w.querySelector('input'); return i ? i.value.includes(${JSON.stringify(leaf)}) : false; })()`);
    }
    if (ok) { await sleep(step.settle ?? 600); return; }
    await sleep(400);
  }
  throw new Error("nav 验证超时: " + n.path + (n.expectRow ? " / 期望行 " + n.expectRow : ""));
}

async function doRealClick(step) {
  // trusted 点击（Input.dispatchMouseEvent，同 cdp-click.mjs）：完整 mouse 序列
  // + 焦点转移。行选中发生在 mousedown（FileList 行按下），合成 .click() 不派发
  // pointer/mousedown → 不产生选中态；凡"选中行"语义一律用本步骤（§5.3 铁律）。
  // 命中自检：候选按 DOM 序逐个取中心做 elementFromPoint——虚滚列表会有行渲染
  // 越过窗格底缘被下层窗格盖住（2026-12-04 实测 pane0 第 3 行被 pane3 面包屑
  // 盖住），只点真正在交互面上的那个；全部被盖 → 报错落 diag。
  const c = step.realClick;
  const isObj = typeof c === "object";
  const findArg = isObj ? "css:" + c.css : c;
  const finderOpt = isObj
    ? JSON.stringify({ text: c.text || "", textStarts: c.textStarts || "", nth: c.nth || 0 })
    : "{}";
  const js = `(function(){${FINDER}
  var cands = FA(${JSON.stringify(findArg)}, ${finderOpt});
  for (var i = 0; i < cands.length; i++) {
    cands[i].scrollIntoView({ block: 'nearest' });
    var b = cands[i].getBoundingClientRect();
    var cx = Math.round(b.left + b.width / 2), cy = Math.round(b.top + b.height / 2);
    if (cx < 0 || cy < 0 || cx >= window.innerWidth || cy >= window.innerHeight) continue;
    var hit = document.elementFromPoint(cx, cy);
    if (hit && (hit === cands[i] || cands[i].contains(hit))) return [cx, cy];
  }
  return null;})()`;
  const pt = await cdp.eval(js);
  if (!pt) throw new Error("realClick 未命中可交互候选（全部越界/被覆盖）: " + findArg);
  const [x, y] = pt;
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1, buttons: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function doMenu(step) {
  const js = `(function(){
  var r = [...document.querySelectorAll('.np-row')].find(function(x){ return x.textContent.includes(${JSON.stringify(step.menu.row)}); });
  if (!r) return 0;
  var b = r.getBoundingClientRect();
  r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2}));
  return 1;})()`;
  const r = await cdp.eval(js);
  if (r !== 1) throw new Error("contextmenu 派发失败: " + step.menu.row);
}

async function doMenuClick(step) {
  // 菜单挂载是异步动画（30 项大菜单实测 ~0.5s+），轮询等条目出现再点
  const js = `(function(){
  var el = [...document.querySelectorAll('.bp6-menu-item')].find(function(x){ return x.textContent.includes(${JSON.stringify(step.menuClick)}); });
  if (!el) return 0; el.click(); return 1;})()`;
  const deadline = Date.now() + 3000;
  for (;;) {
    const r = await cdp.eval(js);
    if (r === 1) { await sleep(step.settle ?? 700); return; }
    if (Date.now() > deadline) throw new Error("菜单项未命中（菜单须已打开）: " + step.menuClick);
    await sleep(250);
  }
}

async function doKey(step) {
  const k = step.key;
  const mods = k.mods || [];
  // ⚠ 必须包 IIFE：Runtime.evaluate 是经典脚本，顶层 return 直接 SyntaxError
  const js = `(function(){ window.dispatchEvent(new KeyboardEvent('keydown', {key: ${JSON.stringify(k.key)}, ctrlKey: ${mods.includes("ctrl")}, shiftKey: ${mods.includes("shift")}, altKey: ${mods.includes("alt")}, metaKey: ${mods.includes("meta")}, bubbles: true})); return 1; })()`;
  await cdp.eval(js);
}

async function doSendKeys(step) {
  // RegisterHotKey 全局热键只能吃真实输入——spawn PS SendKeys（SendInput 合成）
  const { execFile } = await import("node:child_process");
  const keys = String(step.sendKeys);
  await new Promise((resolve, reject) => {
    execFile("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${keys}')`],
    { timeout: 15000 }, (err) => err ? reject(new Error("sendKeys 失败: " + err.message)) : resolve());
  });
}

async function doInput(step) {
  const n = step.input;
  const js = `(function(){${FINDER}
  var el = F(${JSON.stringify(n.in)});
  if (!el) return -1;
  if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return -2;
  if (${JSON.stringify(n.filterValue || "")} && !String(el.value).includes(${JSON.stringify(n.filterValue || "")})) return -3;
  var s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  s.call(el, ${JSON.stringify(n.value)});
  el.dispatchEvent(new Event('input', {bubbles: true}));
  return 1;})()`;
  const r = await cdp.eval(js);
  if (r !== 1) {
    const why = { [-1]: "未命中输入定位: " + n.in, [-2]: "定位到的不是输入框", [-3]: "filterValue 不匹配当前值" }[r] || "码 " + r;
    throw new Error("input 失败: " + why);
  }
}

// wait 体：{text|row|css|addrBars|addrBarsMin, timeout?:sec, gone?:bool}
async function doWait(w, defaultTimeoutSec) {
  const sec = w.timeout ?? defaultTimeoutSec;
  if (w.gone && !("css" in w)) throw new Error("gone 仅支持 css: " + JSON.stringify(w));
  const deadline = Date.now() + sec * 1000;
  for (;;) {
    let cond = false;
    if ("text" in w) {
      cond = await cdp.eval(`[...document.querySelectorAll('body *')].some(function(x){ return x.children.length === 0 && x.textContent.includes(${JSON.stringify(w.text)}); })`);
    } else if ("row" in w) {
      cond = await cdp.eval(`[...document.querySelectorAll('.np-row')].some(function(x){ return x.textContent.includes(${JSON.stringify(w.row)}); })`);
    } else if ("css" in w) {
      cond = await cdp.eval(`document.querySelector(${JSON.stringify(w.css)}) ${w.gone ? "===" : "!=="} null`);
    } else if ("addrBars" in w) {
      cond = await cdp.eval(`document.querySelectorAll('.np-addrwrap').length === ${Number(w.addrBars)}`);
    } else if ("addrBarsMin" in w) {
      cond = await cdp.eval(`document.querySelectorAll('.np-addrwrap').length >= ${Number(w.addrBarsMin)}`);
    } else throw new Error("wait 体不认识: " + JSON.stringify(w));
    if (cond) return true;
    if (Date.now() > deadline) {
      throw new Error("wait 超时 " + sec + "s: " + JSON.stringify(w));
    }
    await sleep(300);
  }
}

async function doJs(step) {
  const r = await cdp.eval(step.js);
  if (!r) throw new Error("js 步骤返回非真: " + JSON.stringify(r));
}

async function doUiMap(step, port_) {
  const w = await dumpWindow(port_, cdp.target, null);
  const report = { tool: "ui-map", port: Number(port_), generatedAt: new Date().toISOString(), windows: [w] };
  const out = resolve(step.uimap.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2), "utf8");
  console.log("  uimap -> " + out + " (" + w.controls.length + " controls)");
}

async function runSteps(steps, port_, defaultTimeoutSec) {
  for (const step of steps) {
    if ("click" in step) { await doClick(step); await sleep(step.settle ?? 600); }
    else if ("realClick" in step) { await doRealClick(step); await sleep(step.settle ?? 400); }
    else if ("nav" in step) await doNav(step);
    else if ("menu" in step) { await doMenu(step); await sleep(step.settle ?? 400); }
    else if ("menuClick" in step) { await doMenuClick(step); await sleep(step.settle ?? 700); }
    else if ("key" in step) { await doKey(step); await sleep(step.settle ?? 350); }
    else if ("sendKeys" in step) { await doSendKeys(step); await sleep(step.settle ?? 160); }
    else if ("input" in step) { await doInput(step); await sleep(step.settle ?? 0); }
    else if ("wait" in step) await doWait(step.wait, defaultTimeoutSec);
    else if ("attempt" in step) await doAttempt(step.attempt, port_, defaultTimeoutSec);
    else if ("sleep" in step) await sleep(Number(step.sleep));
    else if ("uimap" in step) await doUiMap(step, port_);
    else if ("js" in step) { await doJs(step); await sleep(step.settle ?? 0); }
    else throw new Error("步骤不认识: " + JSON.stringify(step).slice(0, 120));
  }
}

async function doAttempt(a, port_, defaultTimeoutSec) {
  let lastErr = null;
  for (let i = 1; i <= (a.times || 1); i++) {
    try {
      await runSteps(a.steps || [], port_, defaultTimeoutSec);
      if (a.until) { await doWait(a.until, defaultTimeoutSec); return; }
      return;
    } catch (e) { lastErr = e; console.log("    attempt " + i + "/" + (a.times || 1) + " 失败: " + e.message); }
  }
  throw lastErr ?? new Error("attempt 重试耗尽");
}

// ── 失败诊断 + 主流程 ──────────────────────────────────────────────────
async function writeDiag(idx, scene, stepIdx, step, err) {
  try {
    mkdirSync(diagDir, { recursive: true });
    const w = await dumpWindow(port, cdp.target, null).catch(() => null);
    const bodyText = await cdp.eval("document.body.textContent.slice(0, 800)").catch(() => "");
    const file = resolve(diagDir, `scene-diag-${idx}-${scene.name.replace(/[^\w一-龥]+/g, "_")}.json`);
    writeFileSync(file, JSON.stringify({
      scene: scene.name, sceneIndex: idx, stepIndex: stepIdx, step, error: err.message,
      bodyText, uimap: w,
    }, null, 2), "utf8");
    console.log("  diag -> " + file);
  } catch (e) { console.log("  diag 落盘失败: " + e.message); }
}

const results = [];
try {
  await cdp.connect(port, targetTitle);
  console.log(`connected: ${cdp.target.title} @ port ${port}`);
} catch (e) {
  console.error("连接失败: " + e.message);
  process.exit(1);
}

for (const { idx, scene } of selected) {
  if (scene.external) { console.log(`== scene ${idx} ${scene.name}（宿主侧，跳过）`); continue; }
  console.log(`== scene ${idx} ${scene.name}`);
  const t0 = Date.now();
  try {
    await runSteps(scene.steps || [], port, defaults.timeoutSec);
    results.push({ idx, name: scene.name, ok: true, ms: Date.now() - t0 });
    console.log(`   OK (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (e) {
    results.push({ idx, name: scene.name, ok: false, ms: Date.now() - t0, error: e.message });
    console.log(`   SCENE FAIL: ${e.message}`);
    const failedStepIdx = (scene.steps || []).length; // 粗粒度：场景级诊断
    await writeDiag(idx, scene, failedStepIdx, null, e);
  }
  // 分镜间静态间隔（录制时留旁白口播位；最后一个分镜后不留）
  const isLast = idx === selected[selected.length - 1].idx;
  if (!isLast) await sleep(gapMs);
}

cdp.close();
console.log("\n==== promo-scene 汇总 ====");
for (const r of results) {
  console.log(`${r.ok ? "OK  " : "FAIL"} ${r.idx} ${r.name} (${(r.ms / 1000).toFixed(1)}s)${r.ok ? "" : "  ← " + r.error}`);
}
const fails = results.filter((r) => !r.ok).length;
console.log(`total=${results.length} fail=${fails}`);
process.exit(fails ? 1 : 0);
