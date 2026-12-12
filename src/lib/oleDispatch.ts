// V3 OLE 拖拽的前端分发：拖出 = api.startDrag（Rust DoDragDrop）；
// 拖入/窗内落点 = Tauri onDragDropEvent（WebView2 拖放目标携带完整路径），
// 命中判定优先 DOM elementFromPoint（免换算误差），回退 lib/hitTest.ts 纯函数
// （单测覆盖）。落点压在列表的文件夹行上（行带 data-path/data-dir，判定 =
// hitTest.rowDropDest）= 投放到该文件夹，其余列表区落点 = 窗格当前目录。

import { getCurrentWebview } from "@tauri-apps/api/webview";

import { api, THIS_PC } from "./ipc";
import { allSourcesInside, dropGuard, hitPane, rowDropDest, type PaneRects } from "./hitTest";
import { SHELF_MAX } from "./shelf";
import { dfsPanes, type LayoutNode } from "./layoutTree";
import { transfer } from "./operations";
import { useLayout } from "../stores/layout";
import { useSettings } from "../stores/settings";
import { useUi } from "../stores/ui";
import { useDnd } from "../stores/dnd";
import { t } from "./i18n";

interface DragDropPayload {
  type: "enter" | "over" | "drop" | "leave";
  paths: string[];
  position: { x: number; y: number }; // 物理像素
}

/** 暂存区拖拽源标记：armRowDrag 在 OLE 拖拽起止置位/清除（drop 事件先于 startDrag
 *  resolve，时序可靠）。handleDrop 据此应用暂存区的 移动/复制 语义——Explorer 拖入
 * 不受此标记影响，恒为 move。 */
let shelfDragActive = false;
export function beginShelfDrag() {
  shelfDragActive = true;
}
export function endShelfDrag() {
  shelfDragActive = false;
}

function collectRects(): PaneRects[] {
  const out: PaneRects[] = [];
  document.querySelectorAll<HTMLElement>("[data-pane-id]").forEach((el) => {
    const paneId = el.dataset.paneId;
    if (!paneId) return;
    const tabbar = el.querySelector<HTMLElement>(".np-tabbar");
    if (!tabbar) return;
    out.push({
      paneId,
      pane: el.getBoundingClientRect(),
      tabbar: tabbar.getBoundingClientRect(),
    });
  });
  return out;
}

/** 落点命中：优先 DOM 命中（坐标语义与元素布局同源，无换算误差），
 *  点落在窗格间隙/遮挡层时回退矩形判定（hitPane，单测覆盖） */
function hitAt(cssX: number, cssY: number): { paneId: string; onTabbar: boolean } | null {
  const el = document.elementFromPoint(cssX, cssY);
  const paneEl = el?.closest<HTMLElement>("[data-pane-id]");
  if (paneEl?.dataset.paneId) {
    return {
      paneId: paneEl.dataset.paneId,
      onTabbar: !!el!.closest(".np-tabbar"),
    };
  }
  return hitPane(collectRects(), cssX, cssY);
}

/** 收藏夹拖放落点解析（2026-12-12 用户需求「从文件列表拖动到收藏夹，支持
 *  直接拖动到收藏夹的具体分组；没有设置分组就直接拖」）：undefined = 不在
 *  收藏卡上；否则返回 data-fav-sec 节键（命名分组名或 "__ungrouped__" 未分
 *  组节/卡头空白区 = 未分组落点）。无分组注册表时节头不渲染，命中恒为未分
 *  组 = 与旧行为一致。导出供 favDrop.test.ts 锁定落点判定。 */
export function favDropTargetAt(cssX: number, cssY: number): string | null | undefined {
  const el = document.elementFromPoint(cssX, cssY);
  if (!el?.closest<HTMLElement>("[data-favcard]")) return undefined;
  const sec = el.closest<HTMLElement>("[data-fav-sec]");
  return sec?.dataset.favSec ?? "__ungrouped__";
}

async function handleDrop(paths: string[], cssX: number, cssY: number) {
  // 落在暂存区（侧边栏下半）：路径入库即完成，不进入窗格传输（Explorer 拖入同管线）。
  // 必须先于窗格命中判定——暂存区不在任何 [data-pane-id] 内。
  const overShelf = document
    .elementFromPoint(cssX, cssY)
    ?.closest<HTMLElement>("[data-shelf]");
  if (overShelf) {
    const st = useSettings.getState();
    // 暂存条目拖回暂存区（或重复拖入已暂存项）：完全无操作——不入库、不提示、
    // 不触发拖出结算的移出（2026-10-20：此前会误报"已在暂存区"且按 move 移除条目）
    const staged = new Set(st.staging.map((p) => p.toLowerCase()));
    if (paths.every((p) => staged.has(p.toLowerCase()))) return;
    const added = st.addShelf(paths);
    useUi
      .getState()
      .toast(
        added
          ? t("已暂存 {n} 项", { n: added })
          : t("暂存区已满（上限 {n} 项）", { n: SHELF_MAX }),
      );
    return;
  }
  // 落在收藏夹卡（左侧栏主位，2026-12-08 用户需求「拖入收藏夹 = 收藏」）：
  // 路径逐条加入收藏即完成，文件/文件夹皆可（不进入窗格传输，Explorer 拖入
  // 同管线）；已在收藏中的条目静默跳过（同暂存区重复拖入口径），整批重复
  // 则完全无操作不提示。必须先于窗格命中判定——收藏卡不在任何窗格内。
  // 落点在具体分组节（2026-12-12 用户需求）= 收进该分组；未分组节/卡头空白
  // 区 = 未分组（未建分组时整卡恒未分组，直接拖即可）
  const overFavs = document
    .elementFromPoint(cssX, cssY)
    ?.closest<HTMLElement>("[data-favcard]");
  if (overFavs) {
    useDnd.getState().setFavDrop(null);
    const secKey = favDropTargetAt(cssX, cssY);
    const group = secKey && secKey !== "__ungrouped__" ? secKey : undefined;
    const st = useSettings.getState();
    const favs = new Set(st.favorites.map((f) => f.path.toLowerCase()));
    const fresh = paths.filter((p) => !favs.has(p.toLowerCase()));
    for (const p of fresh) st.addFavorite(p, undefined, group);
    // 重复拖入不再静默（2026-12-08 用户反馈「拖放没有效果」——此前整批重复
    // 时零反馈如同失效）：新增与全部重复各有回执；命中分组时报到落点分组
    useUi
      .getState()
      .toast(
        fresh.length
          ? group
            ? t("已收藏 {n} 项到「{group}」", { n: fresh.length, group })
            : t("已收藏 {n} 项", { n: fresh.length })
          : t("已在收藏中（未重复添加）"),
      );
    return;
  }
  const hit = hitAt(cssX, cssY);
  // 落在边栏/顶栏/沟槽等非窗格区域：忽略
  if (!hit) return;
  const layout = useLayout.getState();
  const pane = layout.tree
    ? dfsPanes(layout.tree as LayoutNode).find((x) => x.id === hit.paneId)
    : null;
  const tab = pane?.tabs[pane.activeTab];

  // 落到标签条 = 文件夹在该窗格新标签打开（§7.4 语义）；文件 = 放入该标签
  // 当前目录（此前不区分，newTab(文件路径) 会建出「无法打开此位置」的坏标签
  // ——list_dir 对文件报错；2026-11-28 二轮修复）
  if (hit.onTabbar) {
    if (paths.length !== 1) {
      useUi.getState().toast(t("标签栏一次只能接收一个文件夹"), "error");
      return;
    }
    const targetPath = tab?.path ?? "";
    if (targetPath === THIS_PC || !targetPath) {
      useUi.getState().toast(t("「此电脑」页不能放置文件，请拖到打开了文件夹的窗格"), "error");
      return;
    }
    let isDirDrop = false;
    try {
      const stat = await api.statPaths(paths);
      isDirDrop = !!stat[0]?.isDir;
    } catch {
      isDirDrop = false;
    }
    if (isDirDrop) {
      useLayout.getState().newTab(hit.paneId, paths[0]);
      return;
    }
    if (allSourcesInside(paths, targetPath)) return;
    const mode = await dropMode(paths, targetPath);
    await transfer(paths, targetPath, mode);
    if (shelfDragActive && mode === "move") {
      useSettings.getState().removeShelfMany(paths);
    }
    return;
  }
  // 落点行是文件夹（FileList 行带 data-dir/data-path）= 拖入该文件夹
  // （2026-11-01：「此电脑」页盘符行同理直达盘根；此前落点只解析到窗格
  // 当前目录，拖回源目录被同目录守护吞掉，表现为"拖不进文件夹"）
  const row = document
    .elementFromPoint(cssX, cssY)
    ?.closest<HTMLElement>(".np-row[data-dir]");
  const destPath = rowDropDest(row?.dataset ?? {}) ?? tab?.path ?? THIS_PC;
  // "此电脑"是虚拟页，不能接收放置——明确告知，避免看起来像拖放失效
  if (destPath === THIS_PC || !pane) {
    useUi.getState().toast(t("「此电脑」页不能放置文件，请拖到打开了文件夹的窗格"), "error");
    return;
  }
  if (allSourcesInside(paths, destPath)) return;
  // 自落守护：后端 move/copy 有同类守卫，前端先行拦截省一次失败任务与报错 toast
  const guard = dropGuard(paths, destPath);
  if (guard === "self") return; // 拖到正显示源目录的窗格：无操作（对齐 Explorer）
  if (guard === "inside") {
    useUi.getState().toast(t("不能把文件夹放入它自身内部"), "error");
    return;
  }
  const mode = await dropMode(paths, destPath);
  await transfer(paths, destPath, mode);
  // 暂存区拖出 + move 语义 = 原件移走，同步移出暂存条目（copy 语义保留条目）。
  // 移出决策收拢在此（应用内落点有完整上下文）；armRowDrag 只结算 Explorer 落点
  if (shelfDragActive && mode === "move") {
    useSettings.getState().removeShelfMany(paths);
  }
}

/** 落点语义（2026-11-28 二轮修复——此前恒 move）：暂存区拖出 = stagingMode
 *  切换钮语义；其余来源对齐 Explorer——Ctrl 按住 = 复制（与落点角标
 *  「释放复制到此处」承诺一致），否则同盘 move / 跨盘 copy（OS 默认拖放
 *  语义：跨卷拖动 = 复制；源文件在跨盘 move 中被移走曾让 Explorer 拖入的
 *  用户意外丢失原位置文件） */
let dropCtrl = false;
async function dropMode(paths: string[], destPath: string): Promise<"copy" | "move"> {
  if (shelfDragActive && useSettings.getState().stagingMode === "copy") return "copy";
  if (dropCtrl) return "copy";
  const driveOf = (p: string): string | null =>
    /^([A-Za-z]:)/.exec(p)?.[1]?.toUpperCase() ?? null;
  const d1 = driveOf(paths[0] ?? "");
  const d2 = driveOf(destPath);
  if (d1 && d2) return d1 === d2 ? "move" : "copy";
  return "copy"; // UNC 等无法判定盘符的组合保守按 copy（rename 不可跨共享）
}

/** App 启动时挂载：拖拽高亮 + 落点分发（物理坐标 → CSS 换算，逐事件取缩放） */
export async function initOleDnd(): Promise<() => void> {
  // Ctrl 跟踪（dropMode 用）：拖放落点事件不带键盘态，捕获阶段同步键值
  const onKeySync = (e: KeyboardEvent) => {
    dropCtrl = e.ctrlKey;
  };
  window.addEventListener("keydown", onKeySync, true);
  window.addEventListener("keyup", onKeySync, true);
  let last: { x: number; y: number } | null = null;
  const un = await getCurrentWebview().onDragDropEvent((e) => {
    const p = e.payload as DragDropPayload;
    // 物理像素 → CSS 像素：缩放逐事件现取，跨不同 DPI 显示器拖动也准确
    const scale = window.devicePixelRatio || 1;
    if (p.type === "leave") {
      last = null;
      useDnd.getState().setPoint(null);
      useDnd.getState().setFavDrop(null);
      return;
    }
    const css = { x: p.position.x / scale, y: p.position.y / scale };
    if (p.type === "drop") {
      last = null;
      useDnd.getState().setPoint(null);
      useDnd.getState().setFavDrop(null);
      void handleDrop(p.paths, css.x, css.y);
    } else {
      // over 事件随鼠标移动高频推送：位移 < 3px 不刷 store（省 IPC 与重渲染）
      if (last && Math.hypot(css.x - last.x, css.y - last.y) < 3) return;
      last = css;
      useDnd.getState().setPoint(css);
      // 收藏夹落点高亮跟随（悬停染对应分组节头；不在收藏卡上即清）
      useDnd
        .getState()
        .setFavDrop(favDropTargetAt(css.x, css.y) ?? null);
    }
  });
  return () => {
    un();
    window.removeEventListener("keydown", onKeySync, true);
    window.removeEventListener("keyup", onKeySync, true);
  };
}
