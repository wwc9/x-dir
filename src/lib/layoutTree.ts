// 分割树纯函数操作（§6.3.1）：旧树入、新树出，全部可单测。
// split 节点携带 id（渲染 key + ratio/sizes 写回目标）；sizes 为 react-resizable-panels 回写的百分比。

import { THIS_PC } from "./ipc";
import type { ColWidths } from "./columns";

export type SplitDir = "horizontal" | "vertical";

export interface Tab {
  id: string;
  path: string;
  /** 标签级排序/视图（2026-11-27 审查修复：此前仅存 path，重启/方案重建后
   *  每标签回全局默认——Explorer 口径是记忆用户在每处留下的视图偏好）。
   *  可选字段：缺省 = 用全局默认（defaultSort/defaultView），旧档零迁移 */
  sort?: { key: "name" | "mtime" | "size" | "type"; dir: "asc" | "desc" };
  viewMode?: "details" | "list" | "grid";
}

export interface PaneNode {
  type: "pane";
  id: string;
  tabs: Tab[];
  activeTab: number;
  /** 窗格级列宽（每窗格独立，随工作区树持久化）；
   *  缺省（旧档/未拖过）由读取端回落 settings.colWidths 全局默认 */
  colWidths?: ColWidths;
  /** 窗格级快速预览停靠栏开关（2026-12-07，Explorer 预览窗格口径）：
   *  随工作区树持久化；缺省（旧档）= 关闭 */
  pvDock?: boolean;
  /** 窗格级快速预览停靠栏宽 px（2026-12-07 用户需求每窗格独立，随工作区树
   *  持久化）；缺省（旧档/未拖过）由读取端回落 settings.pvDockWidth 全局默认 */
  pvDockW?: number;
}

export interface SplitNode {
  type: "split";
  id: string;
  dir: SplitDir;
  ratio: number;
  sizes?: number[];
  children: LayoutNode[];
}

export type LayoutNode = PaneNode | SplitNode;
/** 布局预设（16 种，§侧边栏布局预设）："行×列" 网格、"顶/底栏+N"、"左/右侧栏"、便当 */
export type Preset =
  | "1x1"
  | "2x1"
  | "1x2"
  | "3x1"
  | "1x3"
  | "2x2"
  | "2x3"
  | "3x2"
  | "3x3"
  | "1+2"
  | "2+1"
  | "1+3"
  | "1|2"
  | "2|1"
  | "bento-t"
  | "bento-l";

/// 预设规格：根沿 dir 分成 groups.length 段，每段沿垂直方向均分 groups[i] 格；
/// sizes = 根分割初始权重（构建时归一化为百分比），缺省均分
interface PresetSpec {
  dir: SplitDir;
  groups: number[];
  sizes?: number[];
}

const PRESET_SPECS: Record<Preset, PresetSpec> = {
  "1x1": { dir: "vertical", groups: [1] },
  "2x1": { dir: "vertical", groups: [1, 1] }, // 上下两行
  "1x2": { dir: "horizontal", groups: [1, 1] }, // 左右两栏
  "3x1": { dir: "vertical", groups: [1, 1, 1] }, // 三行
  "1x3": { dir: "horizontal", groups: [1, 1, 1] }, // 三栏
  "2x2": { dir: "vertical", groups: [2, 2] }, // 四宫格
  "2x3": { dir: "vertical", groups: [3, 3] }, // 六宫格·竖（两行三列）
  "3x2": { dir: "vertical", groups: [2, 2, 2] }, // 六宫格·横（三行两列）
  "3x3": { dir: "vertical", groups: [3, 3, 3] }, // 九宫格
  "1+2": { dir: "vertical", groups: [1, 2], sizes: [1, 2] }, // 顶栏 + 下左右
  "2+1": { dir: "vertical", groups: [2, 1], sizes: [2, 1] }, // 底栏 + 上左右
  "1+3": { dir: "vertical", groups: [1, 3], sizes: [1, 3] }, // 顶栏 + 双侧栏
  "1|2": { dir: "horizontal", groups: [1, 2], sizes: [1, 2] }, // 左侧栏 + 右上下
  "2|1": { dir: "horizontal", groups: [2, 1], sizes: [2, 1] }, // 右侧栏 + 左上下
  "bento-t": { dir: "vertical", groups: [2, 1] }, // 便当·上二下一（均分）
  "bento-l": { dir: "horizontal", groups: [1, 2] }, // 便当·左一右二（均分）
};

let seq = 0;
export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
}

export function mkTab(path: string): Tab {
  return { id: newId("tab"), path };
}

export function mkPane(path: string): PaneNode {
  return { type: "pane", id: newId("pane"), tabs: [mkTab(path)], activeTab: 0 };
}

export function mkSplit(dir: SplitDir, children: LayoutNode[]): SplitNode {
  return {
    type: "split",
    id: newId("split"),
    dir,
    ratio: 1 / children.length,
    children,
  };
}

export const PRESET_LIST: { id: Preset; label: string; tip: string }[] = [
  { id: "1x1", label: "单格", tip: "单窗格" },
  { id: "1x2", label: "左右两栏 1×2", tip: "左右两栏" },
  { id: "2x1", label: "上下两行 2×1", tip: "上下两行" },
  { id: "1x3", label: "三栏 1×3", tip: "三栏" },
  { id: "3x1", label: "三行 3×1", tip: "三行" },
  { id: "2x2", label: "四宫格 2×2", tip: "四宫格" },
  { id: "2x3", label: "六宫格·竖 2×3", tip: "两行三列" },
  { id: "3x2", label: "六宫格·横 3×2", tip: "三行两列" },
  { id: "3x3", label: "九宫格 3×3", tip: "九宫格" },
  { id: "1|2", label: "左侧栏 + 右上下", tip: "左侧栏，右侧上下两格" },
  { id: "2|1", label: "右侧栏 + 左上下", tip: "右侧栏，左侧上下两格" },
  { id: "1+2", label: "顶栏 + 下左右", tip: "顶栏，下方左右两格" },
  { id: "2+1", label: "底栏 + 上左右", tip: "底栏，上方左右两格" },
  { id: "1+3", label: "顶栏 + 双侧栏", tip: "顶栏，下方三栏" },
  { id: "bento-t", label: "便当·上二下一", tip: "上两格 + 下整行（均分）" },
  { id: "bento-l", label: "便当·左一右二", tip: "左整列 + 右两格（均分）" },
];

export function dfsPanes(node: LayoutNode): PaneNode[] {
  return node.type === "pane" ? [node] : node.children.flatMap(dfsPanes);
}

export function paneIds(node: LayoutNode): string[] {
  return dfsPanes(node).map((p) => p.id);
}

export function currentPath(p: PaneNode): string {
  return p.tabs[p.activeTab]?.path ?? THIS_PC;
}

export function updatePane(
  tree: LayoutNode,
  paneId: string,
  fn: (p: PaneNode) => PaneNode,
): LayoutNode {
  if (tree.type === "pane") {
    return tree.id === paneId ? fn(tree) : tree;
  }
  return {
    ...tree,
    children: tree.children.map((c) => updatePane(c, paneId, fn)),
  };
}

/** 窗格级列宽（每窗格独立，随工作区树持久化）：写入完整五列宽，不可变更新；
 *  无此窗格时原树原引用返回 */
export function setPaneColWidths(
  tree: LayoutNode,
  paneId: string,
  colWidths: ColWidths,
): LayoutNode {
  return updatePane(tree, paneId, (p) => ({ ...p, colWidths }));
}

/** 窗格级预览停靠栏开关（不可变更新）：同值写入返回原窗格引用（调用方可据此
 *  跳过 set）；无此窗格时原树原引用返回 */
export function setPanePvDock(
  tree: LayoutNode,
  paneId: string,
  pvDock: boolean,
): LayoutNode {
  return updatePane(tree, paneId, (p) =>
    p.pvDock === pvDock ? p : { ...p, pvDock },
  );
}

/** 窗格级预览停靠栏宽（每窗格独立，随工作区树持久化）：写入前由调用方钳制
 *  （同 colWidths 口径）；不可变更新，无此窗格时原树原引用返回 */
export function setPanePvDockW(
  tree: LayoutNode,
  paneId: string,
  pvDockW: number,
): LayoutNode {
  return updatePane(tree, paneId, (p) =>
    p.pvDockW === pvDockW ? p : { ...p, pvDockW },
  );
}

export function updateTab(
  tree: LayoutNode,
  tabId: string,
  fn: (t: Tab) => Tab,
): LayoutNode {
  return updatePane(tree, paneByTabId(tree, tabId), (p) => ({
    ...p,
    tabs: p.tabs.map((t) => (t.id === tabId ? fn(t) : t)),
  }));
}

export function paneByTabId(tree: LayoutNode, tabId: string): string {
  for (const p of dfsPanes(tree)) {
    if (p.tabs.some((t) => t.id === tabId)) return p.id;
  }
  return "";
}

/// 分裂：叶原位替换为 split，新窗格继承原窗格当前路径
export function splitPane(
  tree: LayoutNode,
  paneId: string,
  dir: SplitDir,
): LayoutNode {
  if (tree.type === "pane") {
    if (tree.id !== paneId) return tree;
    return mkSplit(dir, [tree, mkPane(currentPath(tree))]);
  }
  return {
    ...tree,
    children: tree.children.map((c) => splitPane(c, paneId, dir)),
  };
}

/// 关闭窗格：父 split 剩单子时用该子替换（树折叠）；根唯一窗格时忽略
export function closePane(tree: LayoutNode, paneId: string): LayoutNode {
  if (tree.type === "pane") return tree;
  const children: LayoutNode[] = [];
  for (const c of tree.children) {
    if (c.type === "pane" && c.id === paneId) continue;
    children.push(closePane(c, paneId));
  }
  if (children.length === 0) return tree; // 不应发生：至少保留一个窗格
  if (children.length === 1) return children[0];
  return { ...tree, children };
}

/// 跨窗格移动标签（V2 标签拖动）：源窗格剩唯一标签时不移动（等价于关窗格，
/// 应走 closePane）；移动后目标窗格激活该标签，源窗格激活索引钳制。
export function moveTab(
  tree: LayoutNode,
  fromPaneId: string,
  tabIndex: number,
  toPaneId: string,
): LayoutNode {
  if (fromPaneId === toPaneId) return tree;
  const from = dfsPanes(tree).find((p) => p.id === fromPaneId);
  const tab = from?.tabs[tabIndex];
  if (!from || !tab || from.tabs.length <= 1) return tree;
  let next = updatePane(tree, fromPaneId, (p) => {
    const tabs = p.tabs.filter((_, i) => i !== tabIndex);
    // 移除的标签在活动标签左侧时，原活动标签左移一位需同步减一——
    // 只做上界钳制会让活动焦点跳到右侧相邻标签（Explorer 语义是保持原标签）
    const activeTab =
      p.activeTab > tabIndex ? p.activeTab - 1 : Math.min(p.activeTab, tabs.length - 1);
    return { ...p, tabs, activeTab };
  });
  next = updatePane(next, toPaneId, (p) => ({
    ...p,
    tabs: [...p.tabs, tab],
    activeTab: p.tabs.length,
  }));
  return next;
}

/// 交换两个窗格的位置：互换 tabs 与 activeTab——窗格 id 与几何位置不动，
/// 选中/视图/排序等按 tabId 记录的状态随 tabs 一起走；快速预览停靠栏开关
/// 与宽度（pvDock/pvDockW）同样随窗格内容交换（2026-12-12 用户需求「窗格
/// 拖动到其他位置，预览要跟着窗格一起走」——拖拽语义 = 内容整体搬家，停靠
/// 栏是内容的伴生面板）。同 id 或任一窗格不存在时返回原树（引用相等，
/// 调用方可据此跳过 set）。
export function swapPanes(
  tree: LayoutNode,
  a: string,
  b: string,
): LayoutNode {
  if (a === b) return tree;
  const panes = dfsPanes(tree);
  const pa = panes.find((p) => p.id === a);
  const pb = panes.find((p) => p.id === b);
  if (!pa || !pb) return tree;
  const sub = (node: LayoutNode): LayoutNode => {
    if (node.type === "pane") {
      if (node.id === a)
        return {
          ...node,
          tabs: pb.tabs,
          activeTab: pb.activeTab,
          pvDock: pb.pvDock,
          pvDockW: pb.pvDockW,
        };
      if (node.id === b)
        return {
          ...node,
          tabs: pa.tabs,
          activeTab: pa.activeTab,
          pvDock: pa.pvDock,
          pvDockW: pa.pvDockW,
        };
      return node;
    }
    return { ...node, children: node.children.map(sub) };
  };
  return sub(tree);
}

/// 窗格内标签重排（指针拖拽排序，2026-11-27）：from 拔出插入 to 位；拖动
/// 当前活动标签时激活随其落位，拖其他标签时原活动焦点按拔出/插入偏移修正
/// 防漂移。越界钳制、同位/单标签返回原树。
export function reorderTab(
  tree: LayoutNode,
  paneId: string,
  fromIdx: number,
  toIdx: number,
): LayoutNode {
  if (fromIdx === toIdx) return tree;
  const pane = dfsPanes(tree).find((p) => p.id === paneId);
  if (!pane || fromIdx < 0 || fromIdx >= pane.tabs.length) return tree;
  const to = Math.min(Math.max(toIdx, 0), pane.tabs.length - 1);
  if (to === fromIdx) return tree;
  return updatePane(tree, paneId, (p) => {
    const tabs = [...p.tabs];
    const [moved] = tabs.splice(fromIdx, 1);
    tabs.splice(to, 0, moved);
    let adjusted = p.activeTab;
    if (p.activeTab === fromIdx) adjusted = to;
    else if (fromIdx < p.activeTab && to >= p.activeTab) adjusted = p.activeTab - 1;
    else if (fromIdx > p.activeTab && to <= p.activeTab) adjusted = p.activeTab + 1;
    return {
      ...p,
      tabs,
      activeTab: Math.min(Math.max(adjusted, 0), tabs.length - 1),
    };
  });
}

const RATIO_MIN = 0.15;
const RATIO_MAX = 0.85;

/// 分割线拖拽挤压（2026-12-08 用户需求「拖到极限边缘，滑动方向上的其他工作区
/// 完全移除」）：k = 同层孩子数，sepIndex = 分割线（位于 children[sepIndex-1]
/// 与 children[sepIndex] 之间），delta = 沿分割轴向的指针位移（正 = 朝
/// children[sepIndex] 一侧）。返回被挤压侧邻居的下标；越界（首/末分割线只有
/// 一侧邻居）或无位移返回 null。移除阈值判定在组件层用邻居的实时 DOM 占比
/// 进行（树内 sizes 拖拽中不更新），三个常量为其参数：
/// 占比降到 SQUEEZE_NEAR_MIN_PCT（2026-12-08 用户定案 15%，高于库 minSize
/// 8%——贴墙前必然先进入臂展窗口）进入待移除臂展态；开放区继续同向拖满
/// SQUEEZE_ARM_PX 提交 close（防快速划过误删）；触 SQUEEZE_AT_WALL_PCT
/// 贴墙线则立即提交——地板把分割线钳住后用户自然停手，行进臂展永远差
/// 口气（同日三度实测「这么窄了还是没有消失」），「极限」即是墙本身。
export const SQUEEZE_NEAR_MIN_PCT = 15;
export const SQUEEZE_ARM_PX = 24;
export const SQUEEZE_AT_WALL_PCT = 9;

export function squeezeVictimIndex(
  k: number,
  sepIndex: number,
  delta: number,
): number | null {
  if (k < 2 || !delta) return null;
  const idx = delta > 0 ? sepIndex : sepIndex - 1;
  return idx >= 0 && idx < k ? idx : null;
}

export function clampRatio(r: number): number {
  return Math.min(RATIO_MAX, Math.max(RATIO_MIN, r));
}

export function setRatio(
  tree: LayoutNode,
  splitId: string,
  ratio: number,
): LayoutNode {
  if (tree.type === "pane") return tree;
  return {
    ...tree,
    ratio: tree.id === splitId ? clampRatio(ratio) : tree.ratio,
    children: tree.children.map((c) => setRatio(c, splitId, ratio)),
  };
}

export function setSizes(
  tree: LayoutNode,
  splitId: string,
  sizes: number[],
): LayoutNode {
  if (tree.type === "pane") return tree;
  return {
    ...tree,
    sizes: tree.id === splitId ? sizes : tree.sizes,
    children: tree.children.map((c) => setSizes(c, splitId, sizes)),
  };
}

/// 预设重建（按 PRESET_SPECS：根沿 spec.dir 分段，段内沿垂直方向均分）。
/// 按 DFS 序复用现有窗格首标签路径，不足补"此电脑"；根 sizes 权重归一化为
/// 百分比（LayoutView 的 defaultSize 以 100 为总量）。
export function applyPreset(tree: LayoutNode, preset: Preset): LayoutNode {
  const spec = PRESET_SPECS[preset];
  const paths = dfsPanes(tree)
    .map(currentPath)
    .filter((p) => p !== THIS_PC);
  let i = 0;
  const cell = (): PaneNode => mkPane(paths[i++] ?? THIS_PC);
  const cross: SplitDir = spec.dir === "vertical" ? "horizontal" : "vertical";
  const seg = (n: number): LayoutNode =>
    n > 1 ? mkSplit(cross, Array.from({ length: n }, cell)) : cell();
  const root =
    spec.groups.length > 1
      ? mkSplit(spec.dir, spec.groups.map(seg))
      : seg(spec.groups[0]);
  if (spec.sizes && root.type === "split") {
    const sum = spec.sizes.reduce((a, b) => a + b, 0);
    return { ...root, sizes: spec.sizes.map((s) => (s / sum) * 100) };
  }
  return root;
}

/// 缩略图描线几何（Sidebar 方案缩略图与布局预设瓷砖共用）：
/// 树 → 内边距 pad 内的分割线段 [x1, y1, x2, y2]。1px 线画在 x.5 整数对齐
/// 坐标上保证像素锐利；分割线占位 1px，sizes 存在时按真实比例还原。
export function treeDividers(
  node: LayoutNode,
  size: number,
  pad = 1,
): [number, number, number, number][] {
  const lines: [number, number, number, number][] = [];

  const walk = (n: LayoutNode, x: number, y: number, w: number, h: number): void => {
    if (n.type !== "split" || w < 2 || h < 2) return;
    const kids = n.children;
    if (kids.length < 2) {
      for (const c of kids) walk(c, x, y, w, h);
      return;
    }
    const horiz = n.dir === "horizontal";
    const k = kids.length;
    const T = Math.max(horiz ? w : h, k);
    const sum = n.sizes ? n.sizes.reduce((a, b) => a + b, 0) : k;
    // 累积边界取整；钳制保证每段 ≥1px、分割线各占 1px 且不越界
    let prev = 0;
    let cum = 0;
    const cuts: number[] = [];
    for (let i = 1; i < k; i++) {
      cum += n.sizes ? n.sizes[i - 1] / sum : 1 / k;
      const cut = Math.min(
        T - 2 * (k - i) + 1,
        Math.max(prev + 2, Math.round(T * cum)),
      );
      cuts.push(cut);
      prev = cut;
    }
    let base = 0;
    kids.forEach((c, i) => {
      const end = i < k - 1 ? cuts[i] : T;
      if (horiz) {
        walk(c, x + base, y, end - base, h);
        if (i < k - 1) lines.push([x + end + 0.5, y, x + end + 0.5, y + h]);
      } else {
        walk(c, x, y + base, w, end - base);
        if (i < k - 1) lines.push([x, y + end + 0.5, x + w, y + end + 0.5]);
      }
      base = end + 1;
    });
  };

  walk(node, pad, pad, size - 2 * pad, size - 2 * pad);
  return lines;
}
