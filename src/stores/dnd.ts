// V3 OLE 拖拽高亮状态：Rust IDropTarget::DragOver 推送的 CSS 坐标（已节流），
// FileList 订阅后与自身矩形判定是否显示落点高亮。

import { create } from "zustand";

interface DndStore {
  point: { x: number; y: number } | null;
  setPoint(p: { x: number; y: number } | null): void;
  /** 收藏夹外部拖放落点（2026-12-12 用户需求「拖到收藏夹的具体分组」）：
   *  null = 不在收藏卡上；否则 = data-fav-sec 节键（分组名或 "__ungrouped__"
   *  未分组节）——FavoritesCard 订阅后给对应节头挂 drag-over 悬停染 */
  favDrop: string | null;
  setFavDrop(v: string | null): void;
}

export const useDnd = create<DndStore>()((set) => ({
  point: null,
  setPoint(p) {
    set({ point: p });
  },
  favDrop: null,
  setFavDrop(v) {
    set({ favDrop: v });
  },
}));
