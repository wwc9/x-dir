// 界面风格皮肤纯函数行为锁定（lib/skin.ts，2026-12-26 蓝图皮肤）
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CANVAS_RGB, glassEffective, resolveSkin, SKINS, SKIN_CLASS } from "../skin";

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
  it("default 恒在首位；非串 / 未知值一律回落 default", () => {
    expect(SKINS[0]?.key).toBe("default");
    expect(resolveSkin("default")).toBe("default");
    expect(resolveSkin("blueprint")).toBe("blueprint");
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
    expect(glassEffective("on", "blueprint")).toBe(false);
    expect(glassEffective("off", "default")).toBe(false);
    expect(glassEffective("off", "blueprint")).toBe(false);
  });

  it("画布色与 index.css --np-bg 逐字一致（默认 :root / .dark + 蓝图浅 / 深，防漂移）", () => {
    // 不一致 = 原生窗缘 / 窗口底色与页面画布出现色缝
    expect(blockBg(":root {")).toBe(hex(CANVAS_RGB.default.light));
    expect(blockBg(".dark,\nhtml.bp6-dark {")).toBe(hex(CANVAS_RGB.default.dark));
    const cls = SKIN_CLASS.blueprint;
    expect(blockBg(`html.${cls},\nbody.${cls} {`)).toBe(hex(CANVAS_RGB.blueprint.light));
    expect(blockBg(`html.${cls}.dark,\nbody.${cls}.dark {`)).toBe(hex(CANVAS_RGB.blueprint.dark));
  });
});
