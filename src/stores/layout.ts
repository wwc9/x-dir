import { create } from "zustand";

import {
  applyPreset,
  closePane,
  dfsPanes,
  mkTab,
  movePaneBeside as treeMoveBeside,
  moveTab as treeMoveTab,
  type PaneSide,
  reorderTab as treeReorderTab,
  paneIds,
  setPaneColWidths as treeSetPaneColWidths,
  setPanePvDock as treeSetPanePvDock,
  setPanePvDockW as treeSetPanePvDockW,
  setSizes as treeSetSizes,
  splitPane,
  swapPanes as treeSwapPanes,
  updatePane,
  updateTab,
  type LayoutNode,
  type PaneNode,
  type Preset,
  type SplitDir,
} from "../lib/layoutTree";
import { THIS_PC } from "../lib/ipc";
import { useHistory } from "./history";
import { clampPvDockW } from "../lib/columns";

interface LayoutStore {
  tree: LayoutNode | null;
  activePaneId: string | null;
  /** 复制/移动到窗格的"目标窗格"记忆（源窗格 id → 上次选过的目标 id，会话级）；
   *  Ctrl+Shift+C/X 直达该目标，未记忆时回落 DFS 序首个其他窗格 */
  paneTargets: Record<string, string>;
  init(tree: LayoutNode): void;
  setActive(paneId: string): void;
  activePane(): PaneNode | null;
  activeTabId(): string | null;
  activePath(): string;
  /** 源窗格的传输目标窗格：显式记忆优先，否则 DFS 序首个其他窗格 */
  paneTargetOf(paneId: string): string | null;
  setPaneTarget(fromPaneId: string, toPaneId: string): void;
  split(dir: SplitDir): string | null;
  /** 分裂：返回新建窗格 id（调用方据此播入场动效；原窗格仍在返回 null——
   *  无法分裂时同样 null） */
  splitAt(paneId: string, dir: SplitDir): string | null;
  /** 交换两窗格位置（互换 tabs/activeTab）；活动焦点留在发起方 a */
  exchangePanes(a: string, b: string): void;
  /** 移动窗格到目标窗格指定侧（拖到四边落点，2026-12-19 与预览窗格同语
   *  义）：树重构插入邻位（movePaneBeside 纯函数），活动焦点跟随移动格 */
  moveBeside(draggedId: string, targetId: string, side: PaneSide): void;
  close(paneId: string): void;
  preset(p: Preset): void;
  /** 新标签：缺省继承本窗格当前路径（无标签时回落"此电脑"） */
  newTab(paneId: string, path?: string): void;
  /** 复制标签：在原位后插入同路径新标签并激活 */
  duplicateTab(paneId: string, tabIndex: number): void;
  closeTab(paneId: string, tabIndex: number): void;
  /** 关闭除 keepIndex 外的全部标签（右键菜单） */
  closeOtherTabs(paneId: string, keepIndex: number): void;
  /** 关闭 fromIndex 及其右侧的全部标签（右键菜单） */
  closeTabsRight(paneId: string, fromIndex: number): void;
  moveTab(fromPaneId: string, tabIndex: number, toPaneId: string): void;
  /** 窗格内标签重排（指针拖拽排序落位，2026-11-27） */
  reorderTab(paneId: string, fromIdx: number, toIdx: number): void;
  activateTab(paneId: string, tabIndex: number): void;
  setTabPath(tabId: string, path: string): void;
  /** 标签级排序/视图持久（2026-11-27 审查修复）：panes.setView/setSort 收口
   *  同步写树——Tab 字段随工作区树落盘，重启/方案重建后不再回全局默认 */
  setTabSort(
    tabId: string,
    sort: { key: "name" | "mtime" | "size" | "type"; dir: "asc" | "desc" },
  ): void;
  setTabViewMode(tabId: string, viewMode: "details" | "list" | "grid"): void;
  /** 标签级「按日期分组」显式偏好（2027-01-01，随工作区树持久化）：
   *  undefined = 未表态（按当前路径自动——下载文件夹默认开） */
  setTabGroupDates(tabId: string, groupDates?: boolean): void;
  setSizes(splitId: string, sizes: number[]): void;
  /** 窗格级列宽（每窗格独立，随工作区树持久化；拖拽中只写内存树，
   *  「上次会话」1s 防抖自动保存兜底落盘） */
  setPaneColWidths(paneId: string, colWidths: PaneNode["colWidths"]): void;
  /** 窗格级预览停靠栏开关（2026-12-07，随工作区树持久化） */
  setPanePvDock(paneId: string, pvDock: boolean): void;
  /** 窗格级预览停靠栏宽（每窗格独立，随工作区树持久化；拖拽中实时写树，
   *  「上次会话」1s 防抖自动保存兜底落盘，同窗格列宽口径）。max = 动态上限
   *  （拖拽起点实测窗格宽 80%），缺省回落绝对上限 560 */
  setPanePvDockW(paneId: string, w: number, max?: number): void;
  /** 恢复最近关闭的标签（Ctrl+Shift+T；栈空返回 false 不动作）。
   *  在当前活动窗格末尾新开并激活；可重复按依次恢复更早关闭的 */
  reopenClosedTab(): boolean;
}

/** 已关闭标签路径栈（会话级，不持久化；浏览器 Ctrl+Shift+T 语义）。
 *  关闭标签/关闭其他/关闭右侧/关闭窗格四处收口统一入栈，栈顶 = 最近关闭 */
const CLOSED_TABS_MAX = 50;
let closedTabs: string[] = [];

function recordClosedTabPaths(paths: string[]): void {
  for (const p of paths) {
    if (!p) continue;
    closedTabs.unshift(p);
  }
  if (closedTabs.length > CLOSED_TABS_MAX) closedTabs.length = CLOSED_TABS_MAX;
}

export const useLayout = create<LayoutStore>()((set, get) => ({
  tree: null,
  activePaneId: null,
  paneTargets: {},

  init(tree) {
    // 新会话：关闭标签栈一并清空（测试经 init 复位，免跨用例残留）
    closedTabs = [];
    set({ tree, activePaneId: dfsPanes(tree)[0]?.id ?? null });
  },

  setActive(paneId) {
    set({ activePaneId: paneId });
  },

  activePane() {
    const { tree, activePaneId } = get();
    if (!tree || !activePaneId) return null;
    return dfsPanes(tree).find((p) => p.id === activePaneId) ?? null;
  },

  activeTabId() {
    const p = get().activePane();
    return p?.tabs[p.activeTab]?.id ?? null;
  },

  activePath() {
    const p = get().activePane();
    return p?.tabs[p.activeTab]?.path ?? THIS_PC;
  },

  split(dir) {
    const { activePaneId } = get();
    if (activePaneId) return get().splitAt(activePaneId, dir);
    return null;
  },

  splitAt(paneId, dir) {
    const { tree } = get();
    if (!tree) return null;
    const before = paneIds(tree);
    const next = splitPane(tree, paneId, dir);
    const newPane = paneIds(next).find((id) => !before.includes(id));
    set({ tree: next, activePaneId: newPane ?? paneId });
    return newPane ?? null;
  },

  moveBeside(draggedId, targetId, side) {
    const { tree } = get();
    if (!tree) return;
    const next = treeMoveBeside(tree, draggedId, targetId, side);
    if (next === tree) return;
    set({
      tree: next,
      activePaneId: dfsPanes(next).some((p) => p.id === draggedId) ? draggedId : get().activePaneId,
    });
  },

  exchangePanes(a, b) {
    const { tree } = get();
    if (!tree) return;
    const next = treeSwapPanes(tree, a, b);
    if (next === tree) return;
    // 活动焦点留在发起方：用户视角是"我的窗格换到了对方的内容"
    set({ tree: next, activePaneId: a });
  },

  close(paneId) {
    const { tree } = get();
    if (!tree) return;
    if (dfsPanes(tree).length <= 1) return; // 根唯一窗格禁止关闭
    const before = dfsPanes(tree).map((p) => p.id);
    const idx = before.indexOf(paneId);
    const victim = dfsPanes(tree).find((p) => p.id === paneId);
    const next = closePane(tree, paneId);
    const after = dfsPanes(next);
    // 关窗格 = 其全部标签一并关闭：逆序入栈（栈顶 = 末位标签，Ctrl+Shift+T 逐个恢复）
    if (victim) recordClosedTabPaths([...victim.tabs].reverse().map((t) => t.path));
    set({
      tree: next,
      activePaneId: after[Math.min(Math.max(idx, 0), after.length - 1)]?.id ?? null,
    });
  },

  preset(p) {
    const { tree } = get();
    if (!tree) return;
    const next = applyPreset(tree, p);
    set({ tree: next, activePaneId: dfsPanes(next)[0]?.id ?? null });
  },

  paneTargetOf(paneId) {
    const { tree, paneTargets } = get();
    if (!tree) return null;
    const others = dfsPanes(tree).filter((p) => p.id !== paneId);
    if (!others.length) return null;
    const explicit = paneTargets[paneId];
    if (explicit && others.some((p) => p.id === explicit)) return explicit;
    return others[0].id;
  },

  setPaneTarget(fromPaneId, toPaneId) {
    set((s) => ({ paneTargets: { ...s.paneTargets, [fromPaneId]: toPaneId } }));
  },

  newTab(paneId, path) {
    const { tree } = get();
    if (!tree) return;
    const pane = dfsPanes(tree).find((p) => p.id === paneId);
    // 缺省继承当前路径（分裂窗格同语义）；无标签回落"此电脑"
    const dest =
      path ?? pane?.tabs[pane.activeTab]?.path ?? THIS_PC;
    // 浏览历史补记（CLI --get-recent-folders 数据源，2026-12-07）：中键/导航树
    // 「新标签打开」等不经 navigate 的新标签路径在此收口；连续重复由 record 去重
    if (dest !== THIS_PC) useHistory.getState().record(dest);
    set({
      tree: updatePane(tree, paneId, (p) => ({
        ...p,
        tabs: [...p.tabs, mkTab(dest)],
        activeTab: p.tabs.length,
      })),
      activePaneId: paneId,
    });
  },

  duplicateTab(paneId, tabIndex) {
    const { tree } = get();
    if (!tree) return;
    const pane = dfsPanes(tree).find((p) => p.id === paneId);
    const src = pane?.tabs[tabIndex];
    if (!pane || !src) return;
    set({
      tree: updatePane(tree, paneId, (p) => {
        const tabs = [...p.tabs.slice(0, tabIndex + 1), mkTab(src.path), ...p.tabs.slice(tabIndex + 1)];
        return { ...p, tabs, activeTab: tabIndex + 1 };
      }),
      activePaneId: paneId,
    });
  },

  closeTab(paneId, tabIndex) {
    const { tree } = get();
    if (!tree) return;
    const pane = dfsPanes(tree).find((p) => p.id === paneId);
    if (!pane) return;
    if (pane.tabs.length <= 1) {
      if (dfsPanes(tree).length <= 1) {
        // 唯一窗格的唯一标签：导航到"此电脑"而非关闭（导航语义，不入关闭栈）
        set({
          tree: updatePane(tree, paneId, (p) => ({
            ...p,
            tabs: p.tabs.map((t, i) => (i === 0 ? { ...t, path: THIS_PC } : t)),
          })),
        });
      } else {
        get().close(paneId);
      }
      return;
    }
    recordClosedTabPaths([pane.tabs[tabIndex]?.path ?? ""]);
    set({
      tree: updatePane(tree, paneId, (p) => {
        const tabs = p.tabs.filter((_, i) => i !== tabIndex);
        // 与 layoutTree.moveTab 同语义：关掉活动标签左侧的标签时活动索引同步减一，
        // 否则活动焦点跳到右侧相邻标签
        const activeTab =
          p.activeTab > tabIndex ? p.activeTab - 1 : Math.min(p.activeTab, tabs.length - 1);
        return { ...p, tabs, activeTab };
      }),
    });
  },

  closeOtherTabs(paneId, keepIndex) {
    const { tree } = get();
    if (!tree) return;
    const pane = dfsPanes(tree).find((p) => p.id === paneId);
    const keep = pane?.tabs[keepIndex];
    if (!pane || !keep) return;
    recordClosedTabPaths(
      pane.tabs.filter((_, i) => i !== keepIndex).reverse().map((t) => t.path),
    );
    set({
      tree: updatePane(tree, paneId, (p) => ({
        ...p,
        tabs: [keep],
        activeTab: 0,
      })),
    });
  },

  closeTabsRight(paneId, fromIndex) {
    const { tree } = get();
    if (!tree) return;
    const pane = dfsPanes(tree).find((p) => p.id === paneId);
    if (pane) {
      recordClosedTabPaths(
        pane.tabs.slice(fromIndex + 1).reverse().map((t) => t.path),
      );
    }
    set({
      tree: updatePane(tree, paneId, (p) => {
        const tabs = p.tabs.slice(0, fromIndex + 1);
        return { ...p, tabs, activeTab: Math.min(p.activeTab, tabs.length - 1) };
      }),
    });
  },

  moveTab(fromPaneId, tabIndex, toPaneId) {
    const { tree } = get();
    if (!tree) return;
    const next = treeMoveTab(tree, fromPaneId, tabIndex, toPaneId);
    if (next === tree) return;
    set({ tree: next, activePaneId: toPaneId });
  },

  reorderTab(paneId, fromIdx, toIdx) {
    const { tree } = get();
    if (!tree) return;
    set({ tree: treeReorderTab(tree, paneId, fromIdx, toIdx) });
  },

  activateTab(paneId, tabIndex) {
    const { tree } = get();
    if (!tree) return;
    set({
      tree: updatePane(tree, paneId, (p) => ({ ...p, activeTab: tabIndex })),
      activePaneId: paneId,
    });
  },

  setTabPath(tabId, path) {
    const { tree } = get();
    if (!tree) return;
    set({ tree: updateTab(tree, tabId, (t) => ({ ...t, path })) });
  },

  setTabSort(tabId, sort) {
    const { tree } = get();
    if (!tree) return;
    set({ tree: updateTab(tree, tabId, (t) => ({ ...t, sort })) });
  },

  setTabViewMode(tabId, viewMode) {
    const { tree } = get();
    if (!tree) return;
    set({ tree: updateTab(tree, tabId, (t) => ({ ...t, viewMode })) });
  },

  setTabGroupDates(tabId, groupDates) {
    const { tree } = get();
    if (!tree) return;
    set({ tree: updateTab(tree, tabId, (t) => ({ ...t, groupDates })) });
  },

  setSizes(splitId, sizes) {
    const { tree } = get();
    if (!tree) return;
    // 行主序网格：行边界由根组天然共享，列宽各行独立，无需跨组同步
    set({ tree: treeSetSizes(tree, splitId, sizes) });
  },

  setPaneColWidths(paneId, colWidths) {
    const { tree } = get();
    if (!tree || !colWidths) return;
    set({ tree: treeSetPaneColWidths(tree, paneId, colWidths) });
  },

  setPanePvDock(paneId, pvDock) {
    const { tree } = get();
    if (!tree) return;
    set({ tree: treeSetPanePvDock(tree, paneId, pvDock) });
  },

  setPanePvDockW(paneId, w, max) {
    const { tree } = get();
    if (!tree) return;
    set({ tree: treeSetPanePvDockW(tree, paneId, clampPvDockW(w, max)) });
  },

  reopenClosedTab() {
    const path = closedTabs.shift();
    if (!path) return false;
    const { activePaneId } = get();
    if (!activePaneId) {
      // 无活动窗格（理论不可达）：路径塞回栈顶待下次恢复
      closedTabs.unshift(path);
      return false;
    }
    get().newTab(activePaneId, path);
    return true;
  },
}));
