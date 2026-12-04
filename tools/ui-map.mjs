// X-Dir 控件地图 dump（promo 录制辅助，CDP 工具家族：cdp-eval/cdp-click/cdp-key/cdp-shot 配套）。
// 连 --remote-debugging-port，遍历 DOM 输出可交互控件的结构化 JSON：语义定位器 +
// 视口 CSS 坐标 + 物理屏幕坐标 + 可见/禁用态，一次 dump 即全量控件上下文——
// AI 写分镜/场景脚本时无需预先知道类名约定，先 dump 再按定位器词汇出步骤。
//
// 定位器词汇与 promo-video.ps1 现有通道一一对应：
//   tip:xx   → button[data-tip] 含匹配   （Cdp-Click-Tip）
//   row:xx   → .np-row 文本含匹配        （Cdp-Row-Click）
//   menu:xx  → .bp6-menu-item 文本含匹配 （Cdp-Menu-Click；菜单须开着才在 DOM）
//   text:xx  → button/a 精确文本         （Cdp-Click-Text）
//   css:xx   → np-*/bp6-* 结构路径兜底   （CSS 选择器直查）
// 视口 CSS 坐标可直喂 cdp-click.mjs（trusted 点击吃视口坐标）；物理坐标供
// PS 侧 SetCursorPos/Glide（150% 缩放下真实光标滑动）换算用。
//
// ⚠ 快照有态：文件列表虚拟滚动只含当前渲染行；菜单/弹层只有开着才在 DOM——
//   要抓菜单项先让菜单开着再 dump。
// 物理原点优先级：--origin（PS GetWindowRect 真值，录制管线必传）> CDP bounds
// （尺寸 vs 视口方向性余量自动判单位）> screenX 估算（WebView2 zoom 下与物理
// 坐标无一致比例，实测不可靠，仅供参考）。
//
// 用法：node tools/ui-map.mjs [port] [--out <file>] [--all | --target <标题子串>]
//       [--origin <物理x,物理y>]
//   port 默认 9223（promo-video.ps1 同款）；默认仅主窗（标题恰为 "X-Dir"，
//   同 cdp-eval.mjs 口径），--all = 全部 page target（主窗+剪贴板/截图浮窗）。
//   输出 JSON（2 空格缩进）到 stdout，--out 同时落盘。
//   本文件同时是库：uiMapWalker/resolveOrigin/getBounds/dumpWindow 供
//   promo-scene.mjs 等导入复用（main 守卫保证 import 不触发 CLI）。
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// 页面内遍历器：toString 后经 Runtime.evaluate 执行，必须自包含、返回纯值。
// 交互元素集合 = button/input/textarea/select/a[href]/[role]/[data-tip]/.np-row。
export function uiMapWalker() {
  const out = [];
  let hiddenSkipped = 0;
  const SEL = "button,input,textarea,select,a[href],[role],[data-tip],.np-row";
  for (const el of document.querySelectorAll(SEL)) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const visible = r.width > 1 && r.height > 1 &&
      cs.visibility !== "hidden" && cs.display !== "none" && cs.opacity !== "0";
    if (!visible) { hiddenSkipped++; continue; }
    const text = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const tip = el.getAttribute("data-tip") || "";
    const aria = el.getAttribute("aria-label") || "";
    const role = el.getAttribute("role") || "";
    const disabled = el.disabled === true || el.getAttribute("aria-disabled") === "true";
    const tag = el.tagName.toLowerCase();
    let kind = "el";
    if (el.classList.contains("np-row")) kind = "row";
    else if (el.classList.contains("bp6-menu-item")) kind = "menuitem";
    else if (tag === "input" || tag === "textarea") kind = "input";
    else if (tag === "select") kind = "select";
    else if (tag === "button") kind = text ? "button" : "iconbtn";
    else if (tag === "a") kind = "link";
    else if (role) kind = "role";
    let loc = "";
    if (tip) loc = "tip:" + tip;
    else if (kind === "row" && text) loc = "row:" + text;
    else if (kind === "menuitem" && text) loc = "menu:" + text;
    else if ((kind === "button" || kind === "link") && text) loc = "text:" + text;
    // 结构路径兜底：只取 np-*/bp6-* 语义类（tailwind 类易变不入路径），id 优先截断
    const path = [];
    let cur = el;
    for (let d = 0; cur && cur !== document.body && d < 8; d++) {
      let s = cur.tagName.toLowerCase();
      if (cur.id) { path.unshift(s + "#" + cur.id); break; }
      const sem = Array.from(cur.classList)
        .filter((c) => c.startsWith("np-") || c.startsWith("bp6-"))
        .slice(0, 2)
        .map((c) => c.replace(/[^A-Za-z0-9_-]/g, ""));
      if (sem.length) s += "." + sem.join(".");
      const p = cur.parentElement;
      if (p) {
        const sibs = Array.from(p.children).filter((c) => c.tagName === cur.tagName);
        if (sibs.length > 1) s += ":nth-of-type(" + (sibs.indexOf(cur) + 1) + ")";
      }
      path.unshift(s);
      cur = p;
    }
    out.push({
      kind,
      loc,
      text: text || undefined,
      tip: tip || undefined,
      aria: aria || undefined,
      role: role || undefined,
      disabled: disabled || undefined,
      rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      css: path.join(">"),
      value: kind === "input" ? String(el.value ?? "").slice(0, 60) : undefined,
      inputType: kind === "input" ? el.type : undefined,
    });
  }
  const q = (s) => document.querySelectorAll(s).length;
  return {
    title: document.title,
    url: location.href,
    dpr: window.devicePixelRatio,
    viewport: [window.innerWidth, window.innerHeight],
    outer: [window.outerWidth, window.outerHeight],
    screen: [window.screen.width, window.screen.height],
    screenXY: [window.screenX, window.screenY],
    context: {
      addrBars: q(".np-addrwrap"),
      rows: q(".np-row"),
      dialogOpen: !!document.querySelector(".np-dialog"),
      gsearchOpen: !!document.querySelector(".np-gsearchpage"),
    },
    controls: out,
    hiddenSkipped,
  };
}

// 窗口物理 bounds：页面 ws 上 Browser.getWindowForTarget 在 WebView2 不可用
// （实测报错），退浏览器端点（/json/version 的 ws）再试；仍失败返回 null。
export async function getBounds(port, targetId) {
  const ver = await (await fetch("http://127.0.0.1:" + port + "/json/version")).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  return await new Promise((resolve) => {
    const timer = setTimeout(() => { try { ws.close(); } catch {} resolve(null); }, 8000);
    ws.onopen = () => {
      ws.send(JSON.stringify({ id: 1, method: "Browser.getWindowForTarget",
        params: { targetId } }));
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === 1) {
        clearTimeout(timer);
        try { ws.close(); } catch {}
        if (msg.error) {
          console.error("WARN getWindowForTarget(" + targetId + "): " + msg.error.message);
          resolve(null);
        } else resolve(msg.result?.bounds ?? null);
      }
    };
    ws.onerror = () => { clearTimeout(timer); resolve(null); };
  });
}

// 物理原点定标：CDP bounds 单位随 WebView2 版本在 物理px/OS-DIP/client-CSS 间
// 漂移（实测本机为 client 区域 OS-DIP：708×2.0≈视口1413 物理 px）——但无论哪种
// 单位，osScale = 视口css×dpr / bounds尺寸 恒等于该单位的物理倍率（物理=1、
// client-CSS=dpr、OS-DIP=dpr/zoom），一式统吃；x/y 两侧倍率一致性互证（≤5%），
// 通过则 origin = bounds × osScale（= webview client 物理原点，元素绝对坐标
// 以 client 为基准，与 PS GetWindowRect 的窗口原点差 ≤~30px 不可见命中边）。
// 都不匹配（最大化/多屏）→ 退 screenX 估算。
// ⚠ screenX 估算不可靠：WebView2 zoom 下实测与物理坐标无一致比例（同一次采样
//   x≈phys/1.5 而 y≈phys/2，自相矛盾）——录制管线必须传 --origin 真值
//   （PS GetWindowRect），估算只作无真值时的粗略参考，unit 字段标明来源。
export function resolveOrigin(bounds, m, override) {
  const dpr = m.dpr;
  const [iw, ih] = m.viewport;
  const estimate = {
    x: Math.round((m.screenXY[0] || 0) * dpr),
    y: Math.round((m.screenXY[1] || 0) * dpr),
  };
  if (override) {
    const match = Math.abs(estimate.x - override.x) <= 4 && Math.abs(estimate.y - override.y) <= 4;
    return { x: override.x, y: override.y, unit: "cliOverride", raw: null,
      estimate, estimateMatches: match };
  }
  if (bounds && Number.isFinite(bounds.left) && Number.isFinite(bounds.width) &&
      bounds.width > 0 && bounds.height > 0) {
    const osX = (iw * dpr) / bounds.width;
    const osY = (ih * dpr) / bounds.height;
    if (osX >= 0.5 && osX <= 6 && Math.abs(osX - osY) / osX <= 0.05) {
      return {
        x: Math.round(bounds.left * osX), y: Math.round(bounds.top * osY),
        unit: "boundsDerivedScale", osScale: Math.round(osX * 1000) / 1000,
        raw: bounds, estimate,
      };
    }
    console.error("WARN bounds 尺寸与视口倍率不自洽（最大化/多屏?），退 screenX 估算: " +
      JSON.stringify(bounds));
  }
  return { x: estimate.x, y: estimate.y, unit: "screenX估算(不可靠)", raw: bounds || null, estimate };
}

// 单窗 dump：bounds 走浏览器端点兜底链，页面求值走页面 ws。
// ⚠ 所有出径必须 ws.close()——不关则活跃句柄吊住事件循环，node 永不退出，
//   调用方（PS）随之挂死（2026-12-04 首跑实测）。
export async function dumpWindow(port, t, override) {
  const bounds = await getBounds(port, t.id);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error("cdp timeout 15s")); }, 15000);
    const finish = (map) => {
      clearTimeout(timer);
      try { ws.close(); } catch {}
      const origin = resolveOrigin(bounds, map, override);
      const dpr = map.dpr;
      resolve({
        window: { title: t.title, url: map.url, type: t.type },
        metrics: {
          dpr, viewport: map.viewport, outer: map.outer, screen: map.screen,
          screenXY: map.screenXY, context: map.context,
        },
        origin,
        hiddenSkipped: map.hiddenSkipped,
        controls: map.controls.map((c) => ({
          ...c,
          phys: [Math.round(origin.x + c.rect[0] * dpr), Math.round(origin.y + c.rect[1] * dpr),
            Math.round(c.rect[2] * dpr), Math.round(c.rect[3] * dpr)],
        })),
      });
    };
    ws.onopen = () => {
      ws.send(JSON.stringify({ id: 2, method: "Runtime.evaluate",
        params: { expression: "(" + uiMapWalker.toString() + ")()",
          returnByValue: true } }));
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === 2) {
        if (msg.error) { clearTimeout(timer); try { ws.close(); } catch {} reject(new Error(msg.error.message)); }
        else if (msg.result?.exceptionDetails) {
          clearTimeout(timer); try { ws.close(); } catch {}
          reject(new Error(msg.result.exceptionDetails.exception?.description ?? "page exception"));
        } else finish(msg.result?.result?.value);
      }
    };
    ws.onerror = () => { clearTimeout(timer); try { ws.close(); } catch {} reject(new Error("ws error")); };
  });
}

function parseArgs(args) {
  const opts = { port: "9223", outFile: "", all: false, targetSub: "", originOverride: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--out") opts.outFile = args[++i] ?? "";
    else if (a === "--all") opts.all = true;
    else if (a === "--target") opts.targetSub = args[++i] ?? "";
    else if (a === "--origin") {
      const m = String(args[++i] ?? "").match(/^(-?\d+),(-?\d+)$/);
      if (!m) { console.error("--origin 格式应为 物理x,物理y"); process.exit(1); }
      opts.originOverride = { x: Number(m[1]), y: Number(m[2]) };
    }
    else if (a === "-h" || a === "--help") { usage(); process.exit(0); }
    else if (/^\d+$/.test(a)) opts.port = a;
    else { console.error("未知参数: " + a); usage(); process.exit(1); }
  }
  return opts;
}

function usage() {
  console.error("usage: node tools/ui-map.mjs [port] [--out <file>] [--all | --target <标题子串>] [--origin <x,y>]");
}

async function runUiMap(opts) {
  const list = await (await fetch("http://127.0.0.1:" + opts.port + "/json/list")).json();
  const pages = list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
  let targets;
  if (opts.all) targets = pages;
  else if (opts.targetSub) targets = pages.filter((t) => t.title.includes(opts.targetSub));
  else {
    const main = pages.find((t) => t.title === "X-Dir") ?? pages[0];
    targets = main ? [main] : [];
  }
  if (!targets.length) {
    throw new Error("no page target: " + JSON.stringify(list.map((t) => t.url)));
  }
  const windows = [];
  for (const t of targets) {
    try { windows.push(await dumpWindow(opts.port, t, opts.originOverride)); }
    catch (e) { console.error("WARN dump 失败 [" + t.title + "]: " + e.message); }
  }
  return {
    tool: "ui-map",
    port: Number(opts.port),
    generatedAt: new Date().toISOString(),
    locatorVocab: {
      "tip:xx": "button[data-tip] 含匹配 → promo-video Cdp-Click-Tip / cdp-click.mjs(rect)",
      "row:xx": ".np-row 文本含匹配 → Cdp-Row-Click",
      "menu:xx": ".bp6-menu-item 文本含匹配 → Cdp-Menu-Click（菜单须开着）",
      "text:xx": "button/a 精确文本 → Cdp-Click-Text",
      "css:xx": "np-*/bp6-* 结构路径兜底 → querySelector 直查",
    },
    notes: [
      "快照有态：虚拟滚动列表只含当前渲染行；菜单/弹层开着才在 DOM。",
      "rect = 视口 CSS px（可直喂 cdp-click.mjs trusted 点击）；phys = 物理屏幕 px（PS 真实鼠标用）。",
      "物理原点优先级 --origin 真值 > CDP bounds 反推倍率定标 > screenX 估算（origin.unit 标明来源）。",
      "bounds 路径的 phys 以 webview client 为原点（与 PS GetWindowRect 窗口原点差 ≤~30px 不可见命中边，元素间相对位置精确）。",
    ],
    windows,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let report;
  try { report = await runUiMap(opts); }
  catch (e) { console.error(e.message); process.exit(1); }
  const json = JSON.stringify(report, null, 2);
  if (opts.outFile) { writeFileSync(opts.outFile, json, "utf8"); console.error("written: " + opts.outFile); }
  console.log(json);
}

// main 守卫：直接执行时跑 CLI；被 import（promo-scene.mjs 等）时不触发
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await main();
