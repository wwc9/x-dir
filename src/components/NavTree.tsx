import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronRight,
  Cloud,
  Computer,
  Folder,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";

import { RECYCLE_BIN, THIS_PC } from "../lib/ipc";
import { useDrives } from "../stores/drives";
import { DENSITY } from "../lib/tokens";
import { FadeInIcon } from "./FileList";
import { useLayout } from "../stores/layout";
import { TREE_W_MAX, TREE_W_MIN, treeChildPath, useNavTree } from "../stores/navtree";
import { usePanes } from "../stores/panes";
import { useIcons } from "../stores/icons";
import { t } from "../lib/i18n";
import { useSettings } from "../stores/settings";
import { AppIcon } from "./AppIcon";

interface FlatNode {
  key: string;
  path: string;
  name: string;
  depth: number;
  open: boolean;
  kind: "pc" | "bin" | "cloud" | "drive" | "dir";
}

const ROW_H = DENSITY.rowH;
/** 回收站空/满态轮询间隔：真实图标现提成本低（单路径 SHGetFileInfo），
 *  3s 跟随系统翻面足够及时 */
const BIN_ICON_POLL_MS = 3000;

/** 全局目录导航树（所有窗格共用；挂在左侧边栏右侧，可拖宽）。
 *  点击节点 = 在活动窗格打开；箭头 = 展开/收起（盘符/目录），展开时经 list_dirs
 *  懒加载子目录。「此电脑」根节点恒展开不可折叠（2026-11-12 用户定案：省去
 *  折叠箭头列，盘符提为顶层行与根行同缩进）。
 *  图标走文件类型语义色族（--np-icon-folder / --np-icon-drive，AGENTS §4.5 特例） */
export function NavTree() {
  const visible = useSettings((s) => s.navTreeVisible);
  const width = useSettings((s) => s.navTreeWidth);
  const expandedList = useSettings((s) => s.navTreeExpanded);
  const realIcons = useSettings((s) => s.realIcons);
  const iconMap = useIcons((s) => s.icons);
  const located = useNavTree((s) => s.located);
  const children = useNavTree((s) => s.children);
  const drives = useDrives((s) => s.drives);
  const clouds = useDrives((s) => s.clouds);
  const [dragW, setDragW] = useState<number | null>(null);
  const dragWRef = useRef<number | null>(null);
  const scrolledRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activePath = useLayout((s) => {
    const pane = s.activePane();
    return pane ? (pane.tabs[pane.activeTab]?.path ?? THIS_PC) : THIS_PC;
  });
  const expanded = useMemo(
    () => new Set(expandedList),
    [expandedList],
  );

  // 展开状态 → 可见节点扁平列表（虚拟滚动数据源）
  const flat = useMemo(() => {
    const out: FlatNode[] = [];
    const pushKids = (path: string, depth: number) => {
      for (const name of children[path] ?? []) {
        const cp = treeChildPath(path, name);
        const open = expanded.has(cp);
        out.push({ key: cp, path: cp, name, depth, open, kind: "dir" });
        if (open) pushKids(cp, depth + 1);
      }
    };
    // 此电脑 = 固定根，恒展开（展开状态不再读取，旧档残留的折叠记录自然失效）
    out.push({ key: THIS_PC, path: THIS_PC, name: "此电脑", depth: 0, open: true, kind: "pc" });
    // 回收站 = 第二固定根（2026-11-25 虚拟页）：叶节点（无子可展开）
    out.push({ key: RECYCLE_BIN, path: RECYCLE_BIN, name: "回收站", depth: 0, open: false, kind: "bin" });
    for (const d of drives) {
      const p = `${d.letter}\\`;
      const open = expanded.has(p);
      out.push({
        key: p,
        path: p,
        name: d.label ? `${d.label} (${d.letter})` : d.letter,
        depth: 0,
        open,
        kind: "drive",
      });
      if (open) pushKids(p, 1);
    }
    // 云同步根（OneDrive 等，2026-12-10）：顶层节点排在盘符之后；真实路径
    // （非哨兵），展开/懒加载/定位全走既有 list_dirs 链路。自选同步文件夹
    // （custom，2026-12-10 用户反馈「根目录不需要出现自选同步文件夹」）不出
    // 顶层节点——普通目录身份经物理路径（如 E:\Tools\tc key）天然可达
    for (const c of clouds) {
      if (c.custom) continue;
      const open = expanded.has(c.path);
      out.push({ key: c.path, path: c.path, name: c.name, depth: 0, open, kind: "cloud" });
      if (open) pushKids(c.path, 1);
    }
    return out;
  }, [expanded, children, drives, clouds]);

  const virt = useVirtualizer({
    count: flat.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: DENSITY.overscan,
  });

  // 真实文件图标开启时，为**可见虚拟窗口**节点请求真实图标（未命中前回退
  // Lucide）。铁律 2：旧实现请求整棵扁平树——深层展开一次排进数千路径，
  // 大树图标会卡在批量上限内出不来（2026-11-01 审查修复，对齐 FileList 的
  // 可见窗口口径）。winKey = 可见窗口首尾下标（原始值依赖）：滚动移窗/树
  // 结构变化时重算，图标 store 的 LRU/负缓存保证滚出滚入可回补
  const visItems = virt.getVirtualItems();
  const winKey = visItems.length
    ? `${visItems[0].index}-${visItems[visItems.length - 1].index}`
    : "";
  useEffect(() => {
    if (!realIcons || !winKey) return;
    const [a, b] = winKey.split("-").map(Number);
    const paths: string[] = [];
    for (let i = a; i <= b; i++) {
      const n = flat[i];
      if (n && n.kind !== "pc") paths.push(n.path);
    }
    if (paths.length) useIcons.getState().requestIcons(paths, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [winKey, flat, realIcons]);

  // 回收站真实图标跟随系统空/满态（2026-11-26 用户需求）：Rust 端对该哨兵
  // 跳过 LRU 每次现提，前端在行处于可见窗口期间 3s 轮询强制刷新——翻面
  // 3 秒内跟随；滚出可见区/关真实图标/树隐藏时停表零开销。入窗即刻刷一次
  // （补轮询停摆期间错过的翻面）
  const binInView = visItems.some((v) => flat[v.index]?.kind === "bin");
  useEffect(() => {
    if (!visible || !realIcons || !binInView) return;
    useIcons.getState().refreshBin();
    const t = window.setInterval(() => useIcons.getState().refreshBin(), BIN_ICON_POLL_MS);
    return () => window.clearInterval(t);
  }, [visible, realIcons, binInView]);

  // 定位联动：目标节点进入扁平列表后滚动到可见区（子目录懒加载完成后自动补滚）
  useEffect(() => {
    if (!located || scrolledRef.current === located) return;
    const idx = flat.findIndex((n) => n.path === located);
    if (idx >= 0) {
      virt.scrollToIndex(idx, { align: "center" });
      scrolledRef.current = located;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [located, flat]);

  if (!visible) return null;

  function openPath(path: string) {
    const pane = useLayout.getState().activePane();
    const tabId = pane?.tabs[pane.activeTab]?.id;
    if (tabId) usePanes.getState().navigate(tabId, path);
  }

  function startResize(e: ReactMouseEvent) {
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    const startX = e.clientX;
    const startW = useSettings.getState().navTreeWidth;
    handle.classList.add("np-side-resizing");
    let raf = 0; // rAF 节流（2026-11-06，消除拖宽长帧露底黑条，见 Sidebar）
    const move = (ev: MouseEvent) => {
      // 拖拽中仅本地状态实时反馈，松手才写入 settings.json
      const latest = Math.min(
        TREE_W_MAX,
        Math.max(TREE_W_MIN, startW + ev.clientX - startX),
      );
      dragWRef.current = latest;
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          setDragW(dragWRef.current);
        });
      }
    };
    const up = () => {
      if (raf) cancelAnimationFrame(raf);
      handle.classList.remove("np-side-resizing");
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (dragWRef.current !== null) {
        useSettings.getState().update({ navTreeWidth: dragWRef.current });
      }
      dragWRef.current = null;
      setDragW(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  return (
    <aside className="np-navtree" style={{ width: dragW ?? width }}>
      <div className="np-side-h">
        <span>{t("导航树")}</span>
        <div className="np-side-actions">
          <button
            className="np-side-add"
            data-tip={t("刷新（重新读取已展开的目录）")}
            onClick={() => useNavTree.getState().refresh()}
          >
            <AppIcon icon={RefreshCw} size={DENSITY.iconSm} />
          </button>
          {/* 关闭钮（2026-12-08 用户需求「与收藏夹/暂存卡同一关闭语言」）：
              点击整树隐藏，顶栏「面板显示」开关开回 */}
          <button
            className="np-side-add"
            aria-label={t("关闭导航树")}
            data-tip={t("关闭导航树（顶栏「面板显示」开关可再开启）")}
            onClick={() =>
              useSettings.getState().update({ navTreeVisible: false })
            }
          >
            <AppIcon icon={X} size={DENSITY.iconSm} />
          </button>
        </div>
      </div>

      <div className="np-tree-rows" ref={scrollRef}>
        <div style={{ height: virt.getTotalSize(), position: "relative" }}>
          {virt.getVirtualItems().map((vi) => {
            const n = flat[vi.index];
            const realUrl = realIcons && n.kind !== "pc" ? iconMap[n.path] : undefined;
            const cls =
              `np-tree-row` +
              (activePath === n.path ? " on" : "") +
              (located === n.path && activePath !== n.path ? " loc" : "");
            return (
              <div
                key={n.key}
                className={cls}
                style={
                  {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: vi.size,
                    transform: `translateY(${vi.start}px)`,
                    paddingLeft: 6 + n.depth * 16,
                  } as CSSProperties
                }
                data-tip={n.path}
                onClick={() => openPath(n.path)}
                onMouseDown={(e) => {
                  // 中键 = 在活动窗格新标签打开（与列表行中键同语义）
                  if (e.button === 1) {
                    e.preventDefault();
                    const pane = useLayout.getState().activePaneId;
                    if (pane) useLayout.getState().newTab(pane, n.path);
                  }
                }}
              >
                {n.kind !== "pc" && n.kind !== "bin" && (
                  <span
                    className={`np-tree-chev${n.open ? " open" : ""}`}
                    data-tip={t(n.open ? "收起" : "展开")}
                    onClick={(e) => {
                      e.stopPropagation();
                      useNavTree.getState().toggleDir(n.path);
                    }}
                  >
                    <AppIcon icon={ChevronRight} size={DENSITY.iconSm} />
                  </span>
                )}
                <span className="np-tree-ic">
                  {realUrl ? (
                    <FadeInIcon src={realUrl} />
                  ) : n.kind === "pc" ? (
                    <AppIcon icon={Computer} size={DENSITY.iconSm} colorVar="--np-icon-drive" />
                  ) : n.kind === "bin" ? (
                    <AppIcon icon={Trash2} size={DENSITY.iconSm} colorVar="--np-muted" />
                  ) : n.kind === "drive" ? (
                    <AppIcon icon={HardDrive} size={DENSITY.iconSm} colorVar="--np-icon-drive" />
                  ) : n.kind === "cloud" ? (
                    <AppIcon icon={Cloud} size={DENSITY.iconSm} colorVar="--np-icon-drive" />
                  ) : n.open && n.kind === "dir" ? (
                    <AppIcon icon={FolderOpen} size={DENSITY.iconSm} colorVar="--np-icon-folder" />
                  ) : (
                    <AppIcon icon={Folder} size={DENSITY.iconSm} colorVar="--np-icon-folder" />
                  )}
                </span>
                <span className="np-tree-name">{n.name}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="np-tree-resize" onMouseDown={startResize} data-tip={t("拖动调整宽度")} />
    </aside>
  );
}
