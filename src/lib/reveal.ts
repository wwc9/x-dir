// 「定位到条目」编排（活动窗格标签）：导航到条目所在目录 → 选中 → 滚动到可见。
// 全盘搜索（右键「打开所在文件夹」/ Ctrl+Enter / 预览头定位钮）与快速预览共用，
// 单点收敛跨列表 reveal 的时序口径：同目录条目已在内存直定位；跨目录 navigate
// 会清空选中，须在其后立即置选（选中先行，不依赖分页加载）。
import type { FileEntry } from "./ipc";
import { parentPath } from "./path";
import { getList } from "./listRegistry";
import { useLayout } from "../stores/layout";
import { usePanes } from "../stores/panes";

/** 80ms 轮询条目随分页到达后补滚动定位；大目录里目标可能不在已加载页，3s 未到
 *  放弃——保留选中态由状态条提示。调用方负责先置选（选中先行）；CLI 桥
 *  （cliBridge.revealInTab）与搜索定位共用同一时序口径，防两份拷贝漂移 */
export function pollRevealEntry(tabId: string, path: string): void {
  const t0 = Date.now();
  const timer = window.setInterval(() => {
    const l = getList(tabId);
    if (l?.getSnapshot().entries.some((e) => e.path === path)) {
      window.clearInterval(timer);
      l!.revealEntry(path);
    } else if (Date.now() - t0 > 3000) {
      window.clearInterval(timer);
    }
  }, 80);
}

/** 在活动窗格标签中定位条目：所在目录已打开 = 直接选中并滚动到可见；否则先
 *  导航再选中先行，条目随分页到达后补滚动定位 */
export function revealInActivePane(entry: FileEntry): void {
  const parent = parentPath(entry.path);
  if (!parent) return;
  const pane = useLayout.getState().activePane();
  const tabId = pane?.tabs[pane.activeTab]?.id;
  if (!tabId) return;
  // 已在该目录时 navigate 自动 no-op（不产生重复历史）
  usePanes.getState().navigate(tabId, parent);
  const cur = getList(tabId);
  if (cur?.getSnapshot().entries.some((e) => e.path === entry.path)) {
    cur.revealEntry(entry.path);
    return;
  }
  usePanes.getState().setSelected(tabId, [entry.path], entry.path);
  pollRevealEntry(tabId, entry.path);
}
