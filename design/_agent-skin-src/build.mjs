// design/_agent-skin-src/build.mjs — 组装「5 套 Agent 社区参考皮肤」主题方案预览
// 用法（工作区根起）：node design/_agent-skin-src/build.mjs
// 产物自包含（无外部依赖，file:// 双击即开，不参与构建）。
// 共享：base.css（mock 几何 + 出厂默认脸）+ mock.js（整窗 mock 渲染 / 缩放 / 1:1）
//       + gallery.css（画廊页铬）；各案独有：theme-?.css（token 覆写 + 画法词典签名规则）+ META。
// 每案 = 浅 / 深两份整窗 mock 左右并列 + 两份控件条，用于「大概的预览」阶段比选。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..');
const root = join(outDir, '..');
const LUCIDE = join(root, 'node_modules', 'lucide-react', 'dist', 'esm', 'icons');
const read = (f) => readFileSync(join(here, f), 'utf8');

const ICONS = `folder file-code braces file-text image archive package table-2 file-cog lock file
chevron-left chevron-right chevron-up rotate-cw list-filter panel-right search plus x minus square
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

const META = [
  {
    key: 'tui', no: 'A', name: '终端', en: 'Terminal TUI', short: 'Agent CLI', css: 'theme-tui.css',
    tag: '配色 = Tokyo Night',
    aud: '开发者、Agent 重度使用者、习惯命令行的人',
    pitch: 'Agent CLI（Claude Code / OpenCode / Codex CLI）的界面本身就是终端。这套把窗口做成一块<b>终端屏幕</b>：全等宽字体，面板用制表符画框、标题嵌在上框线里，窗格导航行和状态行<b>反色</b>，标签是 <b>[0:components] [1:x-dir*]</b> 编号式，选中行反显并带一个 <b>▌块光标</b>；快捷键写成 ctrl+c 纯文字，开关是 [on]、复选是 [x]、滑杆是 [███░░░░░░░]。配色直接取 <b>Tokyo Night</b> 官方色值（浅色 = Tokyo Night Day）。',
    signs: [
      ['配色', 'Tokyo Night / Tokyo Night Day（官方色值）'],
      ['字体', '全等宽（Cascadia Mono），数字对齐'],
      ['面板', '制表符框线，标题嵌在上框线'],
      ['状态', '窗格导航行 / 状态行反色，底条带任务进度'],
      ['选中', '反显 + 块光标 ▌'],
      ['控件', '< 按钮 >、[on]、[x]、(●)、[███░░]'],
    ],
    palette: [['夜', '#1a1b26'], ['浮窗', '#1f2335'], ['文字', '#c0caf5'], ['蓝', '#7aa2f7'], ['青', '#7dcfff'], ['绿', '#9ece6a']],
  },
  {
    key: 'github', no: 'B', name: '仓库', en: 'GitHub Primer', short: '开发者', css: 'theme-github.css',
    tag: '配色 = GitHub Primer',
    aud: '开发者、天天开 GitHub 的人、需要和 Agent 协作提 PR 的人',
    pitch: 'GitHub Theme 是 VS Code 安装量第一的主题，GitHub 仓库首页那张文件表也是最有辨识度的文件列表。这套把「卡片 + 沟槽」整段取消——<b>整页是一张平铺的表</b>，面板之间只剩 1px 细线；文件行通栏、行间细线，窗格头是浅灰条加面包屑链接和带框地址框，方案条带是仓库 Tab（选中项<b>橙色下划线</b>），选中行淡蓝底 + 左侧蓝竖条，右键菜单是 GitHub 下拉菜单，主按钮是那颗绿色 <b>Code ▾</b>。',
    signs: [
      ['配色', 'GitHub Primer Light / Dark 官方 token'],
      ['结构', '平铺表，取消卡片与沟槽'],
      ['行', '通栏 + 行间 1px 细线，时间 / 大小灰字'],
      ['Tab', '选中项橙色下划线（#fd8c73）'],
      ['选中', '淡蓝底 + 左侧蓝竖条'],
      ['主操作', '绿色 Code ▾ 按钮'],
    ],
    palette: [['浅', '#ffffff'], ['浅灰', '#f6f8fa'], ['线', '#d0d7de'], ['深', '#0d1117'], ['蓝', '#58a6ff'], ['绿', '#238636'], ['橙', '#fd8c73']],
  },
  {
    key: 'linear', no: 'C', name: '工单', en: 'Linear', short: '项目团队', css: 'theme-linear.css',
    tag: '配色 = Linear',
    aud: '产品 / 项目 / 团队负责人，喜欢「认真工具」气质的人',
    pitch: '「Linear style design」已经被当成一个设计流派——近黑分层、1px 半透明细线、靛蓝强调，等于「认真做的工程工具」。这套把界面里的大字标题全换成<b>小号大写 + 拉开字距的微标签</b>（PROJECTS / 18 ITEMS），列表行用细线分隔；状态是<b>小圆环</b>（进行中 = 黄橙 3/4 环、待办 = 空心圈、完成 = 实心带勾），另加一组<b>优先级信号条 ▮▮▮▮</b>；按钮全是胶囊，主操作带内高光；侧栏上方压一层靛蓝光晕。',
    signs: [
      ['配色', 'Linear（靛蓝 #5e6ad2 / 近黑分层）'],
      ['标签', '小号大写 + 字距的微标签'],
      ['状态', '小圆环：进行中 / 待办 / 完成'],
      ['优先级', '信号条 ▮▮▮▮'],
      ['按钮', '全圆角胶囊 + 内高光'],
      ['画布', '侧栏上方一层靛蓝光晕'],
    ],
    palette: [['画布', '#08090a'], ['面板', '#141516'], ['抬升', '#1c1c1f'], ['靛蓝', '#5e6ad2'], ['灰字', '#8a8f98'], ['黄', '#f2c94c']],
  },
  {
    key: 'claude', no: 'D', name: '暖纸', en: 'Claude', short: '写作者', css: 'theme-claude.css',
    tag: '配色 = Anthropic 品牌色',
    aud: '写作者、非技术用户、嫌蓝灰界面太冷的人',
    pitch: '最有辨识度的 AI 产品脸：米白纸底、暖白卡片、<b>陶土橙</b>，也是少见以浅色为主的 AI 产品。画布米白 <b>#f0eee6</b>，面板暖白 + 14px 大圆角 + 1px 暖灰细线，标题走衬线，品牌位是一枚陶土色星号 <b>✳</b>；主操作是暖黑（深色下暖白）实心胶囊，不用蓝；陶土橙只做点缀——活动窗格细描边、开关、进度；选中是比画布深一档的暖纸色，不染色；行距比出厂松。',
    signs: [
      ['配色', 'Anthropic 品牌色（米白 / 陶土橙 / 暖黑）'],
      ['形状', '14px 大圆角，无投影'],
      ['字体', '标题衬线（西文 Georgia）'],
      ['主操作', '暖黑 / 暖白实心胶囊，不用蓝'],
      ['强调', '陶土橙只做点缀'],
      ['选中', '深一档暖纸色'],
    ],
    palette: [['米白', '#f0eee6'], ['暖白', '#faf9f5'], ['暖黑', '#141413'], ['陶土', '#d97757'], ['夜', '#262624'], ['暖白字', '#f5f4ef']],
  },
  {
    key: 'topo', no: 'E', name: '地形图', en: 'Topo Map', short: '蓝图姊妹篇', css: 'theme-topo.css',
    tag: '配色 = Everforest',
    aud: '喜欢蓝图、想要同族但不同情绪的人；工程 / 地图爱好者',
    pitch: '和蓝图同属工程制图家族，但情绪不同：蓝图在制图室，地形图在野外。画布是地图纸色铺<b>淡等高线</b>，面板是<b>图幅</b>（细黑外框 + 内细线双图廓），卡片标题是<b>图名框</b>「图 01 · 收藏夹」，侧栏三卡各取一层<b>海拔色带</b>；分隔线是坐标网十字 <b>+</b>，选中是<b>琥珀马克笔</b>高亮带加 ▶ 路线标，活动窗格红色双框、角上一枚「你在这里」定位靶，底条有<b>比例尺和指北针</b>。配色取 <b>Everforest</b> 官方色值。',
    signs: [
      ['配色', 'Everforest Light / Dark（官方色值）'],
      ['画布', '地图纸 + 淡等高线'],
      ['面板', '图幅双图廓；侧栏三层海拔色带'],
      ['标题', '图名框「图 01 · 收藏夹」'],
      ['选中', '琥珀马克笔高亮带 + ▶'],
      ['活动', '红色双框 + 定位靶'],
    ],
    palette: [['纸', '#fdf6e3'], ['墨', '#5c6a72'], ['林地', '#f0f1d2'], ['琥珀', '#dfa000'], ['红', '#f85552'], ['海蓝', '#3a94c5'], ['夜', '#2d353b']],
  },
];

const base = read('base.css');
const themes = META.map((m) => `/* ══════════ ${m.css} · ${m.no} ${m.name} ${m.en} ══════════ */\n${read(m.css)}`).join('\n');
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

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>X-Dir · 主题方案候选 · 5 套社区参考皮肤</title>
<!-- 独立静态设计预览，不参与构建（同 design/preview.html 约定）。
     2026-12-27 用户需求「除了黑白，其他 5 个主题，先参考那些社区的主题方案，做一个简单的预览」：
     方向来自前一轮调研（终端 / 仓库 / 工单 / 暖纸 / 地形图），配色直接取各社区 / 官方主题的真实色值。
     每案 = 整窗 mock（1280×760 等比缩略）+ 控件条 + 签名元素 + 色板；浅 / 深左右并列；「1:1 查看」按真实尺寸（13px 正文 / 28px 行高）看。
     URL 参数：#card=<key>（只看一案） #only=light|dark（只看一种明暗，单列放大）
     #zoom=<key>&mode=dark[&strip=1]（直达某案 1:1：整窗 / 控件条）。
     本文件由 design/_agent-skin-src/build.mjs 生成；改样式请改源文件后重新生成。 -->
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
      <h1>主题方案候选 · 5 套社区参考皮肤</h1>
      <p>从 Agent / 开发工具的社区主题里选出的五个方向：<b>终端</b>（Tokyo Night）、<b>仓库</b>（GitHub Primer）、<b>工单</b>（Linear）、<b>暖纸</b>（Claude）、<b>地形图</b>（Everforest）。
      每套借一套完整的设计语言，配色直接取官方色值；只切 CSS、不挂磨砂；每套浅 / 深左右并列。点「1:1 查看」看真实尺寸。</p>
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

const out = join(outDir, 'agent-skin-proposals.html');
writeFileSync(out, html, 'utf8');
console.log('✓ agent-skin-proposals.html', (html.length / 1024).toFixed(0) + 'KB');
