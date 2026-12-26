// 主题方案（2026-12-26 用户需求「对主题进行统一管理，不用磨玻璃和界面风格作为
// 一个单独切换项目，直接提供现成的主题方案…每个主题提供预览」）：把「界面风格
// 皮肤」「窗口毛玻璃」「背景图案」三个独立设置项收编为一份现成方案名单——
// 素笺（不开磨砂的出厂外观）/ 极光 / 鼠尾草 / 蓝图 / 自定义图片。
// 方案不另存字段：由上述三个设置**派生**（resolveThemePreset），性能预设、
// 配置导入、顶栏快捷面板照旧写同一份设置，方案高亮恒与实际一致、无同步问题；
// 点选方案 = 原子写入该方案的设置补丁（presetPatch）。
import type { GlassBg } from "./ipc";
import { resolveSkin, type Skin } from "./skin";

export type ThemePreset = "plain" | "aurora" | "sage" | "blueprint" | "custom";

export interface ThemePresetDef {
  key: ThemePreset;
  /** 方案名（中文源串，经 t() 翻译） */
  label: string;
  /** 一句话说明（卡片下方的当前方案说明行 + 悬浮提示） */
  desc: string;
  /** 选中该方案时原子写入的设置；未列出的字段不动 */
  patch: { skin?: Skin; windowGlass?: "off" | "on"; glassBg?: GlassBg };
}

export const THEME_PRESETS: ThemePresetDef[] = [
  {
    key: "plain",
    label: "素笺",
    desc: "出厂外观：浅灰画布 + 纸白卡片，不开磨砂",
    // 只关磨砂，背景图案值原样保留（切回磨砂方案 / 顶栏开关时回到原图案）
    patch: { skin: "default", windowGlass: "off" },
  },
  {
    key: "aurora",
    label: "极光",
    desc: "磨砂玻璃 + 极光渐变（白云带 / 天空蓝 / 橙浪 / 珊瑚粉）",
    patch: { skin: "default", windowGlass: "on", glassBg: "aurora" },
  },
  {
    key: "sage",
    label: "鼠尾草",
    desc: "磨砂玻璃 + 鼠尾草渐变（鼠尾草绿 / 暖沙 / 骨白）",
    patch: { skin: "default", windowGlass: "on", glassBg: "sage" },
  },
  {
    key: "blueprint",
    label: "蓝图",
    desc: "工程图纸线框风：面板只有线、选中 = 红铅笔斜线（深色晒图蓝 / 浅色白图）",
    // 蓝图与磨砂互斥（lib/skin.glassEffective）：磨砂开关值保留待切回，图案不动
    patch: { skin: "blueprint" },
  },
  {
    key: "custom",
    label: "自定义图片",
    desc: "磨砂玻璃 + 本机图片作画布",
    patch: { skin: "default", windowGlass: "on", glassBg: "custom" },
  },
];

/** 由当前设置派生命中的方案：蓝图皮肤优先（磨砂在皮肤下暂停，开关值不作数）→
 *  磨砂关 = 素笺 → 磨砂开按图案（custom / sage；aurora 与历史脏值回落极光） */
export function resolveThemePreset(s: {
  skin: unknown;
  windowGlass: unknown;
  glassBg: unknown;
}): ThemePreset {
  if (resolveSkin(s.skin) === "blueprint") return "blueprint";
  if (s.windowGlass !== "on") return "plain";
  return s.glassBg === "sage" || s.glassBg === "custom" ? s.glassBg : "aurora";
}

/** 方案 → 设置补丁（未知名回落素笺，等同出厂） */
export function presetPatch(key: unknown): ThemePresetDef["patch"] {
  const hit =
    typeof key === "string" ? THEME_PRESETS.find((p) => p.key === key) : undefined;
  return hit?.patch ?? THEME_PRESETS[0]!.patch;
}
