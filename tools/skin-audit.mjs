// 皮肤对比度审计（2026-12-31 全皮肤审查落库；ui-standards §4.13「验收必测」里
// 「改任何皮肤 token 后跑程序化对比度扫描」的执行器——此前每次验收都靠会话内
// 现写脚本，清单有口径没有工具）。
//
// 两层审计：
//   · pairs —— token 级成对审计：各皮肤 × 浅深，muted / accent / danger / success /
//              warn 文字压 surface / surface-2，以及 *-fg 压对应实底的 WCAG 对比度
//              （文字 ≥ 4.0、muted ≥ 4.4、徽章勾线 ≥ 3.0）。专抓「深色块改了实底色
//              漏改字色」这类 token 层错误，不依赖页面上恰好出现该组件。只取真实
//              会共处的面（文字不直接压画布 bg；选中 / 悬停行的字色由元素级扫描
//              按实际落点判）。
//   · 元素级扫描（main / settings / ctx / about）—— 逐可见元素取计算色 × 有效
//              透明度、沿祖先合成底色算对比度（文字 < 4.0 / 图标 < 3.0 出清单）。
//
// 已知误报（输出标 [fp]，不计入失败）：
//   · bg=#808080 —— 祖先拿渐变 / 图片做底（蓝图红铅笔斜线、草莓贴纸虚线条），
//     扫描器看不到像素，给中性灰占位，数值不可判；
//   · 分段控件选中钮（选择器含 bp6-active）—— 胶囊滑块层是兄弟定位节点，扫描器看不到。
// 门禁口径 = 「皮肤相对出厂的回归」：出厂（default）同明暗态下同样偏低的项标 [base]
//   不计（出厂既有基线，另行治理）；出厂达标、皮肤拉低的才计入失败。
//
// 前置：带 CDP 端口的 dev 实例（WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=
//   --remote-debugging-port=9333），建议隔离配置根（--config <临时目录>）——本工具会
//   切换皮肤 / 明暗 / 关磨砂并写盘（结束时恢复原设置）。审计前先把窗格导航到有代表性
//   的目录（含 OneDrive 同步根目录才会出现同步状态列与「启动 OneDrive」芯片）。
//   依赖 vite devUrl 模块（settings / ui store 经 performance 条目取真实 URL）。
//
// 用法：node tools/skin-audit.mjs [--port 9333] [--skins default,blueprint,…]
//         [--themes light,dark] [--all]
//   默认 = pairs + main；--all 追加 settings（全部分类页逐屏滚动）/ ctx / about。
//   退出码：存在非误报、非出厂基线的低对比项 → 1。
import { readFileSync } from "node:fs";

// ── CLI ────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
let port = "9333", skins = null, themes = null, all = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--port") port = argv[++i];
  else if (a === "--skins") skins = argv[++i].split(",");
  else if (a === "--themes") themes = argv[++i].split(",");
  else if (a === "--all") all = true;
}
// 皮肤名单单源 lib/skin.ts（不手抄：加皮肤自动入审计）
const skinSrc = readFileSync(new URL("../src/lib/skin.ts", import.meta.url), "utf8");
const SKINS = skins ?? Array.from(skinSrc.matchAll(/\{ key: "([a-z]+)", label:/g)).map((m) => m[1]);
const THEMES = themes ?? ["light", "dark"];

// ── CDP ────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page = null;
for (let i = 0; i < 40 && !page; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    page = list.find((t) => t.type === "page" && t.title === "X-Dir");
  } catch {}
  if (!page) await sleep(300);
}
if (!page?.webSocketDebuggerUrl) {
  console.error(`no main page target on port ${port}（实例需带 --remote-debugging-port）`);
  process.exit(2);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
let seq = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
};
const call = (method, params = {}) =>
  new Promise((r) => {
    const id = ++seq;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const ev = async (expr) => {
  const r = await call("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails)
    throw new Error("page eval failed: " + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text));
  return r.result?.result?.value;
};

await ev(`(async () => {
  const url = performance.getEntriesByType("resource").map(e => e.name).find(n => /\\/src\\/stores\\/settings\\.ts/.test(n));
  if (!url) throw new Error("未找到 settings store 模块（本工具依赖 vite devUrl 实例）");
  window.__audit = { S: (await import(url)).useSettings.getState() };
  return 1;
})()`);
const orig = await ev(`(() => { const s = window.__audit.S; return { skin: s.skin, theme: s.theme, windowGlass: s.windowGlass }; })()`);
const uiCall = (expr) =>
  ev(`(async () => { const url = performance.getEntriesByType("resource").map(e => e.name).find(n => /\\/src\\/stores\\/ui\\.ts/.test(n)); const u = (await import(url)).useUi.getState(); ${expr} return 1; })()`);

// ── 页面内公共：颜色 / 对比度 ─────────────────────────────────────────
await ev(`window.__audit.util = {
  parse: (s) => { const m = /rgba?\\(([^)]+)\\)/.exec(s || ""); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; },
  over: (t, b) => [0, 1, 2].map((i) => t[i] * t[3] + b[i] * (1 - t[3])).concat(1),
  lum: (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); },
  ratio: (a, b) => { const l1 = window.__audit.util.lum(a), l2 = window.__audit.util.lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); },
  hex: (c) => "#" + [0, 1, 2].map((i) => Math.round(c[i]).toString(16).padStart(2, "0")).join(""),
}; 1`);

// ── ① token 级成对审计 ────────────────────────────────────────────────
const ON = ["surface", "surface-2"];
const PAIRS = [
  ...ON.map((b) => ["muted", b, 4.4]),
  ...ON.flatMap((b) => [["accent", b, 4.0], ["danger", b, 4.0], ["success", b, 4.0], ["warn", b, 4.0]]),
  ["accent-fg", "accent", 4.0],
  ["danger-fg", "danger", 4.0],
  ["success-fg", "success", 3.0], // 「始终保留」徽章勾线属图形（≥ 3）
];
const pairRows = await ev(`(async () => {
  const PAIRS = ${JSON.stringify(PAIRS)}, skins = ${JSON.stringify(SKINS)}, themes = ${JSON.stringify(THEMES)};
  const S = window.__audit.S, U = window.__audit.util;
  const probe = document.createElement("span");
  probe.style.cssText = "position:fixed;left:-999px;top:0;width:1px;height:1px";
  document.body.appendChild(probe);
  const rows = [];
  for (const skin of skins) for (const theme of themes) {
    S.update({ skin, theme, windowGlass: "off" });
    await new Promise((r) => setTimeout(r, 450));
    const cs = getComputedStyle(probe), cache = {};
    const col = (tok) => { if (!cache[tok]) { probe.style.color = "var(--np-" + tok + ")"; cache[tok] = U.parse(cs.color); } return cache[tok]; };
    for (const [f, b, min] of PAIRS) {
      const fg = col(f); let bg = col(b);
      if (!fg || !bg) continue;
      let bgc = bg;
      if (bg[3] < 1) { const base = col("bg"); bgc = U.over(bg, base && base[3] < 1 ? [255, 255, 255, 1] : base); }
      const eff = fg[3] < 1 ? U.over(fg, bgc) : fg;
      const r = U.ratio(eff, bgc);
      if (r < min) rows.push({ name: skin + "-" + theme, r: Math.round(r * 100) / 100, min, text: f + " on " + b, fg: U.hex(eff), bg: U.hex(bgc) });
    }
  }
  probe.remove();
  return rows;
})()`);

// ── ② 元素级扫描器（页面内函数） ─────────────────────────────────────
await ev(`window.__audit.scan = (rootSel) => {
  const U = window.__audit.util;
  const root = document.querySelector(rootSel) || document.body;
  const bgOf = (el) => {
    const stack = [];
    for (let e = el; e && e !== document.documentElement.parentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const c = U.parse(cs.backgroundColor);
      if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; }
      if (cs.backgroundImage && cs.backgroundImage !== "none" && (!c || c[3] === 0)) { stack.push([128, 128, 128, 1]); break; }
      if (e === document.documentElement) break;
    }
    let col = [255, 255, 255, 1];
    for (const c of stack.reverse()) col = U.over(c, col);
    return col;
  };
  const opOf = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
  const skip = (el) => el.closest('[aria-hidden="true"], script, style, .np-tip, .np-rfloat, option') || el.closest('[disabled], .bp6-disabled, [aria-disabled="true"], .is-off');
  const path = (el) => { const parts = []; for (let e = el, i = 0; e && i < 4 && e !== root; e = e.parentElement, i++) parts.unshift(e.tagName.toLowerCase() + (e.classList.length ? "." + Array.from(e.classList).slice(0, 3).join(".") : "")); return parts.join(" > "); };
  const out = []; const seen = new Set();
  for (const el of root.querySelectorAll("*")) {
    if (skip(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    const op = opOf(el); if (op < 0.15) continue;
    const bg = bgOf(el);
    let fg, kind, txt;
    if (el.namespaceURI === "http://www.w3.org/2000/svg") {
      if (!el.classList.contains("lucide")) continue;
      fg = U.parse(getComputedStyle(el).stroke) || U.parse(cs.color); if (!fg) continue;
      kind = "icon"; txt = (el.getAttribute("class") || "svg").replace("lucide ", "").slice(0, 24);
    } else {
      if (!Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      if (el.tagName === "INPUT") continue;
      txt = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 28); if (!txt) continue;
      fg = U.parse(cs.color); if (!fg) continue;
      kind = "text";
    }
    const f = fg.slice(); f[3] *= op;
    const eff = U.over(f, bg);
    const cr = U.ratio(eff, bg);
    const thr = kind === "text" ? 4.0 : 3.0;
    if (cr < thr) {
      const key = path(el) + "|" + txt + "|" + U.hex(eff) + "|" + U.hex(bg);
      if (seen.has(key)) continue; seen.add(key);
      out.push({ kind, sel: path(el), txt, fg: U.hex(eff), bg: U.hex(bg), r: Math.round(cr * 100) / 100, op: Math.round(op * 100) / 100 });
    }
  }
  return out.sort((a, b) => a.r - b.r);
}; 1`);

// ── ③ 逐皮肤执行 ─────────────────────────────────────────────────────
const key = async (k) => {
  const wvk = { Escape: 27 }[k] ?? 0;
  await call("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code: k, windowsVirtualKeyCode: wvk });
  await call("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: wvk });
};
const click = async (x, y, button = "left") => {
  await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(50);
  await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: 1 });
  await call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: 1 });
};
const closeAll = async () => {
  for (let i = 0; i < 3; i++) {
    await key("Escape");
    await sleep(100);
  }
  await uiCall("u.closeSettings?.(); u.closeAbout?.();");
  await sleep(150);
};
const sections = [];
for (const skin of SKINS) {
  for (const theme of THEMES) {
    const name = `${skin}-${theme}`;
    const sec = { name, pairs: pairRows.filter((r) => r.name === name), elems: [] };
    await ev(`window.__audit.S.update(${JSON.stringify({ skin, theme, windowGlass: "off" })})`);
    await sleep(600);
    sec.elems.push(["main", await ev(`window.__audit.scan("body")`)]);
    if (all) {
      await uiCall(`u.openSettings("appearance");`);
      await sleep(700);
      const n = await ev(`document.querySelectorAll('.np-settings-nav-item').length`);
      for (let t = 0; t < n; t++) {
        const tab = await ev(`(document.querySelectorAll('.np-settings-nav-item')[${t}].click(), document.querySelectorAll('.np-settings-nav-item')[${t}].textContent.trim())`);
        await sleep(350);
        for (let s = 0; s < 3; s++) {
          sec.elems.push([`settings:${tab}#${s}`, await ev(`window.__audit.scan(".np-settings")`)]);
          const more = await ev(`(() => { const sc = document.querySelector('.bp6-dialog-body-scroll-container'); if (!sc) return false; const b = sc.scrollTop; sc.scrollTop = b + sc.clientHeight * 0.9; return sc.scrollTop !== b; })()`);
          if (!more) break;
          await sleep(200);
        }
      }
      await closeAll();
      const rc = await ev(`(() => { const el = document.querySelector('.np-pane [data-path]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + 120), y: Math.round(r.top + r.height / 2) }; })()`);
      if (rc) {
        await click(rc.x, rc.y, "right");
        await sleep(600);
        sec.elems.push(["ctx", await ev(`window.__audit.scan(".np-ctx")`)]);
        await closeAll();
      }
      await uiCall("u.openAbout();");
      await sleep(700);
      sec.elems.push(["about", await ev(`window.__audit.scan(".np-dialog")`)]);
      await closeAll();
    }
    sections.push(sec);
  }
}
await ev(`window.__audit.S.update(${JSON.stringify(orig)})`);
ws.close();

// ── ④ 报告 ────────────────────────────────────────────────────────────
// 门禁口径 = 「皮肤相对出厂的回归」：同一明暗态下出厂（default）同样偏低的项标
// [base] 不计（出厂既有基线，另行治理）；出厂达标、皮肤拉低的才计入失败。
const isFp = (it) => it.bg === "#808080" || /bp6-active/.test(it.sel ?? "");
const pairKey = (p) => p.text;
const elemKey = (it) => it.sel + "|" + it.txt;
const base = {};
for (const sec of sections) {
  const theme = sec.name.slice(sec.name.lastIndexOf("-") + 1);
  if (!sec.name.startsWith("default-")) continue;
  base[theme] = {
    pairs: new Set(sec.pairs.map(pairKey)),
    elems: new Set(sec.elems.flatMap(([, items]) => items.filter((it) => !isFp(it)).map(elemKey))),
  };
}
const hasBase = (theme) => Object.keys(base).includes(theme);
let bad = 0;
for (const sec of sections) {
  const theme = sec.name.slice(sec.name.lastIndexOf("-") + 1);
  const isDefault = sec.name.startsWith("default-");
  const lines = [];
  let n = 0;
  for (const p of sec.pairs) {
    const tag = !isDefault && hasBase(theme) && base[theme].pairs.has(pairKey(p)) ? " [base]" : "";
    if (!tag) n++;
    lines.push(`  ${p.r.toFixed(2)} pair  ${tag} ${p.text} (min ${p.min})  ${p.fg} / ${p.bg}`);
  }
  for (const [where, items] of sec.elems) {
    const real = items.filter((it) => !isFp(it));
    if (!real.length) continue;
    lines.push(`  --- ${where}`);
    for (const it of items) {
      const b = !isDefault && hasBase(theme) && base[theme].elems.has(elemKey(it)) ? " [base]" : "";
      if (!isFp(it) && !b) n++;
      lines.push(`  ${it.r.toFixed(2)} ${it.kind}${isFp(it) ? " [fp]" : ""}${b} [${it.sel}] "${it.txt}" fg=${it.fg} bg=${it.bg}${it.op < 1 ? " op=" + it.op : ""}`);
    }
  }
  bad += n;
  // 出厂自身 = 基线，只报不计（门禁只看皮肤相对出厂的回归）
  const title = isDefault ? "出厂基线（不计入门禁）" : hasBase(theme) ? "相对出厂回归" : "低对比（无出厂基线，全部计入）";
  if (isDefault) bad -= n;
  console.log(`=== ${sec.name}  ${title} ${n}`);
  for (const l of lines) console.log(l);
}
console.log(`\n皮肤审计：${SKINS.length} 皮肤 × ${THEMES.length} 态，皮肤相对出厂回归 ${bad}（pair = token 成对；[fp] 已知误报、[base] 出厂同样偏低、出厂自身基线，均不计）`);
process.exit(bad > 0 ? 1 : 0);
