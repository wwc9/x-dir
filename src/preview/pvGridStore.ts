// 多窗格预览界面自持布局 store（2026-12-18 多窗格预览界面改造）：独立
// WebView 运行时，不与主窗 useLayout 共享——useLayout 与 FileList/listRegistry/
// panes 语义耦合，整体引入会把主窗依赖链拖进 preview 轻量 bundle。布局树
// 操作全部复用 lib/layoutTree 纯函数（swapPanes/closePane/setSizes/applyPreset），
// 窗格内容 = 单标签 tabs[0].path（空串 = 空格），循环队列序位按 path 记账。
import { create } from "zustand";

import type { FileEntry } from "../lib/ipc";
import {
  applyPreset,
  closePane as treeClose,
  dfsPanes,
  mkPane,
  mkTab,
  setSizes as treeSetSizes,
  swapPanes as treeSwap,
  type LayoutNode,
  type Preset,
} from "../lib/layoutTree";
import { planFill } from "../lib/previewLayout";

/** 按预设从零建树并逐格填路径（DFS 序；空串 = 空格）。预览窗格不用
 *  applyPreset 的「复用既有窗格路径 + 此电脑兜底」口径——填充目标恒为命中
 *  文件集；树节点沿用 PaneNode（单标签）形状以复用 swapPanes/closePane 纯函数 */
function buildTree(preset: Preset, paths: string[]): LayoutNode {
  const base = applyPreset(mkPane(""), preset);
  let i = 0;
  const walk = (n: LayoutNode): LayoutNode => {
    if (n.type === "pane") {
      const path = paths[i++] ?? "";
      return { ...n, tabs: [{ ...mkTab(path) }], activeTab: 0 };
    }
    return { ...n, children: n.children.map(walk) };
  };
  return walk(base);
}

/** 布局形状不变，按 DFS 序改写各窗格路径（保留 id/sizes，React 面板不重挂） */
function withPanePaths(tree: LayoutNode, paths: string[]): LayoutNode {
  let i = 0;
  const walk = (n: LayoutNode): LayoutNode => {
    if (n.type === "pane") {
      const path = paths[i++] ?? "";
      return { ...n, tabs: n.tabs.map((t) => (t === n.tabs[0] ? { ...t, path } : t)) };
    }
    return { ...n, children: n.children.map(walk) };
  };
  return walk(tree);
}

/** 剥离文件路径（布局形状持久化口径：磁盘只存形状/sizes，文件为浏览现场） */
export function stripPaths(tree: LayoutNode): LayoutNode {
  const walk = (n: LayoutNode): LayoutNode => {
    if (n.type === "pane") return { ...n, tabs: n.tabs.map((t) => ({ ...t, path: "" })) };
    return { ...n, children: n.children.map(walk) };
  };
  return walk(tree);
}

interface PvGridState {
  tree: LayoutNode;
  activePaneId: string;
  /** 循环队列快照（窗格 上一/下一个 在此范围内循环；跨窗动作 reveal/删除
   *  等也以此为条目来源） */
  queue: FileEntry[];
  /** path → 循环队列序位（窗格路径可经 cycle 变化，按 path 记账随内容走） */
  queueIndex: Record<string, number>;
  paneDragFrom: string | null;
  paneDragOver: string | null;
  /** 填充：selected = 命中集（队列序）；baseTree = 持久化恢复的形状（可选，
   *  仅首次 init 生效；填充计划在其上扩格/分配） */
  init(queue: FileEntry[], selected: string[], baseTree?: LayoutNode | null): void;
  applyPreset(p: Preset): void;
  swap(a: string, b: string): void;
  closePane(id: string): void;
  setSizes(id: string, sizes: number[]): void;
  setActive(id: string): void;
  setPaneDrag(from: string | null, over?: string | null): void;
  /** 窗格内 上一/下一个：沿循环队列移动该窗格展示的文件 */
  cycle(paneId: string, dir: 1 | -1): void;
  /** 清空窗格（文件被删除等场景） */
  clearPane(id: string): void;
}

export const usePvGrid = create<PvGridState>()((set, get) => ({
  tree: applyPreset(mkPane(""), "2x2"),
  activePaneId: "",
  queue: [],
  queueIndex: {},
  paneDragFrom: null,
  paneDragOver: null,

  init(queue, selected, baseTree) {
    const tree = baseTree ?? get().tree;
    const panePaths = dfsPanes(tree).map((p) => p.tabs[0].path);
    const activeIdx = Math.max(
      0,
      dfsPanes(tree).findIndex((p) => p.id === get().activePaneId),
    );
    const plan = planFill(panePaths, selected, activeIdx);
    const next = plan.preset ? buildTree(plan.preset, plan.assignments) : withPanePaths(tree, plan.assignments);
    const queueIndex: Record<string, number> = {};
    queue.forEach((f, i) => {
      if (!(f.path in queueIndex)) queueIndex[f.path] = i;
    });
    const nextPanes = dfsPanes(next);
    const focusPane = plan.focusPath
      ? nextPanes.find((p) => p.tabs[0].path === plan.focusPath)
      : undefined;
    set({
      tree: next,
      queue,
      queueIndex,
      activePaneId: focusPane?.id ?? nextPanes[0]?.id ?? "",
    });
  },

  applyPreset(p) {
    const paths = dfsPanes(get().tree).map((x) => x.tabs[0].path);
    const count = dfsPanes(applyPreset(mkPane(""), p)).length;
    const padded = Array.from({ length: count }, (_, i) => paths[i] ?? "");
    const next = buildTree(p, padded);
    set({ tree: next, activePaneId: dfsPanes(next)[0]?.id ?? "" });
  },

  swap(a, b) {
    const { tree } = get();
    const next = treeSwap(tree, a, b);
    if (next !== tree) set({ tree: next, activePaneId: a });
  },

  closePane(id) {
    const { tree } = get();
    const panes = dfsPanes(tree);
    if (panes.length <= 1) {
      // 最后一格不删：清空内容（关闭语义由窗口 X/Esc 承担）
      set({ tree: withPanePaths(tree, [""]), activePaneId: panes[0]?.id ?? "" });
      return;
    }
    const next = treeClose(tree, id);
    set({ tree: next, activePaneId: dfsPanes(next)[0]?.id ?? "" });
  },

  setSizes(id, sizes) {
    set({ tree: treeSetSizes(get().tree, id, sizes) });
  },

  setActive(id) {
    set({ activePaneId: id });
  },

  setPaneDrag(from, over = null) {
    set({ paneDragFrom: from, paneDragOver: from ? over : null });
  },

  cycle(paneId, dir) {
    const { tree, queue, queueIndex } = get();
    if (!queue.length) return;
    const pane = dfsPanes(tree).find((p) => p.id === paneId);
    const cur = pane?.tabs[0].path ?? "";
    const curIdx = queueIndex[cur] ?? 0;
    const n = queue.length;
    const nextIdx = ((curIdx + dir) % n + n) % n;
    const path = queue[nextIdx].path;
    set({
      tree: withPanePaths(tree, dfsPanes(tree).map((p) => (p.id === paneId ? path : p.tabs[0].path))),
      queueIndex: { ...queueIndex, [path]: nextIdx },
    });
  },

  clearPane(id) {
    const { tree } = get();
    set({ tree: withPanePaths(tree, dfsPanes(tree).map((p) => (p.id === id ? "" : p.tabs[0].path))) });
  },
}));

/** 窗格路径 → 循环队列 FileEntry（无记录回落按 path 匹配；空串 = null） */
export function entryOfPath(queue: FileEntry[], queueIndex: Record<string, number>, path: string): FileEntry | null {
  if (!path) return null;
  const idx = queueIndex[path];
  if (idx !== undefined) return queue[idx] ?? null;
  return queue.find((f) => f.path === path) ?? null;
}
