import type { GlassBg } from "./ipc";

/** 每主题玻璃参数组（2026-12-19 用户需求「设置好主题所对应的浓度、模糊强度
 *  以及弹窗的参数，切换主题时自动适应」）：背景图案（玻璃主题）各自内置一份
 *  推荐档；用户为某图案调出的值经 stores/settings.update 写穿进 settings.json
 *  的 glassTune[图案] 记忆，切换图案时回填到顶层四字段镜像（glassBlur/
 *  glassFrost/glassPopBlur/glassPopFrost）。顶层镜像字段是全部现有消费点
 *  （applyGlassParams 下发、剪贴板浮窗同步）的唯一口径，本表不直接进 DOM */
export interface GlassTune {
  /** 卡片模糊强度 px（0-48） */
  blur: number;
  /** 卡片霜面浓度 %（20-80） */
  frost: number;
  /** 弹层模糊 px（0-64） */
  popBlur: number;
  /** 弹层浓度 %（40-95） */
  popFrost: number;
}

/** 四参数合法域（与设置页滑杆 min/max、stores/settings.load 钳制同源，
 *  改边界必须同改） */
export const GLASS_TUNE_RANGE = {
  blur: [0, 48],
  frost: [20, 80],
  popBlur: [0, 64],
  popFrost: [40, 95],
} as const satisfies Record<keyof GlassTune, readonly [number, number]>;

/** 内置推荐档（冻结防误改）：切到从未调过的图案时的初始生效值。
 *  aurora = DEFAULT_SETTINGS 顶层四默认值（10/40/20/50 = 2026-11-19 用户
 *  实机定档，与 index.css 极光块 var() 回落值四处同步）；sage 鼠尾草低饱和
 *  水彩晕染对比柔和，模糊/霜面各实半档保卡片文字对比（12/45/20/50，
 *  2026-12-19 用户比选 v5 静奢系定案，绘制基准 design/glassbg-proposals-v5.html
 *  #p3）；custom 沿全局历史默认（= aurora 档，壁纸噪点由用户自调模糊强度，
 *  features.md §12.9） */
export const GLASS_TUNE_PRESETS: Record<GlassBg, GlassTune> = Object.freeze({
  aurora: Object.freeze({ blur: 10, frost: 40, popBlur: 20, popFrost: 50 }),
  sage: Object.freeze({ blur: 12, frost: 45, popBlur: 20, popFrost: 50 }),
  custom: Object.freeze({ blur: 10, frost: 40, popBlur: 20, popFrost: 50 }),
});

/** 参数组清洗（load 逐档调用）：非对象整组回落 seed；单项非有限数回落
 *  seed 同字段（seed = 旧档顶层镜像值或内置推荐档），合法数就地钳制进域 */
export function resolveTune(raw: unknown, seed: GlassTune): GlassTune {
  if (typeof raw !== "object" || raw === null) return { ...seed };
  const r = raw as Partial<Record<keyof GlassTune, unknown>>;
  const f = (v: unknown, s: number, [lo, hi]: readonly [number, number]) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : s;
  return {
    blur: f(r.blur, seed.blur, GLASS_TUNE_RANGE.blur),
    frost: f(r.frost, seed.frost, GLASS_TUNE_RANGE.frost),
    popBlur: f(r.popBlur, seed.popBlur, GLASS_TUNE_RANGE.popBlur),
    popFrost: f(r.popFrost, seed.popFrost, GLASS_TUNE_RANGE.popFrost),
  };
}
