// 快捷键速查浮层（2026-12-14 界面友好度批）：Ctrl+/ 随时呼出全部快捷键，
// Esc / 再按 Ctrl+/ / 点空白遮罩关闭。数据与设置 → 快捷键页同一来源
// （lib/shortcuts SHORTCUT_GROUPS，键帽渲染同款 np-kbds/np-kbd 结构）——
// 清单改一处两处同步，不另设速查专用数据。浮层 z 落层级契约 90 档
// （功能库面板同档，见 ui-standards §4.7 浮层层级契约）；glasswin 下入
// 强霜浮层家族（index.css 家族规则 + frostFamily.test.ts 名单锁定）。
import { Fragment } from "react";
import { X } from "lucide-react";

import { SHORTCUT_GROUPS } from "../lib/shortcuts";
import { t } from "../lib/i18n";
import { DENSITY } from "../lib/tokens";
import { useUi } from "../stores/ui";
import { AppIcon } from "./AppIcon";

export function ShortcutSheet() {
  const open = useUi((s) => s.shortcutsOpen);
  if (!open) return null;
  return (
    <div
      className="np-cheatsheet"
      onClick={(e) => {
        // 仅空白遮罩自身关闭；卡片内点击不冒泡
        if (e.target === e.currentTarget) useUi.getState().closeShortcuts();
      }}
    >
      <div className="np-cheatsheet-card">
        <div className="np-cheatsheet-head">
          <span className="np-cheatsheet-title">{t("快捷键速查")}</span>
          <span className="np-cheatsheet-hint">
            <kbd className="np-kbd">Ctrl+/</kbd>
            <kbd className="np-kbd">Esc</kbd>
            <span className="np-cheatsheet-hint-t">{t("呼出 / 关闭")}</span>
          </span>
          <button
            className="np-cheatsheet-close"
            data-tip={t("关闭速查")}
            aria-label={t("关闭速查")}
            onClick={() => useUi.getState().closeShortcuts()}
          >
            <AppIcon icon={X} size={DENSITY.iconSm} />
          </button>
        </div>
        <div className="np-cheatsheet-body">
          {SHORTCUT_GROUPS.map((g) => (
            <section key={g.title} className="np-cheatsheet-group">
              <div className="np-cheatsheet-gtitle">{t(g.title)}</div>
              {g.items.map((it) => (
                <div key={it.id} className="np-cheatsheet-row">
                  <span className="np-cheatsheet-label">{t(it.label)}</span>
                  <span className="np-kbds">
                    {it.keys.map((combo) => (
                      <span key={combo} className="np-kbd-combo">
                        {combo.split("+").map((seg, j) => (
                          <Fragment key={j}>
                            {j > 0 && <span className="np-kbd-plus">+</span>}
                            <kbd className="np-kbd">{seg}</kbd>
                          </Fragment>
                        ))}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
