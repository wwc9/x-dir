// 「定位到条目」编排（活动窗格标签）：导航到条目所在目录 → 选中 → 滚动到可见。
// 全盘搜索（右键「打开所在文件夹」/ Ctrl+Enter / 预览头定位钮）与快速预览共用，
// 单点收敛跨列表 reveal 的时序口径：同目录条目已在内存直定位；跨目录 navigate
// 会清空选中，须在其后立即置选（选中先行，不依赖分页加载）。
import type { FileEntry } from "./ipc";
import { normKey, parentPath } from "./path";
import { getList } from "./listRegistry";
import { currentPath, dfsPanes } from "./layoutTree";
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

/** 任务收尾定位的落点窗格选取（纯函数，配 vitest）：优先全部「正在浏览目标
 *  目录」的窗格标签（在哪落文件哪定位，不动其他窗格）；没有任何窗格在浏览时
 *  导航活动窗格过去。路径键归一经 normKey（大小写不敏感 + 尾反斜杠两态），
 *  空目标目录恒不定位 */
export function pickRevealTabIds(
  tabs: { id?: string; path: string | null }[],
  destDir: string,
  activeTabId: string | null,
): string[] {
  if (!destDir) return [];
  const dest = normKey(destDir);
  const viewers = tabs
    .filter((t) => t.id != null && t.path != null && normKey(t.path) === dest)
    .map((t) => t.id as string);
  if (viewers.length) return viewers;
  return activeTabId ? [activeTabId] : [];
}

/** 压缩/解压任务收尾的窗格定位（2026-12-16 用户需求「成功之后窗格直接定位到
 *  结果文件」）：后端 JobDone.items 回传产物路径（zip = 输出包、解压 = 包目录/
 *  旁写文件），正在浏览目标目录的窗格整组置选并滚动定位；无窗格浏览时导航
 *  活动窗格过去。多产物 = 全部置选，首个滚动到可见 */
export function revealJobOutputs(destDir: string, outputs: string[]): void {
  if (!destDir || !outputs.length) return;
  const layout = useLayout.getState();
  const tree = layout.tree;
  if (!tree) return;
  const activePane = layout.activePane();
  const activeTabId = activePane?.tabs[activePane.activeTab]?.id ?? null;
  const tabs = dfsPanes(tree).map((p) => ({
    id: p.tabs[p.activeTab]?.id,
    path: currentPath(p),
  }));
  const panes = usePanes.getState();
  const first = outputs[0];
  for (const tabId of pickRevealTabIds(tabs, destDir, activeTabId)) {
    // 已在该目录时 navigate 自动 no-op（不产生重复历史）
    panes.navigate(tabId, destDir);
    panes.setSelected(tabId, outputs, first);
    const l = getList(tabId);
    if (l?.getSnapshot().entries.some((e) => outputs.includes(e.path))) {
      l.revealEntry(first);
    } else {
      pollRevealEntry(tabId, first);
    }
  }
}
