// 全局快捷键（§7.2）：地址栏等输入框内只处理 Esc 失焦，其余键路由到
// 活动窗格的 ListHandlers（lib/listRegistry）。

import { dfsPanes } from "./layoutTree";
import { t } from "./i18n";
import { usePanes } from "../stores/panes";
import type { ViewMode, FileEntry } from "./ipc";
import { THIS_PC } from "./ipc";
import { getList } from "./listRegistry";
import { recordRecentFile } from "./recentFiles";
import { zoomStep } from "./zoom";
import { DENSITY } from "./tokens";
import { useUndo } from "./undo";
import { useLayout } from "../stores/layout";
import { closePaneConfirmed, useUi } from "../stores/ui";
import { useSettings } from "../stores/settings";
import { pickStartIndex, usePreview, anyPvDockOpen } from "../stores/preview";
import { bumpTool } from "./toolStats";
import { typeAheadCycle, typeAheadRematch, typeAheadStep, type TypeAheadMatch } from "./typeAhead";
import { deletePaths } from "./operations";
import { api } from "./ipc";
import { lastMousePos } from "./cursor";

type Dir = "up" | "down" | "left" | "right";

// ── 首字母跳转（type-ahead）缓冲：无修饰键单字符累积，停顿 DENSITY.typeAheadMs
//    即清空；匹配逻辑在 lib/typeAhead.ts（纯函数，配单测）。缓冲与命中经
//    useUi.typeAhead 回显到活动窗格列表角落的定位 pill ──
let taBuf = "";
let taTimer: number | undefined;
/** 最近一次生效匹配（含生效针/档位）：Tab 循环与 Backspace 重匹配的依据；
 *  无命中为 null（此时 Tab 无集可循环） */
let taMatch: TypeAheadMatch | null = null;

function typeAheadReset(): void {
  taBuf = "";
  taMatch = null;
  if (taTimer !== undefined) {
    clearTimeout(taTimer);
    taTimer = undefined;
  }
  useUi.getState().setTypeAhead(null);
}

/** 供列表组件在硬切换目录（load 上下文变化）时清缓冲：缓冲是模块级会话态，
 *  换目录后旧缓冲继续接续匹配、旧回显 pill 残留到超时（2026-11-27 审查修复） */
export function resetTypeAhead(): void {
  typeAheadReset();
}

function focusNearest(activePaneId: string, dir: Dir): boolean {
  const nodes = Array.from(
    document.querySelectorAll<HTMLElement>("[data-pane-id]"),
  );
  const mine = nodes.find((n) => n.dataset.paneId === activePaneId);
  if (!mine) return false;
  const r0 = mine.getBoundingClientRect();
  const cx0 = r0.left + r0.width / 2;
  const cy0 = r0.top + r0.height / 2;
  let best: { id: string; d: number } | null = null;
  for (const n of nodes) {
    const id = n.dataset.paneId;
    if (!id || id === activePaneId) continue;
    const r = n.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let ok = false;
    let d = 0;
    if (dir === "left") {
      ok = r.right <= r0.left + 1;
      d = Math.abs(cy - cy0) * 3 + (r0.left - r.right);
    } else if (dir === "right") {
      ok = r.left >= r0.right - 1;
      d = Math.abs(cy - cy0) * 3 + (r.left - r0.right);
    } else if (dir === "up") {
      ok = r.bottom <= r0.top + 1;
      d = Math.abs(cx - cx0) * 3 + (r0.top - r.bottom);
    } else {
      ok = r.top >= r0.bottom - 1;
      d = Math.abs(cx - cx0) * 3 + (r.top - r0.bottom);
    }
    if (ok && d >= 0 && (!best || d < best.d)) best = { id, d };
  }
  if (best) {
    useLayout.getState().setActive(best.id);
    return true;
  }
  return false;
}

export function onGlobalKeyDown(e: KeyboardEvent): void {
  const k0 = e.key;
  const ctrl0 = e.ctrlKey || e.metaKey;
  // Esc 的任何取消路径都顺带清掉 type-ahead 缓冲与回显 pill（若在缓冲中）
  if (k0 === "Escape") typeAheadReset();
  // WebView2 浏览器加速键（F5/F3 重载与查找栏、Ctrl+R 重载、Ctrl+F 查找栏、
  // Ctrl+P 打印）已在 Rust 侧关闭（src-tauri lib.rs），此处兜底：这些键在任何
  // 早退分支（输入框聚焦/模态守卫）都不得漏给 WebView2，否则整页重载（内存态
  // 全丢）/系统查找栏/打印框会抢在应用前面。F5 拦截后继续下落，由下方正常分支
  // 刷新活动窗格；F3 已释放给 Explorer 搜索框语义（2026-12-07），只拦不动作
  if (
    k0 === "F5" ||
    k0 === "F3" ||
    (ctrl0 && !e.altKey && ["r", "f", "p"].includes(k0.toLowerCase()))
  ) {
    e.preventDefault();
  }
  // ── 文本复制让路（2026-11-23 用户需求「预览/关于等界面的文本要支持复制」）：
  //    正文选区在场时 Ctrl+C / Ctrl+X 交还浏览器原生复制，不再路由成列表文件
  //    复制/剪切——快速预览开着时 ui.dialog 不置位、按键会一路落到列表路由，
  //    关于等浮窗对话框（aboutOpen 等独立开关不经模态守卫）同理，文本复制
  //    曾被文件复制劫持；Ctrl+A 在选区所在的文本容器（预览正文 / 对话框内容
  //    面）内全选，替代会选中整页 UI 文字的浏览器全选。node 测试环境无
  //    getSelection：整体跳过，保持原路由 ──
  const selApi =
    typeof window.getSelection === "function" ? window.getSelection() : null;
  if (
    selApi &&
    selApi.type === "Range" &&
    !selApi.isCollapsed &&
    ctrl0 &&
    !e.altKey &&
    !e.shiftKey
  ) {
    const lo = k0.toLowerCase();
    if (lo === "c" || lo === "x") return;
    if (lo === "a") {
      const anchor = selApi.anchorNode;
      const hostEl =
        anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
      const box = hostEl?.closest?.(".np-pv-body, .bp6-dialog-body") ?? null;
      if (box && typeof document.createRange === "function") {
        const rg = document.createRange();
        rg.selectNodeContents(box);
        selApi.removeAllRanges();
        selApi.addRange(rg);
        e.preventDefault();
        return;
      }
    }
  }
  // 右键菜单打开：Esc 关闭（其余键被下方模态守卫拦截）
  if (e.key === "Escape" && useUi.getState().menu) {
    useUi.getState().closeMenu();
    e.preventDefault();
    return;
  }
  // ── 快捷键速查浮层（2026-12-14 界面友好度批，清单 id shortcuts-sheet）：
  //    Ctrl+/ 呼出、再按关闭；Esc 关闭。置于模态守卫之前——浮层开着时守卫
  //    拦截其余全局键（不路由到背后列表），但开关本身要能穿透。呼出仍尊重
  //    其余模态（对话框/整页/菜单/功能库面板在场时不呼出）：浮层 z 落契约
  //    90 档低于对话框 100，开在对话框下面等于不可见，不如不开 ──
  const sheetUi = useUi.getState();
  if (
    ctrl0 &&
    !e.altKey &&
    !e.shiftKey &&
    k0 === "/" &&
    !sheetUi.dialog &&
    !sheetUi.globalSearch &&
    !sheetUi.menu &&
    !sheetUi.menuPage &&
    !sheetUi.palette &&
    !sheetUi.calendarOpen &&
    !sheetUi.statsOpen
  ) {
    sheetUi.shortcutsOpen ? sheetUi.closeShortcuts() : sheetUi.openShortcuts();
    e.preventDefault();
    return;
  }
  if (k0 === "Escape" && sheetUi.shortcutsOpen) {
    sheetUi.closeShortcuts();
    e.preventDefault();
    return;
  }
  // 独立页（右键菜单编辑页 / 全盘搜索页 / 工作日历页，占满顶栏以下整区）：Esc 关闭；
  // 输入框内先失焦（菜单页/日历页语义）/ 由页面自带 onKeyDown 关闭（搜索页两处
  // 输入框均 stopPropagation，不落到这里）。设置已是浮窗 Dialog，Esc 由 Blueprint 处理。
  // 页面上叠着对话框（重置预设确认/设置浮窗）或 Blueprint 弹层（NpSelect 下拉/
  // 条件编辑浮层/预设菜单）时 Esc 只关最上层的它——Blueprint 与此处都会收到
  // 同一事件，若不避开会连页面一起退出
  const pageUi = useUi.getState();
  if (
    e.key === "Escape" &&
    (pageUi.menuPage || pageUi.globalSearch || pageUi.calendarOpen || pageUi.statsOpen) &&
    !pageUi.dialog &&
    !document.querySelector(".bp6-popover")
  ) {
    const t = e.target as HTMLElement | null;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) {
      t.blur();
    } else if (pageUi.menuPage) {
      useUi.getState().closeMenuPage();
    } else if (pageUi.calendarOpen) {
      useUi.getState().closeCalendar();
    } else if (pageUi.statsOpen) {
      useUi.getState().closeStatsPage();
    } else {
      useUi.getState().closeGlobalSearch();
    }
    e.preventDefault();
    return;
  }
  // 模态面（对话框 / 全盘搜索 / 右键菜单 / 菜单编辑页 / 功能库面板）打开：
  // 全局快捷键一律停用——否则 Enter 确认删除会同时 onEnter"打开"被删文件，
  // 方向键会移动背后列表。面板内控件自带按键处理（Blueprint canEscapeKeyClose /
  // 面板 onKeyDown）；功能库面板由 CommandPalette 的 window 捕获监听全权处理
  const ui = useUi.getState();
  if (
    ui.dialog ||
    ui.globalSearch ||
    ui.menu ||
    ui.menuPage ||
    ui.palette ||
    ui.shortcutsOpen ||
    ui.calendarOpen ||
    ui.statsOpen
  )
    return;
  // Ctrl +/-/0：界面缩放（输入框内同样生效，与浏览器缩放习惯一致）
  if ((e.ctrlKey || e.metaKey) && ["=", "+", "-", "0"].includes(e.key)) {
    const s = useSettings.getState();
    s.update({ uiZoom: e.key === "0" ? 1 : zoomStep(s.uiZoom, e.key === "-" ? -1 : 1) });
    e.preventDefault();
    return;
  }
  const target = e.target as HTMLElement | null;
  if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) {
    if (e.key === "Escape") target.blur();
    return;
  }
  const { tree, activePaneId } = useLayout.getState();
  if (!tree || !activePaneId) return;

  const pane = dfsPanes(tree).find((p) => p.id === activePaneId);
  const tabId = pane?.tabs[pane.activeTab]?.id ?? null;
  const list = getList(tabId);
  const k = e.key;
  const ctrl = e.ctrlKey || e.metaKey;
  const lower = k.toLowerCase();

  // ── 快速预览（Quick Look 惯例）：Space 开/关；开着时 ↑/↓ 循环切换（选中态同步
  //    由 QuickPreviewHost 统一处理），Enter = 用默认程序打开，Esc 关闭。
  //    Space 忽略键盘自动重复（e.repeat）：长按只首次生效一次，不反复开关面板
  //    （Explorer 同款）；↑/↓ 的重复保留——按住连续切换是预期行为 ──
  const pv = usePreview.getState();
  if (pv.queue.length) {
    if (k === " " && !e.repeat) {
      pv.close();
      e.preventDefault();
      return;
    }
    if (k === "Escape") {
      pv.close();
      e.preventDefault();
      return;
    }
    if (k === "Enter") {
      const cur = pv.current();
      if (cur) {
        recordRecentFile(cur.path);
        void api.openItem(cur.path).catch(() => undefined);
      }
      e.preventDefault();
      return;
    }
    // Delete：删除当前预览项并前进（与头部删除钮同语义、同任务引擎——走
    // enqueueDelete 带进度/撤销回执，删后队列前进而非关闭，可连续清点）。
    // 2026-11-27 审查修复：此前该键落到背后列表 list.onDelete，预览对象与
    // 选中集脱节时空选中也能删掉列表条目，且删除不入任务引擎无撤销。
    // !e.repeat：长按 Delete 走键盘重复会以每秒 ~30 次的速度掏空队列，
    // 只有首项真删、其余全进失败清单（2026-11-28 二轮）
    if (k === "Delete" && !e.repeat) {
      const cur = pv.current();
      if (cur) {
        const confirmDelete = useSettings.getState().confirmDelete;
        e.preventDefault();
        void deletePaths([cur.path], confirmDelete, e.shiftKey).then(() => {
          // 确认流程（若弹）结束后前进：取消确认也前进，预览是浏览流语义
          usePreview.getState().removeCurrent();
        });
        return;
      }
    }
    if (k === "ArrowDown" || k === "ArrowUp") {
      k === "ArrowDown" ? pv.next() : pv.prev();
      e.preventDefault();
      return;
    }
    // Ctrl+F：预览内查找（宿主搜索条由 usePreview.searchOpen 驱动聚焦）
    if (ctrl && !e.altKey && lower === "f") {
      pv.setSearchOpen(true);
      e.preventDefault();
      return;
    }
  } else if (k === "Escape" && pv.windowCount > 0) {
    // 主窗 Esc 一铳关全（2026-12-18 用户定案「Esc 关掉整个预览界面」）：
    // 存活窗数（单例窗模型下恒 0/1）由 "pv-changed" 事件维护，>0 时调
    // pv_close 关预览界面整窗（窗格与文件一并收）；=0 时分支不命中、Esc 原
    // 阶梯（交换取消→放大还原→搜索→过滤→清选择）完整保留
    e.preventDefault();
    void api.pvClose().catch(() => undefined);
    return;
  } else if (ctrl && !e.altKey && lower === "w" && pv.windowCount > 0) {
    // Ctrl+W 同 Esc 一铳关全（2026-12-19 用户需求「Esc 或者 Ctrl+W 都要支持
    // 关闭整个预览界面」；预览界面内两键由 PvWindowApp 本地处理，此处承接主
    // 窗焦点侧——旧路径 Ctrl+W 直落下方关标签阶梯，预览界面开着时却关掉主窗
    // 标签，违背直觉）。未开预览界面（windowCount=0）不命中、关标签照旧
    e.preventDefault();
    void api.pvClose().catch(() => undefined);
    return;
  } else if (k === " " && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey) {
    // 预览路由（2026-12-18 用户定案「改造为独立窗口」删全局共享档，三档
    // settings.pvMode）：pane 恒切换活动窗格停靠栏（无栏也开）；auto = 有
    // 栏在场切换、否则独立窗口；window = 恒独立窗口（有停靠栏在场也不劫持
    // Space——建窗与停靠栏互不干扰）。判定单源 anyPvDockOpen（功能区「预览」
    // openRouted 同源）；无栏路径统一落 openRouted（window 档建独立窗）
    const pvMode = useSettings.getState().pvMode;
    if (pvMode === "pane" || (pvMode === "auto" && anyPvDockOpen())) {
      bumpTool("preview"); // 工具统计与独立窗路径（openRouted 内计）对称
      useLayout.getState().setPanePvDock(activePaneId, !pane?.pvDock);
      e.preventDefault();
      return;
    }
    const snap = list?.getSnapshot();
    // 队列含文件夹：走文件夹元信息卡（子项数/体积，preview/PreviewBody 路由）。
    // 空选中不开（pickStartIndex 回落 -1）：Quick Look 惯例，杜绝「空选预览
    // 第一项 + Delete 误删首项」的误删链（2026-11-27 实测事故定案）
    const files = snap ? snap.entries : [];
    const start = snap ? pickStartIndex(files, snap.selected) : -1;
    if (files.length && start >= 0) {
      // 统一落路由单源：window 档建独立 OS 小窗（PvWindowApp；多选 = 各开
      // 一窗上限 8，2026-12-18），auto 无栏同样建窗（2026-12-18 删浮层档后
      // auto 的回落目标）
      pv.openRouted(files, start, snap?.selected);
    }
    e.preventDefault();
    return;
  }

  // ── 定位激活期专用键（2026-11-05 定案，pill 未激活时各键保持原语义）：
  //    Tab / Shift+Tab = 命中集内下一个 / 上一个（沿用产生命中时的生效针与档位）；
  //    Backspace = 回删缓冲末位并重匹配（当前项仍命中则驻留原位只刷统计；
  //    缓冲删空 = 清 pill 收场，本次不触发上级目录）──
  if (
    taBuf &&
    !pv.queue.length &&
    !useUi.getState().swapFrom &&
    !ctrl &&
    !e.altKey &&
    !e.metaKey &&
    (k === "Tab" || k === "Backspace") &&
    list
  ) {
    const snap = list.getSnapshot();
    if (snap.entries.length) {
      if (taTimer !== undefined) clearTimeout(taTimer);
      taTimer = window.setTimeout(typeAheadReset, DENSITY.typeAheadMs);
      const curIdx = snap.entries.findIndex(
        (en) => en.path === snap.selected[snap.selected.length - 1],
      );
      if (k === "Tab") {
        if (taMatch) {
          const r = typeAheadCycle(snap.entries, taMatch, curIdx, e.shiftKey ? -1 : 1);
          if (r) {
            taMatch = r;
            list.revealEntry(snap.entries[r.idx].path);
            useUi.getState().setTypeAhead({
              buf: r.disp,
              hit: snap.entries[r.idx].name,
              pos: r.pos,
              total: r.total,
              needle: r.needle,
              mode: r.mode,
            });
          }
        }
        e.preventDefault();
        return;
      }
      // Backspace 回删
      taBuf = taBuf.slice(0, -1);
      if (!taBuf) {
        typeAheadReset();
        e.preventDefault();
        return;
      }
      const r = typeAheadRematch(snap.entries, taBuf, curIdx);
      if (r) {
        taMatch = r;
        taBuf = r.buf;
        list.revealEntry(snap.entries[r.idx].path);
      } else {
        taMatch = null;
      }
      useUi.getState().setTypeAhead({
        buf: r?.disp ?? taBuf,
        hit: r ? snap.entries[r.idx].name : null,
        pos: r?.pos,
        total: r?.total,
        needle: r?.needle,
        mode: r?.mode,
      });
      e.preventDefault();
      return;
    }
  }

  // ── 首字母跳转：无修饰键单字符（Space=预览、IME 组合 key="Process" 均被排除）。
  //    预览/交换窗格进行中不响应，避免浮层背后静默改选。──
  if (
    !pv.queue.length &&
    !useUi.getState().swapFrom &&
    !ctrl &&
    !e.altKey &&
    !e.metaKey &&
    k.length === 1 &&
    k !== " " &&
    list
  ) {
    const snap = list.getSnapshot();
    if (snap.entries.length) {
      if (taTimer !== undefined) clearTimeout(taTimer);
      const prevBuf = taBuf;
      taBuf = prevBuf + k.toLowerCase();
      taTimer = window.setTimeout(typeAheadReset, DENSITY.typeAheadMs);
      const curIdx = snap.entries.findIndex(
        (en) => en.path === snap.selected[snap.selected.length - 1],
      );
      // 匹配策略全在纯函数内（前缀/*包含/重复字母循环/拼音中段，TC 语义；配单测）
      const r = typeAheadStep(snap.entries, prevBuf, k, curIdx);
      if (r) {
        taBuf = r.buf;
        taMatch = r;
        list.revealEntry(snap.entries[r.idx].path);
      } else {
        taMatch = null;
      }
      useUi
        .getState()
        .setTypeAhead({
          // 无命中显示完整输入缓冲；命中显示生效匹配针 + 序位/总数
          buf: r?.disp ?? taBuf,
          hit: r ? snap.entries[r.idx].name : null,
          pos: r?.pos,
          total: r?.total,
          needle: r?.needle,
          mode: r?.mode,
        });
      e.preventDefault();
      return;
    }
  }

  // 窗格与标签
  // Ctrl+Shift+1/2/3：视图三档直选（置于 Ctrl+数字 窗格聚焦之前；2026-12-07 移自
  // F3——资源管理器 F3/Ctrl+E = 聚焦搜索框，采用 Windows 视图模式 Ctrl+Shift+数字 家族）
  if (ctrl && e.shiftKey && ["1", "2", "3"].includes(k) && tabId) {
    const order: ViewMode[] = ["details", "list", "grid"];
    usePanes.getState().setView(tabId, order[Number(k) - 1]);
    e.preventDefault();
    return;
  }
  if (ctrl && !e.shiftKey && /^[1-9]$/.test(k)) {
    const target = dfsPanes(tree)[Number(k) - 1];
    if (target) useLayout.getState().setActive(target.id);
    e.preventDefault();
    return;
  }
  // Alt+←/→/↑：资源管理器默认导航，无条件生效（2026-12-07 用户定案「快捷键以
  // Windows 默认为准」——不再被窗格焦点抢占；Alt+↓ 无 Explorer 语义不绑定）
  if (e.altKey && !e.shiftKey && !e.ctrlKey && (k === "ArrowLeft" || k === "ArrowRight" || k === "ArrowUp")) {
    if (tabId) {
      if (k === "ArrowLeft") usePanes.getState().back(tabId);
      else if (k === "ArrowRight") usePanes.getState().forward(tabId);
      else list?.onBackspace();
    }
    e.preventDefault();
    return;
  }
  // Alt+Shift+方向键：焦点移至该方向最近的窗格（避开 Windows 默认导航键；
  // 该方向无邻居窗格时保持原焦点不动——导航语义已在 Alt+裸方向键上）
  if (e.altKey && e.shiftKey && !e.ctrlKey && k.startsWith("Arrow")) {
    focusNearest(activePaneId, k.slice(5).toLowerCase() as Dir);
    e.preventDefault();
    return;
  }
  // Ctrl+Alt+H / Ctrl+Alt+B：横向 / 纵向分裂（2026-12-24 用户定案「分割窗格之类
  // 的快捷键换成低频 Ctrl+Alt 组合」——布局类让出高频 Ctrl+Shift 修饰位；原
  // Ctrl+Shift+H/V。V 位被剪贴板历史系统级热键 Ctrl+Alt+V 占用，纵向取 B =
  // below（新窗格在下方叠放）。分裂新窗格（统一动效语言）：新窗格入场动画
  if (e.ctrlKey && e.altKey && !e.shiftKey && (lower === "h" || lower === "b")) {
    const created = useLayout
      .getState()
      .split(lower === "h" ? "horizontal" : "vertical");
    if (created) useUi.getState().firePaneFx("create", [created]);
    e.preventDefault();
    return;
  }
  // Ctrl+Alt+S：交换窗格（2026-12-24 新增键盘入口，与工具栏「交换窗格」钮同
  // 语义——本窗格进入选择模式，点目标窗格完成换位；再按/Esc 取消）
  if (e.ctrlKey && e.altKey && !e.shiftKey && lower === "s") {
    const u = useUi.getState();
    if (u.swapFrom === activePaneId) u.cancelSwap();
    else u.beginSwap(activePaneId);
    e.preventDefault();
    return;
  }
  // Ctrl+Shift+W 已归还（2026-12-07 移自 Ctrl+Shift+W → Ctrl+F4，资源管理器
  // 该键 = 关闭窗口口径；原残留分支已删——实现必须与 shortcuts.ts 清单一致）
  if (ctrl && e.shiftKey && lower === "n") {
    list?.onNewFolder();
    e.preventDefault();
    return;
  }
  // Ctrl+Shift+P：复制活动窗格当前路径（2026-12-24 顶栏常用操作入 Ctrl+Shift
  // 家族；与工具栏「复制路径」钮同语义 = 当前目录路径，非选中项路径）
  if (ctrl && e.shiftKey && !e.altKey && lower === "p" && tabId) {
    const cur = usePanes.getState().currentPathOf(tabId);
    if (cur) {
      navigator.clipboard
        .writeText(cur)
        .then(() => useUi.getState().toast(t("路径已复制")))
        .catch(() => useUi.getState().toast(t("复制失败"), "error"));
      e.preventDefault();
    }
    return;
  }
  // Ctrl+Shift+H：切换显示隐藏文件（2026-12-24 新增；H = hidden 助记，接住
  // pane-split 移往 Ctrl+Alt 后让出的槽位。走 FileList 内置功能执行器单源——
  // 与右键菜单/功能库同一份 toggleHidden 语义）
  if (ctrl && e.shiftKey && !e.altKey && lower === "h") {
    const snap = list?.getSnapshot();
    const selPaths = snap?.selected ?? [];
    const byPath = new Map((snap?.entries ?? []).map((en) => [en.path, en]));
    const sel = selPaths
      .map((p) => byPath.get(p))
      .filter((en): en is FileEntry => !!en);
    const mi = list?.builtinMenuItem?.("toggleHidden", sel);
    if (mi && !mi.disabled) mi.action?.();
    e.preventDefault();
    return;
  }
  // Ctrl+F4：关闭活动窗格（2026-12-07 移自 Ctrl+Shift+W——资源管理器
  // Ctrl+Shift+W = 关闭窗口，X-Dir 不绑窗口级（Alt+F4/标题栏已有）；MDI 子窗口
  // 关闭惯例，窗格 ≈ 子窗。Ctrl+W 关标签仍是资源管理器标签惯例，阶梯自洽）
  if (ctrl && k === "F4" && !e.shiftKey && !e.altKey) {
    closePaneConfirmed(activePaneId);
    e.preventDefault();
    return;
  }
  // Ctrl+Alt+Z：临时放大/还原活动窗格（2026-12-08 用户需求；2026-12-24 移自
  // Ctrl+M——布局类并入低频 Ctrl+Alt 家族，Z = zoom 助记。再按还原；放大别的
  // 窗格时切换放大对象）
  if (e.ctrlKey && e.altKey && !e.shiftKey && lower === "z") {
    useUi.getState().toggleZoomPane(activePaneId);
    e.preventDefault();
    return;
  }
  // Ctrl+K：功能库面板（2026-12-16 用户友好度批）——74+ 内置功能可搜索直接
  // 执行，右键菜单入口外补全局键提升可发现性。锚位跟随鼠标（2026-12-16 用户
  // 需求：出现位置 = 最近光标处，与右键菜单同语义；越界由 clampPalettePos
  // 收口）；纯键盘会话（无鼠标轨迹）回落活动窗格导航栏下方。选中上下文与
  // 右键菜单同源
  if (ctrl && !e.shiftKey && !e.altKey && lower === "k" && tabId) {
    const snap = list?.getSnapshot();
    const selPaths = snap?.selected ?? [];
    const byPath = new Map((snap?.entries ?? []).map((en) => [en.path, en]));
    const sel = selPaths
      .map((p) => byPath.get(p))
      .filter((en): en is FileEntry => !!en);
    const mouse = lastMousePos();
    let x: number;
    let y: number;
    if (mouse) {
      x = mouse.x;
      y = mouse.y;
    } else {
      const paneEl = document.querySelector(`[data-pane-id="${activePaneId}"]`);
      const r = paneEl?.getBoundingClientRect();
      x = (r?.left ?? 0) + 12;
      y = (r?.top ?? 0) + 40;
    }
    useUi.getState().openPalette({ x, y, tabId, sel });
    e.preventDefault();
    return;
  }
  // 无 Shift 的字母键 e.key 为小写（Ctrl+T → "t"），一律比对 lower——
  // 比对大写原值会让快捷键在真实键盘上永不命中
  // Ctrl+Shift+T：恢复最近关闭的标签（浏览器惯例；先于 Ctrl+T 判定——
  // 无 Shift 字母 e.key 为小写，两分支都命中 "t"，靠 shiftKey 区分）
  if (ctrl && e.shiftKey && lower === "t") {
    useLayout.getState().reopenClosedTab();
    e.preventDefault();
    return;
  }
  if (ctrl && lower === "t") {
    useLayout.getState().newTab(activePaneId);
    e.preventDefault();
    return;
  }
  if (ctrl && lower === "w" && pane) {
    useLayout.getState().closeTab(activePaneId, pane.activeTab);
    e.preventDefault();
    return;
  }
  if (ctrl && k === "Tab" && pane) {
    const n = pane.tabs.length;
    const next = e.shiftKey
      ? (pane.activeTab - 1 + n) % n
      : (pane.activeTab + 1) % n;
    useLayout.getState().activateTab(activePaneId, next);
    e.preventDefault();
    return;
  }
  // Alt+D（Explorer 惯例）/ Ctrl+L（浏览器惯例，2026-11-25 规范化补齐）：聚焦地址栏
  if ((e.altKey && lower === "d") || (ctrl && !e.altKey && !e.shiftKey && lower === "l")) {
    (
      document.querySelector(`[data-address="${activePaneId}"]`) as
        | HTMLInputElement
        | null
    )?.focus();
    e.preventDefault();
    return;
  }
  // Ctrl+F：打开/聚焦活动窗格的递归搜索框（V2 §3.2；排除 Shift——Ctrl+Shift+F
  // 是下方视图内过滤，2026-12-07 移自 Ctrl+E 后与搜索同字母成组）
  if (ctrl && !e.shiftKey && lower === "f" && tabId) {
    const cur = usePanes.getState().tabs[tabId];
    usePanes.getState().setSearch(tabId, cur?.search ?? "");
    requestAnimationFrame(() => {
      (
        document.querySelector(`[data-search="${activePaneId}"]`) as
          | HTMLInputElement
          | null
      )?.focus();
    });
    e.preventDefault();
    return;
  }
  // Ctrl+Shift+F：视图内过滤（就地收窄当前目录，不递归；Esc 退出还原）。
  // 2026-12-07 移自 Ctrl+E——资源管理器 Ctrl+E = 聚焦搜索框（应用内全盘搜索
  // 退役后空出的键位回收复用）。"此电脑"伪页无名称可过滤，不响应
  if (ctrl && e.shiftKey && lower === "f" && tabId && usePanes.getState().currentPathOf(tabId) !== THIS_PC) {
    usePanes.getState().setFilter(tabId, usePanes.getState().tabs[tabId]?.filter ?? "");
    requestAnimationFrame(() => {
      (
        document.querySelector(`[data-filter="${activePaneId}"]`) as
          | HTMLInputElement
          | null
      )?.focus();
    });
    e.preventDefault();
    return;
  }
  // Ctrl+Shift+C / X：复制 / 移动到目标窗格（每窗格记忆上次选过的对侧，
  // 未记忆回落 DFS 序首个其他窗格；目标在"此电脑"页视为无效）
  if (ctrl && e.shiftKey && (lower === "c" || lower === "x") && list) {
    list.onTransferToPane(lower === "x");
    e.preventDefault();
    return;
  }
  // F3 已释放（2026-12-07）：资源管理器 F3 = 聚焦搜索框，视图改 Ctrl+Shift+1/2/3
  // 直选（分支见上），此处不再拦截——WebView2 兜底已对 Ctrl+F/系统键 preventDefault
  // F5 主位（Windows 惯例）+ Ctrl+Shift+R 别名（2026-12-24 顶栏常用操作入
  // Ctrl+Shift 家族；Ctrl+R/Ctrl+Shift+R 已在顶部 WebView 加速键兜底被拦）
  if (k === "F5" || (e.ctrlKey && e.shiftKey && !e.altKey && lower === "r")) {
    list?.onRefresh(true);
    e.preventDefault();
    return;
  }
  if (k === "Escape" && useUi.getState().swapFrom) {
    useUi.getState().cancelSwap();
    e.preventDefault();
    return;
  }
  // 单窗格临时放大（2026-12-08 用户需求「Esc 关闭最顶层工作区」）：铺满顶层的
  // 窗格 Esc 还原。置于预览关闭/交换取消之后——更上层的浮层先收，再还原窗格
  if (k === "Escape" && useUi.getState().zoomPaneId) {
    useUi.getState().closeZoomPane();
    e.preventDefault();
    return;
  }
  // Esc：先关活动窗格的递归搜索，再退视图过滤，最后清空选择（Explorer 惯例；
  // 上面各分支优先）
  if (k === "Escape" && tabId) {
    const tab = usePanes.getState().tabs[tabId];
    if (tab?.search != null) {
      usePanes.getState().setSearch(tabId, null);
    } else if (tab?.filter != null) {
      usePanes.getState().setFilter(tabId, null);
    } else if (tab?.selected.length) {
      usePanes.getState().setSelected(tabId, [], null);
    }
    e.preventDefault();
    return;
  }
  // Shift+F10 / ContextMenu 键：键盘呼出选中项右键菜单（Windows 无障碍惯例）
  if ((k === "F10" && e.shiftKey) || k === "ContextMenu") {
    list?.onContextMenu();
    e.preventDefault();
    return;
  }

  // 列表操作（作用于活动窗格）
  if (k.startsWith("Arrow") && list) {
    list.onArrow(k.slice(5).toLowerCase() as Dir, e.shiftKey);
    e.preventDefault();
    return;
  }
  if (["PageUp", "PageDown", "Home", "End"].includes(k) && list) {
    list.onNav(k.toLowerCase() as "pageup" | "pagedown" | "home" | "end", e.shiftKey);
    e.preventDefault();
    return;
  }
  // Alt+Enter：属性（资源管理器惯例）
  if (e.altKey && k === "Enter" && list) {
    list.onProperties();
    e.preventDefault();
    return;
  }
  switch (k) {
    case "Enter":
      list?.onEnter();
      break;
    case "Backspace":
      list?.onBackspace();
      break;
    case "Delete":
      list?.onDelete(e.shiftKey);
      break;
    case "F2":
      list?.onRename();
      break;
    default:
      if (ctrl && lower === "a") {
        list?.onSelectAll();
        e.preventDefault();
      } else if (ctrl && lower === "c") {
        list?.onCopy(false);
      } else if (ctrl && lower === "x") {
        list?.onCopy(true);
      } else if (ctrl && lower === "v") {
        list?.onPaste();
      } else if (ctrl && lower === "z" && !e.shiftKey) {
        // 撤销（lib/undo 栈）：回收站删除/重命名/应用内移动/新建
        void useUndo.getState().undo();
        e.preventDefault();
      } else if (ctrl && (lower === "y" || (lower === "z" && e.shiftKey))) {
        // 重做：撤销的逆操作（Ctrl+Y 或 Ctrl+Shift+Z，编辑器惯例）
        void useUndo.getState().redo();
        e.preventDefault();
      }
  }
}
