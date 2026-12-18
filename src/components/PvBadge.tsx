// 主窗预览界面入口胶囊（2026-12-18 多窗格预览界面改造）：预览界面窗存活
// 时渲染——fixed 右下角小胶囊（AppWindow 图标 + 「预览」），点击弹应用菜单
// = 布局预设快速切换（16 预设子菜单，"pv-preset" 事件定点发往预览界面，
// PvWindowApp 监听套用）+ 关闭预览界面。计数语义 = 界面开关（windowCount
// 0/1，"pv-changed" 事件）。浮离画布 → 强霜家族成员（穿透病口径）。
import type { MouseEvent } from "react";
import { emitTo } from "@tauri-apps/api/event";
import { AppWindow } from "lucide-react";

import { PRESET_LIST } from "../lib/layoutTree";
import { t } from "../lib/i18n";
import { api } from "../lib/ipc";
import { DENSITY } from "../lib/tokens";
import { usePreview } from "../stores/preview";
import { useUi } from "../stores/ui";
import { AppIcon } from "./AppIcon";

export function PvBadge() {
  const count = usePreview((s) => s.windowCount);
  if (count <= 0) return null;

  const openMenu = (e: MouseEvent) => {
    useUi.getState().openMenu(
      [
        {
          label: t("布局预设"),
          sub: PRESET_LIST.map((p) => ({
            label: t(p.label),
            action: () =>
              void emitTo("pv-main", "pv-preset", p.id).catch(() => undefined),
          })),
        },
        { sep: true },
        {
          label: t("关闭预览界面"),
          action: () =>
            void api.pvClose().catch((err) => useUi.getState().toast(String(err), "error")),
        },
      ],
      e.clientX,
      e.clientY,
    );
  };

  return (
    <button
      className="np-pvbadge"
      data-tip={t("预览界面：布局切换 / 关闭")}
      onClick={openMenu}
    >
      <AppIcon icon={AppWindow} size={DENSITY.iconSm} />
      <span className="np-pvbadge-n">{t("预览")}</span>
    </button>
  );
}
