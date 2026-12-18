// 主窗预览窗计数胶囊（2026-12-18 优化建议落地「进程代价可感知 + 一键排列」）：
// 仅存活独立预览窗 > 0 时渲染——fixed 右下角小胶囊（AppWindow 图标 + ×N），
// 点击弹应用菜单（平铺 / 层叠 / 全部关闭，Rust 批量排列三命令）；计数 =
// preview store windowCount（"pv-changed" 事件维护，Rust 注册表口径）。
// 浮离画布 → glasswin 下入强霜家族（frostFamily 审计名单同批收录，穿透病口径）。
import type { MouseEvent } from "react";
import { AppWindow } from "lucide-react";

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
          label: t("平铺"),
          action: () =>
            void api
              .pvTile()
              .catch((err) => useUi.getState().toast(String(err), "error")),
        },
        {
          label: t("层叠"),
          action: () =>
            void api
              .pvCascade()
              .catch((err) => useUi.getState().toast(String(err), "error")),
        },
        { sep: true },
        {
          label: t("全部关闭"),
          action: () =>
            void api
              .pvCloseAll()
              .catch((err) => useUi.getState().toast(String(err), "error")),
        },
      ],
      e.clientX,
      e.clientY,
    );
  };

  return (
    <button
      className="np-pvbadge"
      data-tip={t("预览窗排列：平铺 / 层叠 / 全部关闭")}
      onClick={openMenu}
    >
      <AppIcon icon={AppWindow} size={DENSITY.iconSm} />
      <span className="np-pvbadge-n">×{count}</span>
    </button>
  );
}
