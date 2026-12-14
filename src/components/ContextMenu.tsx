import { useLayoutEffect, useRef, useState } from "react";
import { Menu, MenuDivider, MenuItem } from "@blueprintjs/core";

import { DENSITY } from "../lib/tokens";
import { clampMenuPos } from "../lib/contextMenu";
import { useUi, type MenuItem as UiMenuItem } from "../stores/ui";
import { t } from "../lib/i18n";

function renderItems(items: UiMenuItem[], close: () => void) {
  return items.map((item, i) => {
    if (item.sep) return <MenuDivider key={i} />;
    return (
      <MenuItem
        key={i}
        text={t(item.label ?? "")}
        disabled={item.disabled}
        intent={item.danger ? "danger" : undefined}
        // 子菜单飞出层走玻璃脸（np-ctx-pop = index.css 右键菜单「霜」方案作用域）。
        // usePortal:true 必须显式覆写——Blueprint v6 子菜单默认 usePortal:false
        // 内联在菜单 ul 里，靠 position:fixed 定位；玻璃卡片的 backdrop-filter
        // 会成为 fixed 后代的包含块，子菜单被夹进菜单滚动区（出现滚动条且本体
        // 被裁剪）。portal 渲染后定位脱离玻璃祖先，飞出层悬浮于全应用之上
        popoverProps={{ popoverClassName: "np-ctx-pop", usePortal: true }}
        onClick={() => {
          if (item.sub) return;
          item.action?.();
          close();
        }}
      >
        {item.sub ? renderItems(item.sub, close) : undefined}
      </MenuItem>
    );
  });
}

/** 右键菜单：定位与关闭由 ui store 管理，渲染交给 Blueprint Menu（AGENTS.md 弹层规范）
 *
 *  落点钳制用渲染后实测尺寸（clampMenuPos，lib/contextMenu.ts）：旧实现按
 *  items.length × 行高估高，长定制菜单估高超视口时 y 被钳成负数、菜单头部
 *  飞出窗顶（2026-12-04 用户实拍反馈）。超高菜单先按视口高减上下边距限高
 *  滚动（Explorer 口径），钳制取限高后的实际高度——首帧按锚点原样落位供量测，
 *  layout effect 在绘制前校正完成，无闪跳 */
export function ContextMenu() {
  const menu = useUi((s) => s.menu);
  const close = useUi((s) => s.closeMenu);
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; maxH: number } | null>(null);

  useLayoutEffect(() => {
    if (!menu) {
      setPos(null);
      return;
    }
    const el = boxRef.current;
    if (!el) return;
    const maxH = window.innerHeight - DENSITY.menuEdge * 2;
    const r = el.getBoundingClientRect();
    const { x, y } = clampMenuPos(
      menu.x,
      menu.y,
      Math.ceil(r.width),
      Math.min(Math.ceil(r.height), maxH),
      window.innerWidth,
      window.innerHeight,
      DENSITY.menuEdge,
    );
    setPos({ x, y, maxH });
  }, [menu]);

  if (!menu) return null;

  return (
    <>
      {/* 层级契约（2026-12-13 修复右键菜单被「窗格临时放大」遮挡）：mask 90 /
          菜单 95 = 高于放大窗格 80（放大态内右键必须可见可点），仍低于
          bp6-overlay 100（对话框/门户弹层压过菜单，与既有浮层序一致）。
          np-ctx-mask = JS 查询钩子（Pane 搜索外点退出豁免：按下 mask 关菜单
          属菜单自身交互，不退搜索；离散事件下菜单已同步关闭，store 判不到） */}
      <div
        className="np-ctx-mask fixed inset-0 z-[90]"
        onMouseDown={close}
        onContextMenu={(e) => {
          e.preventDefault();
          close();
        }}
      />
      {/* np-ctx = 玻璃拟态作用域（index.css「霜」方案），只承载右键菜单 */}
      <div
        ref={boxRef}
        className="fixed z-[95] np-ctx"
        style={{ left: pos ? pos.x : menu.x, top: pos ? pos.y : menu.y }}
      >
        {/* 超视口高的长菜单限高滚动：overflow 收在玻璃卡（.bp6-menu）本体，
            圆角/投影不破；子菜单已 portal（np-ctx-pop）不受滚动区夹裁 */}
        <Menu style={pos ? { maxHeight: pos.maxH, overflowY: "auto" } : undefined}>
          {renderItems(menu.items, close)}
        </Menu>
      </div>
    </>
  );
}
