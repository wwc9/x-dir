// CLI 桥（docs/cli-interface.md §3/§8.2）：打开指令（冷启动 cli_take_open 拉取
// + 热转发 cli-open 事件，两路在此汇合）落到「新标签/选中/滚动定位」；查询请求
// （cli-query 事件）从 store 取焦点窗格选中项 / 当前目录 / 全量快照回传管道。
// 打开编排的分组口径在 cliOpenPlan.ts（纯函数，vitest 锁定）。
import { listen } from "@tauri-apps/api/event";

import {
  api,
  THIS_PC,
  type CliOpenPayload,
  type CliPathTarget,
  type CliQueryReplyData,
  type CliQueryRequest,
  type CliPaneSnapshot,
} from "./ipc";
import { assignPaneTargets, groupByParent } from "./cliOpenPlan";
import { getList } from "./listRegistry";
import { t } from "./i18n";
import { dfsPanes } from "./layoutTree";
import { fileNameOf, parentPath } from "./path";
import { useLayout } from "../stores/layout";
import { usePanes } from "../stores/panes";
import { useSettings } from "../stores/settings";
import { useUi } from "../stores/ui";

/** 注册 CLI 桥：返回反注册函数（App 启动 effect 统一管理生命周期） */
export async function initCliBridge(): Promise<() => void> {
  const unOpen = await listen<CliOpenPayload>("cli-open", (e) => {
    applyCliOpen(e.payload);
  });
  const unQuery = await listen<CliQueryRequest>("cli-query", (e) => {
    void answerQuery(e.payload);
  });
  // 冷启动指令：实例本进程带参建窗时 setup 早于前端就绪（事件会丢），改拉取；
  // 热转发（已有实例）只走事件。任一打开指令面非空即应用（只看 paths/select 会
  // 丢冷启动 --goto / --locate / --set-selection）
  const cold = await api.cliTakeOpen().catch(() => null);
  if (
    cold &&
    (cold.goto != null ||
      (cold.locate?.length ?? 0) > 0 ||
      (cold.select?.length ?? 0) > 0 ||
      (cold.setSelection?.length ?? 0) > 0 ||
      (cold.paths?.length ?? 0) > 0)
  ) {
    applyCliOpen(cold);
  }
  return () => {
    unOpen();
    unQuery();
  };
}

/** 应用打开指令（§3.1）：位置路径按左/右窗格各开一个；--select 同父目录一个
 *  标签多选、不同父目录各一标签（按输入顺序）；文件路径 = 所在目录 + 选中；
 *  解析期判定不存在的路径 toast 提示不静默丢弃（§3.3） */
export function applyCliOpen(p: CliOpenPayload): void {
  const { tree } = useLayout.getState();
  if (!tree) return;
  const paneIds = dfsPanes(tree).map((pn) => pn.id);
  if (!paneIds.length) return;

  const missing = [...(p.paths ?? []), ...(p.locate ?? []), ...(p.select ?? [])].filter(
    (x) => x.missing,
  );
  for (const m of missing) {
    useUi.getState().toast(t("路径不存在：{p}", { p: m.path }), "error");
  }

  // --goto：焦点窗格焦点标签跳转（§3.3）——与其余打开参数互斥，命中即结束
  if (p.goto) {
    const lay = useLayout.getState();
    const tabId = lay.activeTabId();
    if (!tabId) return;
    if (p.goto.missing) {
      useUi.getState().toast(t("路径不存在：{p}", { p: p.goto.path }), "error");
    } else if (!p.goto.isDir) {
      useUi.getState().toast(t("跳转目标不是文件夹：{p}", { p: p.goto.path }), "error");
    } else {
      usePanes.getState().navigate(tabId, p.goto.path);
    }
    return;
  }

  for (const { paneId, path } of assignPaneTargets((p.paths ?? []).map((x) => x.path), paneIds)) {
    openTarget(paneIds, paneId, (p.paths ?? []).find((x) => x.path === path) as CliPathTarget);
  }
  // --set-selection：焦点标签当前文件夹内选中（§3.3）：名称/路径取文件名与当前
  // 目录条目匹配（大小写不敏感，Windows FS 口径），命中设为多选，未命中提示
  const setSel = p.setSelection ?? [];
  if (setSel.length) {
    const tabId = useLayout.getState().activeTabId();
    if (!tabId) return;
    const entries = getList(tabId)?.getSnapshot().entries ?? [];
    const curPath = useLayout.getState().activePath();
    const matched: string[] = [];
    const missed: string[] = [];
    for (const tok of setSel) {
      const name = (fileNameOf(tok.path) || tok.path).toLowerCase();
      const hit = entries.find((e) => e.name.toLowerCase() === name);
      if (hit) matched.push(hit.path);
      // 目录清单未含该名称时，绝对路径且父目录即当前目录 → 直接采用（清单可能
      // 尚未加载完）；否则提示未找到
      else if (parentPath(tok.path) === curPath) matched.push(tok.path);
      else missed.push(name);
    }
    for (const m of missed) {
      useUi.getState().toast(t("当前目录未找到：{p}", { p: m }), "error");
    }
    if (matched.length) {
      usePanes.getState().setSelected(tabId, matched, matched[0]);
    }
  }
  // --select：新标签页定位（同父目录合并一个标签多选，跨父各一标签，§3.3）
  const select = p.select ?? [];
  if (select.length) {
    const focusPaneId = useLayout.getState().activePaneId ?? paneIds[0];
    for (const g of groupByParent(select.map((x) => x.path))) {
      openDirWithSelection(focusPaneId, g.parent, g.items);
    }
  }
  // --locate：焦点标签定位（§3.3）：当前标签导航过去并选中，不新开标签；
  // 文件夹目标 = 当前标签直接进入该目录；跨父目标按顺序依次导航定位
  const locate = p.locate ?? [];
  if (locate.length) {
    const lay = useLayout.getState();
    const tabId = lay.activeTabId();
    if (!tabId) return;
    const byPath = new Map(locate.map((x) => [x.path, x] as const));
    for (const g of groupByParent(locate.map((x) => x.path))) {
      const targets = g.items.map((path) => byPath.get(path)!);
      if (targets.length === 1 && targets[0].isDir) {
        usePanes.getState().navigate(tabId, targets[0].path);
        continue;
      }
      revealInTab(tabId, g.parent, g.items);
    }
  }
}

/** 单目标：目录 = 新标签打开；文件 = 所在目录新标签 + 选中定位 */
function openTarget(_paneIds: string[], paneId: string, tgt: CliPathTarget): void {
  if (tgt.isDir) {
    useLayout.getState().newTab(paneId, tgt.path);
  } else {
    openDirWithSelection(paneId, parentPath(tgt.path) ?? tgt.path, [tgt.path]);
  }
}

/** 新标签到 parent 并选中 items[0]（§3.3 新标签定位） */
function openDirWithSelection(paneId: string, parent: string, items: string[]): void {
  useLayout.getState().newTab(paneId, parent);
  const tabId = useLayout.getState().activeTabId();
  if (!tabId) return;
  revealInTab(tabId, parent, items);
}

/** 当前标签导航到 parent 并选中 items[0]；选中先行，条目随分页到达后补滚动定位
 *  （reveal.ts 同口径：80ms 轮询、3s 未到放弃保留选中态） */
function revealInTab(tabId: string, parent: string, items: string[]): void {
  // 已在该目录时 navigate 自动 no-op（不产生重复历史）
  usePanes.getState().navigate(tabId, parent);
  usePanes.getState().setSelected(tabId, items, items[0]);
  const t0 = Date.now();
  const timer = window.setInterval(() => {
    const l = getList(tabId);
    if (l?.getSnapshot().entries.some((e) => e.path === items[0])) {
      window.clearInterval(timer);
      l!.revealEntry(items[0]);
    } else if (Date.now() - t0 > 3000) {
      window.clearInterval(timer);
    }
  }, 80);
}

/** 焦点窗格（最近操作窗格，§3.4 口径）当前标签的选中项路径 */
function focusSelection(): string[] {
  const tabId = useLayout.getState().activeTabId();
  return tabId ? (usePanes.getState().tabs[tabId]?.selected ?? []) : [];
}

/** 标签标题（快照展示用）：此电脑专用标签、目录名，其余回落全路径 */
function tabTitle(path: string): string {
  if (path === THIS_PC) return t("此电脑");
  return fileNameOf(path) || path;
}

/** 全量快照（§3.4 schema xdir.query/1）：全部窗格（DFS 序）× 各标签路径与选中项 */
function buildSnapshot(): CliPaneSnapshot[] {
  const { tree, activePaneId } = useLayout.getState();
  if (!tree) return [];
  const tabUi = usePanes.getState().tabs;
  return dfsPanes(tree).map((pn) => ({
    id: pn.id,
    active: pn.id === activePaneId,
    activeTab: pn.activeTab,
    tabs: pn.tabs.map((tb) => ({
      title: tabTitle(tb.path),
      path: tb.path,
      selected: tabUi[tb.id]?.selected ?? [],
    })),
  }));
}

/** CLI 行输出路径（§3.4「路径一律绝对路径」）：虚拟位置（此电脑）无文件系统
 *  绝对路径口径，哨兵串按空行输出——`cd "$(X-Dir.exe --get-cwd)"` 不被毒害 */
function cliLinePath(path: string | undefined): string {
  return path && path !== THIS_PC ? path : "";
}

/** cli-query 应答：按请求面组装数据，经 cli_query_reply 投回管道线程 */
async function answerQuery(req: CliQueryRequest): Promise<void> {
  const data: CliQueryReplyData = {};
  if (req.json) {
    data.snapshot = buildSnapshot();
  } else {
    if (req.selection) data.selection = focusSelection();
    const cwd = cliLinePath(useLayout.getState().activePath());
    if (cwd) data.cwd = cwd;
  }
  if (typeof req.recentFiles === "number") {
    data.recentFiles = useSettings.getState().recentFiles.slice(0, req.recentFiles);
  }
  if (typeof req.recentFolders === "number") {
    data.recentFolders = useSettings.getState().recentFolders.slice(0, req.recentFolders);
  }
  if (req.openDirs) {
    const { tree } = useLayout.getState();
    // 每窗格一行（DFS 序 = 视觉左→右），取各窗格当前活动标签的目录；虚拟位置空行
    data.openDirs = tree
      ? dfsPanes(tree).map((pn) => cliLinePath(pn.tabs[pn.activeTab]?.path))
      : [];
  }
  await api.cliQueryReply(req.id, data).catch(() => undefined);
}
