// 界面风格皮肤纯函数行为锁定（lib/skin.ts，2026-12-26 蓝图皮肤；2026-12-27
// 第二批三套「终端 / 仓库 / 暖纸」入名单；2026-12-28 可爱主题「草莓贴纸」入名单）
// + 皮肤段结构守卫（2026-12-31 全皮肤审查后补）：名单驱动——lib/skin.ts 加一项，
// 本文件的登记完整性 / 成对覆写 / 反色导航行等用例自动覆盖新皮肤，不必再逐条
// 改测试里的皮肤枚举。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { EN } from "../i18n";
import {
  CANVAS_RGB,
  glassEffective,
  resolveSkin,
  SKINS,
  SKIN_CLASS,
  SKIN_FIXED_FONT,
  SKIN_FIXED_GAP,
  type Skin,
} from "../skin";
import { THEME_PRESETS } from "../themePreset";

const css = readFileSync(join(__dirname, "..", "..", "index.css"), "utf8");

type SkinKey = Exclude<Skin, "default">;
const SKIN_KEYS = Object.keys(SKIN_CLASS) as SkinKey[];

/** 取某选择器块（起始花括号串定位，到首个右花括号）内首个 --np-bg 字面色声明 */
function blockBg(open: string): string {
  const i = css.indexOf(open);
  expect(i, `index.css 缺少块 ${open}`).toBeGreaterThan(-1);
  const m = /--np-bg:\s*(#[0-9a-fA-F]{6})\s*;/.exec(css.slice(i, css.indexOf("}", i)));
  expect(m, `${open} 块内未找到 --np-bg 字面色`).not.toBeNull();
  return m![1]!.toLowerCase();
}

/** 块头 → 块正文（到首个右花括号；token 块内无嵌套花括号） */
function blockBody(open: string): string {
  const i = css.indexOf(open);
  expect(i, `index.css 缺少块 ${open}`).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("}", i));
}

/** 块内 token 名集合 */
function blockTokens(open: string): Set<string> {
  return new Set(Array.from(blockBody(open).matchAll(/(--np-[a-z0-9-]+)\s*:/g)).map((m) => m[1]!));
}

/** 块内某 token 的声明值（取最后一次声明） */
function blockValue(open: string, token: string): string | undefined {
  let v: string | undefined;
  for (const m of blockBody(open).matchAll(new RegExp(`${token}\\s*:\\s*([^;]+);`, "g"))) v = m[1]!.trim();
  return v;
}

/** 剥掉注释后的「选择器 { 声明 }」规则对（@container 等嵌套 at-rule 的内层规则
 *  照常被解出，前缀条件不入选择器） */
function rules(text: string): { sel: string; body: string }[] {
  return Array.from(text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((m) => ({
    sel: m[1]!,
    body: m[2]!,
  }));
}

/** 某皮肤的签名规则区 = 深色 token 块之后到下一皮肤 token 块头（末套到文件末尾），
 *  已剥注释 */
function signatureRules(key: SkinKey, idx: number): string {
  const cls = SKIN_CLASS[key];
  const from = css.indexOf("}", css.indexOf(`html.${cls}.dark,`));
  const next = SKIN_KEYS[idx + 1];
  const to = next ? css.indexOf(`html.${SKIN_CLASS[next]},\nbody.${SKIN_CLASS[next]} {`) : css.length;
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return css.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, "");
}

const head = (key: SkinKey, variant: "" | ".dark") =>
  `html.${SKIN_CLASS[key]}${variant},\nbody.${SKIN_CLASS[key]}${variant} {`;

describe("界面风格皮肤（lib/skin，2026-12-26）", () => {
  it("default 恒在首位；名单值可解析，非串 / 未知值一律回落 default", () => {
    expect(SKINS[0]?.key).toBe("default");
    expect(resolveSkin("default")).toBe("default");
    for (const k of SKIN_KEYS) expect(resolveSkin(k)).toBe(k);
    expect(resolveSkin("nebula")).toBe("default");
    expect(resolveSkin(undefined)).toBe("default");
    expect(resolveSkin(3)).toBe("default");
  });

  it("皮肤 key 唯一；非 default 皮肤各有独立根类，index.css 有 html + body 双锚点 token 块", () => {
    const keys = SKINS.map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((k) => k !== "default")).toEqual(SKIN_KEYS);
    const classes = Object.values(SKIN_CLASS);
    expect(new Set(classes).size).toBe(classes.length);
    for (const [key, cls] of Object.entries(SKIN_CLASS)) {
      expect(keys).toContain(key);
      expect(cls).toMatch(/^np-skin-[a-z]+$/);
      // 双锚点：token 只挂 html 时被 html 内联值压过、body 之下拿不到皮肤值
      expect(css).toContain(`html.${cls},\nbody.${cls} {`);
      expect(css).toContain(`html.${cls}.dark,\nbody.${cls}.dark {`);
    }
  });

  it("毛玻璃与皮肤互斥：仅默认风格下按设置生效，off 恒关", () => {
    expect(glassEffective("on", "default")).toBe(true);
    for (const skin of SKIN_KEYS) {
      expect(glassEffective("on", skin)).toBe(false);
      expect(glassEffective("off", skin)).toBe(false);
    }
    expect(glassEffective("off", "default")).toBe(false);
  });

  it("画布色与 index.css --np-bg 逐字一致（默认 :root / .dark + 各皮肤浅 / 深，防漂移）", () => {
    // 不一致 = 原生窗缘 / 窗口底色与页面画布出现色缝
    expect(blockBg(":root {")).toBe(hex(CANVAS_RGB.default.light));
    expect(blockBg(".dark,\nhtml.bp6-dark {")).toBe(hex(CANVAS_RGB.default.dark));
    for (const key of SKIN_KEYS) {
      expect(blockBg(head(key, ""))).toBe(hex(CANVAS_RGB[key].light));
      expect(blockBg(head(key, ".dark"))).toBe(hex(CANVAS_RGB[key].dark));
    }
  });

  it("组件间隔恒定的皮肤名单 = 仓库（1px 细线平铺表），其余皮肤沿用户设置", () => {
    expect([...SKIN_FIXED_GAP]).toEqual(["repo"]);
    // 字体族恒定 = 终端（全等宽，--np-font-face-skin 钩子）
    expect([...SKIN_FIXED_FONT]).toEqual(["terminal"]);
    // 钩子本身必须在 body 字体回退链首位（皮肤声明即压过用户字体族）
    expect(css).toContain(
      "font-family: var(--np-font-face-skin, var(--np-font-face-user, system-ui,",
    );
    // 只有终端皮肤声明钩子（其余皮肤沿用户字体族）
    for (const key of SKIN_KEYS) {
      expect(blockTokens(head(key, "")).has("--np-font-face-skin"), `${key} 不应声明字体钩子`).toBe(
        key === "terminal",
      );
    }
  });

  it("皮肤段置于文件末尾且裸色值只出现在各自的 token 块（签名规则一律引用 token）", () => {
    let prevHead = -1;
    for (const key of SKIN_KEYS) {
      const h = css.indexOf(head(key, ""));
      expect(h, `皮肤块顺序：${key} 应在前一皮肤之后`).toBeGreaterThan(prevHead);
      prevHead = h;
    }
    // 各皮肤签名规则区（深色 token 块之后到下一皮肤块头 / 文件末尾）不得出现字面色
    SKIN_KEYS.forEach((key, idx) => {
      const sig = signatureRules(key, idx);
      expect(sig.match(/#[0-9a-fA-F]{3,8}\b/g), `np-skin-${key} 签名规则区出现字面色`).toBeNull();
      expect(sig.match(/\brgba?\(/g), `np-skin-${key} 签名规则区出现 rgb() 字面色`).toBeNull();
    });
  });

  it("每套皮肤都给剪贴板浮窗的独立组件留了签名规则（浮窗不在主窗 DOM，token 自动生效但画法要单独给）", () => {
    // 浮窗骨架五件：外框 / 顶栏 / 过滤档选中钮 / 条目选中 / 页脚键帽——缺任一 = 浮窗停在「换配色的出厂画法」
    const must = [
      "body.np-skin-KEY .np-clip {",
      "body.np-skin-KEY .np-cliptb {",
      "body.np-skin-KEY .np-clip-seg button.is-on {",
      "body.np-skin-KEY .np-clip-row.is-sel .np-clip-card {",
      "body.np-skin-KEY .np-clip-keys .np-kbd {",
    ];
    for (const key of SKIN_KEYS) {
      for (const m of must) {
        expect(css, `${key} 缺浮窗规则 ${m.replace("KEY", key)}`).toContain(m.replace("KEY", key));
      }
    }
  });

  it("各皮肤 token 块是真正的样式规则（块头紧邻上一条规则的结尾，前面没有游离的裸文本）", () => {
    // 2026-12-27 实测：编辑时误删段头注释的开启符「/*」，整段注释正文变成游离
    // 裸文本，CSS 解析器把它连同紧随其后的选择器一起当成非法声明丢弃——整段
    // token 失效（仓库皮肤全不生效），而 indexOf 仍能找到那串文本、位置类断言
    // 全过（注释正文不含花括号，「花括号配平」也拦不住）。可靠判据 = 剥掉注释后
    // 块头之前最近的非空白字符必须是「}」：段头注释正常时前一规则刚闭合，
    // 注释开启符丢失时前面是注释正文的汉字 / 句号
    const noComment = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const key of SKIN_KEYS) {
      for (const variant of ["", ".dark"]) {
        const h = `html.${SKIN_CLASS[key]}${variant},`;
        const i = noComment.indexOf(h);
        expect(i, `np-skin-${key}${variant} token 块头不在样式代码里（落在注释中或缺失）`).toBeGreaterThan(-1);
        const prev = noComment.slice(0, i).trimEnd().slice(-1);
        expect(prev, `np-skin-${key}${variant} 块头前有游离文本（段头注释的 /* 丢了？）`).toBe("}");
      }
    }
  });
});

/** 成对色 token：实底 X 与压在其上的字 X-fg。深色块改了 X（或 X 引用的皮肤私有
 *  色），X-fg 就必须一起改——实底在深色下翻成亮色，浅色的白字 / 白勾立刻压没 */
const PAIRED = ["success", "danger", "accent"] as const;

/** 浅色块某 token 的声明值引用的别名（--np-xxx）列表 */
function aliases(light: string, token: string): string[] {
  return Array.from((blockValue(light, token) ?? "").matchAll(/var\((--np-[a-z0-9-]+)\)/g)).map((m) => m[1]!);
}

/** 深色块是否改变了 X 的取值（直写，或改写了浅色块 X 所引用的别名） */
function pairChangedInDark(light: string, dark: string, x: string): boolean {
  const darkTokens = blockTokens(dark);
  if (darkTokens.has(`--np-${x}`)) return true;
  return aliases(light, `--np-${x}`).some((a) => darkTokens.has(a));
}

/** 深色块是否已处理 X-fg（直写，或改写了浅色块 X-fg 所引用的别名） */
function pairFgHandledInDark(light: string, dark: string, x: string): boolean {
  const darkTokens = blockTokens(dark);
  if (darkTokens.has(`--np-${x}-fg`)) return true;
  return aliases(light, `--np-${x}-fg`).some((a) => darkTokens.has(a));
}

describe("深色块成对覆写（2026-12-31 皮肤审查：蓝图深色漏 --np-success-fg / --np-danger-fg）", () => {
  const cases: [string, string, string][] = [
    ["default", ":root {", ".dark,\nhtml.bp6-dark {"],
    ...SKIN_KEYS.map((key): [string, string, string] => [key, head(key, ""), head(key, ".dark")]),
  ];
  for (const [name, light, dark] of cases) {
    it(`${name}：深色改了实底色就必须同时给字色`, () => {
      for (const x of PAIRED) {
        if (!blockTokens(light).has(`--np-${x}-fg`)) continue;
        if (!pairChangedInDark(light, dark, x)) continue;
        expect(
          pairFgHandledInDark(light, dark, x),
          `${name} 深色块改了 --np-${x}（或其别名）却没覆写 --np-${x}-fg——浅色白字压亮实底`,
        ).toBe(true);
      }
    });
  }
});

describe("新皮肤登记完整性（名单驱动：lib/skin.ts 登记一项，以下自动覆盖）", () => {
  for (const key of SKIN_KEYS) {
    it(`${key}：方案名单 / EN 词条 / 预览卡 / 真圆 token / 反色导航行`, () => {
      // ① 主题方案名单：同名方案、glass=false、补丁只换皮肤（lib/themePreset）
      const label = SKINS.find((s) => s.key === key)!.label;
      const preset = THEME_PRESETS.find((p) => p.key === key);
      expect(preset, `THEME_PRESETS 缺「${key}」方案`).toBeDefined();
      expect(preset!.label).toBe(label);
      expect(preset!.patch).toEqual({ skin: key });
      expect(preset!.glass).toBe(false);
      // ② EN 词条：皮肤名与方案说明都有英文（i18nCoverage 对数据驱动的 t(p.label) 不感知）
      expect(EN[label], `EN 缺皮肤名「${label}」`).toBeTruthy();
      expect(EN[preset!.desc], `EN 缺「${label}」方案说明`).toBeTruthy();
      // ③ 预览卡：data-preset 局部变量块在位（画布色 + 卡面色齐备）
      const card = css.indexOf(`.np-theme-card[data-preset="${key}"] {`);
      expect(card, `缺 ${key} 预览卡规则`).toBeGreaterThan(-1);
      const cardBody = css.slice(card, css.indexOf("}", card));
      expect(cardBody).toContain("--tp-canvas-color:");
      expect(cardBody).toContain("--tp-card:");
      // ④ 真圆 token 不随皮肤归零（「始终保留」徽章与云 / 空心圈勾同框同几何）
      for (const variant of ["", ".dark"] as const) {
        expect(
          blockTokens(head(key, variant)).has("--np-radius-circle"),
          `${key} 不得改写 --np-radius-circle`,
        ).toBe(false);
      }
      // ⑤ 反色导航行：皮肤若改写了导航行文字色，凡自带 color 的面包屑子元素
      //    （按钮 / 把手 / 段 / 箭头 / 同步根芯片）都必须有随行规则——漏一个
        //    就是「字压反底看不清」（终端皮肤同步芯片 1.16:1，2026-12-31）
        const sig = signatureRules(key, SKIN_KEYS.indexOf(key));
        const rs = rules(sig);
        const recolors = rs.filter(
          (r) => /\.np-nav\b/.test(r.sel) && /(^|[;\s])color\s*:/.test(r.body),
        );
        if (recolors.length === 0) return;
        for (const child of [".bp6-button", ".np-pane-grip", ".np-crumb", ".np-crumb-tail", ".np-syncchip"]) {
          const covered = rs.some((r) => /\.np-nav\b/.test(r.sel) && r.sel.includes(child));
          expect(covered, `${key} 改写了导航行文字色，但子元素 ${child} 没有随行规则`).toBe(true);
        }
      // 皮肤 token 块顺序需与名单顺序一致（signatureRules 的区间切分依赖）
      const order = SKIN_KEYS.map((k) => css.indexOf(head(k, "")));
      expect(order.every((v, i) => i === 0 || v > order[i - 1]!)).toBe(true);
    });
  }
});

const hex = (rgb: number): string => `#${rgb.toString(16).padStart(6, "0")}`;
