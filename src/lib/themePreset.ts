// 主题方案（2026-12-26 用户需求「对主题进行统一管理，不用磨玻璃和界面风格作为
// 一个单独切换项目，直接提供现成的主题方案…每个主题提供预览」）：把「界面风格
// 皮肤」「窗口毛玻璃」「背景图案」三个独立设置项收编为一份现成方案名单——
// 素笺（不开磨砂的出厂外观）/ 极光 / 鼠尾草 / 蓝图 / 终端 / 仓库 / 暖纸 /
// 草莓贴纸 / 自定义图片（2026-12-27 用户比选「终端、仓库、暖纸。先做这 3 套」，
// 三套皮肤一案一皮肤，与蓝图同机制；2026-12-28 可爱主题两轮比选定案「草莓贴纸」）。
// 毛玻璃参数跟着方案走（同日用户定案「毛玻璃参数跟着主题方案走吧，没有用到
// 毛玻璃效果的，就是参数关闭就行，自定义图片方案也拆分为一个独立主题方案」）：
// 用磨砂的方案各自带一套参数（lib/glassTune 每案独立记忆，外观页在方案卡
// 正下方展开），glass = false 的方案（素笺 / 各皮肤方案）= 参数关闭、没有参数块。
// 方案不另存字段：由上述三个设置**派生**（resolveThemePreset），性能预设、
// 配置导入、顶栏快捷面板照旧写同一份设置，方案高亮恒与实际一致、无同步问题；
// 点选方案 = 原子写入该方案的设置补丁（presetPatch）。
import type { GlassBg } from "./ipc";
import { resolveSkin, type Skin } from "./skin";

export type ThemePreset = "plain" | "aurora" | "sage" | Exclude<Skin, "default"> | "custom";

export interface ThemePresetDef {
  key: ThemePreset;
  /** 方案名（中文源串，经 t() 翻译） */
  label: string;
  /** 一句话说明（卡片下方的当前方案说明行 + 悬浮提示） */
  desc: string;
  /** 是否用磨砂：true = 本方案自带一套毛玻璃参数（设置页方案卡下方展开）；
   *  false = 参数关闭（素笺不开磨砂、蓝图与磨砂互斥），不出参数块 */
  glass: boolean;
  /** 选中该方案时原子写入的设置；未列出的字段不动 */
  patch: { skin?: Skin; windowGlass?: "off" | "on"; glassBg?: GlassBg };
}

export const THEME_PRESETS: ThemePresetDef[] = [
  {
    key: "plain",
    label: "素笺",
    desc: "出厂外观：浅灰画布 + 纸白卡片，不开磨砂",
    // 只关磨砂，背景图案值原样保留（切回磨砂方案 / 顶栏开关时回到原图案）
    glass: false,
    patch: { skin: "default", windowGlass: "off" },
  },
  {
    key: "aurora",
    label: "极光",
    desc: "磨砂玻璃 + 极光渐变（白云带 / 天空蓝 / 橙浪 / 珊瑚粉）",
    glass: true,
    patch: { skin: "default", windowGlass: "on", glassBg: "aurora" },
  },
  {
    key: "sage",
    label: "鼠尾草",
    desc: "磨砂玻璃 + 鼠尾草渐变（鼠尾草绿 / 暖沙 / 骨白）",
    glass: true,
    patch: { skin: "default", windowGlass: "on", glassBg: "sage" },
  },
  {
    key: "blueprint",
    label: "蓝图",
    desc: "工程图纸线框风：面板只有线、选中 = 红铅笔斜线（深色晒图蓝 / 浅色白图）",
    // 蓝图与磨砂互斥（lib/skin.glassEffective）：磨砂开关值保留待切回，图案不动
    glass: false,
    patch: { skin: "blueprint" },
  },
  {
    key: "terminal",
    label: "终端",
    desc: "终端 TUI 风：全等宽字体 + 制表符框线，活动窗格导航行反色、标签编号式（Tokyo Night 配色）",
    // 以下三套皮肤与蓝图同机制：只换皮肤，磨砂开关值 / 图案不动（互斥见 lib/skin）
    glass: false,
    patch: { skin: "terminal" },
  },
  {
    key: "repo",
    label: "仓库",
    desc: "仓库平铺表风：取消卡片与沟槽，面板间只剩 1px 细线，选中 = 淡蓝底 + 蓝竖条（GitHub Primer 配色）",
    glass: false,
    patch: { skin: "repo" },
  },
  {
    key: "paper",
    label: "暖纸",
    desc: "暖纸风：米白纸底 + 14px 大圆角 + 衬线标题，陶土橙只做点缀（Anthropic 配色）",
    glass: false,
    patch: { skin: "paper" },
  },
  {
    key: "sticker",
    label: "草莓贴纸",
    desc: "手账贴纸风：草莓牛奶底 + 墨线描边卡片 + 硬糖投影，和纸胶带与荧光笔标题（浅色草莓粉 / 深色夜莓）",
    glass: false,
    patch: { skin: "sticker" },
  },
  {
    key: "custom",
    label: "自定义图片",
    desc: "磨砂玻璃 + 本机图片作画布",
    glass: true,
    patch: { skin: "default", windowGlass: "on", glassBg: "custom" },
  },
];

/** 由当前设置派生命中的方案：皮肤优先（蓝图 / 终端 / 仓库 / 暖纸 / 草莓贴纸——磨砂在皮肤下
 *  暂停，开关值不作数）→ 磨砂关 = 素笺 → 磨砂开按图案（custom / sage；aurora 与
 *  历史脏值回落极光） */
export function resolveThemePreset(s: {
  skin: unknown;
  windowGlass: unknown;
  glassBg: unknown;
}): ThemePreset {
  const skin = resolveSkin(s.skin);
  if (skin !== "default") return skin;
  if (s.windowGlass !== "on") return "plain";
  return s.glassBg === "sage" || s.glassBg === "custom" ? s.glassBg : "aurora";
}

/** 方案 key → 定义（未知回落素笺） */
export function presetDef(key: ThemePreset): ThemePresetDef {
  return THEME_PRESETS.find((p) => p.key === key) ?? THEME_PRESETS[0]!;
}

/** 方案 → 设置补丁（未知名回落素笺，等同出厂） */
export function presetPatch(key: unknown): ThemePresetDef["patch"] {
  const hit =
    typeof key === "string" ? THEME_PRESETS.find((p) => p.key === key) : undefined;
  return hit?.patch ?? THEME_PRESETS[0]!.patch;
}
