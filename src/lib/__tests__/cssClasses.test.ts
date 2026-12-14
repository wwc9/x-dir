// np-* 类名审计回归测试：TS/TSX 引用的每个 np-* 类必须在 index.css 有定义，
// 或在白名单内（JS 查询钩子 / 语义标记类）。
// 2026-10-15 体检发现 5 个无定义死类（np-ctxmenu / np-select-menu / np-dup-group /
// np-cmp-sec / np-menued-cond-pop），本测试防回归。
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 无 CSS 定义但合法的类：用途见行内注释；新增成员必须说明理由 */
const ALLOWLIST = new Set<string>([
  // np-dialog 已于 2026-11-10 移出：`.np-dialog .bp6-checkbox` 字号紧凑化
  // （§4.7 Blueprint 控件文案对齐两档字号）起它成为合法样式宿主，不再纯钩子
  "np-search-type-pop", // JS 查询钩子（Pane 搜索外点退出豁免：类型下拉弹层内容卡标记，经 NpSelect popoverClassName 透传），不参与样式
  // np-ctx-mask（2026-12-14）：JS 查询钩子（Pane 搜索外点退出豁免：右键菜单
  // 全屏 mask 标记——按 mask 关菜单属菜单自身交互不退搜索；此按下时菜单已被
  // React 同步关闭，store 判不到，只能靠类识别），不参与样式
  "np-ctx-mask",
  // np-pop-trigger 已于 2026-12-08 移出样式：旧「≤780 组收」规则被逐钮收纳
  // （TB_HIDE_AT / data-tb=tb-*）取代后无样式规则；类保留 = 顶栏 mousedown
  // 外点关弹层的查询豁免钩子（按在触发钮上交给按钮自身 toggle，TitleBar.tsx）
  "np-pop-trigger",
  // np-namearea（2026-12-10）：JS 查询钩子（FileList 单击文件名进入重命名的
  // 命中区标记——armRowDrag closest 判定已选项裸按是否落在名称文本上，松开
  // 裁决进编辑态），详情/网格/图标三视图共用 nameEl 挂类，置顶图钉与名称列
  // 空白不在命中区；不参与样式
  "np-namearea",
  // np-list-in（2026-12-10）：keyframe 名非 DOM 类（FileList 目录硬切换进场
  // 动效，行内 animation 字符串引用 index.css @keyframes np-list-in；挂载类
  // 仍是既有 .np-rows，无新类）；不参与样式
  "np-list-in",
  // np-fade-in（2026-12-10）：keyframe 名非 DOM 类（PreviewBody 预览条目切换
  // 淡入，行内 animation 字符串引用 index.css @keyframes np-fade-in；挂载类
  // 仍是既有 .np-pv-body，无新类）；不参与样式
  "np-fade-in",
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    const s = statSync(p);
    if (s.isDirectory()) {
      if (f !== "__tests__") walk(p, out);
    } else if (/\.(tsx|ts)$/.test(f) && !f.includes(".test.")) out.push(p);
  }
  return out;
}

const SRC = join(__dirname, "..", "..");
const css = readFileSync(join(SRC, "index.css"), "utf8");
const defined = new Set([...css.matchAll(/\.([a-zA-Z][a-zA-Z0-9-]*)/g)].map((m) => m[1]));

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

const used = new Set<string>();
for (const f of walk(SRC)) {
  const src = stripComments(readFileSync(f, "utf8"));
  // (?<![-\w]) 排除 CSS 变量名（--np-icon-*）与标识符片段；以 - 结尾的是动态前缀（np-col-${…}）
  for (const m of src.matchAll(/(?<![-\w])np-[a-z0-9-]+/g)) {
    const cls = m[0];
    if (!cls.endsWith("-")) used.add(cls);
  }
}

describe("np-* 类名审计", () => {
  it("类名引用非空（扫描自检）", () => {
    expect(used.size).toBeGreaterThan(100);
  });

  it("每个被引用的 np-* 类都有 CSS 定义或在白名单内", () => {
    const orphans = [...used].filter((c) => !defined.has(c) && !ALLOWLIST.has(c));
    expect(orphans).toEqual([]);
  });

  it("白名单成员不得已有 CSS 定义（防止占着白名单不放）", () => {
    const stale = [...ALLOWLIST].filter((c) => defined.has(c));
    expect(stale).toEqual([]);
  });
});
