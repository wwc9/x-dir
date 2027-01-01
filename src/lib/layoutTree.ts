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
  /** 标签级「按日期分组」显式偏好（2027-01-01）：undefined = 未表态（按当前
   *  路径自动——下载文件夹默认开，Explorer 口径）；true/false = 用户显式
   *  选择，随工作区树持久化（排序/视图随标签持久同款口径） */
  groupDates?: boolean;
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

/// 追加填充的格 id 继承（纯函数，配 vitest，2026-12-19 连续空格工作流方案
/// 2）：按首标签路径把旧树格 id 继承给新树同路径格——React key 不变，已显
/// 示格不重挂（图片/PDF 不重解码、滚动位不丢）；新路径格保留新 id，继承 id
/// 已被占用（旧树同路径出现在多格等退化场景）时保留新 id，唯一性由两侧各
/// 自唯一 + 占用集回退共同保证
export function inheritPaneIds(
  tree: LayoutNode,
  idsByPath: ReadonlyMap<string, string>,
): LayoutNode {
  const used = new Set<string>();
  const walk = (n: LayoutNode): LayoutNode => {
    if (n.type === "pane") {
      const path = n.tabs[0]?.path;
      const inherited = path ? idsByPath.get(path) : undefined;
      if (inherited && !used.has(inherited)) {
        used.add(inherited);
        return { ...n, id: inherited };
      }
      used.add(n.id);
      return n;
    }
    return { ...n, children: n.children.map(walk) };
  };
  return walk(tree);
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

// ═══ 多窗格预览界面智能布局（2026-12-19 用户需求「不要留空窗格；窗格四角/
// 四边可拖拽调整尺寸、邻居同步缩放；窗格数量根据预览内容确定，1-9 任意组
// 合」）：绝对定位渲染 + 分割线/交点拖拽的全部几何均为本文件纯函数，配 vitest ═══

/** 窗格最小尺寸（CSS px，预览格含顶栏+底栏，低于此不可读） */
export const PV_PANE_MIN_W = 220;
export const PV_PANE_MIN_H = 150;

/** 窗格间隔（CSS px，2026-12-19 用户需求「窗格边界不清晰加间隔，UI 类似文
 *  件窗格」）：与主窗 --np-gutter 同值口径；PvGrid 运行时读 CSS 变量跟随用
 *  户度量设置，纯函数一律显式传参 */
export const PV_GRID_GUTTER = 6;

/** 窗格矩形（px；格间 gutter 空隙，分割线热区居于空隙中线） */
export interface PaneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** split 节点归一占比数组（sizes 缺省 = 均分） */
function normalizedSizes(node: SplitNode): number[] {
  const k = node.children.length;
  const s = node.sizes?.length === k ? node.sizes : Array.from({ length: k }, () => 100 / k);
  const sum = s.reduce((a, b) => a + b, 0) || 1;
  return s.map((v) => v / sum);
}

/** 布局树 → 各节点像素矩形（含 split 与 pane；拖拽热区需要 split 自身的
 *  跨度定位钳制区间）。paneRects = 仅叶窗格子集。gutter = 格间空隙 px：
 *  子段跨度按 (跨度 −(k−1)*gutter) 比例分配、段间留空隙；末段 = 总跨度 −
 *  已铺排量补齐到边缘（2026-12-19 修复：旧公式 avail − base 把已计入的
 *  gutter 又扣了一遍，每组末格恒短 (k−1)*gutter，网格底/右缘留出空隙带） */
export function nodeRects(tree: LayoutNode, w: number, h: number, gutter = 0): Map<string, PaneRect> {
  const out = new Map<string, PaneRect>();
  const walk = (n: LayoutNode, x: number, y: number, rw: number, rh: number): void => {
    if (n.type === "pane") {
      out.set(n.id, { x, y, w: rw, h: rh });
      return;
    }
    const k = n.children.length;
    if (k === 0) return;
    out.set(n.id, { x, y, w: rw, h: rh });
    const sizes = normalizedSizes(n);
    const horiz = n.dir === "horizontal";
    const total = horiz ? rw : rh;
    const avail = Math.max(0, total - (k - 1) * gutter);
    let base = 0;
    n.children.forEach((c, i) => {
      const span = i < k - 1 ? sizes[i] * avail : Math.max(0, total - base);
      if (horiz) walk(c, x + base, y, span, rh);
      else walk(c, x, y + base, rw, span);
      base += span + gutter;
    });
  };
  walk(tree, 0, 0, w, h);
  return out;
}

export function paneRects(tree: LayoutNode, w: number, h: number, gutter = 0): Map<string, PaneRect> {
  const all = nodeRects(tree, w, h, gutter);
  const out = new Map<string, PaneRect>();
  for (const p of dfsPanes(tree)) {
    const r = all.get(p.id);
    if (r) out.set(p.id, r);
  }
  return out;
}

/** 可拖分割线段：dir 'v' = 竖线（分左右列，拖拽改 x）、'h' = 横线（分上下
 *  行，拖拽改 y）；pos = 线在窗内的主轴坐标 px；from/to = 线段跨度 px；
 *  splitId/index 定位「children[index] 与 children[index+1] 之间」 */
export interface DividerSeg {
  splitId: string;
  index: number;
  dir: "v" | "h";
  pos: number;
  from: number;
  to: number;
}

/** 全部可拖分割线段（像素级，供渲染热区与拖拽锚定）：pos = 格间空隙中线。
 *  末段跨度 = 总跨度 − 已铺排量补齐到边缘（同 nodeRects 的 2026-12-19 修复，
 *  两函数几何必须逐字同源） */
export function dividerSegments(tree: LayoutNode, w: number, h: number, gutter = 0): DividerSeg[] {
  const segs: DividerSeg[] = [];
  const walk = (n: LayoutNode, x: number, y: number, rw: number, rh: number): void => {
    if (n.type === "pane") return;
    const k = n.children.length;
    if (k < 2) {
      n.children.forEach((c) => walk(c, x, y, rw, rh));
      return;
    }
    const sizes = normalizedSizes(n);
    const horiz = n.dir === "horizontal";
    const total = horiz ? rw : rh;
    const avail = Math.max(0, total - (k - 1) * gutter);
    let base = 0;
    n.children.forEach((c, i) => {
      const span = i < k - 1 ? sizes[i] * avail : Math.max(0, total - base);
      const end = base + span;
      if (horiz) walk(c, x + base, y, span, rh);
      else walk(c, x, y + base, rw, span);
      if (i < k - 1) {
        const pos = (horiz ? x : y) + end + gutter / 2;
        segs.push(
          horiz
            ? { splitId: n.id, index: i, dir: "v", pos, from: y, to: y + rh }
            : { splitId: n.id, index: i, dir: "h", pos, from: x, to: x + rw },
        );
      }
      base = end + gutter;
    });
  };
  walk(tree, 0, 0, w, h);
  return segs;
}

/** 十字交点（角拖锚点）：竖线与横线段的交（竖线 x 落在横线跨度内且横线 y
 *  落在竖线跨度内）；corner 拖 = 两条线同时随动 */
export interface CornerPt {
  x: number;
  y: number;
  v: DividerSeg;
  h: DividerSeg;
}

export function cornerIntersections(tree: LayoutNode, w: number, h: number): CornerPt[] {
  const segs = dividerSegments(tree, w, h);
  const vs = segs.filter((s) => s.dir === "v");
  const hs = segs.filter((s) => s.dir === "h");
  const out: CornerPt[] = [];
  for (const v of vs) {
    for (const hh of hs) {
      if (v.pos >= hh.from && v.pos <= hh.to && hh.pos >= v.from && hh.pos <= v.to) {
        out.push({ x: v.pos, y: hh.pos, v, h: hh });
      }
    }
  }
  return out;
}

// ── 共线合并层（多主段线）：3×3 等网格中每行的内部横线几何重合（同 y 全
//    宽），独立拖只动一行会让线断成 T 形且交点重复计数。合并 = 同 dir 等
//    pos（±0.5px）且区间重叠的段 → 一条最大跨度线 + 全部归属 split（拖动
//    时各归属线同步随动到同一全局坐标——「其他窗格同步缩小或放大」）──

/** 合并线的归属 split：拖动时该 split 的第 index 条线随全局坐标 pos 联动 */
export interface SegOwner {
  splitId: string;
  index: number;
  /** split 主轴起点（窗口坐标，全局 pos → split 局部换算） */
  relBase: number;
  /** split 主轴跨度 */
  total: number;
  /** 全局可拖下/上界（两侧子树最小跨度钳制） */
  lo: number;
  hi: number;
}

export interface MergedSeg {
  dir: "v" | "h";
  pos: number;
  from: number;
  to: number;
  /** 格间空隙 px（拖拽 cum 换算与归属钳制共用） */
  gutter: number;
  owners: SegOwner[];
}

function splitById(tree: LayoutNode, splitId: string): SplitNode | null {
  if (tree.type === "pane") return null;
  if (tree.id === splitId) return tree;
  for (const c of tree.children) {
    const hit = splitById(c, splitId);
    if (hit) return hit;
  }
  return null;
}

/** 全部合并线（纯函数）：v 横纵各自合并，owners 带各自钳制区间 */
export function mergedSegments(tree: LayoutNode, w: number, h: number, gutter = 0): MergedSeg[] {
  const rects = nodeRects(tree, w, h, gutter);
  const raw = dividerSegments(tree, w, h, gutter);
  const enriched = raw.map((s) => {
    const sn = splitById(tree, s.splitId);
    const r = rects.get(s.splitId);
    const axisX = s.dir === "v";
    const owner: SegOwner = {
      splitId: s.splitId,
      index: s.index,
      relBase: r ? (axisX ? r.x : r.y) : 0,
      total: r ? (axisX ? r.w : r.h) : 1,
      lo: s.pos,
      hi: s.pos,
    };
    if (sn && r) {
      const k = sn.children.length;
      const sizes = sn.sizes?.length === k ? sn.sizes : Array.from({ length: k }, () => 100 / k);
      const sum = sizes.reduce((a, b) => a + b, 0) || 1;
      const avail = Math.max(0, owner.total - (k - 1) * gutter);
      const rel = (i: number): number => (sizes[i] / sum) * avail;
      const axis = axisX ? ("x" as const) : ("y" as const);
      // 线位 = 原点 + Σ左侧内容段 + i*gutter + gutter/2；gutter 定项在
      // lo/hi 差值式中自然抵消，只差内容跨度与内容最小跨度
      let leftSpan = 0;
      let leftMin = 0;
      for (let i = 0; i <= s.index; i++) {
        leftSpan += rel(i);
        const cw = axisX ? rel(i) : r.w;
        const ch = axisX ? r.h : rel(i);
        leftMin += subtreeMinSpan(sn.children[i], axis, cw, ch, gutter);
      }
      let rightSpan = avail - leftSpan;
      let rightMin = 0;
      for (let i = s.index + 1; i < k; i++) {
        const cw = axisX ? rel(i) : r.w;
        const ch = axisX ? r.h : rel(i);
        rightMin += subtreeMinSpan(sn.children[i], axis, cw, ch, gutter);
      }
      owner.lo = s.pos - (leftSpan - leftMin);
      owner.hi = s.pos + (rightSpan - rightMin);
    }
    return { s, owner };
  });
  const out: MergedSeg[] = [];
  for (const { s, owner } of enriched) {
    const hit = out.find(
      (m) => m.dir === s.dir && Math.abs(m.pos - s.pos) < 0.5 && m.from <= s.to + 0.5 && s.from <= m.to + 0.5,
    );
    if (hit) {
      hit.from = Math.min(hit.from, s.from);
      hit.to = Math.max(hit.to, s.to);
      hit.owners.push(owner);
    } else {
      out.push({ dir: s.dir, pos: s.pos, from: s.from, to: s.to, gutter, owners: [owner] });
    }
  }
  return out;
}

/** 合并线拖动（纯函数）：全局 pos 逐归属 split 联动（各自钳制），一次不可
 *  变更。钳制语义：可行态（lo ≤ hi）钳到 [lo, hi]；不可行态（lo > hi——窗
 *  被缩到比最小格合计还小，两壁交叉）放行指针不二次钳制——2026-12-19 回归
 *  实测：旧公式 min(max(pos, lo), hi) 在 lo > hi 时把线瞬移到 hi 极端（下
 *  拖 +25 反向上跳 46px 后冻结），既有状态已在墙外，跟随指针让用户能把布局
 *  拖回可行域 */
export function applyMergedDrag(
  tree: LayoutNode,
  seg: MergedSeg,
  posGlobal: number,
): LayoutNode {
  let out = tree;
  for (const o of seg.owners) {
    const clamped =
      o.lo <= o.hi ? Math.min(Math.max(posGlobal, o.lo), o.hi) : posGlobal;
    out = applyEdgeDrag(out, o.splitId, o.index, clamped - o.relBase, o.total, 0, 0, seg.gutter);
  }
  return out;
}

/** 合并线均分（纯函数）：双击线 = 全部归属 split 各自复位均分 */
export function equalizeMerged(tree: LayoutNode, seg: MergedSeg): LayoutNode {
  let out = tree;
  for (const o of seg.owners) {
    out = equalizeSplit(out, o.splitId);
  }
  return out;
}

/** 合并线全局钳制区间（纯函数，配 vitest）：全部归属 split 各自 [lo,hi] 的
 *  交集——任一归属触底整线即被钳住（「拖到极限」的墙位）。挤压会话据此判
 *  定请求位是否越过墙 */
export function mergedSegRange(seg: MergedSeg): { lo: number; hi: number } {
  let lo = -Infinity;
  let hi = Infinity;
  for (const o of seg.owners) {
    lo = Math.max(lo, o.lo);
    hi = Math.min(hi, o.hi);
  }
  return { lo, hi: Math.max(hi, lo) };
}

/** 挤压受害叶窗格（纯函数，配 vitest）：合并线沿轴拖动方向 sign（+1 = 线
 *  正向移动，左/上侧被挤压；-1 = 右/下侧被挤压）下，紧贴该线被挤压侧的叶
 *  窗格集合——叶缘与线距 = gutter/2（线位居空隙中线，容差只覆盖浮点噪声，
 *  非相邻叶距线 ≥ gutter 必然排除）。span = 该叶沿合并线轴的当前跨度（调用
 *  方算占比供臂展判定）。多主段线跨多 split 时各段贴线叶一并入选——预览合
 *  并线视觉上是同一条线，整列/整行同挤压语义（与主窗「单一邻居叶」口径的
 *  刻意差异：主窗分隔条按 split 逐条、无合并层） */
export function squeezeVictims(
  tree: LayoutNode,
  seg: MergedSeg,
  sign: number,
  w: number,
  h: number,
  gutter = seg.gutter,
  /** 当前线位（网格本地，2026-12-19 补）：拖拽会话中线已随指针移动，格子
   *  矩形是移动后的——沿用 seg.pos（按下时刻的旧线位）求贴边距离恒差一个
   *  拖拽增量，臂展 victim 命中恒空（挤压永不触发，回归实测）。缺省回落
   *  seg.pos 兼容旧调用 */
  posOverride?: number,
): { id: string; span: number }[] {
  const rects = paneRects(tree, w, h, gutter);
  const pos = posOverride ?? seg.pos;
  const tol = gutter / 2 + 1;
  const out: { id: string; span: number }[] = [];
  for (const [id, r] of rects) {
    const edgeDist =
      seg.dir === "v"
        ? sign > 0
          ? r.x + r.w + gutter / 2 - pos
          : r.x - gutter / 2 - pos
        : sign > 0
          ? r.y + r.h + gutter / 2 - pos
          : r.y - gutter / 2 - pos;
    if (Math.abs(edgeDist) <= tol) {
      out.push({ id, span: seg.dir === "v" ? r.w : r.h });
    }
  }
  return out;
}

/** 合并线交点（角拖锚点，纯函数）：合并后 v×h 唯一相交点 */
export function mergedCorners(tree: LayoutNode, w: number, h: number): { x: number; y: number; v: MergedSeg; h: MergedSeg }[] {
  const segs = mergedSegments(tree, w, h);
  const vs = segs.filter((s) => s.dir === "v");
  const hs = segs.filter((s) => s.dir === "h");
  const out: { x: number; y: number; v: MergedSeg; h: MergedSeg }[] = [];
  for (const v of vs) {
    for (const hh of hs) {
      if (v.pos >= hh.from && v.pos <= hh.to && hh.pos >= v.from && hh.pos <= v.to) {
        out.push({ x: v.pos, y: hh.pos, v, h: hh });
      }
    }
  }
  return out;
}

/** 合并角拖（纯函数）：两条合并线同时随动（各归属 split 全联动） */
export function applyMergedCornerDrag(
  tree: LayoutNode,
  v: MergedSeg,
  h: MergedSeg,
  xGlobal: number,
  yGlobal: number,
): LayoutNode {
  return applyMergedDrag(applyMergedDrag(tree, v, xGlobal), h, yGlobal);
}

/** 子树在 axis 主轴上的最小像素跨度（递归：同轴 split = Σ 各段最小〔按当
 *  前比例分配的 px 递归〕；正交 split = max 各层最小〔层间共享整段跨度〕；
 *  叶 = 固定最小格尺寸） */
export function subtreeMinSpan(
  node: LayoutNode,
  axis: "x" | "y",
  w: number,
  h: number,
  gutter = 0,
): number {
  if (node.type === "pane") return axis === "x" ? PV_PANE_MIN_W : PV_PANE_MIN_H;
  const k = node.children.length;
  if (k === 0) return 0;
  const sizes = normalizedSizes(node);
  const horiz = node.dir === "horizontal";
  const sameAxis = (horiz && axis === "x") || (!horiz && axis === "y");
  const avail = Math.max(0, (horiz ? w : h) - (k - 1) * gutter);
  if (sameAxis) {
    let sum = (k - 1) * gutter;
    node.children.forEach((c, i) => {
      const cw = horiz ? sizes[i] * avail : w;
      const ch = horiz ? h : sizes[i] * avail;
      sum += subtreeMinSpan(c, axis, cw, ch, gutter);
    });
    return sum;
  }
  return Math.max(
    ...node.children.map((c, i) => {
      const cw = horiz ? w : sizes[i] * avail;
      const ch = horiz ? sizes[i] * avail : h;
      return subtreeMinSpan(c, axis, cw, ch, gutter);
    }),
  );
}

/** 移动分割线（纯函数）：把 splitId 的第 index 条线（children[index] 与
 *  children[index+1] 之间，线位 = Σ sizes[0..index]）挪到主轴 posPx——
 *  相邻两侧 sizes 一步转移（两侧子树整体同步缩放，子树内部比例不变），
 *  minLeftPx/minRightPx = 两侧子树最小跨度（subtreeMinSpan 预先算好），
 *  pos 钳制后写回百分比 */
export function applyEdgeDrag(
  tree: LayoutNode,
  splitId: string,
  index: number,
  posPx: number,
  totalPx: number,
  minLeftPx: number,
  minRightPx: number,
  gutter = 0,
): LayoutNode {
  if (tree.type === "pane") return tree;
  if (tree.id === splitId) {
    const k = tree.children.length;
    const sizes = normalizedSizes(tree);
    const avail = Math.max(0, totalPx - (k - 1) * gutter);
    let cum = 0;
    for (let j = 0; j <= index; j++) cum += sizes[j];
    const loC = Math.max(0.02, minLeftPx / avail);
    const hiC = Math.min(0.98, 1 - minRightPx / avail);
    const c = Math.min(Math.max(hiC, loC), Math.max(loC, Math.min(hiC, (posPx - index * gutter - gutter / 2) / avail)));
    const delta = c - cum;
    return {
      ...tree,
      sizes: sizes.map((s, j) => {
        if (j === index) return (s + delta) * 100;
        if (j === index + 1) return (s - delta) * 100;
        return s * 100;
      }),
    };
  }
  return {
    ...tree,
    children: tree.children.map((c) =>
      applyEdgeDrag(c, splitId, index, posPx, totalPx, minLeftPx, minRightPx),
    ),
  };
}

/** 角拖（纯函数）：十字交点随 (xPx, yPx) 移动——竖线与横线两条分割线各自
 *  独立钳制、一次不可变更新 */
export function applyCornerDrag(
  tree: LayoutNode,
  corner: CornerPt,
  xPx: number,
  yPx: number,
  minW: { vLeft: number; vRight: number; total: number },
  minH: { hTop: number; hBottom: number; total: number },
): LayoutNode {
  const moved = applyEdgeDrag(tree, corner.v.splitId, corner.v.index, xPx, minW.total, minW.vLeft, minW.vRight);
  return applyEdgeDrag(moved, corner.h.splitId, corner.h.index, yPx, minH.total, minH.hTop, minH.hBottom);
}

/** 线在树中的当前位（网格本地，纯函数，配 vitest）：拖拽钳制后指针目标
 *  ≠ 实际线位（贴墙被钳回），臂展 victim 命中与贴墙判定必须用实际线位——
 *  按 dir + 首归属 (splitId, index) 从重算的合并线里取 */
export function mergedLinePos(
  tree: LayoutNode,
  dir: "v" | "h",
  owners: { splitId: string; index: number }[],
  w: number,
  h: number,
  gutter = 0,
): number | null {
  const hit = mergedSegments(tree, w, h, gutter).find(
    (s) => s.dir === dir && owners.some((o) => o.splitId === s.owners[0]?.splitId && o.index === s.owners[0]?.index),
  );
  return hit ? hit.pos : null;
}

/** 智能排列（纯函数）：n 格 canonical 分割树——格数 = n（1-9 任意组合，
 *  永无空格），wide = 窗宽 ≥ 窗高（横窗用横向系、竖窗用纵向系）。填格由
 *  调用方按 DFS 序灌入 */
export function smartTree(n: number, wide: boolean, mk: (path: string) => LayoutNode): LayoutNode {
  const count = Math.min(Math.max(n, 1), 9);
  const leaf = (): LayoutNode => mk("");
  const row = (...kids: LayoutNode[]): LayoutNode => mkSplit("vertical", kids); // 上下堆叠
  const col = (...kids: LayoutNode[]): LayoutNode => mkSplit("horizontal", kids); // 左右并排
  const seq = (maker: (kids: LayoutNode[]) => LayoutNode, k: number): LayoutNode =>
    maker(Array.from({ length: k }, leaf));
  const rowN = (k: number): LayoutNode => seq((kids) => row(...kids), k);
  const colN = (k: number): LayoutNode => seq((kids) => col(...kids), k);
  const w = wide;
  switch (count) {
    case 1:
      return leaf();
    case 2:
      return w ? colN(2) : rowN(2);
    case 3:
      // 横窗：左整列 + 右上下；竖窗：上左右 + 下整行
      return w ? col(leaf(), rowN(2)) : row(colN(2), leaf());
    case 4:
      return col(rowN(2), rowN(2)); // 2×2 两版同形
    case 5:
      // 横窗：上 2 下 3；竖窗：左 2 右 3
      return w ? row(colN(2), colN(3)) : col(rowN(2), rowN(3));
    case 6:
      // 横窗：上 3 下 3；竖窗：左 2 右 2 右 2（三行两列）
      return w ? row(colN(3), colN(3)) : col(rowN(2), rowN(2), rowN(2));
    case 7:
      // 横窗：上 1×3 + 下 2×2；竖窗：左 1×3 + 右 2×2
      return w ? row(colN(3), col(rowN(2), rowN(2))) : col(rowN(3), row(colN(2), colN(2)));
    case 8:
      // 横窗：上 4 下 4（两行四列）；竖窗：左 4 右 4（四行两列）
      return w ? row(colN(4), colN(4)) : col(rowN(4), rowN(4));
    default:
      return col(rowN(3), rowN(3), rowN(3)); // 3×3
  }
}

/** 双击均分（纯函数）：splitId 的 sizes 复位为均分 */
export function equalizeSplit(tree: LayoutNode, splitId: string): LayoutNode {
  if (tree.type === "pane") return tree;
  if (tree.id === splitId) {
    const k = tree.children.length;
    return { ...tree, sizes: Array.from({ length: k }, () => 100 / k) };
  }
  return { ...tree, children: tree.children.map((c) => equalizeSplit(c, splitId)) };
}

// ═══ 主窗文件窗格四角顶点拖拽（2026-12-19 用户需求「给文件窗格增加四角顶
// 点拖拽调整宽度高度、拖拽把手圆形」）：主窗由 react-resizable-panels 渲
// 染，角把手锚点取分隔条 DOM 实测几何（像素真值——树内 sizes 在库拖拽中不
// 更新，DOM 才是布局事实源）；拖拽经 Group 命令式 setLayout 逐归属组联动、
// 松手才写回 store（同挤压会话「拖拽中 setLayout 会打断拖拽」的规避口径）。
// 本节四函数为该交互的纯函数层（外扩 / 合并 / 相交 / 位移钳制），配 vitest ═══

/** 单轴可拖段（pos = 主轴坐标 px，from/to = 线段跨度 px）：主窗角把手由分
 *  隔条 DOM 实测段合并/相交，与树内 DividerSeg（带 splitId/index）解耦 */
export interface AxisSeg {
  pos: number;
  from: number;
  to: number;
}

/** 共线段合并（纯函数，配 vitest）：pos 相差 <0.5px 且区间重叠（端点相触
 *  ±0.5 容差，容得下相邻行的沟槽间隙）的段合并为一条最大跨度段——主窗各行
 *  列宽独立，等宽预设下跨行竖线几何重合，合并后拖一条 = 整线随动（同预览
 *  mergedSegments 语义）；members = 各段成员在输入数组的下标（按 pos 升序），
 *  拖拽会话据此逐归属组联动 */
export function mergeAxisSegs(
  segs: AxisSeg[],
): { seg: AxisSeg; members: number[] }[] {
  const order = segs
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.pos - b.s.pos || a.s.from - b.s.from);
  const out: { seg: AxisSeg; members: number[] }[] = [];
  for (const { s, i } of order) {
    const hit = out.find(
      (m) =>
        Math.abs(m.seg.pos - s.pos) < 0.5 &&
        m.seg.from <= s.to + 0.5 &&
        s.from <= m.seg.to + 0.5,
    );
    if (hit) {
      hit.seg = {
        pos: hit.seg.pos,
        from: Math.min(hit.seg.from, s.from),
        to: Math.max(hit.seg.to, s.to),
      };
      hit.members.push(i);
    } else {
      out.push({ seg: { ...s }, members: [i] });
    }
  }
  return out;
}

/** 段跨度扩展（纯函数，配 vitest）：按正交分隔带厚度外扩（pad = 带厚 / 2 +
 *  0.25）——主窗相邻行的竖分隔段之间隔着横分隔带（带厚 = max(gutter, 6px)），
 *  实测 DOM 段互不重叠，按 ±0.5 原样合并/相交恒空手；外扩后几何重合的段才
 *  能合并成整线、横竖段才能交出角点（同预览网格以无沟槽模型计算角点几何的
 *  口径）。pos 不动，只扩 from/to */
export function expandAxisSegs(segs: AxisSeg[], pad: number): AxisSeg[] {
  return segs.map((s) => ({ pos: s.pos, from: s.from - pad, to: s.to + pad }));
}

/** 十字交点（纯函数，配 vitest）：竖段与横段相交（v.pos 落在横段跨度内且
 *  h.pos 落在竖段跨度内，±0.5 容差覆盖边界相触）= 主窗角把手锚点；vi/hi =
 *  命中的输入段下标（调用方据此配对合并线成员） */
export function crossPoints(
  vs: AxisSeg[],
  hs: AxisSeg[],
): { x: number; y: number; vi: number; hi: number }[] {
  const out: { x: number; y: number; vi: number; hi: number }[] = [];
  for (let vi = 0; vi < vs.length; vi++) {
    const v = vs[vi];
    for (let hi = 0; hi < hs.length; hi++) {
      const h = hs[hi];
      if (
        v.pos >= h.from - 0.5 &&
        v.pos <= h.to + 0.5 &&
        h.pos >= v.from - 0.5 &&
        h.pos <= v.to + 0.5
      ) {
        out.push({ x: v.pos, y: h.pos, vi, hi });
      }
    }
  }
  return out;
}

/** 主窗 Panel 占比地板（与 LayoutView 的 Panel minSize="8%" 同源同值——改
 *  一处必须改另一处） */
export const PANE_MIN_PCT = 8;

/** 分隔线位移换算（纯函数，配 vitest）：子面板链（sizes 按孩子序）中第
 *  sepIndex 条分隔线（children[sepIndex-1] 与 children[sepIndex] 之间）的
 *  累积占比移到 targetCum——钳制只作用在两侧这一对面板上（其余孩子不动，
 *  累积和地板由「每格 ≥ floor」自然保证），越界请求钳到地板即停（「拖到
 *  极限」的墙位）；返回 [前一侧新占比, 后一侧新占比]，sepIndex 非法返回
 *  null（调用方跳过该归属组） */
export function sepShift(
  sizes: number[],
  sepIndex: number,
  targetCum: number,
  floor: number = PANE_MIN_PCT,
): [number, number] | null {
  const k = sizes.length;
  if (sepIndex < 1 || sepIndex >= k) return null;
  let cum = 0;
  for (let i = 0; i < sepIndex; i++) cum += sizes[i];
  const d = Math.min(
    Math.max(targetCum - cum, floor - sizes[sepIndex - 1]),
    sizes[sepIndex] - floor,
  );
  return [sizes[sepIndex - 1] + d, sizes[sepIndex] - d];
}

// ═══ 预览窗格拖到目标窗格四边 = 移动插入该侧（2026-12-19 用户需求「拖动
// 到窗格左侧以及其他方向：把窗格移动到窗格 1 左边，之前第一行两格的布局
// 变成一行三格并列」——拖拽语义从「只交换」扩展为「中心交换 + 四边移动
// 插入」，树重构纯函数，配 vitest）═══

/** 拖放落点方位（相对目标窗格） */
export type PaneSide = "left" | "right" | "top" | "bottom";

/** 移动窗格到目标窗格指定侧（纯函数）：先按树折叠移除拖拽格（邻居吞并），
 *  再把拖拽格（原 id/标签/状态全保留）插入目标格在该侧的邻位——目标父组
 *  方向与侧轴同向时原组内插入（份额按比例让出），方向不同时用新 split 包
 *  住目标格。例：vertical[horizontal[A,B], C] 中把 C 拖到 A 左侧 →
 *  horizontal[C,A,B]（一行三格并列）。拖拽格不存在/与目标同格/目标不存在
 *  时原树返回 */
export function movePaneBeside(
  tree: LayoutNode,
  draggedId: string,
  targetId: string,
  side: PaneSide,
): LayoutNode {
  if (draggedId === targetId) return tree;
  const dragged = dfsPanes(tree).find((p) => p.id === draggedId);
  if (!dragged) return tree;
  if (!dfsPanes(tree).some((p) => p.id === targetId)) return tree;
  const rest = closePane(tree, draggedId);
  if (rest === tree) return tree; // 根唯一格不可移除
  const axis: SplitDir = side === "left" || side === "right" ? "horizontal" : "vertical";
  const before = side === "left" || side === "top";
  let done = false;
  const insert = (n: LayoutNode): LayoutNode => {
    if (done) return n;
    if (n.type === "pane") {
      // 根单格（防御路径）：用新 split 包住
      if (n.id === targetId) {
        done = true;
        return mkSplit(axis, before ? [dragged, n] : [n, dragged]);
      }
      return n;
    }
    const idx = n.children.findIndex((c) => c.type === "pane" && c.id === targetId);
    if (idx >= 0) {
      done = true;
      if (n.dir === axis) {
        // 同轴父组：原组内插入邻位，份额按比例让出
        const at = before ? idx : idx + 1;
        const fr = normalizedSizes(n);
        const shift = 1 / (n.children.length + 1);
        const children = [...n.children];
        children.splice(at, 0, dragged);
        const sizes = children.map((_, j) =>
          j === at ? shift * 100 : fr[j < at ? j : j - 1] * (1 - shift) * 100,
        );
        return { ...n, children, sizes };
      }
      // 方向不同：新 split 包住目标格（上下拖进左右组 / 左右拖进上下组）
      const pair = before ? [dragged, n.children[idx]] : [n.children[idx], dragged];
      const children = [...n.children];
      children[idx] = mkSplit(axis, pair);
      return { ...n, children };
    }
    return { ...n, children: n.children.map(insert) };
  };
  const out = insert(rest);
  return done ? out : tree;
}
