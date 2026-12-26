// 主题方案预览卡（2026-12-26 用户需求「对主题进行统一管理，不用磨玻璃和界面风格
// 作为一个单独切换项目，直接提供现成的主题方案…每个主题提供预览」）：外观页
// 「主题方案」行。每张卡 = 迷你窗格示意图（顶栏条 + 左右两窗格，左窗格第二条为
// 选中行）画在方案自己的画布上，卡下方案名，当前方案高亮。方案名单与派生单源
// lib/themePreset.ts，样式单源 index.css「主题方案预览卡」段。
// applyThemePreset / pickGlassBgImage 同时供顶栏「显示与外观」快捷面板使用。
import { convertFileSrc } from "@tauri-apps/api/core";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { ImagePlus } from "lucide-react";
import type { CSSProperties } from "react";

import { t, useT } from "../lib/i18n";
import { THEME_PRESETS, presetPatch, resolveThemePreset, type ThemePreset } from "../lib/themePreset";
import { DENSITY } from "../lib/tokens";
import { useSettings } from "../stores/settings";
import { AppIcon } from "./AppIcon";

/** 选磨砂背景图片（2026-12-18 从「选择图片」钮提取共用；2026-12-26 随主题方案
 *  改造从 SettingsPanel 提到模块级）：选「自定义图片」方案且尚未选图时自动唤起
 *  （用户反馈选完图案全白还找不到选图入口），取消 = 不改动，停留极光回退画布
 *  可稍后再选 */
export async function pickGlassBgImage(): Promise<void> {
  const sel = await openFileDialog({
    title: t("选择背景图片"),
    multiple: false,
    directory: false,
    filters: [
      {
        name: t("图片"),
        extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"],
      },
    ],
  });
  if (typeof sel === "string") {
    // 蒙版浓度原值一并回写（沿用 2026-12-18 起的写法）
    const st = useSettings.getState();
    st.update({ glassBgCustom: sel, glassBgVeil: st.glassBgVeil });
  }
}

/** 应用主题方案（预览卡 / 顶栏快捷面板共用）：原子写入方案补丁；自定义图片
 *  而尚未选图 → 立即唤起选图器（取消 = 停留该方案，画布回落极光基座） */
export function applyThemePreset(key: ThemePreset): void {
  const st = useSettings.getState();
  st.update(presetPatch(key));
  if (key === "custom" && !st.glassBgCustom) void pickGlassBgImage();
}

/** 方案卡组（外观页；宿主为 SetRow.np-set-wrap，卡组与说明行各占整行） */
export function ThemePresetCards() {
  const t = useT();
  const s = useSettings();
  const cur = resolveThemePreset(s);
  const curDef = THEME_PRESETS.find((p) => p.key === cur) ?? THEME_PRESETS[0]!;
  // 磨砂方案才有参数组：提示往下方「毛玻璃参数」调
  const hasGlassParams = cur === "aurora" || cur === "sage" || cur === "custom";
  return (
    <>
      <div className="np-theme-cards" role="radiogroup" aria-label={t("主题方案")}>
        {THEME_PRESETS.map((p) => {
          const on = p.key === cur;
          const customImg = p.key === "custom" ? s.glassBgCustom : "";
          return (
            <button
              key={p.key}
              type="button"
              role="radio"
              aria-checked={on}
              className={on ? "np-theme-card is-on" : "np-theme-card"}
              data-preset={p.key}
              data-tip={t(p.desc)}
              onClick={() => applyThemePreset(p.key)}
            >
              <span
                className={customImg ? "np-theme-prev" : p.key === "custom" ? "np-theme-prev is-empty" : "np-theme-prev"}
                aria-hidden="true"
                style={customImg ? ({ backgroundImage: `url("${convertFileSrc(customImg)}")` } as CSSProperties) : undefined}
              >
                <i className="np-tp-bar" />
                <i className="np-tp-pane np-tp-a">
                  <i className="np-tp-line" />
                  <i className="np-tp-line np-tp-sel" />
                  <i className="np-tp-line" />
                </i>
                <i className="np-tp-pane np-tp-b">
                  <i className="np-tp-line" />
                  <i className="np-tp-line" />
                </i>
                {p.key === "custom" && !customImg && (
                  <AppIcon icon={ImagePlus} size={DENSITY.iconSm} className="np-tp-empty-ic" />
                )}
              </span>
              <span className="np-theme-name">{t(p.label)}</span>
            </button>
          );
        })}
      </div>
      <div className="np-theme-desc">
        {t(curDef.desc)}
        {hasGlassParams ? " · " + t("模糊 / 霜面等参数在下方「毛玻璃参数」中调整") : null}
      </div>
    </>
  );
}
