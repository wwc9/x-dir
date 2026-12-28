// 界面风格皮肤纯函数行为锁定（lib/skin.ts，2026-12-26 蓝图皮肤；2026-12-27
// 第二批三套「终端 / 仓库 / 暖纸」入名单；2026-12-28 可爱主题「草莓贴纸」入名单）
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CANVAS_RGB,
  glassEffective,
  resolveSkin,
  SKINS,
  SKIN_CLASS,
  SKIN_FIXED_FONT,
  SKIN_FIXED_GAP,
} from "../skin";

const css = readFileSync(join(__dirname, "..", "..", "index.css"), "utf8");

/** 取某选择器块（起始花括号串定位，到首个右花括号）内首个 --np-bg 字面色声明 */
function blockBg(open: string): string {
  const i = css.indexOf(open);
  expect(i, `index.css 缺少块 ${open}`).toBeGreaterThan(-1);
  const m = /--np-bg:\s*(#[0-9a-fA-F]{6})\s*;/.exec(css.slice(i, css.indexOf("}", i)));
  expect(m, `${open} 块内未找到 --np-bg 字面色`).not.toBeNull();
  return m![1]!.toLowerCase();
}

const hex = (rgb: number): string => `#${rgb.toString(16).padStart(6, "0")}`;

describe("界面风格皮肤（lib/skin，2026-12-26）", () => {
  it("default 恒在首位；名单值可解析，非串 / 未知值一律回落 default", () => {
    expect(SKINS[0]?.key).toBe("default");
    expect(resolveSkin("default")).toBe("default");
    for (const k of ["blueprint", "terminal", "repo", "paper", "sticker"]) {
      expect(resolveSkin(k)).toBe(k);
    }
    expect(resolveSkin("nebula")).toBe("default");
    expect(resolveSkin(undefined)).toBe("default");
    expect(resolveSkin(3)).toBe("default");
  });

  it("皮肤 key 唯一；非 default 皮肤各有独立根类，index.css 有 html + body 双锚点 token 块", () => {
    const keys = SKINS.map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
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
    for (const skin of ["blueprint", "terminal", "repo", "paper", "sticker"] as const) {
      expect(glassEffective("on", skin)).toBe(false);
      expect(glassEffective("off", skin)).toBe(false);
    }
    expect(glassEffective("off", "default")).toBe(false);
  });

  it("画布色与 index.css --np-bg 逐字一致（默认 :root / .dark + 各皮肤浅 / 深，防漂移）", () => {
    // 不一致 = 原生窗缘 / 窗口底色与页面画布出现色缝
    expect(blockBg(":root {")).toBe(hex(CANVAS_RGB.default.light));
    expect(blockBg(".dark,\nhtml.bp6-dark {")).toBe(hex(CANVAS_RGB.default.dark));
    for (const [key, cls] of Object.entries(SKIN_CLASS)) {
      expect(blockBg(`html.${cls},\nbody.${cls} {`)).toBe(hex(CANVAS_RGB[key as keyof typeof SKIN_CLASS].light));
      expect(blockBg(`html.${cls}.dark,\nbody.${cls}.dark {`)).toBe(hex(CANVAS_RGB[key as keyof typeof SKIN_CLASS].dark));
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
    for (const [key, cls] of Object.entries(SKIN_CLASS)) {
      const open = `html.${cls},\nbody.${cls} {`;
      const i = css.indexOf(open);
      const block = css.slice(i, css.indexOf("}", i));
      expect(block.includes("--np-font-face-skin:"), `${key} 不应声明字体钩子`).toBe(key === "terminal");
    }
  });

  it("皮肤段置于文件末尾且裸色值只出现在各自的 token 块（签名规则一律引用 token）", () => {
    const bpEnd = css.indexOf("界面风格皮肤 · 第二批三套");
    const blueprintStart = css.indexOf("html.np-skin-blueprint,\nbody.np-skin-blueprint {");
    expect(bpEnd).toBeGreaterThan(blueprintStart);
    // 第二批三套 + 草莓贴纸各自的签名规则区（token 块之后到文件末尾 / 下一段头）
    // 不得再出现 #rrggbb / rgb 字面色
    const batch = ["terminal", "repo", "paper", "sticker"];
    const heads = batch.map((k) => {
      const i = css.indexOf(`html.np-skin-${k},\nbody.np-skin-${k} {`);
      expect(i, `缺少 np-skin-${k} 双锚点块`).toBeGreaterThan(-1);
      return i;
    });
    for (let s = 0; s < heads.length; s++) {
      const from = css.indexOf("}", css.indexOf(`html.np-skin-${batch[s]}.dark,`));
      const to = s + 1 < heads.length ? heads[s + 1] : css.length;
      const sig = css.slice(from, to);
      // 剥掉注释后检查（注释里允许写色值说明）
      const code = sig.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(code.match(/#[0-9a-fA-F]{3,8}\b/g), `np-skin-${batch[s]} 签名规则区出现字面色`).toBeNull();
      expect(code.match(/\brgba?\(/g), `np-skin-${batch[s]} 签名规则区出现 rgb() 字面色`).toBeNull();
    }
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
    for (const key of Object.keys(SKIN_CLASS)) {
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
    for (const key of Object.keys(SKIN_CLASS)) {
      for (const variant of ["", ".dark"]) {
        const head = `html.np-skin-${key}${variant},`;
        const i = noComment.indexOf(head);
        expect(i, `np-skin-${key}${variant} token 块头不在样式代码里（落在注释中或缺失）`).toBeGreaterThan(-1);
        const prev = noComment.slice(0, i).trimEnd().slice(-1);
        expect(prev, `np-skin-${key}${variant} 块头前有游离文本（段头注释的 /* 丢了？）`).toBe("}");
      }
    }
  });
});
