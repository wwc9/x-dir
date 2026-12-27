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

/** 80ms 轮询到列表就绪即下发定位（3s 未就绪放弃——保留选中态由状态条提示）。
 *  条目已在已加载页 = 当场选中滚动；不在（新标签首页未到 / 大目录靠后条目）=
 *  列表自己向后端查分页序号、滚到目标页，条目到达后复置选中并居中——此前只在
 *  已加载页里找，找不到 3s 后静默放弃，靠后条目的定位必丢（2026-12-27 修复）。
 *  调用方负责先置选（选中先行）；CLI 桥（cliBridge.revealInTab）与搜索定位共用
 *  同一时序口径，防两份拷贝漂移 */
export function pollRevealEntry(tabId: string, path: string): void {
  const t0 = Date.now();
  const timer = window.setInterval(() => {
    const l = getList(tabId);
    if (!l) {
      if (Date.now() - t0 > 3000) window.clearInterval(timer);
      return;
    }
    l.revealEntry(path);
    // 受理即收（列表已同步置选）；未受理 = 列表处理器仍是换目录前的旧代，下一拍重试
    if (
      usePanes.getState().tabs[tabId]?.selected.includes(path) ||
      Date.now() - t0 > 3000
    ) {
      window.clearInterval(timer);
    }
  }, 80);
}

/** 置选 + 随分页到达补滚动（「选中先行」口径单点收敛）：revealInActivePane 跨
 *  目录分支与上行锚定（upRevealInTab / ascendToInTab）共用，防两份拷贝漂移 */
export function selectRevealInTab(tabId: string, path: string): void {
  usePanes.getState().setSelected(tabId, [path], path);
  pollRevealEntry(tabId, path);
}

/** 上行锚点选取（纯函数，配 vitest）：to 为 from 的祖先时返回 to 的直接子
 *  文件夹（原路径上从 to 通往 from 的那一段，如 D:\a\b\c 点面包屑 D:\ → 锚定
 *  D:\a）；非祖先（无关路径 / 目标更深层级 / 原地）返回 null 不锚定。逐级
 *  parentPath 上溯 + normKey 归一比对（大小写/尾反斜杠两态） */
export function upRevealTarget(from: string, to: string): string | null {
  let cur = from;
  for (;;) {
    const parent = parentPath(cur);
    if (!parent) return null;
    if (normKey(parent) === normKey(to)) return cur;
    cur = parent;
  }
}

/** 「返回上一级」上行 + 锚定出发文件夹（2026-12-22 用户需求「回到上一级时上一
 *  级文件夹要在视图中展示出来」，Explorer 同款）：上行未发生（盘符根/此电脑
 *  等伪路径）不动选中；上行后导航的选中处理（记忆恢复/清空）被出发文件夹
 *  覆盖——视图锚点 = 刚离开的文件夹。工具栏上行钮 / Backspace / Alt+↑ /
 *  空白双击上行统一走此收口 */
export function upRevealInTab(tabId: string): void {
  const panes = usePanes.getState();
  const from = panes.currentPathOf(tabId);
  if (!from) return;
  panes.up(tabId);
  const to = panes.currentPathOf(tabId);
  if (!to || normKey(to) === normKey(from)) return;
  selectRevealInTab(tabId, from);
}

/** 上行导航统一收口（面包屑点祖先段 / 地址栏输入祖先路径 / 错误态「返回上一
 *  级」逃生口）：navigate 到目标 + 原路径上目标的直接子文件夹置选滚动（无
 *  祖先关系 = 纯导航不锚定，下行/换盘不受扰） */
export function ascendToInTab(tabId: string, from: string, to: string): void {
  usePanes.getState().navigate(tabId, to);
  const anchor = upRevealTarget(from, to);
  if (anchor) selectRevealInTab(tabId, anchor);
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
  selectRevealInTab(tabId, entry.path);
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
