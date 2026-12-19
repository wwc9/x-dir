// 每主题玻璃参数单源锁定（2026-12-19 每主题参数自动适应）：推荐档名单覆盖
// 全部 GlassBg、aurora 档与 DEFAULT_SETTINGS 顶层四默认值同值（「四处同步」
// 口径：ipc.ts DEFAULT ↔ index.css var() 回落 ↔ 滑杆域 ↔ 本表）、resolveTune
// 钳制/回落行为。改任一处默认值必须让本文件同步，保持镜像一致
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../ipc";
import { GLASS_TUNE_PRESETS, GLASS_TUNE_RANGE, resolveTune } from "../glassTune";

describe("glassTune 每主题玻璃参数", () => {
  it("推荐档名单覆盖全部 GlassBg（极光/鼠尾草/自定义图片）", () => {
    expect(Object.keys(GLASS_TUNE_PRESETS).sort()).toEqual([
      "aurora",
      "custom",
      "sage",
    ]);
  });

  it("aurora 推荐档 = DEFAULT_SETTINGS 顶层四默认值（四处同步口径）", () => {
    expect(GLASS_TUNE_PRESETS.aurora).toEqual({
      blur: DEFAULT_SETTINGS.glassBlur,
      frost: DEFAULT_SETTINGS.glassFrost,
      popBlur: DEFAULT_SETTINGS.glassPopBlur,
      popFrost: DEFAULT_SETTINGS.glassPopFrost,
    });
    // custom 沿全局历史默认（= aurora 档，壁纸噪点由用户自调模糊强度）
    expect(GLASS_TUNE_PRESETS.custom).toEqual(GLASS_TUNE_PRESETS.aurora);
    // sage 鼠尾草低饱和柔对比：模糊/霜面各实半档（2026-12-19 定案）
    expect(GLASS_TUNE_PRESETS.sage).toEqual({
      blur: 12,
      frost: 45,
      popBlur: 20,
      popFrost: 50,
    });
  });

  it("全部推荐档落在合法域内（滑杆 min/max 同域）", () => {
    for (const [bg, tune] of Object.entries(GLASS_TUNE_PRESETS)) {
      for (const key of ["blur", "frost", "popBlur", "popFrost"] as const) {
        const [lo, hi] = GLASS_TUNE_RANGE[key];
        expect(tune[key], `${bg}.${key}`).toBeGreaterThanOrEqual(lo);
        expect(tune[key], `${bg}.${key}`).toBeLessThanOrEqual(hi);
      }
    }
  });

  it("resolveTune：合法数就地钳制进域，越界不替换为 seed", () => {
    const seed = { blur: 10, frost: 40, popBlur: 20, popFrost: 50 };
    expect(resolveTune({ blur: 99, frost: 5, popBlur: 30, popFrost: 99 }, seed)).toEqual({
      blur: 48,
      frost: 20,
      popBlur: 30,
      popFrost: 95,
    });
  });

  it("resolveTune：单项非法（非数/NaN/±Infinity）回落 seed 同字段", () => {
    const seed = { blur: 10, frost: 40, popBlur: 20, popFrost: 50 };
    expect(
      resolveTune(
        { blur: "x", frost: NaN, popBlur: undefined, popFrost: Infinity },
        seed,
      ),
    ).toEqual(seed);
    expect(resolveTune({ blur: 24 }, { ...seed, blur: 32 })).toEqual({
      blur: 24,
      frost: 40,
      popBlur: 20,
      popFrost: 50,
    });
  });

  it("resolveTune：非对象整组回落 seed，且不改写 seed 本体", () => {
    const seed = { blur: 10, frost: 40, popBlur: 20, popFrost: 50 };
    expect(resolveTune(null, seed)).toEqual(seed);
    expect(resolveTune("junk", seed)).toEqual(seed);
    expect(resolveTune({ blur: 48 }, seed)).not.toBe(seed);
    expect(seed).toEqual({ blur: 10, frost: 40, popBlur: 20, popFrost: 50 });
  });
});
