// 多窗格预览界面自持布局 store（2026-12-18 多窗格预览界面改造；2026-12-19
// 智能布局重设计「不留空窗格」）：独立 WebView 运行时，不与主窗 useLayout
// 共享——useLayout 与 FileList/listRegistry/panes 语义耦合，整体引入会把主
// 窗依赖链拖进 preview 轻量 bundle。布局树操作全部复用 lib/layoutTree 纯函
// 数（smartTree/swapPanes/closePane/applyEdgeDrag…），窗格内容 = 单标签
// tabs[0].path，格数恒等于命中文件数（1-9），拖动/缩放比例随 pvWindowLayout
// 持久化（仅格数一致时采用）。
import { create } from "zustand";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { FileEntry } from "../lib/ipc";
import {  movePaneBeside,
  type PaneSide,

  closePane as treeClose,
  dfsPanes,
  inheritPaneIds,
  mkPane,
  mkTab,
  smartTree,
  swapPanes as treeSwap,
  type LayoutNode,
} from "../lib/layoutTree";
import { t } from "../lib/i18n";
import { emitPvAction } from "../lib/pvBus";

/** 按智能排列从零建树并逐格填路径（DFS 序）。窗格不用 mkPane 的默认此电脑
 *  兜底口径——填充目标恒为命中文件集；树节点沿用 PaneNode（单标签）形状以
 *  复用 swapPanes/closePane 纯函数 */
function buildSmart(n: number, wide: boolean, paths: string[]): LayoutNode {
  const base = smartTree(n, wide, () => mkPane(""));
  let i = 0;
  const walk = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane") {
      const path = paths[i++] ?? "";
      return { ...node, tabs: [{ ...mkTab(path) }], activeTab: 0 };
    }
    return { ...node, children: node.children.map(walk) };
  };
  return walk(base);
}

/** 布局形状不变，按 DFS 序改写各窗格路径（保留 id/sizes，拖拽比例不跳） */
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

/** 预览窗宽高比朝向（store 内部读当前窗口；独立 WebView 单例无多窗歧义） */
function isWide(): boolean {
  return window.innerWidth >= window.innerHeight;
}

/** 查找唤起信号自增序号（同窗格连续两次 Ctrl+F 也要重放，nonce 防陈旧触发） */
let searchSeq = 0;
let renameSeq = 0;

/** 关格退场动效统一口（2026-12-19 用户需求「关格也要有消失动效，和挤压消
 *  失一致」）：np-pane-exit 淡出微缩放（与主窗退场/挤压提交同键帧）→ 280ms
 *  后 closePane 逐格折叠（守卫跳过已被其他路径关闭的格）；动效关/系统减弱
 *  动效立即移除不等待；最后一格 = 关闭预览界面，直接 closePane 走窗口级退
 *  出（窗级关闭无格退场）。视图辅助函数放 store 模块（PvPane 关闭钮与
 *  PvWindowApp Delete 两处调用单源），DOM 类操作是动效关注点不入 store
 *  state */
export function closePaneWithExitFx(ids: string[]): void {
  const g = usePvGrid.getState();
  const alive = ids.filter((id) => dfsPanes(g.tree).some((p) => p.id === id));
  if (!alive.length) return;
  const closeAll = () => {
    const g2 = usePvGrid.getState();
    for (const id of alive) {
      if (dfsPanes(g2.tree).some((p) => p.id === id)) g2.closePane(id);
    }
  };
  if (dfsPanes(g.tree).length <= 1) {
    g.closePane(alive[0]);
    return;
  }
  if (
    document.documentElement.classList.contains("nofx-anim") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    closeAll();
    return;
  }
  for (const id of alive) {
    document
      .querySelector<HTMLElement>(`.np-pvpane[data-pane-id="${id}"]`)
      ?.classList.add("np-pane-exit");
  }
  window.setTimeout(closeAll, 280);
}

interface PvGridState {
  tree: LayoutNode;
  activePaneId: string;
  /** 临时放大单格（2026-12-19，与主窗 Ctrl+M 临时放大同语义）：该格覆盖式
   *  铺满、其余格隐藏（display:none 保活 React 状态，还原即恢复）；双击窗格
   *  顶栏 / Ctrl+M / Esc 还原。布局改写路径（init/append/relayout）统一清
   *  位——格 id 随 smartTree 重建，陈旧 id 由 PvGrid 渲染守卫兜底 */
  zoomedPaneId: string | null;
  /** 查找唤起信号（2026-12-19 预览窗 Ctrl+F）：PvWindowApp 键盘路由写入，
   *  PvPane 订阅比对 nonce 唤起本窗格查找条（窗格内容不可查找时自忽略） */
  searchSignal: { paneId: string; nonce: number } | null;
  /** 就地重命名唤起信号（2026-12-19 预览窗 F2，与 searchSignal 同机制） */
  renameSignal: { paneId: string; nonce: number } | null;
  /** 循环队列快照（窗格 上一/下一个 在此范围内循环；跨窗动作 reveal/删除
   *  等也以此为条目来源） */
  queue: FileEntry[];
  /** path → 循环队列序位（窗格路径可经 cycle 变化，按 path 记账随内容走） */
  queueIndex: Record<string, number>;
  paneDragFrom: string | null;
  paneDragSide: PaneSide | null;
  paneDragOver: string | null;
  /** 交换动效（2026-12-19 用户需求「拖拽换位置统一动效」）：刚完成交换的
   *  两格 id + 截止时刻，PvGrid 据此给单元格挂 np-pvgrid-swapfx 弹入动画 */
  swapFx: { ids: [string, string]; until: number } | null;
  /** 追加新格入场动效（2026-12-19 连续空格工作流方案 4）：本次 append 新增
   *  格 id + 截止时刻，挂 np-pvgrid-appendfx 淡入 + accent 描边脉冲，800ms
   *  自清——连续空格时一眼看到刚加的是哪格 */
  appendFx: { ids: string[]; until: number } | null;
  /** 填充：selected = 命中集（队列序，上限 9 由调用方截断）。格数恒等于命
   *  中数（1-9 任意组合，不留空窗格）；baseTree = 持久化形状，**仅当其格数
   *  与命中数一致**才采用（保留用户拖拽比例），否则按命中数智能排列；再次
   *  init（pv-fill）且命中数与当前格数一致时布局保持、只换路径 */
  init(queue: FileEntry[], selected: string[], baseTree?: LayoutNode | null): void;
  /** 智能重排：按当前窗格数重新 canonical 排列（保留内容与激活格） */
  relayout(): void;
  /** 追加填充（置顶时按空格继续增加窗格，2026-12-19；同日三增强）：
   *  ①「空格开 ↔ 再按关」（方案 3）：命中文件**全部已在预览中** = 关闭这些
   *  格（树折叠邻居吞并、全关 = 关闭预览界面，Quick Look toggle 闭环）；
   *  ②id 继承（方案 2）：格数不变 = 形状原样只换路径，格数增加 = smartTree
   *  重排后按路径继承旧格 id（inheritPaneIds）——已显示格 React key 不变不
   *  重挂，图片/PDF 不重解码；③新格入场动效（方案 4）+ 格满提示（方案 6b：
   *  超额文件入候补队列 toast 告知，↑↓ 可循环到）。队列 = 新快照 + 旧窗格
   *  仍在显示但不在新快照中的条目（跨目录追加的循环语义保持） */
  append(queue: FileEntry[], selected: string[]): void;
  /** 拖拽写入（applyEdgeDrag/applyCornerDrag 的不可变结果整树替换） */
  applyTree(tree: LayoutNode): void;
  swap(a: string, b: string): void;
  /** 关闭窗格：树折叠邻居吞并空间；关到最后一格 = 关闭预览界面（不留空窗
   *  格，窗口级退出由窗格级关闭自然收敛） */
  closePane(id: string): void;
  setActive(id: string): void;
  /** 临时放大 / 还原（传入格 id = 放大，null = 还原；再按同格 = 还原） */
  setZoomed(id: string | null): void;
  /** 唤起指定窗格的预览内查找条（Ctrl+F 路由入口） */
  requestSearch(paneId: string): void;
  /** 唤起指定窗格的就地重命名（F2 路由入口） */
  requestRename(paneId: string): void;
  /** 就地重命名落库（2026-12-19 预览窗 F2）：队列条目换新（name/path 随改）、
   *  queueIndex 重建（位置序不变）、引用旧路径的窗格改指新路径 */
  renameEntry(oldPath: string, next: FileEntry): void;
  /** 跟随选中（2026-12-19 跟随模式，主窗 "pv-follow" 事件）：仅单窗格生效
   *  ——内容替换为选中条目、队列收敛为该条目（上一/下一个随之禁用，Quick
   *  Look 单文件口径）；多窗格布局不跟随（格数恒等命中数不变式不被破坏） */
  followEntry(entry: FileEntry): void;
  setPaneDrag(from: string | null, over?: string | null, side?: PaneSide | null): void;
  /** 移动窗格到目标窗格指定侧（拖到四边落点，2026-12-19）：树重构插入邻位，
   *  内容跟格走；动效复用 appendFx（移动格入场脉冲） */
  moveBeside(draggedId: string, targetId: string, side: PaneSide): void;
  /** 窗格内 上一/下一个：沿循环队列移动该窗格展示的文件 */
  cycle(paneId: string, dir: 1 | -1): void;
}

export const usePvGrid = create<PvGridState>()((set, get) => ({
  tree: mkPane(""),
  activePaneId: "",
  zoomedPaneId: null,
  searchSignal: null,
  renameSignal: null,
  queue: [],
  queueIndex: {},
  paneDragFrom: null,
  paneDragSide: null,
  paneDragOver: null,
  swapFx: null,
  appendFx: null,

  init(queue, selected, baseTree) {
    const hits = selected.filter(Boolean);
    const n = Math.min(Math.max(hits.length, 1), 9);
    const curCount = dfsPanes(get().tree).length;
    // 布局选择：持久化形状格数一致 → 保留用户比例；fill 命中数与当前格数
    // 一致 → 布局保持只换路径；否则按命中数智能排列
    const reuse =
      baseTree && dfsPanes(baseTree).length === n
        ? baseTree
        : n === curCount
          ? get().tree
          : null;
    const paths = Array.from({ length: n }, (_, i) => hits[i] ?? "");
    const next = reuse ? withPanePaths(reuse, paths) : buildSmart(n, isWide(), paths);
    const queueIndex: Record<string, number> = {};
    queue.forEach((f, i) => {
      if (!(f.path in queueIndex)) queueIndex[f.path] = i;
    });
    const nextPanes = dfsPanes(next);
    set({
      tree: next,
      queue,
      queueIndex,
      activePaneId: nextPanes[0]?.id ?? "",
      zoomedPaneId: null,
    });
  },

  relayout() {
    const paths = dfsPanes(get().tree).map((x) => x.tabs[0].path);
    const next = buildSmart(paths.length, isWide(), paths);
    set({ tree: next, activePaneId: dfsPanes(next)[0]?.id ?? "", zoomedPaneId: null });
  },

  applyTree(tree) {
    set({ tree });
  },

  swap(a, b) {
    const { tree } = get();
    const next = treeSwap(tree, a, b);
    if (next !== tree) set({ tree: next, activePaneId: a, swapFx: { ids: [a, b], until: Date.now() + 340 } });
    window.setTimeout(() => {
      const fx = get().swapFx;
      if (fx && fx.until <= Date.now()) set({ swapFx: null });
    }, 380);
  },

  closePane(id) {
    const { tree, zoomedPaneId } = get();
    const panes = dfsPanes(tree);
    if (panes.length <= 1) {
      // 最后一格关闭 = 关闭预览界面（不留空窗格；窗口级退出由格级关闭收敛）
      void getCurrentWindow().close().catch(() => undefined);
      return;
    }
    const next = treeClose(tree, id);
    set({
      tree: next,
      activePaneId: dfsPanes(next)[0]?.id ?? "",
      zoomedPaneId: zoomedPaneId === id ? null : zoomedPaneId,
    });
  },

  setZoomed(id) {
    set({ zoomedPaneId: id });
  },

  followEntry(entry) {
    if (dfsPanes(get().tree).length !== 1) return;
    const t = withPanePaths(get().tree, [entry.path]);
    set({
      tree: t,
      queue: [entry],
      queueIndex: { [entry.path]: 0 },
      activePaneId: dfsPanes(t)[0]?.id ?? "",
    });
  },

  setActive(id) {
    set({ activePaneId: id });
  },

  requestSearch(paneId) {
    set({ searchSignal: { paneId, nonce: ++searchSeq } });
  },

  requestRename(paneId) {
    set({ renameSignal: { paneId, nonce: ++renameSeq } });
  },

  renameEntry(oldPath, next) {
    const { tree, queue } = get();
    if (!queue.some((f) => f.path === oldPath)) return;
    const q = queue.map((f) => (f.path === oldPath ? next : f));
    const qi: Record<string, number> = {};
    q.forEach((f, i) => {
      if (!(f.path in qi)) qi[f.path] = i;
    });
    const t = withPanePaths(
      tree,
      dfsPanes(tree).map((p) => (p.tabs[0].path === oldPath ? next.path : p.tabs[0].path)),
    );
    set({ tree: t, queue: q, queueIndex: qi });
  },

  /** 追加填充（2026-12-19 用户需求「置顶时选择其他文件按空格继续增加预览
   *  窗格」）：已显示内容保留，命中集中未显示的文件扩格新增（智能重排到新
   *  格数）；超 9 格上限截断（超额文件入队列可经 上一/下一个 循环到）。队
   *  列 = 新快照 + 旧窗格仍在显示但不在新快照中的条目（跨目录追加的循环语
   *  义保持） */
  append(queue, selected) {
    const { tree, zoomedPaneId } = get();
    const shown = dfsPanes(tree).map((p) => p.tabs[0].path).filter(Boolean);
    const hits = selected.filter(Boolean).slice(0, 9);
    const fresh = hits.filter((p) => !shown.includes(p));

    // 「空格开 ↔ 再按关」（方案 3）：置顶追加路径下命中文件全部已在预览中
    // = 关闭这些格（退场折叠、邻居吞并；全关 = 关闭预览界面，Quick Look
    // toggle 闭环）
    if (!fresh.length && shown.length) {
      const ids = dfsPanes(tree)
        .filter((p) => hits.includes(p.tabs[0].path))
        .map((p) => p.id);
      if (ids.length) closePaneWithExitFx(ids);
      return;
    }

    const slots = Math.max(0, 9 - shown.length);
    const toAdd = fresh.slice(0, slots);
    const paths = [...shown, ...toAdd];
    // id 继承（方案 2）：格数不变 = 形状原样只换路径；格数增加 = smartTree
    // 重排后按路径继承旧格 id——已显示格 React key 不变不重挂（图片/PDF 不
    // 重解码、滚动位不丢）
    const idsByPath = new Map(dfsPanes(tree).map((p) => [p.tabs[0].path, p.id]));
    const next =
      paths.length === shown.length
        ? withPanePaths(tree, paths)
        : inheritPaneIds(buildSmart(paths.length, isWide(), paths), idsByPath);

    const merged: FileEntry[] = [...queue];
    const seen = new Set(merged.map((f) => f.path));
    for (const p of shown) {
      if (!seen.has(p)) {
        const old = get().queue.find((f) => f.path === p);
        if (old) merged.push(old);
      }
    }
    const queueIndex: Record<string, number> = {};
    merged.forEach((f, i) => {
      if (!(f.path in queueIndex)) queueIndex[f.path] = i;
    });

    // 新格入场动效（方案 4）：不在继承集里的格 = 本次真正新增的
    const oldIds = new Set(idsByPath.values());
    const freshIds = dfsPanes(next)
      .map((p) => p.id)
      .filter((id) => !oldIds.has(id));

    // 格满提示（方案 6b）：超额文件入候补队列（窗格内 ↑↓ 可循环到），经
    // pvBus 借主窗灵动岛播报
    const dropped = fresh.length - toAdd.length;
    if (dropped > 0) {
      emitPvAction({
        type: "notify",
        text: t("预览格已满 {max} 个，{n} 个文件未上屏（↑↓ 在窗格内可循环查看）", {
          max: 9,
          n: dropped,
        }),
      });
    }

    const prevActive = get().activePaneId;
    const nextPanes = dfsPanes(next);
    set({
      tree: next,
      queue: merged,
      queueIndex,
      // 激活格跨追加保持（连续空格时选中焦点不跳回第一格）
      activePaneId: nextPanes.some((p) => p.id === prevActive)
        ? prevActive
        : nextPanes[0]?.id ?? "",
      zoomedPaneId: zoomedPaneId !== null && nextPanes.some((p) => p.id === zoomedPaneId) ? zoomedPaneId : null,
      ...(freshIds.length
        ? { appendFx: { ids: freshIds, until: Date.now() + 800 } }
        : {}),
    });
    if (freshIds.length) {
      window.setTimeout(() => {
        const fx = get().appendFx;
        if (fx && fx.until <= Date.now()) set({ appendFx: null });
      }, 840);
    }
  },

  setPaneDrag(from, over = null, side = null) {
    set({ paneDragFrom: from, paneDragOver: from ? over : null, paneDragSide: from ? side : null });
  },

  moveBeside(draggedId, targetId, side) {
    const { tree, zoomedPaneId } = get();
    const next = movePaneBeside(tree, draggedId, targetId, side);
    // @ts-ignore 临时诊断（回归完成后删除）
    console.log("[mb]", JSON.stringify({ side, dragged: draggedId.slice(-4), target: targetId.slice(-4), next: JSON.stringify(next).slice(0, 160) }));
    if (next === tree) return;
    const nextPanes = dfsPanes(next);
    set({
      tree: next,
      activePaneId: nextPanes.some((p) => p.id === draggedId) ? draggedId : get().activePaneId,
      zoomedPaneId: zoomedPaneId !== null && nextPanes.some((p) => p.id === zoomedPaneId) ? zoomedPaneId : null,
      appendFx: { ids: [draggedId], until: Date.now() + 800 },
    });
    window.setTimeout(() => {
      const fx = get().appendFx;
      if (fx && fx.until <= Date.now()) set({ appendFx: null });
    }, 840);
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
}));

/** 窗格路径 → 循环队列 FileEntry（无记录回落按 path 匹配；空串 = null） */
export function entryOfPath(queue: FileEntry[], queueIndex: Record<string, number>, path: string): FileEntry | null {
  if (!path) return null;
  const idx = queueIndex[path];
  if (idx !== undefined) return queue[idx] ?? null;
  return queue.find((f) => f.path === path) ?? null;
}

// dev 调试钩子（仅 dev 构建注入，prod 零开销）：真机 CDP 回归经
// window.__pvgrid 直接读/驱动布局树——动态 import 在 HMR 后会拿到分叉的旧
// 模块实例读不到活动 store，钩子恒指当前实例
if (import.meta.env.DEV) {
  (window as unknown as { __pvgrid?: unknown }).__pvgrid = usePvGrid;
}
