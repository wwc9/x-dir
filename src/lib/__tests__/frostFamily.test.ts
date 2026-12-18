// 强霜浮层家族成员审计回归测试：glasswin 作用域下凡「浮离画布之上」的浮层
// 面板（菜单/气泡/自绘下拉/功能库面板等）必须入强霜家族——background 用
// --np-surface-glass-strong（弹层浓度参数）且挂 backdrop-filter（弹层模糊
// 参数 0.55 联动 + 8px 下限；例外 = .np-tip 轻霜专项 0.3 联动 + 4px 下限，
// 2026-12-14 用户反馈「气泡模糊宽度太大」定档，独立规则承载仍在家族）。
// 半透明面无模糊即「穿透病」（背后内容锐利
// 穿透）；漏网浮层会经 token 继承拿到半透明底而无模糊（2026-11-19 用户
// 反馈功能库面板 np-palette 与二级弹窗不一致即此病——它不带 glasswin 作用
// 域、靠 --np-surface 在 glasswin 下的继承变半透明，规则扫描抓不到，故以
// 家族成员名单锁死）。新浮层入族 = index.css 强霜家族规则补选择器 + 本测试
// 名单补成员（须注理由）。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  join(__dirname, "..", "..", "index.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: m[1],
  body: m[2],
}));

/** glasswin 强霜家族规则 = 挂 backdrop-filter 且 background 用强霜 token */
const familyRules = rules.filter(
  (r) =>
    r.selector.includes("html.glasswin") &&
    /backdrop-filter/.test(r.body) &&
    r.body.includes("var(--np-surface-glass-strong)"),
);

/** 必须入族的浮层（浮离画布之上的面板/下拉；新成员必须注释理由） */
const REQUIRED_MEMBERS: [string, string][] = [
  [".bp6-menu", "右键/顶栏菜单"],
  [
    ".bp6-popover-transition-container",
    "PopoverNext 弹层载体（NpSelect 下拉/布局预设等全部 Blueprint Popover）——popper 定位 transform 内联在容器上，霜面挂内部 .bp6-popover-content 会被 transform 祖先组隔离打碎 backdrop-filter 采样呈实底白（2026-12-09 用户报告日历快速添加分类下拉无磨玻璃），霜面移交容器同元素采样正常",
  ],
  [".np-tip", "悬浮提示"],
  [".np-sugg", "地址补全下拉"],
  [".np-cal-jump", "日历年月跳转下拉"],
  [".np-cal-hits", "日历命中下拉"],
  [".np-palette", "功能库快速命令面板（2026-11-19 收编）"],
  [".np-clip-srcmenu", "剪贴板浮窗来源筛选自绘下拉（2026-11-25 来源筛选）"],
  [".np-pv-sheet-detail", "表格预览单元格详情浮层（2026-11-26 八项增强：Enter/双击看全文，浮于网格之上）"],
  [".np-search-pop", "窗格搜索浮层（2026-11-27 用户核查发现同病：--np-surface 半透明无 blur 即穿透病，收编随弹层参数）"],
  [".np-rfloat", "幽灵胶囊排序浮影（2026-12-08 全局排序动效标准 lib/reorderAnim.ts，浮离画布随指针）"],
  [".np-rs-clspanel", "批量重命名字符类型勾选面板（2026-12-08 审计：portal 至 body 的 fixed 面板穿透病）"],
  [".np-island-sheet", "灵动岛回执展笺（2026-12-08 审计：展笺浮于文件行之上穿透病）"],
  // 灵动岛展开卡曾入家族（2026-12-16 原位生长 glasswin 霜面）；2026-12-17
  // 方案①「原地生长」同肤定案后展开/折叠恒同一套实底胶囊皮肤（无换肤层
  // = 无穿透面），条目随 is-expanded 霜规则一并退役
  [".np-typeahead", "首字母跳转回显 pill（2026-12-08 审计：悬于列表行之上穿透病）"],
  [".np-pv-pdf-jump", "快速预览 PDF 页码跳转浮条（2026-12-08 审计：悬于 PDF 内容之上穿透病）"],
  [".np-bench-fps", "--bench 性能读数角标（2026-12-08 审计：fixed 浮层穿透病）"],
  [".np-pvbadge", "主窗预览窗计数胶囊（2026-12-18 优化建议批：fixed 右下浮层，穿透病口径）"],
  [".np-cheatsheet-card", "快捷键速查浮层（2026-12-14 界面友好度批：Ctrl+/ 呼出的全屏参考浮层，浮于整窗之上）"],
];

describe("强霜浮层家族成员审计", () => {
  it("家族规则在位且消费弹层参数", () => {
    expect(familyRules.length).toBeGreaterThan(0);
    // 模糊 = 家族规则体内直接消费；浓度 = 经 token 定义消费
    // （--np-surface-glass-strong: rgba(…, var(--np-glass-pop-alpha))）
    expect(
      familyRules.map((r) => r.body).join("\n"),
    ).toContain("var(--np-glass-pop-blur");
    const tokenDef = rules.find(
      (r) =>
        /--np-surface-glass-strong\s*:/.test(r.body) &&
        r.body.includes("var(--np-glass-pop-alpha"),
    );
    expect(tokenDef, "强霜 token 未接弹层浓度参数").toBeDefined();
  });

  it.each(REQUIRED_MEMBERS)("浮层 %s 已入族", (cls) => {
    const hit = familyRules.some((r) => r.selector.includes(cls));
    expect(hit, `${cls} 未入强霜家族（穿透病风险）`).toBe(true);
  });
});
