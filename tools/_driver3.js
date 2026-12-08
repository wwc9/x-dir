const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const fire = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, {
  bubbles: true, cancelable: true, composed: true, pointerId: 7,
  button: type === "pointermove" ? -1 : 0, clientX: x, clientY: y,
}));
const lines = [];
const M = (v) => Math.round(v);

function visibleGap(listEl, rowSel, srcEl, axis) {
  const m = axis === "x" ? "left" : "top";
  const e = axis === "x" ? "right" : "bottom";
  const others = $$(rowSel, listEl).filter((x) => x !== srcEl).map((x) => x.getBoundingClientRect());
  let gap = null;
  for (let i = 0; i < others.length - 1; i++) {
    const sp = others[i + 1][m] - others[i][e];
    if (!gap || sp > gap.sp) gap = { sp, c: (others[i][e] + others[i + 1][m]) / 2 };
  }
  return gap;
}

async function scenario(label, fn) {
  try { await fn(); } catch (e) { lines.push("== " + label + " ERROR ==\n" + ((e && e.stack) || e)); }
  await sleep(320);
}

// ① 标签（横轴）：胶囊出生位 + 稳态插槽跟手
await scenario("tabs-fixed", async () => {
  const bar = document.getElementById("tabbar");
  const src = $$("[data-tab-pane]", bar)[2];
  const r = src.getBoundingClientRect();
  const gx = r.left + 50, gy = r.top + 14;
  fire(src, "pointerdown", gx, gy);
  await sleep(30);
  fire(src, "pointermove", gx + 4, gy);
  const session = startReorder({
    srcEl: src, containers: [{ el: bar, rows: () => $$("[data-tab-pane]", bar) }],
    axis: "x", pointer: { clientX: gx + 4, clientY: gy },
  });
  await sleep(200);
  const f = document.querySelector(".np-rfloat").getBoundingClientRect();
  lines.push("== tabs-fixed ==");
  lines.push("胶囊出生位: src=[" + M(r.left) + "," + M(r.top) + "] float=[" + M(f.left) + "," + M(f.top) + "] " +
    (Math.abs(f.left - r.left) < 3 && Math.abs(f.top - r.top) < 3 ? "OK" : "错位!"));
  const rec = [];
  for (let i = 1; i <= 5; i++) {
    const px = r.left + 30 + i * 60, py = gy;
    fire(src, "pointermove", px, py);
    const hit = session.move({ clientX: px, clientY: py });
    await sleep(220);
    const fc = document.querySelector(".np-rfloat").getBoundingClientRect();
    const gap = visibleGap(bar, "[data-tab-pane]", src, "x");
    rec.push("pX=" + M(px) + " hit=" + (hit ? hit.index : "null") +
      (gap ? " slotC=" + M(gap.c) + " slotOff=" + M(gap.c - px) + " slotW=" + M(gap.sp) : " noGap") +
      " capDx=" + M(fc.left + fc.width / 2 - px) + " capDy=" + M(fc.top + fc.height / 2 - py));
  }
  lines.push(rec.join("\n"));
  session.restore();
  await sleep(320);
});

// ② 自滚动清单（FileQueue 口径）：拖拽中滚动，指针不动命中不得漂移
await scenario("selfscroll-fixed", async () => {
  const panel = document.createElement("div");
  panel.className = "panel";
  panel.innerHTML = '<h3>ss</h3><div class="np-pdfmlist" id="sslist4"></div>';
  document.body.appendChild(panel);
  const list = document.getElementById("sslist4");
  list.innerHTML = Array.from({ length: 12 }, (_, i) =>
    '<div data-row="' + i + '" class="np-pdfmlist-item"><span class="np-pdfmlist-grip">⋮</span><span>文件' + i + '.pdf</span><span class="np-pdfmlist-pos">' + (i + 1) + '</span></div>').join("");
  const rows = () => $$("[data-row]", list);
  const src = rows()[1];
  const r = src.getBoundingClientRect();
  const gx = r.left + 50, gy = r.top + 14;
  fire(src, "pointerdown", gx, gy);
  await sleep(30);
  fire(src, "pointermove", gx, gy + 4);
  const session = startReorder({ srcEl: src, containers: [{ el: list, rows }], pointer: { clientX: gx, clientY: gy + 4 } });
  const pMid = { clientX: gx, clientY: list.getBoundingClientRect().top + 90 };
  fire(src, "pointermove", pMid.clientX, pMid.clientY);
  const hit1 = session.move(pMid);
  await sleep(220);
  const g1 = visibleGap(list, "[data-row]", src, "y");
  lines.push("== selfscroll-fixed ==");
  lines.push("scroll0: hit=" + (hit1 ? hit1.index : "null") + " slotOff=" + (g1 ? M(g1.c - pMid.clientY) : "?") + " slotW=" + (g1 ? M(g1.sp) : "?"));
  list.scrollTop += 60;
  await sleep(50);
  const hit2 = session.move(pMid);
  await sleep(220);
  const g2 = visibleGap(list, "[data-row]", src, "y");
  lines.push("scrollTop+60（指针未动）: hit=" + (hit2 ? hit2.index : "null") + " slotOff=" + (g2 ? M(g2.c - pMid.clientY) : "?") + " " +
    (hit1 === hit2 && g1 && g2 && Math.abs((g1.c - pMid.clientY) - (g2.c - pMid.clientY)) < 3 ? "OK 不漂移" : "漂移!"));
  session.restore();
  await sleep(320);
  panel.remove();
});

// ③ 定制页工具栏（混轴修复后）：命中随指针 X 变化、插槽横向开启
await scenario("tbar-fixed", async () => {
  const panel = document.createElement("div");
  panel.className = "panel";
  panel.innerHTML = '<h3>tbar</h3><div class="np-menued-tbar" id="tb4"><div class="np-menued-tbtn" data-toolbar-row="a">后退</div><div class="np-menued-tbtn" data-toolbar-row="b">前进</div><div class="np-menued-taddr" data-toolbar-row="c">地址框</div><div class="np-menued-tbtn" data-toolbar-row="d">上级</div></div>';
  document.body.appendChild(panel);
  const tb = document.getElementById("tb4");
  const rows = () => $$("[data-toolbar-row]", tb);
  const src = rows()[0];
  const r = src.getBoundingClientRect();
  const gx = r.left + r.width / 2, gy = r.top + r.height / 2;
  fire(src, "pointerdown", gx, gy);
  await sleep(30);
  fire(src, "pointermove", gx + 4, gy);
  const session = startReorder({
    srcEl: src, containers: [{ el: tb, rows, axis: "x" }],
    pointer: { clientX: gx + 4, clientY: gy },
  });
  const rec = [];
  for (const tx of [r.right + 30, r.right + 100, r.right + 170, r.right + 240]) {
    fire(src, "pointermove", tx, gy);
    const hit = session.move({ clientX: tx, clientY: gy });
    await sleep(220);
    const tfs = rows().filter((x) => x !== src).map((x) => x.style.transform || "-");
    const gap = visibleGap(tb, "[data-toolbar-row]", src, "x");
    rec.push("pX=" + M(tx) + " hit=" + (hit ? hit.index : "null") + " tf=[" + tfs.join(",") + "]" +
      (gap ? " slotC=" + M(gap.c) + " slotOff=" + M(gap.c - tx) + " slotW=" + M(gap.sp) : " noGap"));
  }
  lines.push("== tbar-fixed ==\n" + rec.join("\n"));
  session.restore();
  await sleep(320);
  panel.remove();
});

// ④ 收藏夹回归（纵轴稳态应保持正确）
await scenario("fav-regress", async () => {
  const secs = $$("[data-fav-sec]");
  const src = $$('[data-fav-path="C:/a/内控评价报告.pdf"]')[0];
  const r = src.getBoundingClientRect();
  const gx = r.left + r.width / 2;
  fire(src, "pointerdown", gx, r.top + 14);
  await sleep(30);
  fire(src, "pointermove", gx + 4, r.top + 14);
  const session = startReorder({
    srcEl: src,
    containers: secs.map((sec) => ({ el: sec, rows: () => $$(".np-fav-item", sec) })),
    pointer: { clientX: gx + 4, clientY: r.top + 14 },
  });
  await sleep(200);
  const f = document.querySelector(".np-rfloat");
  const fr = f.getBoundingClientRect();
  lines.push("== fav-regress ==");
  lines.push("胶囊: pos=" + getComputedStyle(f).position + " 出生 src=[" + M(r.left) + "," + M(r.top) + "] float=[" + M(fr.left) + "," + M(fr.top) + "] " +
    (getComputedStyle(f).position === "fixed" && Math.abs(fr.left - r.left) < 3 && Math.abs(fr.top - r.top) < 3 ? "OK" : "错位!"));
  const rec = [];
  for (let i = 1; i <= 4; i++) {
    const py = r.top + 10 + i * 28;
    fire(src, "pointermove", gx, py);
    const hit = session.move({ clientX: gx, clientY: py });
    await sleep(220);
    const gap = visibleGap(secs[1], ".np-fav-item", src, "y");
    rec.push("pY=" + M(py) + " hit=" + (hit ? hit.index : "null") +
      (gap ? " slotOff=" + M(gap.c - py) + " slotW=" + M(gap.sp) : " noGap"));
  }
  lines.push(rec.join("\n"));
  session.restore();
  await sleep(320);
});

document.getElementById("out").textContent = lines.join("\n\n");
window.__MEASURE_DONE = true;
