// 预览独立窗口跨窗动作总线（2026-12-12「预览时创建新窗口」pvMode=window）：
// pv-* 预览窗与主窗各持一份 WebView 运行时（独立 zustand），需要主窗资源的
// 动作——活动窗格定位、任务引擎删除（进度/撤销回执）、应用剪贴板、窗格停靠
// 栏——经 "pv-action" 广播事件路由到主窗执行；预览窗本地只处理纯内容动作
// （默认程序打开/复制路径/旋转/查找）。本模块 = 动作类型 + 两端接线单源。

import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { FileEntry } from "./ipc";
import { getList } from "./listRegistry";
import { enqueueDelete } from "./operations";
import { revealInActivePane } from "./reveal";
import { useClipboard } from "../stores/clipboard";
import { useLayout } from "../stores/layout";
import { usePanes } from "../stores/panes";
import { anyPvDockOpen, usePreview } from "../stores/preview";
import { useSettings } from "../stores/settings";
import { useUi } from "../stores/ui";

export type PvAction =
  /** 打开所在文件夹：主窗置前 + 活动窗格导航定位 */
  | { type: "reveal"; entry: FileEntry }
  /** 删除到回收站（预览窗已按 confirmDelete 口径本地确认，主窗直接入任务引擎） */
  | { type: "delete"; paths: string[] }
  /** 复制文件到应用剪贴板（可在窗格中粘贴） */
  | { type: "copyFile"; paths: string[] }
  /** 剪切文件到应用剪贴板（2026-12-19 预览窗 Ctrl+X；文本选区在场时前端
   *  已让路浏览器原生剪切，到这里的恒为文件动作） */
  | { type: "cutFile"; paths: string[] }
  /** 选中同步（打开/↑↓ 导航时跟随，与浮层同语义） */
  | { type: "select"; paths: string[]; anchor: string | null }
  /** 固定到窗格右侧：主窗活动窗格开停靠栏并置选（预览窗随后自行关闭） */
  | { type: "pinPane"; entry: FileEntry }
  /** 主窗播报（2026-12-19 预览窗格满提示等）：预览窗无灵动岛，借主窗 toast
   *  通道——文本由预览窗侧 t() 生成 */
  | { type: "notify"; text: string };

export function emitPvAction(action: PvAction): void {
  void emit("pv-action", action).catch(() => undefined);
}

/** 主窗 → 预览界面窗补填（已开窗场景；首开载荷走 pv_take_init 不经此）。
 *  sameQueue = 主窗列表快照引用未变（2026-12-19 方案 5 连续空格免重传）：
 *  队列免传（预览窗沿用已有），只传命中集。emitTo 定点 pv-main（barTip.ts
 *  跨窗定点先例） */
export async function emitPvFill(
  queue: FileEntry[],
  selected: string[],
  sameQueue = false,
): Promise<void> {
  await emitTo("pv-main", "pv-fill", {
    queue: sameQueue ? [] : queue,
    selected,
    sameQueue,
  }).catch(() => undefined);
}

/** 主窗 → 预览界面窗跟随选中（2026-12-19 跟随模式）：预览窗侧仅单窗格生效 */
export async function emitPvFollow(entry: FileEntry): Promise<void> {
  await emitTo("pv-main", "pv-follow", entry).catch(() => undefined);
}

/** 主窗跟随选中转发器（App.tsx 启动 effect 调用一次，返回反注册函数）：
 *  活动窗格选中尾部变化防抖 150ms（PvDock FOLLOW_DEBOUNCE_MS 同口径，合并
 *  按住方向键划选的连环触发）→ 跟随开关开 + 预览窗在场 + 无停靠栏在场时，
 *  按路径回查列表快照取 FileEntry 定点推送。停靠栏在场不转发（停靠栏自身
 *  实时跟随选中）；pv 窗 select 回写主窗选中为同路径时经 last 去重不回声 */
export async function installPvFollowForwarder(): Promise<() => void> {
  let t = 0;
  let last = "";
  const check = () => {
    const pane = useLayout.getState().activePane();
    const tabId = pane?.tabs[pane.activeTab]?.id;
    if (!tabId) return;
    const sel = usePanes.getState().tabs[tabId]?.selected ?? [];
    const tail = sel[sel.length - 1] ?? "";
    if (!tail || tail === last) return;
    last = tail;
    window.clearTimeout(t);
    t = window.setTimeout(() => {
      if (!useSettings.getState().pvFollowSelection) return;
      if (usePreview.getState().windowCount <= 0) return;
      if (anyPvDockOpen()) return;
      const snap = getList(tabId)?.getSnapshot();
      const entry = snap?.entries.find((en) => en.path === tail);
      if (entry) void emitPvFollow(entry);
    }, 150);
  };
  const unsub = usePanes.subscribe(check);
  return () => {
    window.clearTimeout(t);
    unsub();
  };
}

/** 主窗接线（App.tsx 启动 effect 调用一次）：返回反注册函数 */
export async function installPvActionHandler(): Promise<() => void> {
  return listen<PvAction>("pv-action", ({ payload }) => {
    switch (payload.type) {
      case "reveal": {
        // 主窗置前：预览窗发起的定位需要主窗可见，否则用户无感知
        void getCurrentWindow()
          .setFocus()
          .catch(() => undefined);
        revealInActivePane(payload.entry);
        break;
      }
      case "delete":
        void enqueueDelete(payload.paths, false);
        break;
      case "copyFile":
        useClipboard.getState().set("copy", payload.paths);
        break;
      case "cutFile":
        useClipboard.getState().set("cut", payload.paths);
        break;
      case "notify":
        useUi.getState().toast(payload.text);
        break;
      case "select": {
        const pane = useLayout.getState().activePane();
        const tabId = pane?.tabs[pane.activeTab]?.id;
        if (tabId)
          usePanes.getState().setSelected(tabId, payload.paths, payload.anchor);
        break;
      }
      case "pinPane": {
        const pane = useLayout.getState().activePane();
        const tabId = pane?.tabs[pane.activeTab]?.id;
        if (pane && tabId) {
          useLayout.getState().setPanePvDock(pane.id, true);
          // 目标已在选中集内不动选中（多选不坍缩，与浮层 pinToPane 同口径）；
          // 仅目标不在选中集时置选
          const sel = usePanes.getState().tabs[tabId]?.selected ?? [];
          if (!sel.includes(payload.entry.path)) {
            usePanes
              .getState()
              .setSelected(tabId, [payload.entry.path], payload.entry.path);
          }
        }
        break;
      }
    }
  });
}
