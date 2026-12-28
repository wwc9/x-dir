// design/_kawaii-skin-src/build.mjs — 组装「可爱主题（女生向）」主题方案预览页
// 用法（工作区根起）：node design/_kawaii-skin-src/build.mjs [v1|v2]（缺省 v2）
//   v1 = 第一批「4 套可爱主题」（草莓牛奶 / 薰衣草 / 蜜桃格纹 / 薄荷苏打）→ kawaii-skin-proposals.html
//   v2 = 第二批「草莓色系 × 四种画法」（贴纸 / 甜点 / 蕾丝 / POP）      → kawaii-skin-proposals-v2.html
// 产物自包含（无外部依赖，file:// 双击即开，不参与构建）。
// 共享：base.css（mock 几何 + 出厂默认脸）+ mock.js（整窗 mock 渲染 / 缩放 / 1:1）
//       + gallery.css（画廊页铬）；各批独有：meta-<ver>.mjs（页头 + 各案说明）+ <ver>/theme-?.css
//      （token 覆写 + 画法词典签名规则）。
// 每案 = 浅 / 深两份整窗 mock 左右并列 + 两份控件条，用于「大概的预览」阶段比选。
// 本系列硬约束（2026-12-28 两轮用户需求）：品牌标恒为真实 BrandLogo（主题不得触碰）；
// 布局 / 密度 / 字号 / 图标 / 交互照旧——check.mjs 双向审计；差异化幅度：v1 适度，v2 放开到整套画法词典。
// 脚手架沿用 design/_agent-skin-src / _cute-skin-src（整窗 mock 管线）。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..');
const root = join(outDir, '..');
const LUCIDE = join(root, 'node_modules', 'lucide-react', 'dist', 'esm', 'icons');
const VER = process.argv[2] === 'v1' ? 'v1' : 'v2';
const read = (f) => readFileSync(join(here, f), 'utf8');
const { META, TITLE, INTRO } = await import(`./meta-${VER}.mjs`);

const ICONS = `folder file-code braces file-text image archive package table-2 file-cog lock file
chevron-left chevron-right chevron-up chevron-down rotate-cw list-filter panel-right search plus x minus square
history layout-panel-left panel-left camera clipboard-list calendar-days pin share settings info send
arrow-up-down inbox monitor layers trash-2 copy refresh-cw check`;

// 读取 lucide 图标节点：主文件取 node 字面量求值，别名文件顺转发取源图标；
// 括号配平截取字面量
function sliceLiteral(src, start) {
  let depth = 0, q = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('lucide node 数组未闭合');
}
const nodeCache = new Map();
function lucideNodes(n, depth = 0) {
  if (nodeCache.has(n)) return nodeCache.get(n);
  const f = join(LUCIDE, n + '.mjs');
  if (!existsSync(f)) throw new Error('lucide 缺图标：' + n);
  const src = readFileSync(f, 'utf8');
  const a = src.indexOf('node: [');
  let nodes;
  if (a >= 0) nodes = new Function('return ' + sliceLiteral(src, a + 6))();
  else {
    const m = src.match(/from\s+'\.\/([\w-]+)\.mjs'/);
    if (!m || depth > 3) throw new Error('lucide 图标无节点：' + n);
    nodes = lucideNodes(m[1], depth + 1);
  }
  nodeCache.set(n, nodes);
  return nodes;
}
function lucide(n) {
  const nodes = lucideNodes(n)
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
    .join('');
  if (!nodes) throw new Error('lucide 图标节点为空：' + n);
  return `<symbol id="i-${n}" viewBox="0 0 24 24">${nodes}</symbol>`;
}
// 自绘硬盘图标：lucide hard-drive 在 12–14px 下糊成一道横线
const DRV_ICON = '<symbol id="i-drv" viewBox="0 0 24 24"><rect x="2" y="6.5" width="20" height="11" rx="2.5" fill="currentColor" stroke="none"/><path d="M6 12h4.5" stroke="var(--bg)" stroke-width="2" stroke-linecap="round" fill="none"/><circle cx="18" cy="12" r="1.2" fill="var(--bg)" stroke="none"/></symbol>';
const sprite = ICONS.split(/\s+/).filter(Boolean).map(lucide).join('') + DRV_ICON;

const base = read('base.css');
const themes = META.map((m) => `/* ══════════ ${m.css} · ${m.no} ${m.name} ${m.en} ══════════ */\n${read(`${VER}/${m.css}`)}`).join('\n');
const gallery = read('gallery.css');
const mock = read('mock.js');

const col = (m, mode, label) => `
    <div class="g-col" data-mode="${mode}">
      <div class="g-cap"><b>${label}</b><button class="g-zoom-btn" data-zoom="${m.key}" data-mode="${mode}" type="button">1:1 查看</button></div>
      <div class="g-stage" data-mode="${mode}"></div>
      <div class="g-strip" data-mode="${mode}"><span class="g-mini">控件条 · 点击 1:1</span></div>
    </div>`;

const card = (m) => `
  <section class="g-card" id="t-${m.key}" data-theme="${m.key}">
    <header class="g-card-h">
      <span class="g-no">${m.no}</span><h2>${m.name}</h2><span class="g-en">${m.en}</span>
      <span class="g-tag">${m.tag}</span>
    </header>
    <p class="g-aud"><b>适合</b>${m.aud}</p>
    <div class="g-duo">${col(m, 'light', '浅色')}${col(m, 'dark', '深色')}</div>
    <div class="g-meta">
      <p class="g-pitch">${m.pitch}</p>
      <ul class="g-signs">${m.signs.map(([k, v]) => `<li><b>${k}</b>${v}</li>`).join('')}</ul>
      <div class="g-pal">${m.palette.map(([k, v]) => `<span class="g-sw"><i style="background:${v}"></i>${k}<code>${v}</code></span>`).join('')}</div>
    </div>
  </section>`;

const out = join(outDir, VER === 'v1' ? 'kawaii-skin-proposals.html' : `kawaii-skin-proposals-${VER}.html`);

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>X-Dir · ${TITLE}</title>
<!-- 独立静态设计预览，不参与构建（同 design/preview.html 约定）。
     批次 ${VER}。硬约束：品牌标恒为真实 BrandLogo（九宫格三段渐变），主题规则不得触碰；
     布局 / 密度 / 字号 / 图标 / 交互照旧（check.mjs 审计）。
     每案 = 整窗 mock（1280×760 等比缩略）+ 控件条 + 签名元素 + 色板；浅 / 深左右并列；「1:1 查看」按真实尺寸看。
     URL 参数：#card=<key>（只看一案） #only=light|dark（只看一种明暗，单列放大）
     #zoom=<key>&mode=dark[&strip=1]（直达某案 1:1：整窗 / 控件条）。
     本文件由 design/_kawaii-skin-src/build.mjs ${VER} 生成；改样式请改源文件后重新生成。 -->
<style>
${base}

${themes}

${gallery}
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${sprite}</defs></svg>
<div class="g-wrap">
  <header class="g-head">
    <div>
      <h1>${TITLE}</h1>
      <p>${INTRO}</p>
    </div>
    <nav class="g-legend">${META.map((m) => `<a href="#t-${m.key}"><b>${m.no}</b>${m.name} · ${m.short}</a>`).join('')}</nav>
  </header>
  <main class="g-grid">${META.map(card).join('')}
  </main>
</div>
<div class="g-zoom" id="g-zoom" aria-hidden="true">
  <div class="g-zoom-bar">
    <b id="g-zoom-name"></b>
    <div class="g-seg" role="group" aria-label="明暗">
      <button type="button" data-mode="light">浅色</button>
      <button type="button" data-mode="dark">深色</button>
    </div>
    <span class="g-zoom-hint">真实尺寸 · 点击空白或按 Esc 关闭</span>
    <button type="button" class="g-zoom-x" id="g-zoom-close">关闭 ✕</button>
  </div>
  <div class="g-zoom-body"><div class="g-zoom-slot" id="g-zoom-slot"></div></div>
</div>
<script>
${mock}
</script>
</body>
</html>
`;

writeFileSync(out, html, 'utf8');
console.log(`✓ ${VER} → ${out}`);
