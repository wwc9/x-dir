// design/_kawaii-skin-src/check.mjs — 皮肤审计（ui-standards §4.13「皮肤可读性下限」+ 本系列硬约束）
// 用法（工作区根起）：node design/_kawaii-skin-src/check.mjs [v1|v2] [key …]（缺省 v2 全部 theme-*.css）
// ① 对比度：解析各 theme-*.css 的浅 / 深 token 块，逐组合算 WCAG 对比度，下限：
//   正文 fg ≥ 4.5（surface / surface-2 / sel）· muted ≥ 4.4（bg / surface / surface-2 / sel）
//   记号 / 图标 faint ≥ 3（surface）· 强调色作文字 acc ≥ 4（bg / surface / surface-2 / sel / acc-dim 淡染）
//   实底上的字 acc-fg on acc-2 ≥ 4 · 小控件记号 acc-solid-fg on acc-solid ≥ 3 · 玫瑰实心钮白字 acc-solid-fg on acc ≥ 4
//   提示 tip-fg on tip-bg ≥ 4.5 · 危险 / 成功 / 警告 ≥ 4（surface）· 文件类型图标 t-* ≥ 3（surface / sel）
//   半透明 token 沿底色合成后再算（同真实渲染）。
// ② 本系列硬约束：主题文件不得触碰品牌标（出现 x-logo / --logo / BrandLogo 即失败——「logo 不要更换」）；
//   不得改字号 / 行高 / 密度档（出现 font-size / line-height / --row-h / --ctl-h 即失败——差异化只准动画法，
//   不动密度；标题字体族 / 字重允许）。
// 只打印不达标项；全过输出 ✓。
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const VER = ['v1', 'v2'].includes(args[0]) ? args.shift() : 'v2';
const dir = join(here, VER);
const THEMES = args.length ? args : readdirSync(dir).filter((f) => /^theme-[\w-]+\.css$/.test(f)).map((f) => f.slice(6, -4));

function parseColor(s) {
  s = s.trim();
  let m;
  if ((m = s.match(/^#([0-9a-f]{3})$/i))) return m[1].split('').map((c) => parseInt(c + c, 16)).concat(1);
  if ((m = s.match(/^#([0-9a-f]{6})$/i))) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  if ((m = s.match(/^rgba?\(([^)]+)\)$/i))) {
    const parts = m[1].split(/[,\s\/]+/).filter(Boolean).map(Number);
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  // color-mix(in srgb, A 60%, transparent)：按比例合成透明
  if ((m = s.match(/^color-mix\(in srgb,\s*(.+?)\s+(\d+(?:\.\d+)?)%,\s*transparent\)$/i))) {
    const c = parseColor(m[1]);
    return [c[0], c[1], c[2], (c[3] * Number(m[2])) / 100];
  }
  throw new Error('无法解析颜色：' + s);
}
const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1);
const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

function tokens(css, key, mode) {
  const sel = mode === 'light' ? `.win[data-skin="${key}"] {` : `.win[data-skin="${key}"][data-mode="dark"] {`;
  const a = css.indexOf(sel);
  if (a < 0) throw new Error(`未找到 token 块：${sel}`);
  const body = css.slice(a + sel.length, css.indexOf('\n}', a));
  const out = {};
  for (const m of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2];
  return out;
}

let fails = 0, total = 0;
for (const key of THEMES) {
  const css = readFileSync(join(dir, `theme-${key}.css`), 'utf8');
  // ② 本系列硬约束
  const guard = (re, msg) => { total++; if (re.test(css)) { fails++; console.log(`✗ ${key} ${msg}`); } };
  guard(/x-logo|--logo|BrandLogo/, '触碰了品牌标（logo 不要更换）');
  guard(/font-size\s*:|line-height\s*:|--row-h\s*:|--ctl-h\s*:|--tb-h\s*:|--ss-h\s*:/, '改了字号 / 行高 / 密度档（只准动画法）');
  for (const mode of ['light', 'dark']) {
    const raw = tokens(css, key, mode);
    const col = {};
    for (const [k, v] of Object.entries(raw)) { try { col[k] = parseColor(v); } catch { /* 非 token 值（background-image 等）跳过 */ } }
    const bg = col.bg, surface = col.surface, s2 = col['surface-2'];
    const sel = over(col.sel, surface), acc2 = over(col['acc-2'], surface), dim = over(col['acc-dim'], surface);
    const test = (label, fg, bgc, min) => {
      total++;
      const v = cr(over(fg, bgc), bgc);
      if (v < min) { fails++; console.log(`✗ ${key} ${mode.padEnd(5)} ${label.padEnd(22)} ${v.toFixed(2)} < ${min}`); }
    };
    for (const [bn, bc] of [['surface', surface], ['surface-2', s2], ['sel', sel]]) {
      test(`fg on ${bn}`, col.fg, bc, 4.5);
      test(`muted on ${bn}`, col.muted, bc, 4.4);
      test(`acc on ${bn}`, col.acc, bc, 4);
    }
    test('acc on acc-dim', col.acc, dim, 4);
    test('muted on bg', col.muted, bg, 4.4);
    test('status-fg on bg', col['status-fg'], bg, 4.4);
    test('faint on surface', col.faint, surface, 3);
    test('acc on bg', col.acc, bg, 4);
    test('sel-fg on sel', col['sel-fg'], sel, 4.5);
    test('acc-fg on acc-2', col['acc-fg'], acc2, 4);
    if (col['acc-solid']) test('solid-fg on solid', col['acc-solid-fg'], col['acc-solid'], 3);
    test('solid-fg on acc', col['acc-solid-fg'], col.acc, 4);
    test('tip-fg on tip-bg', col['tip-fg'], col['tip-bg'], 4.5);
    test('dgr on surface', col.dgr, surface, 4);
    test('ok on surface', col.ok, surface, 4);
    test('warn on surface', col.warn, surface, 4);
    for (const k of Object.keys(col).filter((x) => x.startsWith('t-'))) {
      test(`${k} on surface`, col[k], surface, 3);
      test(`${k} on sel`, col[k], sel, 3);
    }
  }
}
console.log(fails ? `\n✗ ${fails}/${total} 项不达标` : `✓ ${VER} ${total} 项对比度 + 硬约束全部达标`);
process.exit(fails ? 1 : 0);
