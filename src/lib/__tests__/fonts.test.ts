// 字体族取值（lib/fonts）：持久值清洗/旧档迁移/栈构造行为锁定。
// fontFace 曾以预设 id 存档（同日改家族名语义），旧档迁移是行为变更点。
import { describe, expect, it } from "vitest";

import {
  DEFAULT_FONT_FACE,
  FONT_PRESETS,
  buildFontStack,
  isDefaultFontFace,
  sanitizeFontFace,
} from "../fonts";

describe("字体族取值：清洗 / 旧档迁移 / 栈构造", () => {
  it("旧预设 id 迁移为家族名（id 语义 → family 语义）", () => {
    expect(sanitizeFontFace("default")).toBe(DEFAULT_FONT_FACE);
    expect(sanitizeFontFace("yahei")).toBe("Microsoft YaHei");
    expect(sanitizeFontFace("segoe")).toBe("Segoe UI");
    expect(sanitizeFontFace("siyuan")).toBe("Source Han Sans SC");
    expect(sanitizeFontFace("simsun")).toBe("SimSun");
  });

  it("家族名透传（未安装字体在 font-family 链静默回落，不回改 default）", () => {
    expect(sanitizeFontFace("Consolas")).toBe("Consolas");
    expect(sanitizeFontFace("  Cascadia Code  ")).toBe("Cascadia Code");
  });

  it("脏值回落系统默认：非串/空串/仅引号", () => {
    expect(sanitizeFontFace(123)).toBe(DEFAULT_FONT_FACE);
    expect(sanitizeFontFace(null)).toBe(DEFAULT_FONT_FACE);
    expect(sanitizeFontFace("   ")).toBe(DEFAULT_FONT_FACE);
    expect(sanitizeFontFace('""')).toBe(DEFAULT_FONT_FACE);
  });

  it("显式引号剥离 + 超长截断（CSS 字符串注入面 / 家族名 80 足够）", () => {
    expect(sanitizeFontFace('"Weird"Font"')).toBe("WeirdFont");
    expect(sanitizeFontFace("x".repeat(120))).toHaveLength(80);
  });

  it("栈构造：主名 + 雅黑 CJK 兜底 + 系统兜底链（纯 Latin 字体也能渲染中文）", () => {
    expect(buildFontStack("Segoe UI")).toBe(
      '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
    );
  });

  it("isDefaultFontFace 仅 default 命中", () => {
    expect(isDefaultFontFace("default")).toBe(true);
    expect(isDefaultFontFace("Microsoft YaHei")).toBe(false);
  });

  it("预设表：唯一 default 档 family=null，其余预设带家族名", () => {
    expect(FONT_PRESETS[0]).toMatchObject({ id: "default", family: null });
    expect(FONT_PRESETS.filter((p) => p.family === null)).toHaveLength(1);
    expect(FONT_PRESETS.slice(1).every((p) => p.family && p.family.length > 0)).toBe(true);
  });
});
