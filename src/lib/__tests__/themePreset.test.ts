// 主题方案纯函数行为锁定（lib/themePreset.ts，2026-12-26 主题方案统一管理）
// + 预览色板 / 画布配方单源防漂移（index.css token 区）
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { glassEffective } from "../skin";
import { THEME_PRESETS, presetDef, presetPatch, resolveThemePreset } from "../themePreset";

const css = readFileSync(join(__dirname, "..", "..", "index.css"), "utf8");
const panel = readFileSync(join(__dirname, "..", "..", "components", "SettingsPanel.tsx"), "utf8");

/** 取「锚点串之后的首个声明块」内某 token 的值 */
function blockVar(after: string, open: string, token: string): string {
  const a = css.indexOf(after);
  expect(a, `index.css 缺少锚点 ${after}`).toBeGreaterThan(-1);
  const i = css.indexOf(open, a);
  expect(i, `锚点 ${after} 之后缺少块 ${open}`).toBeGreaterThan(a);
  const m = new RegExp(`(?:^|[;\\s])${token}:\\s*([^;]+);`).exec(css.slice(i, css.indexOf("}", i)));
  expect(m, `${open} 块内未找到 ${token}`).not.toBeNull();
  return m![1]!.trim();
}

const BASE = { skin: "default", windowGlass: "off", glassBg: "aurora" } as const;
const TOKEN_HEAD = "主题方案画布配方 + 预览色板（2026-12-26 主题方案统一管理）";

describe("主题方案名单（lib/themePreset，2026-12-26）", () => {
  it("九案顺序固定：素笺 / 极光 / 鼠尾草 / 蓝图 / 终端 / 仓库 / 暖纸 / 草莓贴纸 / 自定义图片；key 唯一、名称非空", () => {
    expect(THEME_PRESETS.map((p) => p.key)).toEqual([
      "plain",
      "aurora",
      "sage",
      "blueprint",
      "terminal",
      "repo",
      "paper",
      "sticker",
      "custom",
    ]);
    expect(new Set(THEME_PRESETS.map((p) => p.label)).size).toBe(THEME_PRESETS.length);
    for (const p of THEME_PRESETS) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.desc.length).toBeGreaterThan(0);
    }
  });

  it("派生：皮肤优先（磨砂开关值不作数）→ 磨砂关 = 素笺 → 磨砂开按图案", () => {
    for (const skin of ["blueprint", "terminal", "repo", "paper", "sticker"] as const) {
      expect(resolveThemePreset({ ...BASE, skin, windowGlass: "on" })).toBe(skin);
      expect(resolveThemePreset({ ...BASE, skin, windowGlass: "off" })).toBe(skin);
    }
    expect(resolveThemePreset({ ...BASE, windowGlass: "on", glassBg: "sage" })).toBe("sage");
    expect(resolveThemePreset({ ...BASE, windowGlass: "on", glassBg: "custom" })).toBe("custom");
    expect(resolveThemePreset({ ...BASE, windowGlass: "on" })).toBe("aurora");
    expect(resolveThemePreset(BASE)).toBe("plain");
  });

  it("派生：脏档回落——未知皮肤按默认、历史图案值（如已删 afterglow）回落极光", () => {
    expect(resolveThemePreset({ ...BASE, skin: "nebula" })).toBe("plain");
    expect(resolveThemePreset({ ...BASE, windowGlass: "on", glassBg: "afterglow" })).toBe("aurora");
    expect(resolveThemePreset({ skin: undefined, windowGlass: 1, glassBg: null })).toBe("plain");
  });

  it("方案补丁写到出厂态上，派生回同一方案（名单与派生自洽）", () => {
    for (const p of THEME_PRESETS) {
      expect(resolveThemePreset({ ...BASE, ...p.patch })).toBe(p.key);
    }
  });

  it("素笺只关磨砂不动图案、皮肤方案只换皮肤不动磨砂开关值（切回即恢复）", () => {
    expect(presetPatch("plain")).toEqual({ skin: "default", windowGlass: "off" });
    expect(presetPatch("blueprint")).toEqual({ skin: "blueprint" });
    expect(presetPatch("terminal")).toEqual({ skin: "terminal" });
    expect(presetPatch("repo")).toEqual({ skin: "repo" });
    expect(presetPatch("paper")).toEqual({ skin: "paper" });
    expect(presetPatch("sticker")).toEqual({ skin: "sticker" });
    expect(presetPatch("aurora")).toEqual({ skin: "default", windowGlass: "on", glassBg: "aurora" });
    expect(presetPatch("sage")).toEqual({ skin: "default", windowGlass: "on", glassBg: "sage" });
    expect(presetPatch("custom")).toEqual({ skin: "default", windowGlass: "on", glassBg: "custom" });
  });

  it("未知方案名回落素笺（等同出厂）", () => {
    expect(presetPatch("nebula")).toEqual(presetPatch("plain"));
    expect(presetPatch(undefined)).toEqual(presetPatch("plain"));
    for (const p of THEME_PRESETS) expect(presetDef(p.key)).toBe(p);
  });

  it("毛玻璃参数跟着方案走：glass = 方案补丁落到出厂态后磨砂是否生效（素笺 / 各皮肤方案 = 参数关闭）", () => {
    for (const p of THEME_PRESETS) {
      expect(p.glass).toBe(glassEffective(p.patch.windowGlass ?? "off", p.patch.skin ?? "default"));
    }
    expect(THEME_PRESETS.filter((p) => p.glass).map((p) => p.key)).toEqual(["aurora", "sage", "custom"]);
  });

  it("设置页参数块挂在方案卡正下方（不再另立「毛玻璃参数」分组，防回退）", () => {
    const cards = panel.indexOf("<ThemePresetCards />");
    const params = panel.indexOf('className="np-theme-params"');
    const next = panel.indexOf('<SetRow label={t("明暗模式")}');
    expect(cards).toBeGreaterThan(-1);
    expect(params).toBeGreaterThan(cards);
    expect(next).toBeGreaterThan(params);
    expect(panel).toContain('{themeDef.glass && (');
    expect(panel).toContain('{t("毛玻璃参数")} · {t(themeDef.label)}');
    expect(panel).toContain('{themeDef.key === "custom" && (');
    expect(panel).not.toMatch(/title=\{t\("毛玻璃参数"\)\}/);
    // 自定义图片是独立方案：选图行归在该方案名下，行标题不再与方案名同名
    expect(panel).toContain('label={t("背景图片")}');
    expect(panel).not.toContain('label={t("自定义图片")}');
    // 「面板圆角 / 组件间隔」说明按皮肤泛化（2026-12-27 第二批皮肤入名单后不再
    // 写死蓝图）：圆角 = 一切皮肤恒定，间隔 = lib/skin.SKIN_FIXED_GAP 名单
    expect(panel).toContain('s.skin !== "default"');
    expect(panel).toContain("SKIN_FIXED_GAP.has(s.skin)");
    expect(panel).toContain("SKIN_FIXED_FONT.has(s.skin)");
    expect(panel).not.toContain('s.skin === "blueprint"');
  });
});

describe("预览色板 / 画布配方单源（index.css）", () => {
  it("素笺预览 = 默认主题画布 / 卡片字面量（浅 :root、深 .dark，防漂移）", () => {
    expect(blockVar(TOKEN_HEAD, ":root {", "--np-prev-canvas-base")).toBe(
      blockVar("", ":root {", "--np-bg"),
    );
    expect(blockVar(TOKEN_HEAD, ".dark,\nhtml.bp6-dark {", "--np-prev-canvas-base")).toBe(
      blockVar("", ".dark,\nhtml.bp6-dark {", "--np-bg"),
    );
    expect(blockVar(TOKEN_HEAD, ":root {", "--np-prev-card-base")).toBe(
      blockVar("", ":root {", "--np-surface"),
    );
    expect(blockVar(TOKEN_HEAD, ".dark,\nhtml.bp6-dark {", "--np-prev-card-base")).toBe(
      blockVar("", ".dark,\nhtml.bp6-dark {", "--np-surface"),
    );
  });

  it("蓝图预览 = 蓝图皮肤纸 / 墨 / 红铅笔字面量（浅深各三值）", () => {
    const skinL = "html.np-skin-blueprint,\nbody.np-skin-blueprint {";
    const skinD = "html.np-skin-blueprint.dark,\nbody.np-skin-blueprint.dark {";
    const prevD = ".dark,\nhtml.bp6-dark {";
    for (const [prev, skin] of [
      ["--np-prev-bp-paper", "--np-bp-paper"],
      ["--np-prev-bp-ink", "--np-bp-ink"],
      ["--np-prev-bp-red", "--np-bp-red"],
    ] as const) {
      expect(blockVar(TOKEN_HEAD, ":root {", prev)).toBe(blockVar("", skinL, skin));
      expect(blockVar(TOKEN_HEAD, prevD, prev)).toBe(blockVar("", skinD, skin));
    }
  });

  it("第二批三皮肤 + 草莓贴纸预览 = 各皮肤段画布 / 线 / 面色字面量（浅深各一，防漂移）", () => {
    const cases = [
      ["terminal", "--np-prev-terminal-bg", "--np-bg"],
      ["terminal", "--np-prev-terminal-line", "--np-terminal-line"],
      ["repo", "--np-prev-repo-line", "--np-bg"],
      ["repo", "--np-prev-repo-canvas", "--np-repo-canvas"],
      ["paper", "--np-prev-paper-bg", "--np-bg"],
      ["paper", "--np-prev-paper-surface", "--np-paper-surface"],
      ["sticker", "--np-prev-sticker-bg", "--np-bg"],
      ["sticker", "--np-prev-sticker-paper", "--np-stk-paper"],
      ["sticker", "--np-prev-sticker-ink", "--np-stk-ink"],
      ["sticker", "--np-prev-sticker-candy", "--np-stk-candy"],
    ] as const;
    for (const [skin, prev, tok] of cases) {
      const skinL = `html.np-skin-${skin},\nbody.np-skin-${skin} {`;
      const skinD = `html.np-skin-${skin}.dark,\nbody.np-skin-${skin}.dark {`;
      expect(blockVar(TOKEN_HEAD, ":root {", prev), `${skin} 浅色 ${prev}`).toBe(
        blockVar("", skinL, tok),
      );
      expect(blockVar(TOKEN_HEAD, ".dark,\nhtml.bp6-dark {", prev), `${skin} 深色 ${prev}`).toBe(
        blockVar("", skinD, tok),
      );
    }
    // 四案预览卡各自成块（data-preset 与方案 key 同名）
    for (const skin of ["terminal", "repo", "paper", "sticker"]) {
      expect(css).toContain(`.np-theme-card[data-preset="${skin}"] {`);
    }
  });

  it("磨砂画布规则消费 --np-canvas-* 配方 token（极光 / 鼠尾草 × 浅深），无残留字面量", () => {
    const auroraL = blockVar(
      "",
      "html.glasswin,\nhtml.glasswin > body {",
      "--np-bg",
    );
    expect(auroraL).toBe("var(--np-canvas-aurora)");
    expect(
      blockVar("", "html.glasswin.bp6-dark,\nhtml.glasswin.bp6-dark > body {", "--np-bg"),
    ).toBe("var(--np-canvas-aurora)");
    expect(
      blockVar(
        "",
        'html.glasswin[data-glassbg="sage"],\nhtml.glasswin[data-glassbg="sage"] > body {',
        "--np-bg",
      ),
    ).toBe("var(--np-canvas-sage)");
    expect(
      blockVar(
        "",
        'html.glasswin[data-glassbg="sage"].bp6-dark,\nhtml.glasswin[data-glassbg="sage"].bp6-dark > body {',
        "--np-bg",
      ),
    ).toBe("var(--np-canvas-sage)");
    // 配方本体只在 token 区（四块浅深各一），画布规则里不再有字面量渐变
    expect(css.match(/--np-bg: radial-gradient\(/g)).toBeNull();
    expect(css.match(/--np-canvas-aurora: radial-gradient\(/g)).toHaveLength(2);
    expect(css.match(/--np-canvas-sage: radial-gradient\(/g)).toHaveLength(2);
  });
});
