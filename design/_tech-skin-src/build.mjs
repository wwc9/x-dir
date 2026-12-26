// design/_tech-skin-src/build.mjs — 组装三份独立科技主题预览 HTML
// 用法（工作区根起）：node design/_tech-skin-src/build.mjs
// 产物自包含（无外部依赖，file:// 双击即开，不参与构建）。
// 共享：base.css（版式几何）+ app.html（整窗结构）+ sheet.js（组件全览）+ engine.js（交互引擎）
// 各案独有：theme-?.css（组件皮肤）+ META（名称/定位/遥测标签/色板标签/结构差异开关）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..');
const root = join(outDir, '..');
const LUCIDE = join(root, 'node_modules', 'lucide-react', 'dist', 'esm', 'icons');
const read = (f) => readFileSync(join(here, f), 'utf8');

const ICONS = `folder-plus file-plus cloud-check cloud-off eye-off bell shield badge-check palette settings-2
chevron-left chevron-right chevron-up chevron-down arrow-up arrow-down arrow-up-down rotate-cw
history layout-panel-left panel-left panel-right columns-2 search camera clipboard-list calendar-days pin share
settings info message-circle minus square x plus folder folder-open file file-code file-json file-text image archive
package table-2 hard-drive check list-filter list copy scissors trash-2 eye star clock download terminal cpu pencil
lock external-link corner-down-left circle-alert circle-check triangle-alert circle-x inbox monitor database
braces film box layers grid-2x2 sliders-horizontal sparkles zap globe sun moon file-cog cloud refresh-cw activity
gauge rocket aperture command bookmark hash power upload link-2 square-pen house user tag chart-column`;

// 读取 lucide 图标节点：① 主文件取 `node: [...]` 字面量求值——节点可能多行书写，逐行正则只抓到首个 path；
// ② 别名文件（如 trash-2.mjs 仅 `export { default } from './trash.mjs'`）顺着转发取源图标
// 括号配平截取字面量（跳过字符串内的括号）：单行写法没有 "\n  ]" 结尾，不能靠行标记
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
  if (a >= 0) {
    nodes = new Function('return ' + sliceLiteral(src, a + 6))();
  } else {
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

const ZH = { items: '项目', sel: '已选', free: '可用', active: '活动窗格' };
const EN = { items: 'ITEMS', sel: 'SEL', free: 'FREE', active: 'ACTIVE' };

const META = {
  a: {
    file: 'tech-skin-proposal-a-nebula.html', css: 'theme-a.css', skin: 'nebula', no: 'A',
    name: '星云玻璃', en: 'Nebula Glass',
    pitch:
      '母题 = <b>光边胶囊</b>：一切面都是漂浮在星云画布上的圆角玻璃，边缘受光、状态即发光。顶栏工具组 / 布局方案 / 地址栏全部化为<b>悬浮玻璃胶囊</b>，窗格标签是<b>玻璃药丸</b>，选中行是<b>渐变发光条</b>，主按钮是<b>青→紫渐变光体</b>，弹窗是<b>带光环的大玻璃片</b>——圆润、通透、有呼吸感，三案里最柔和精致的一案。',
    traits: [
      ['形状 SHAPE', '全圆角：面板 16 / 控件胶囊 / 无一处直角'],
      ['状态 STATE', '发光 = 激活：青光晕描边，不发光即静止'],
      ['强调 ACCENT', '青 #3FE0FF 主 + 紫 #8B7CFF 渐变副，只用于激活与主操作'],
      ['数据 DATA', '日期 / 大小 / 计数走等宽数字，正文系统字体'],
      ['画布 CANVAS', '深空 navy + 青 / 紫 / 粉三团星云光 + 星点噪粒'],
    ],
    tokens: [
      ['画布', '--bg', '#070A14'], ['面板', '--surface', '玻璃 62%'], ['填充面', '--surface-2', '白 7%'],
      ['光边', '--line', '蓝白 16%'], ['正文', '--fg', '#EEF2FF'], ['辅助', '--muted', '#93A0C2'],
      ['强调青', '--acc', '#3FE0FF'], ['强调紫', '--acc-2', '#8B7CFF'], ['成功', '--ok', '#3EF2B4'], ['危险', '--dgr', '#FF5C7A'],
    ],
    labels: ZH, ix: false, led: false, marquee: false,
  },
  b: {
    file: 'tech-skin-proposal-b-orbital.html', css: 'theme-b.css', skin: 'orbital', no: 'B',
    name: '轨道控制台', en: 'Orbital Console',
    pitch:
      '母题 = <b>编号模块</b>：每块面板都是一块带铭牌的平板模块（01 / 02 / 03），数据一律<b>等宽遥测读数</b>。标签是带序号的<b>矩形舱位</b>，地址栏是终端提示符 <b>&gt;</b>，列表多一列<b>行号 NO.</b>，选中 = <b>信号橙左轨 + 角括号锁定</b>，开关是 <b>I/O 电源拨杆</b>，进度是<b>分段 LED</b>，滑杆带<b>刻度尺</b>——方正、精密、零辉光，结构改造最重的一案。',
    traits: [
      ['形状 SHAPE', '直角 + 1px 线：面板 3 / 控件 2，无一处胶囊'],
      ['状态 STATE', '信号橙实轨 + 角括号锁定，LED 点灯即运行'],
      ['强调 ACCENT', '信号橙 #FF7A1C，只用于激活 / 选中 / 主操作'],
      ['数据 DATA', '全部数值走等宽遥测：ITEMS 021 · SEL 003 · FREE 659 GB'],
      ['画布 CANVAS', '枪灰底 + 24px 精密网格，每 120px 一条主轴线'],
    ],
    tokens: [
      ['画布', '--bg', '#0E1116'], ['模块面', '--surface', '#151920'], ['填充面', '--surface-2', '#0D1015'],
      ['线', '--line', '#2A313C'], ['正文', '--fg', '#E8EDF4'], ['辅助', '--muted', '#8A95A6'],
      ['信号橙', '--acc', '#FF7A1C'], ['信息蓝', '--info', '#5CC8FF'], ['成功', '--ok', '#3DDC84'], ['危险', '--dgr', '#FF4D57'],
    ],
    labels: EN, ix: true, led: false, marquee: false,
  },
  c: {
    file: 'tech-skin-proposal-c-matrix.html', css: 'theme-c.css', skin: 'matrix', no: 'C',
    name: '点阵仪器', en: 'Dot-Matrix Instrument',
    pitch:
      '母题 = <b>仪器机身</b>：界面是一台<b>实体设备</b>——顶栏是会滚动走字的 <b>LED 点阵屏</b>，地址栏与状态栏是<b>液晶读数窗</b>，按钮是<b>带硬投影的机械键</b>（按下会陷下去），标签是<b>带指示灯的通道键</b>，每个文件行首有一枚 <b>LED 灯</b>，选中即点亮，滑杆是<b>推子</b>，开关是<b>拨杆</b>——复古数码、触感十足，与另两案彻底异质的一案。',
    traits: [
      ['形状 SHAPE', '微圆角 + 1px 硬线 + 2px 硬投影：按键真的可以按'],
      ['状态 STATE', '红色 LED 点亮 = 选中 / 开启；未亮即熄灭'],
      ['强调 ACCENT', 'LED 红 #FF3B30，只用于指示灯与主操作'],
      ['数据 DATA', '读数全部进液晶窗：深屏 + 等宽亮字'],
      ['画布 CANVAS', '碳黑机身 + 8px 点阵肌理，面板四角带螺钉'],
    ],
    tokens: [
      ['机身', '--bg', '#111214'], ['面板', '--surface', '#1A1B1E'], ['液晶屏', '--surface-2', '#0C0D0E'],
      ['硬线', '--line', '#2C2E33'], ['正文', '--fg', '#ECECEC'], ['辅助', '--muted', '#9A9DA4'],
      ['LED 红', '--acc', '#FF3B30'], ['信息蓝', '--info', '#5AC8FA'], ['成功', '--ok', '#30D158'], ['危险', '--dgr', '#FF453A'],
    ],
    labels: EN, ix: false, led: true, marquee: true,
  },
  /* ── 第二批「特别版」（2026-12-26 用户反馈第一批「不够有特色，再来一些特别点的」）：
     每案一个一眼认得出的签名元素，配色与形状语言跳出常规 ── */
  d: {
    file: 'tech-skin-proposal-d-aug.html', css: 'theme-d.css', skin: 'aug', no: 'D',
    name: '镀金义体', en: 'Augmented · Gold on Black',
    pitch:
      '母题 = <b>金线切角</b>：亮面黑面板上，一切轮廓由一根<b>金线</b>勾出，面板左上 / 右下<b>切角</b>（义体装甲的斜切边），画布铺<b>蜂窝六边形</b>微纹；灵动岛是一枚<b>六边形金匣</b>，主按钮是<b>拉丝金锭</b>，单选是<b>菱形</b>，开关是<b>方形滑栓</b>——《杀出重围》式义体界面，黑金两色到底，奢华冷冽。',
    traits: [
      ['形状 SHAPE', '切角多边形 + 金线描边，无一处圆角'],
      ['色彩 COLOR', '黑 + 金两色到底，橙红只给危险'],
      ['字体 TYPE', 'Bahnschrift 宽字距大写标签 + 等宽数据'],
      ['画布 CANVAS', '亮面黑 + 蜂窝六边形微纹'],
      ['签名 SIGNATURE', '六边形金匣岛 / 菱形单选 / 金锭主按钮'],
    ],
    tokens: [
      ['画布', '--bg', '#0A0A0B'], ['面板', '--surface', '#17181A→#0D0E0F'], ['凹陷面', '--surface-2', '#060607'],
      ['金线', '--acc', '#D4AF37'], ['亮金', '--acc-2', '#F6DC8A'], ['正文', '--fg', '#EFE9DC'], ['辅助', '--muted', '#9A948A'],
      ['橙红', '--dgr', '#FF6A3D'], ['青绿', '--ok', '#6FD3C7'],
    ],
    labels: EN, ix: false, led: false, marquee: false,
  },
  e: {
    file: 'tech-skin-proposal-e-sunset.html', css: 'theme-e.css', skin: 'sunset', no: 'E',
    name: '霓虹落日', en: 'Sunset Drive',
    pitch:
      '母题 = <b>落日霓虹</b>：画布是一整幅复古未来场景——天幕由深紫烧到<b>橙红地平线</b>，一轮<b>条纹落日</b>正从灵动岛后方升起，地平线以下是缓缓滚动的<b>透视网格地面</b>，全屏覆一层<b>扫描线</b>；面板是<b>霓虹灯管描边的暗紫玻璃</b>，标题是<b>镀铬斜体</b>，主按钮是<b>粉→橙渐变</b>，容量条是<b>VU 表</b>——Synthwave / Outrun，最有画面的一案。',
    traits: [
      ['画布 CANVAS', '条纹落日 + 地平线 + 透视网格地面 + 扫描线'],
      ['轮廓 FRAME', '霓虹灯管描边（青），活动窗格换粉'],
      ['强调 ACCENT', '霓虹粉 #FF2E88 主 + 电青 #29E7FF 副'],
      ['字体 TYPE', 'Bahnschrift + 镀铬渐变斜体标题'],
      ['签名 SIGNATURE', '落日从岛后升起 / VU 表容量条'],
    ],
    tokens: [
      ['夜空', '--bg', '#12062E'], ['面板', '--surface', '暗紫玻璃 74%'], ['填充面', '--surface-2', '白 6%'],
      ['霓虹粉', '--acc', '#FF2E88'], ['电青', '--acc-2', '#29E7FF'], ['正文', '--fg', '#FDF4FF'], ['辅助', '--muted', '#B79FD6'],
      ['荧光绿', '--ok', '#3DFFA0'], ['警示黄', '--warn', '#FFC233'], ['危险', '--dgr', '#FF3355'],
    ],
    labels: ZH, ix: false, led: false, marquee: false,
  },
  f: {
    file: 'tech-skin-proposal-f-blueprint.html', css: 'theme-f.css', skin: 'blueprint', no: 'F',
    name: '蓝图', en: 'Blueprint',
    pitch:
      '母题 = <b>工程图纸</b>：整个界面是一张<b>白线绘制的蓝图</b>——面板只有线没有面，选中是<b>红铅笔斜线阴影</b>（redline），卡片标题是<b>详图编号圈</b>，画布带<b>图框与坐标标尺</b>（上下 1–8、左右 A–F），底部状态栏是图纸的<b>标题栏</b>（图名 / 备注 / 读数），列表是一张带序号的<b>明细表</b>——文件管理器变成一张施工图。',
    traits: [
      ['画法 DRAWING', '只用线：1px 白线 + 斜线阴影填充，无实底面'],
      ['色彩 COLOR', '晒图蓝 + 白线两色，红铅笔只给选中与危险'],
      ['图框 FRAME', '双线图框 + 坐标标尺 + 标题栏'],
      ['字体 TYPE', 'Bahnschrift + 等宽标注'],
      ['签名 SIGNATURE', '红线阴影选中 / 详图编号圈 / 图框标尺'],
    ],
    tokens: [
      ['晒图纸', '--bg', '#0D3B7A'], ['阴影线', '--surface', '白 4%'], ['填充面', '--surface-2', '白 10%'],
      ['白线', '--acc', '#FFFFFF'], ['红铅笔', '--dgr', '#FF6A5A'], ['正文', '--fg', '#FFFFFF'], ['辅助', '--muted', '白 66%'],
      ['成功', '--ok', '#7DFFB0'], ['警示', '--warn', '#FFD23F'],
    ],
    labels: EN, ix: true, led: false, marquee: false, rulers: true,
  },
  g: {
    file: 'tech-skin-proposal-g-holo.html', css: 'theme-g.css', skin: 'holo', no: 'G',
    name: '全息斜面', en: 'Holo HUD',
    pitch:
      '母题 = <b>大切角 + 斜切</b>：面板是<b>右上 / 左下大切角</b>的全息玻璃，边缘一道<b>青光</b>，角上挂<b>弧形刻度</b>；按钮、标签、地址栏一律是<b>斜切平行四边形</b>（文字保持水平）；灵动岛左侧是一枚<b>环形反应堆</b>，画布是绕着它的<b>同心弧 + 缓转扫描</b>；复选框是<b>六边形</b>，选中行是<b>斜切光带</b>，副色是<b>热杆金</b>——钢铁侠式 HUD。',
    traits: [
      ['形状 SHAPE', '大切角面板 + 斜切控件 + 弧线，没有圆角矩形'],
      ['色彩 COLOR', '钢蓝黑 + 青光 + 热杆金'],
      ['字体 TYPE', 'Bahnschrift 宽字距 + 等宽数据'],
      ['画布 CANVAS', '同心弧 + 缓转扫描'],
      ['签名 SIGNATURE', '环形反应堆岛 / 六边形复选框 / 斜切光带'],
    ],
    tokens: [
      ['深海', '--bg', '#04141F'], ['全息面', '--surface', '钢蓝玻璃 72%'], ['填充面', '--surface-2', '白 6%'],
      ['青光', '--acc', '#4FD8FF'], ['热杆金', '--acc-2', '#FFB54D'], ['正文', '--fg', '#EAFCFF'], ['辅助', '--muted', '#8FC4D8'],
      ['成功', '--ok', '#5CF0A8'], ['危险', '--dgr', '#FF5C7A'],
    ],
    labels: EN, ix: false, led: false, marquee: false,
  },
};
/* 分系列：预览条只互链同批，另给一条跨批入口 */
const SERIES = { a: 1, b: 1, c: 1, d: 2, e: 2, f: 2, g: 2 };

// 自绘硬盘图标：lucide hard-drive 在 12–14px 下糊成一道横线；实心机身 + 读数槽（槽色取画布 --bg）
const DRV_ICON = '<symbol id="i-drv" viewBox="0 0 24 24"><rect x="2" y="6.5" width="20" height="11" rx="2.5" fill="currentColor" stroke="none"/><path d="M6 12h4.5" stroke="var(--bg)" stroke-width="2" stroke-linecap="round" fill="none"/><circle cx="18" cy="12" r="1.2" fill="var(--bg)" stroke="none"/></symbol>';

const base = read('base.css');
const app = read('app.html');
const sheetJs = read('sheet.js');
const engineJs = read('engine.js');
const sprite = ICONS.split(/\s+/).filter(Boolean).map(lucide).join('') + DRV_ICON;

// 只生成指定键（参数逗号分隔）；缺省全量
const ONLY = process.argv[2] ? process.argv[2].split(',') : null;
for (const [key, m] of Object.entries(META)) {
  if (ONLY && !ONLY.includes(key)) continue;
  const others = Object.entries(META).filter(([k]) => k !== key);
  const sameSeries = others.filter(([k]) => SERIES[k] === SERIES[key]);
  const cross = others.find(([k]) => SERIES[k] !== SERIES[key]);
  const theme = { ...m, links: [...sameSeries, cross].filter(Boolean).map(([, v]) => [v.file, v.no + ' · ' + v.name]) };
  const css = read(m.css);
  const html = `<!DOCTYPE html>
<html lang="zh-CN" data-mode="dark" data-view="app" data-skin="${m.skin}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>X-Dir · 科技主题 ${m.no} · ${m.name}</title>
<!-- 独立静态设计预览，不参与构建（同 design/preview.html 约定）。
     科技主题第三轮（2026-12-26 用户需求「再增加一套主题，富有科技感的，组件 UI 可以有大的调整
     但是主题内统一，先给 3 套预览 html」）。前两轮 8 案为小尺寸缩略 mock；本轮三案各一份
     真实尺寸、可交互的独立 HTML：①整窗界面（真实密度 13/11px、28px 行高）②组件全览
     （按钮 / 输入 / 选择 / 导航 / 列表状态 / 数据 / 浮层 / 对话框 / 设计语言），深浅双模式，
     用来验证「组件大调整 + 主题内统一」。三案共用同一套 DOM，差异全部来自主题 CSS。
     本文件由 design/_tech-skin-src/build.mjs 生成；改样式请改源文件后重新生成。
     URL 参数（自检 / 直达）：#mode=light  #view=sheet  #demo=dlg|ctx|menu -->
<style>
/* ══════════ base.css · 版式与几何（三案共享，主题无关） ══════════ */
${base}
/* ══════════ ${m.css} · ${m.name} ${m.en} ══════════ */
${css}
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" style="stop-color:var(--logo-a)"/><stop offset="1" style="stop-color:var(--logo-b)"/>
</linearGradient>
${sprite}
</defs></svg>

${app}
<script>
window.THEME = ${JSON.stringify(theme).replace(/</g, '\\u003c')};
${sheetJs}
${engineJs}
</script>
</body>
</html>
`;
  writeFileSync(join(outDir, m.file), html, 'utf8');
  console.log('✓', m.file, (html.length / 1024).toFixed(0) + 'KB');
}
