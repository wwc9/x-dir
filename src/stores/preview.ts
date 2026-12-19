// 快速预览状态（Quick Look 模型）：Space 唤起，↑/↓ 在队列内循环切换，
// 队列 = 唤起时活动窗格列表中的全部文件。选中态同步由 keyboard.ts 完成。
// 单文件生命周期纪律（铁律 2/3）：同一时刻只渲染队列中的一条，关闭即清队列释放引用。
// 唤起统一走 openRouted 路由（三档 settings.pvMode，2026-12-18 独立窗口为
// 默认档）：window = 独立 OS 小窗（Rust preview_win.rs，本 store 不持有其
// 状态——每个 pv-* 窗是独立 WebView 自持快照）；pane/auto+有栏 = 停靠栏；
// 全局浮层仅存「取消固定」显式回退路径（openPreview 仍被 PvDock 使用）。

import { create } from "zustand";

import { dfsPanes } from "../lib/layoutTree";
import { PV_MAX_PANES, api, type FileEntry } from "../lib/ipc";
import { t } from "../lib/i18n";
import { emitPvFill } from "../lib/pvBus";
import { bumpTool } from "../lib/toolStats";
import { useLayout } from "./layout";
import { usePanes } from "./panes";
import { useSettings } from "./settings";
import { useUi } from "./ui";

interface PreviewStore {
  queue: FileEntry[];
  index: number;
  /** 预览内查找条开关（Ctrl+F 唤起；词/命中序号由宿主 QuickPreview 持有） */
  searchOpen: boolean;
  /** 存活独立预览窗数（"pv-changed" 事件维护，Rust 注册表口径）：主窗 Esc
   *  分支同步判定用——>0 时 Esc 逐关最新窗，=0 时 Esc 落回原阶梯 */
  windowCount: number;
  /** 连续空格免重传（2026-12-19 方案 5）：上次 fill 的队列数组引用——列表
   *  快照 entries 是闭包内稳定引用，同引用 = 预览窗队列已是同内容，fill 免
   *  传全量只传命中集；列表刷新（引用变）自动回退全量 */
  lastFillQueue: FileEntry[] | null;
  /** 预览是否打开（queue 非空即视为打开） */
  openPreview(queue: FileEntry[], index: number): void;
  /** 唤起统一路由（Space 与功能区「预览」共用，三档 settings.pvMode）：
   *  window = 独立 OS 小窗（默认档，同文件聚焦去重；selectedPaths 命中 ≥2
   *  时按选中各开一窗、上限 PV_MAX_WINDOWS）；pane = 恒开活动窗格停靠栏 +
   *  目标置选；auto = 有停靠栏在场进停靠否则独立窗口 */
  openRouted(queue: FileEntry[], index: number, selectedPaths?: string[]): void;
  close(): void;
  /** 循环切换（Quick Look 惯例：到尾回头） */
  next(): void;
  prev(): void;
  goto(i: number): void;
  current(): FileEntry | null;
  /** 删除当前预览项后前进（回收站删除 / Delete 键与删除钮共用）：队列移除
   *  当前项，序号 wrap 到同位（原下一项）或回绕末项；队列空即关预览 */
  removeCurrent(): void;
  setSearchOpen(v: boolean): void;
  /** 存活独立预览窗数落库（App.tsx "pv-changed" 监听调用） */
  setWindowCount(n: number): void;
}

function wrap(i: number, n: number): number {
  return n <= 0 ? 0 : ((i % n) + n) % n;
}

/** Space 唤起时的起始下标（纯函数）：选中集合中第一个命中队列的条目（按路径匹配，
 *  搜索结果跨目录同名时路径才唯一）；无选中 / 选中不在队列 = -1（调用方不开预览）。
 *  空选不响应是 Quick Look 惯例——回落 0 会「预览第一项」，配合 Delete 键即构成
 *  「没选任何东西却删掉了第一项」的误删链（2026-11-27 实测事故定案） */
export function pickStartIndex(files: FileEntry[], selectedPaths: string[]): number {
  if (!selectedPaths.length) return -1;
  const sel = new Set(selectedPaths);
  const i = files.findIndex((f) => sel.has(f.path));
  return i >= 0 ? i : -1;
}

/** 任意窗格停靠栏在场 = 停靠模式生效（Space / 功能区「预览」共用的路由判定单源） */
export function anyPvDockOpen(): boolean {
  const { tree } = useLayout.getState();
  return tree ? dfsPanes(tree).some((p) => p.pvDock) : false;
}

export const usePreview = create<PreviewStore>()((set, get) => ({
  queue: [],
  index: 0,
  searchOpen: false,
  windowCount: 0,
  lastFillQueue: null,

  openPreview(queue, index) {
    if (!queue.length) return;
    bumpTool("preview"); // 工具统计：每次唤起快速预览计一次
    // 搜索视角与选中集保持原样（预览不打断搜索结果）；与搜索浮层的压叠由
    // .bp6-overlay 层级解决（浮层盖住搜索框），不走收起搜索（2026-10-17 二次定案）
    set({ queue, index: wrap(index, queue.length), searchOpen: false });
  },

  openRouted(queue, index, selectedPaths) {
    if (!queue.length) return;
    // 三档模式（settings.pvMode，2026-12-18 用户定案「改造为独立窗口」删
    // 全局共享档）：pane 恒停靠；auto = 有停靠栏在场进停靠否则预览界面；
    // window = 多窗格预览界面（单例 pv-main 窗，多选自动扩格上限 9 格）。
    // 全局浮层不再是任何档的路由目标（仅存「取消固定」显式回退路径与全盘
    // 搜索内嵌宿主）
    const mode = useSettings.getState().pvMode;
    if (mode === "pane" || (mode === "auto" && anyPvDockOpen())) {
      // 停靠路径：活动窗格开栏 + 目标条目置选（停靠栏跟随选中显示；目标序位
      // 与浮层同 wrap 口径——功能区「预览」空选传 -1 时同样回绕末项）
      const pane = useLayout.getState().activePane();
      const tabId = pane?.tabs[pane.activeTab]?.id;
      if (!pane || !tabId) {
        get().openPreview(queue, index);
        return;
      }
      const target = queue[wrap(index, queue.length)];
      if (!target) return;
      bumpTool("preview");
      useLayout.getState().setPanePvDock(pane.id, true);
      // 目标已在当前选中集内（Space 划选后开栏）= 不动选中——多选不坍缩、
      // Shift 连选 anchor 不被改写（浮层路径从不改选中，两路对称）；仅空选/
      // 目标不在选中集（功能区「预览」wrap 末项等）置选
      const sel = usePanes.getState().tabs[tabId]?.selected ?? [];
      if (!sel.includes(target.path)) {
        usePanes.getState().setSelected(tabId, [target.path], target.path);
      }
      return;
    }
    // 预览界面路径（2026-12-18 多窗格预览界面，散开逐文件多窗已归档）：
    // 单例 pv-main 窗开关——未开建窗（载荷走 pv_take_init）、已开聚焦 + 补发
    // pv-fill。命中集 = selectedPaths 过滤（无选中信息/零命中回落 index 位
    // 单文件），上限 PV_MAX_PANES（9 格）超选 toast 截断；几何记忆（2026-12-
    // 19 起）由 Rust 直读档，不经前端透传——store 副本经 save_settings 竞态
    // 顶掉磁盘新值实测复现
    const selSet = new Set(selectedPaths ?? []);
    const hits = (selectedPaths?.length ? queue.filter((f) => selSet.has(f.path)) : [queue[wrap(index, queue.length)]])
      .filter(Boolean)
      .slice(0, PV_MAX_PANES)
      .map((f) => f.path);
    if (!hits.length) return;
    bumpTool("preview");
    if (selectedPaths && selectedPaths.filter((p) => selSet.has(p)).length > PV_MAX_PANES) {
      useUi
        .getState()
        .toast(t("已选中 {n} 个，最多同时预览 {max} 个", { n: selectedPaths.filter((p) => selSet.has(p)).length, max: PV_MAX_PANES }));
    }
    // 连续空格免重传（2026-12-19 方案 5）：快照 entries 引用与上次一致 =
    // 预览窗队列已是同内容，fill 免传全量只传命中集；列表刷新（引用变）自
    // 动回退全量。建窗路径不受影响（载荷走 pv_take_init 传全量）
    const sameQueue = get().lastFillQueue === queue;
    set({ lastFillQueue: queue });
    void (async () => {
      const status = await api
        .pvOpen({ queue, selected: hits })
        .catch((err) => {
          useUi.getState().toast(String(err), "error");
          return null;
        });
      if (status === "focused") await emitPvFill(queue, hits, sameQueue);
    })();
  },

  close() {
    set({ queue: [], index: 0, searchOpen: false });
  },

  next() {
    const { queue, index } = get();
    if (queue.length) set({ index: wrap(index + 1, queue.length) });
  },

  prev() {
    const { queue, index } = get();
    if (queue.length) set({ index: wrap(index - 1, queue.length) });
  },

  goto(i) {
    const { queue } = get();
    if (queue.length) set({ index: wrap(i, queue.length) });
  },

  current() {
    const { queue, index } = get();
    return queue[index] ?? null;
  },

  removeCurrent() {
    const { queue, index } = get();
    if (!queue.length) return;
    const next = queue.filter((_, i) => i !== index);
    if (!next.length) {
      set({ queue: [], index: 0, searchOpen: false });
      return;
    }
    set({ queue: next, index: wrap(index, next.length) });
  },

  setSearchOpen(v) {
    if (get().queue.length) set({ searchOpen: v });
  },

  setWindowCount(n) {
    if (get().windowCount !== n) set({ windowCount: n });
  },
}));
