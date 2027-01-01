import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Button,
  InputGroup,
  MenuDivider,
  PopoverNext,
  Menu,
  MenuItem,
  Switch,
} from "@blueprintjs/core";

import { api, THIS_PC,
  RECYCLE_BIN, type FileEntry, type MenuEntry, type SyncRootStatus, type ViewMode } from "../lib/ipc";
import { isDownloadsPath } from "../lib/dateGroups";
import { clampPvDockW } from "../lib/columns";
import { builtinByKey, entryVisible, type BuiltinFn } from "../lib/menuCommands";
import { getList } from "../lib/listRegistry";
import { fileNameOf, joinPath } from "../lib/path";
import { ascendToInTab, upRevealInTab } from "../lib/reveal";
import { createFolderInline } from "../lib/operations";
import { dfsPanes, type PaneNode, type PaneSide } from "../lib/layoutTree";
import { useLayout } from "../stores/layout";
import { useClipboard } from "../stores/clipboard";
import { useDrives } from "../stores/drives";
import { usePanes } from "../stores/panes";
import { usePreview } from "../stores/preview";
import { useSettings } from "../stores/settings";
import { useT } from "../lib/i18n";
import { startReorder, type ReorderSession } from "../lib/reorderAnim";
import { SEARCH_TYPE_OPTIONS } from "../lib/searchStream";
import { closePaneConfirmed, type MenuItem as UiMenuItem, useUi } from "../stores/ui";
import {
  ArrowLeftRight,
  SquareSplitHorizontal,
  CalendarRange,
  ChevronRight,
  Computer,
  Filter,
  Folder,
  FolderOpen,
  HardDrive,
  Trash2,
  LayoutGrid,
  List,
  Minimize2,
  MoreHorizontal,
  Plus,
  Rows3,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import { AppIcon, GripDotsIcon, ic } from "./AppIcon";
import { NpSelect } from "./NpSelect";
import { DENSITY } from "../lib/tokens";
import { FadeInIcon, FileList } from "./FileList";
import { PvDock, startPvDockResize } from "./preview/PvDock";
import { useIcons } from "../stores/icons";
import { FN_ICONS } from "./MenuEditor";


const titleOf = (path: string) =>
  path === THIS_PC
    ? "此电脑"
    : path === RECYCLE_BIN
      ? "回收站"
      : fileNameOf(path);

/** 标签图标（2026-11-11 用户需求）：与导航树同款语义——此电脑=Computer、
 *  盘符根=HardDrive（--np-icon-drive）、目录=Folder/FolderOpen（激活态，
 *  --np-icon-folder）；realIcons 开启时优先真实图标（组件内按路径请求） */
function tabIconOf(path: string, active: boolean): { icon: LucideIcon; colorVar: string } {
  if (path === THIS_PC) return { icon: Computer, colorVar: "--np-icon-drive" };
  // 回收站页（2026-11-25 虚拟页）：Trash2 语义色
  if (path === RECYCLE_BIN) return { icon: Trash2, colorVar: "--np-icon-muted" };
  if (/^[A-Za-z]:\\?$/.test(path)) return { icon: HardDrive, colorVar: "--np-icon-drive" };
  return active
    ? { icon: FolderOpen, colorVar: "--np-icon-folder" }
    : { icon: Folder, colorVar: "--np-icon-folder" };
}

/** 地址栏面包屑分段（纯函数）：Windows 路径按 \ 切分，盘符段显示 "E:"（Explorer
 *  口径不带斜杠）。超宽折叠不在此处做（按容器实测宽度在前端折叠态里收进 "…"） */
function crumbSegs(path: string): { label: string; target: string }[] {
  if (path === THIS_PC || path === RECYCLE_BIN) return [];
  const parts = path.split("\\").filter(Boolean);
  if (!parts.length) return [{ label: path, target: path }];
  return parts.map((p, i) => ({
    label: p,
    target: `${parts.slice(0, i + 1).join("\\")}\\`,
  }));
}

/** 盘符卷标缓存（面包屑首段显示 "文件 (E:)" Explorer 口径）：填充源 = 共享
 *  盘符 store（2026-11-27 盘符拔插感知）——模块级一次性拉取此前重启前不更新 */
const driveLabels = new Map<string, string>();
function syncDriveLabels(drives: { letter: string; label: string }[]): void {
  for (const d of drives) driveLabels.set(`${d.letter}\\`, d.label);
}

const VIEW_META: Record<ViewMode, { icon: typeof List; label: string }> = {
  list: { icon: List, label: "列表视图" },
  details: { icon: Rows3, label: "详细信息视图" },
  grid: { icon: LayoutGrid, label: "缩略图视图" },
};

/** 窗格导航工具逐个收纳档（2026-12-08 用户需求「随宽度减少逐个收纳/隐藏
 *  图标」，取代旧三档分组同收）：键 → 窗格 CSS 宽 ≤值 时该钮隐藏（仍在
 *  「更多」菜单）；index.css「窄窗格渐进收纳」段同名 data-navtool 档同值，
 *  改一处必须改另一处。收纳序 = 低频先收（终端→收藏→复制路径→放大→交换→
 *  纵分→横分→搜索）；不在表内 = always 常驻档（up/newFolder/refresh/view/
 *  addr），<299 极简档整组让位（只留 地址栏 + 关闭 + 更多）。「更多」钮
 *  显隐纯 CSS 驱动（.np-nav-more 档，见 index.css 同段）。 */
const NAV_HIDE_AT: Record<string, number> = {
  openTerminal: 660,
  addFavorite: 610,
  copyPath: 560,
  zoomPane: 520,
  swap: 480,
  splitV: 440,
  splitH: 410,
  search: 380,
};

/** 工具栏按钮 → 快捷键键帽（2026-11-05）：np-tip 的 data-kbd 渲染为 chip，
 *  取代此前内嵌文案的全角括号式（§4.8 快捷键统一走键帽）。
 *  组合与 lib/shortcuts.ts 清单逐条对应：up=nav-up / newFolder=new-folder /
 *  search=search-pane / refresh=refresh / view=view-mode / splitH·V=pane-split，
 *  改键位先改清单再同步本表。
 *  2026-11-25 全量收编（用户需求「存在快捷键的功能，按钮 tooltip 都要带键位」）：
 *  工具栏是用户可编排的（全部内置功能可拖入），凡清单里有快捷键的内置功能
 *  全部入表——open=Enter / cut·copy·paste=Ctrl+X/C/V / rename=F2 /
 *  delete=Delete / deletePerm=Shift+Delete / properties=Alt+Enter /
 *  selectAll=Ctrl+A / preview=Space / copyToPane·moveToPane=Ctrl+Shift+C/X */
const TOOL_KBD: Record<string, string> = {
  up: "Backspace",
  navBack: "Alt+←",
  navFwd: "Alt+→",
  newFolder: "Ctrl+Shift+N",
  search: "Ctrl+F",
  refresh: "F5",
  view: "Ctrl+Shift+1~3",
  splitH: "Ctrl+Alt+H",
  splitV: "Ctrl+Alt+B",
  swap: "Ctrl+Alt+S",
  zoomPane: "Ctrl+Alt+Z",
  copyPath: "Ctrl+Shift+P",
  open: "Enter",
  cut: "Ctrl+X",
  copy: "Ctrl+C",
  paste: "Ctrl+V",
  rename: "F2",
  delete: "Delete",
  deletePerm: "Shift+Delete",
  properties: "Alt+Enter",
  selectAll: "Ctrl+A",
  preview: "Space",
  copyToPane: "Ctrl+Shift+C",
  moveToPane: "Ctrl+Shift+X",
  palette: "Ctrl+K",
};

export function Pane({ pane }: { pane: PaneNode }) {
  const active = useLayout((s) => s.activePaneId === pane.id);
  const swapFrom = useUi((s) => s.swapFrom);
  // 单窗格临时放大（2026-12-08）：本窗格浮升最顶层铺满整窗
  const zoomed = useUi((s) => s.zoomPaneId === pane.id);
  // 窗格指针拖拽交换（标签条空白处拖动发起）：源/悬停目标（跨实例共享态）
  const paneDragFrom = useUi((s) => s.paneDragFrom);
  const paneDragOver = useUi((s) => s.paneDragOver);
  const paneDragSide = useUi((s) => s.paneDragSide);
  // 窗格动效（统一动效语言，2026-12-08）：涉及本窗格且 nonce 未消费过 →
  // 按事件类型播放（swap 的 ids[1] = 落点另有 accent 描边脉冲；close = 挤压
  // 消失退场，动画播毕由 LayoutView 从树中移除），时长后自摘
  const paneFx = useUi((s) => s.paneFx);
  const [paneFxOn, setPaneFxOn] = useState<null | "fade" | "fade+ring" | "enter" | "exit">(
    null,
  );
  const paneFxNonceRef = useRef(0);
  useEffect(() => {
    if (!paneFx) return;
    const at = paneFx.ids.indexOf(pane.id);
    if (at < 0 || paneFx.nonce === paneFxNonceRef.current) return;
    paneFxNonceRef.current = paneFx.nonce;
    setPaneFxOn(
      paneFx.kind === "swap"
        ? at === 1
          ? "fade+ring"
          : "fade"
        : paneFx.kind === "receive"
          ? "fade+ring"
          : paneFx.kind === "close"
            ? "exit"
            : "enter",
    );
    const t = window.setTimeout(() => setPaneFxOn(null), 620);
    return () => window.clearTimeout(t);
  }, [paneFx, pane.id]);
  // 窗格工具栏配置（定制「窗格工具栏」区；启用条目有序，未列入不显示）
  const toolbarEntries = useSettings((s) => s.toolbarEntries);
  const tab = pane.tabs[pane.activeTab];
  const path = tab?.path ?? THIS_PC;
  // 同步根全局状态芯片（2026-12-11「一劳永逸包」4，Win11 面包屑「同步已
  // 完成」同源通道 StorageProviderStatusUI）：路径在同步根内时面包屑首位
  // 显示提供商状态文案+图标（Rust 15s TTL 缓存）
  const [syncRoot, setSyncRoot] = useState<SyncRootStatus | null>(null);
  useEffect(() => {
    let alive = true;
    setSyncRoot(null);
    if (!path || path === THIS_PC || path === RECYCLE_BIN || path.startsWith("\\\\")) return;
    api
      .getSyncRootStatus(path)
      .then((s) => {
        if (alive) setSyncRoot(s ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [path]);
  const ui = usePanes((s) => s.tabs[tab?.id ?? ""]);
  const viewMode: ViewMode = ui?.viewMode ?? "details";
  // 「按日期分组」默认态（2027-01-01）：显式偏好优先，未表态 = 下载文件夹
  // 默认开（Explorer 口径）；下载路径归一键由启动解析（panes.resolveDownloads）
  const downloadsKey = usePanes((s) => s.downloadsKey);
  const groupOn =
    path !== THIS_PC &&
    path !== RECYCLE_BIN &&
    (ui?.groupDates ?? isDownloadsPath(path, downloadsKey));
  const [addr, setAddr] = useState(path);
  const [sugg, setSugg] = useState<string[]>([]);
  const [suggIdx, setSuggIdx] = useState(-1);
  const [addrFocused, setAddrFocused] = useState(false);
  // 聚焦后是否实际键入过：仅键入后才请求补全（点击聚焦不弹下拉）
  const [addrDirty, setAddrDirty] = useState(false);
  const addrRef = useRef<HTMLInputElement>(null);
  // 地址栏容器（面包屑覆盖层的宿主）：覆盖层点击进编辑态时经它查 input，
  // 不依赖 Blueprint inputRef（实测 v6 下 ref 可能为空，Alt+D 的 DOM 查询路径才可靠）
  const addrWrapRef = useRef<HTMLDivElement>(null);
  /** 地址栏 input 元素（inputRef 失效时回落 DOM 查询）：聚焦/失焦统一走这里 */
  const addrInputEl = (): HTMLInputElement | null =>
    addrRef.current ??
    (addrWrapRef.current?.querySelector("input") as HTMLInputElement | null);

  const searching = (ui?.search ?? null) !== null;
  const filtering = (ui?.filter ?? null) !== null;

  // ── 视图过滤条（Ctrl+Shift+F）本地输入：200ms 防抖提交到 panes.filter，
  //    FileList 以 nameFilter 取数；关闭即清本地态与在途防抖 ──
  const [ftext, setFtext] = useState("");
  const fDebounce = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (filtering) return;
    window.clearTimeout(fDebounce.current);
    setFtext("");
  }, [filtering]);
  const commitFilter = (v: string) => {
    setFtext(v);
    window.clearTimeout(fDebounce.current);
    fDebounce.current = window.setTimeout(() => {
      // 防抖落袋前过滤可能已被 Esc 关闭：不再复写为开启态
      if (usePanes.getState().tabs[tabId]?.filter != null) {
        usePanes.getState().setFilter(tabId, v);
      }
    }, 200);
  };

  // ── 面包屑超宽折叠（Explorer 式）：默认渲染完整层级段，实测容器放不下时把
  //    前段收进 "…"（点它弹出被隐藏的上级菜单）；换路径即复原重测 ──
  const [crumbCollapsed, setCrumbCollapsed] = useState(false);
  const crumbsRef = useRef<HTMLDivElement>(null);
  const crumbPathRef = useRef(path);
  if (crumbPathRef.current !== path) {
    // 渲染期派生状态复位（React 规范模式）：新路径先按完整面包屑出图，避免闪帧
    crumbPathRef.current = path;
    if (crumbCollapsed) setCrumbCollapsed(false);
  }
  useLayoutEffect(() => {
    if (crumbCollapsed) return; // 折叠态保持到下一次换路径（与 Explorer 一致，不随拉宽复原）
    const el = crumbsRef.current;
    if (!el) return; // 编辑态覆盖层未挂载，失焦重测
    const check = () => {
      // 折叠只在"确有可隐藏段"（>3 段）时生效：3 段以内塞不下就让末段
      // 就地省略号——否则 "…" 后面没有隐藏层级，纯占位反而更挤
      if (el.scrollWidth > el.clientWidth + 1 && crumbSegs(path).length > 3) {
        setCrumbCollapsed(true);
      }
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [crumbCollapsed, path, addrFocused]);
  // 盘符卷标（面包屑首段 "文件 (E:)"）：订阅共享盘符 store（drive_watch
  // 事件驱动重拉），插拔后面包屑卷标跟随刷新
  const drivesNow = useDrives((s) => s.drives);
  // 跨窗格拖拽目标高亮（源窗格 onMove 经 ui store 广播——本地 state 跨
  // Pane 实例不可见，曾使 .np-tabbar-cross 成为永不成立的死渲染）
  const tabDragCross = useUi((s) => s.tabDragCross);
  const [, bumpDriveLabels] = useState(0);
  useEffect(() => {
    syncDriveLabels(drivesNow);
    bumpDriveLabels((x) => x + 1);
  }, [drivesNow]);
  // 地址栏编辑态外点退出（Explorer 口径）：点击地址栏以外任意区域即失焦回到
  // 面包屑。显式 blur 兜底——列表空白框选等 mousedown preventDefault 会拦掉
  // 浏览器默认失焦，单靠 onBlur 不保证退出
  // 地址栏编辑态外点退出（Explorer 口径）：点击地址栏以外任意区域即失焦回到
  // 面包屑。显式 blur 兜底——列表空白框选等 mousedown preventDefault 会拦掉
  // 浏览器默认失焦，单靠 onBlur 不保证退出。
  // 来源判定必须用 composedPath：进入编辑态的同一下点击会同步卸载覆盖层，
  // 事件冒泡到 window 时目标节点已脱离 DOM（parentElement=null），
  // closest(".np-addrwrap") 恒为 null → 会被误判为外点、刚聚焦即被 blur
  useEffect(() => {
    if (!addrFocused) return;
    const onDown = (e: MouseEvent) => {
      const inWrap = (e.composedPath() as Element[]).some(
        (n) => n instanceof Element && n.classList?.contains("np-addrwrap"),
      );
      if (inWrap) return;
      addrInputEl()?.blur();
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addrFocused]);

  // 工具栏启用条件（与菜单统一为「选中依赖」语义）：不限/无选中 = 恒可用
  // （功能自身兼容有/无选中，或作用于当前文件夹）；选中项 = 按当前窗格选中项
  // 做完整条件判定（对象/数量/扩展名，entryVisible），未满足 = 按钮置灰。
  // 窗格工具（up/view/addr/search/split/swap/zoomPane）天生文件夹作用域，恒可用
  const TOOL_FOLDER = new Set(["up", "view", "addr", "search", "splitH", "splitV", "swap", "zoomPane"]);
  const toolReady = (en: MenuEntry, key: string) => {
    if (TOOL_FOLDER.has(key) || en.area !== "sel") return true;
    return entryVisible(en.cond, "sel", getSelItems());
  };

  useEffect(() => {
    if (!tab) return;
    const st = useSettings.getState();
    // 标签级 sort/view 优先（随工作区树持久化，2026-11-27 审查修复：此前
    // 重启/方案重建后每标签回全局默认）；旧档/未定制 = 全局默认
    usePanes.getState().ensure(tab.id, {
      viewMode: tab.viewMode ?? st.defaultView,
      sort: tab.sort ?? st.defaultSort,
    });
  }, [tab]);

  useEffect(() => {
    setAddr(path);
    if (!tab) return;
    const p = usePanes.getState().tabs[tab.id];
    // 恢复工作区后初始化历史栈（§6.3.2）
    if (p && p.historyIndex < 0) usePanes.getState().navigate(tab.id, path);
  }, [tab, path]);

  // 地址栏自动补全（V2 §3.2）：文件系统子目录建议 + 本地历史/收藏前缀匹配。
  // 仅在聚焦后实际键入（addrDirty）才请求建议，且过滤与当前输入相同的项——
  // 单纯点击地址栏不弹下拉（补全自身路径没有意义）
  useEffect(() => {
    if (!addrFocused || !addrDirty || addr === THIS_PC || !addr.includes("\\")) {
      setSugg([]);
      setSuggIdx(-1);
      return;
    }
    let stale = false;
    const t = window.setTimeout(() => {
      const lower = addr.toLowerCase();
      const local = localSuggestions(lower, ui?.history ?? []);
      api
        .suggestPaths(addr)
        .then((fs) => {
          if (stale) return;
          const merged = [...new Set([...fs, ...local])]
            .filter((s) => s.toLowerCase() !== addr.toLowerCase())
            .slice(0, 10);
          setSugg(merged);
          setSuggIdx(-1);
        })
        .catch(() => undefined);
    }, 180);
    return () => {
      stale = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addr, addrFocused, addrDirty]);

  // FileList 在子组件 effect 中注册菜单执行器（listRegistry）：挂载后强制刷新
  // 一次，依赖执行器的工具栏按钮才能在首帧后拿到非空解析
  const [, bumpRegistered] = useState(0);
  useEffect(() => bumpRegistered((x) => x + 1), []);

  // ⚠ Hooks of Rules：以下 Hook 必须先于 `if (!tab) return null` 执行
  // （2026-11-01 审查修复：曾排在 early return 之后——tab 短暂为空再恢复时
  // Hook 数不一致，React 直接抛错白屏；项目未引入 ESLint，无护栏兜底）
  const searchType = usePanes((st) => (tab ? st.tabs[tab.id]?.searchType ?? "all" : "all"));
  const searchDeep = usePanes((st) => tab && st.tabs[tab.id]?.searchDeep === true);
  const t = useT();
  // 标签真实图标（2026-11-11 用户需求）：realIcons 开启时按标签路径请求真实
  // 图标（标签数量少，随标签集变化去重请求即可；此电脑为虚拟根无真实图标，
  // 恒走 Lucide 兜底——与导航树 pc 节点同口径）
  const realIcons = useSettings((s) => s.realIcons);
  const iconMap = useIcons((s) => s.icons);
  const tabPathsKey = pane.tabs.map((x) => x.path).join("\n");
  useEffect(() => {
    if (!realIcons) return;
    const paths = tabPathsKey.split("\n").filter((p) => p && p !== THIS_PC);
    if (paths.length) useIcons.getState().requestIcons(paths);
  }, [tabPathsKey, realIcons]);

  if (!tab) return null;
  const tabId = tab.id;
  /** 当前窗格选中条目（FileEntry）：工具栏菜单功能的执行与条件判定上下文 */
  const getSelItems = (): FileEntry[] => {
    const sel = ui?.selected ?? [];
    if (!sel.length) return [];
    const snap = getList(tabId)?.getSnapshot();
    if (!snap) return [];
    const byPath = new Map(snap.entries.map((e) => [e.path, e]));
    return sel.map((p) => byPath.get(p)).filter((e): e is FileEntry => !!e);
  };
  // 面包屑/地址栏导航收口：上行（点祖先段、地址栏输入祖先路径）锚定原路径上
  // 目标的直接子文件夹（Explorer 同款，2026-12-22 用户需求「回到上一级时上一级
  // 文件夹要在视图中展示出来」）；下行/跨盘纯导航不锚定
  const go = (p: string) => ascendToInTab(tabId, path, p);
  const openInTerminal = () => {
    // shell 选择存设置（powershell/cmd），Rust 端按档启动（wt 命令行/经典控制台）
    api
      .openTerminal(path, useSettings.getState().terminal)
      .catch((e: unknown) => {
        const msg = (e as { message?: string })?.message ?? String(e);
        useUi.getState().toast(msg, "error");
      });
  };
  // 收藏本窗格当前目录（与顶栏收藏夹同一份 favorites）
  const addFavorite = () => {
    useSettings.getState().addFavorite(path);
    useUi.getState().toast("已加入收藏");
  };
  // 复制本窗格当前路径到剪贴板
  const copyPath = () => {
    navigator.clipboard
      .writeText(path)
      .then(() => useUi.getState().toast("路径已复制"))
      .catch(() => useUi.getState().toast("复制失败", "error"));
  };

  // ── 窗格工具栏（共享功能库：settings.toolbarEntries 有序 MenuEntry，
  //    定制页拖拽编排；全部内置功能可入，未满足启用条件的按钮置灰）──
  const toolDefs = toolbarEntries
    .map((en) => ({ en, fn: builtinByKey(en.id.slice("builtin:".length)) }))
    .filter((d): d is { en: MenuEntry; fn: BuiltinFn } => !!d.fn);
  const cmdTools = toolDefs.filter(
    (d) => NAV_HIDE_AT[d.fn.key] !== undefined,
  ); // 收纳档命令工具（窄窗格逐个隐藏，进「更多」菜单）
  const collapsibleTools = cmdTools;
  /** 窗格原生执行的功能键（其余内置功能走 FileList 菜单执行器，按选中项执行） */
  const NATIVE_TOOL_KEYS = new Set([
    "up",
    "navBack",
    "navFwd",
    "newFolder",
    "refresh",
    "search",
    "splitH",
    "splitV",
    "swap",
    "zoomPane",
    "copyPath",
    "addFavorite",
    "openTerminal",
  ]);

  const toolDisabled = (key: string) => {
    const needsPath =
      key === "up" ||
      key === "newFolder" ||
      key === "copyPath" ||
      key === "addFavorite" ||
      key === "openTerminal";
    if (needsPath && path === THIS_PC) return true;
    if (key === "up" && path.length <= 3) return true;
    // 后退/前进（2026-12-14 入库的窗格工具）：无历史可退/可进时置灰——
    // ui 随 panes store 订阅（history/historyIndex 变化即重渲染）
    if (key === "navBack") return (ui?.historyIndex ?? 0) <= 0;
    if (key === "navFwd") {
      const hist = ui?.history.length ?? 0;
      return hist <= (ui?.historyIndex ?? 0) + 1;
    }
    return false;
  };
  /** 功能库面板（2026-11-12 builtin:palette 入库）：工具栏入口按按钮锚位直开，
   *  不走 FileList 执行器（其锚位语义是右键菜单落点） */
  const openPaletteAt = (e: ReactMouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    useUi
      .getState()
      .openPalette({ x: r.left, y: r.bottom + 6, tabId, sel: getSelItems() });
  };
  const runTool = (key: string, e?: ReactMouseEvent) => {
    switch (key) {
      case "palette":
        if (e) openPaletteAt(e);
        break;
      case "up":
        // 上行锚定出发文件夹（2026-12-22 用户需求「回到上一级时上一级文件夹要在
        // 视图中展示出来」）：导航 + 置选滚动走 lib/reveal 统一口径
        upRevealInTab(tabId);
        break;
      case "navBack":
        // 后退/前进（2026-12-14 入库窗格工具）：与 Alt+←/→ 同源同语义
        usePanes.getState().back(tabId);
        break;
      case "navFwd":
        usePanes.getState().forward(tabId);
        break;
      case "newFolder":
        // Explorer 式（2026-11-11 用户定案）：乐观插入合成行立即上屏 + 行内
        // 重命名；重名清单 = FileList getSnapshot 当前目录条目，滚动定位由
        // FileList 的 pendingReveal effect 统一收口
        void createFolderInline(
          path,
          getList(tabId)?.getSnapshot()?.entries.map((e) => e.name) ?? [],
          tabId,
        );
        break;
      case "refresh":
        // 工具栏刷新 = 用户手动兜底，必须强制重扫（与 F5/右键刷新同口径）：
        // 软刷新只重拉缓存——快照陈旧时（删文件夹后外部同名重建、watcher 失联）
        // 永远端旧数据，用户按刷新无效（2026-11-17 实测事故）
        getList(tabId)?.onRefresh(true);
        break;
      case "search":
        usePanes.getState().setSearch(tabId, searching ? null : "");
        break;
      case "splitH":
      case "splitV": {
        // 分裂新窗格（统一动效语言）：新窗格入场动画
        const created = useLayout
          .getState()
          .splitAt(pane.id, key === "splitH" ? "horizontal" : "vertical");
        if (created) useUi.getState().firePaneFx("create", [created]);
        break;
      }
      case "swap": {
        const u = useUi.getState();
        if (u.swapFrom === pane.id) u.cancelSwap();
        else u.beginSwap(pane.id);
        break;
      }
      case "zoomPane":
        // 临时放大（2026-12-08）：本窗格浮升最顶层铺满整窗；再点/Esc/双击标签条还原
        useUi.getState().toggleZoomPane(pane.id);
        break;
      case "copyPath":
        copyPath();
        break;
      case "addFavorite":
        addFavorite();
        break;
      case "openTerminal":
        openInTerminal();
        break;
      default:
        // 菜单功能：FileList 执行器按当前选中上下文解析执行
        {
          const mi = getList(tabId)?.builtinMenuItem?.(key, getSelItems());
          if (mi && !mi.disabled) mi.action?.();
        }
    }
  };
  // 搜索浮层的自动退出收敛（2026-12-16 两轮，用户反馈「点击其他窗格时不要
  // 自动退出窗格内搜索」→「点本窗格空白处也保留搜索」）：有内容的搜索
  // （有关键词，或选了文件/文件夹类型过滤）不再因任何按下退出——结果集
  // 驻留供跨窗格比对/拖拽参照，退出只走 Esc / 搜索键再按 / 浮层 ×；
  // 仍自动退出的仅剩空输入浮层的窗格内点击（2026-10-22：空查询列表渲染的
  // 就是本目录常态内容——FileList 空查询不触发递归扫描，空浮层无驻留价值）。
  // 豁免链（预览/对话框遮罩/右键菜单/搜索弹层/类型下拉）为空浮层场景保留。
  // 快速预览打开期间暂停退出判定：关闭预览/点预览遮罩的按下不属于"去别处
  // 操作"，不该退掉搜索结果（2026-10-17；预览关闭后恢复监听）
  useEffect(() => {
    if (!searching) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t) return;
      if (usePreview.getState().queue.length) return;
      // 预览/对话框遮罩（Blueprint backdrop）的按下是浮层自身的关闭操作：Blueprint
      // 在 React 根容器上处理 backdrop mousedown，早于本 window 监听就把 preview
      // queue 清空——上面的 queue 守卫因此拦不住（实测遮罩一点搜索即被误退），
      // 2026-10-22 起点名 backdrop 放行：关预览归关预览，搜索结果原地不动
      if (t.closest(".bp6-overlay-backdrop")) return;
      // 右键菜单存续期间的按下都是菜单自身交互：点菜单本体/子菜单 = 执行行操作
      // （mousedown 先于 click，此刻 menu 仍在），点 mask = 仅关菜单——均不属于
      // "去别处操作"，不退搜索。否则搜索结果右键「复制」：mousedown 先外点退
      // 搜索并连选中清空（setSearch 置 selected: []），click 时动作拿空选中落空
      // （2026-12-14 用户报告）。mask 按下时 React 已同步 closeMenu（离散事件
      // 同步刷新，store 已空且节点已摘除），closest 在游离节点上仍可命中，靠
      // mask 自身标记类识别；.np-ctx（菜单玻璃卡）/.np-ctx-pop（子菜单 portal）
      // 同理做纯 DOM 豁免——store 判定在离散事件时序下不可独靠（2026-12-16
      // CDP 真机鼠标矩阵回归后加固，菜单面一律以 DOM 标记兜底）
      if (useUi.getState().menu) return;
      if (t.closest(".np-ctx-mask") || t.closest(".np-ctx") || t.closest(".np-ctx-pop")) return;
      if (t.closest(".np-search-anchor") || t.closest(".np-search-pop")) return;
      // 类型选择下拉（portal 弹层）的点击属于搜索操作，不退出搜索
      if (t.closest(".np-search-type-pop")) return;
      // 窗外按下（其他窗格/侧栏等）不退搜索（2026-12-16）：退出只由本窗格
      // 内的操作触发；搜索弹层/类型下拉/菜单等 body portal 已在上方豁免
      const inPane = !!t.closest(`[data-pane-id="${pane.id}"]`);
      if (!inPane) return;
      // getState 现取现判，不进依赖：输入/类型变化不重挂监听
      const st = usePanes.getState().tabs[tabId];
      const hasContent =
        !!(st?.search ?? "").trim() || (st?.searchType ?? "all") !== "all";
      // 有内容的搜索：窗格内任意按下（含空白处）均保留（2026-12-16 用户
      // 反馈「点本窗格空白处也保留搜索」）——退出只走 Esc / 搜索键再按 /
      // 浮层 ×；空输入浮层仍窗格内点击即退出（2026-10-22：空查询列表是
      // 本目录常态内容，空浮层无驻留价值）
      if (!hasContent) usePanes.getState().setSearch(tabId, null);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [searching, pane.id, tabId]);
  // 浮层水平跟随搜索键：实测锚点相对导航栏的偏移；收纳档位/窗格宽变化经
  // ResizeObserver 重测，右缘钳制在导航栏内（320px 浮层 + 8px 边距）
  const searchAnchorRef = useRef<HTMLDivElement>(null);
  const tabbarRef = useRef<HTMLDivElement | null>(null);

  // ── 标签指针拖拽（2026-11-27 重写）：HTML5 dnd 在主窗被 tauri 原生拖放接收
  //    接管而无法启动（dragDropEnabled 是外部文件拖入的依赖不能关，与侧栏
  //    workspaceOrder 排序同病灶）——此前的 draggable/onDragStart/onDrop 全是
  //    永不触发的死代码，标签拖拽管线整体失效。改用指针事件会话（同侧栏
  //    workspaceOrder 模式）：down 记起点 → move 超 4px 进入拖拽 →
  //    elementsFromPoint 命中 [data-tab-pane] 计算落位（同窗格重排 / 跨窗格
  //    移动）→ up 落位并吞补发 click ──
  // ── 标签指针拖拽（幽灵胶囊标准动效 lib/reorderAnim.ts，2026-12-08 全局
  //    排序规范统一；HTML5 dnd 在主窗被 tauri 原生拖放接管的历史病灶见
  //    pointer 会话注释）：down 记起点 → move 超 4px 起拖（源标签塌缩淡出 +
  //    虚线胶囊跟随，同条带标签横向让位开槽，无插入线）→ 跨条带 = 目标条带
  //    末尾开槽（moveTab append 语义）+ 条带整体高亮 → up 浮影飞入落位并吞
  //    补发 click ──
  const tabDragRef = useRef<{
    paneId: string;
    fromIdx: number;
    startX: number;
    startY: number;
    moved: boolean;
    session: ReorderSession | null;
  } | null>(null);
  const crossPaneRef = useRef<string | null>(null);
  // 吞补发 click 用 300ms 时间窗（pointerup 与 click 派发顺序不保证，
  // setTimeout(0) 解锁存在竞态——同 Sidebar.tsx 实测口径）
  const dragSwallowRef = useRef(0);

  function beginTabDrag(e: React.PointerEvent, paneId: string, idx: number) {
    if (e.button !== 0) return;
    // 关闭钮按下不进入拖拽会话、不设指针捕获——捕获会把后续指针事件（含补发
    // click）重定向到标签本体，× 的 onClick 永不触发（2026-12-08 用户反馈
    // 「标签页不支持手动删除」根因，2026-11-28 引入捕获后回归；浏览器实测
    // 确认：捕获时 click 落在标签 div，跳过捕获时正确落在关闭钮）
    if ((e.target as HTMLElement).closest(".np-tab-close")) return;
    tabDragRef.current = {
      paneId,
      fromIdx: idx,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      session: null,
    };
    // 捕获指针：拖出窗口外松手（pointerup 不派发）导致会话残留、回到窗口
    // 后旧会话随移动复活并拖动标签（2026-11-28 二轮）；pointercancel 同清
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const ss = tabDragRef.current;
      if (!ss) return;
      if (!ss.moved && Math.hypot(ev.clientX - ss.startX, ev.clientY - ss.startY) < 4) return;
      if (!ss.moved) {
        ss.moved = true;
        // 容器 = 全部窗格的标签条（跨窗格拖拽同语言）；行 = 条带内的标签
        const bars = Array.from(
          document.querySelectorAll<HTMLElement>("[data-tabbar-pane]"),
        );
        const srcEl = document.querySelector<HTMLElement>(
          `[data-tab-pane="${ss.paneId}"][data-tab-idx="${ss.fromIdx}"]`,
        );
        if (!srcEl || !bars.length) return;
        ss.session = startReorder({
          srcEl,
          containers: bars.map((bar) => ({
            el: bar,
            rows: () => Array.from(bar.querySelectorAll<HTMLElement>("[data-tab-pane]")),
          })),
          axis: "x",
          pointer: { clientX: ev.clientX, clientY: ev.clientY },
        });
      }
      const hit = ss.session?.move(ev) ?? null;
      if (hit && hit.el.dataset.tabbarPane !== ss.paneId) {
        // 跨窗格 = 目标条带末尾追加（moveTab append 语义），槽开在条带尾
        ss.session?.setAppend(hit.el);
        crossPaneRef.current = hit.el.dataset.tabbarPane ?? null;
        useUi.getState().setTabDragCross(crossPaneRef.current);
      } else if (!hit) {
        // 条带外落到窗格主体 = 移动到该窗格（append 到标签尾）
        const els = document.elementsFromPoint(ev.clientX, ev.clientY);
        const hitPane = els.find(
          (el) => el instanceof HTMLElement && (el as HTMLElement).dataset.paneId !== undefined,
        ) as HTMLElement | undefined;
        const cross = hitPane?.dataset.paneId;
        if (cross && cross !== ss.paneId) {
          const bar = document.querySelector<HTMLElement>(`[data-tabbar-pane="${cross}"]`);
          if (bar) {
            ss.session?.setAppend(bar);
            crossPaneRef.current = cross;
            useUi.getState().setTabDragCross(cross);
            return;
          }
        }
        crossPaneRef.current = null;
        useUi.getState().setTabDragCross(null);
      } else {
        crossPaneRef.current = null;
        useUi.getState().setTabDragCross(null);
      }
    };
    const cleanup = () => {
      crossPaneRef.current = null;
      useUi.getState().setTabDragCross(null);
    };
    const onCancel = () => {
      const ss = tabDragRef.current;
      tabDragRef.current = null;
      ss?.session?.restore();
      cleanup();
    };
    const onUp = () => {
      const ss = tabDragRef.current;
      tabDragRef.current = null;
      if (!ss?.moved) return;
      dragSwallowRef.current = Date.now() + 300;
      cleanup();
      const s = ss.session;
      if (!s) return;
      const hit = s.lastHit();
      if (!hit) {
        s.restore();
        return;
      }
      const cross = hit.el.dataset.tabbarPane !== ss.paneId
        ? hit.el.dataset.tabbarPane
        : null;
      if (cross) {
        s.land(
          () => {
            useLayout.getState().moveTab(ss.paneId, ss.fromIdx, cross);
            // 标签落入目标窗格（统一动效语言）：接收脉冲
            useUi.getState().firePaneFx("receive", [cross]);
          },
          () => {
            const bar = document.querySelector<HTMLElement>(`[data-tabbar-pane="${cross}"]`);
            const tabs = bar
              ? Array.from(bar.querySelectorAll<HTMLElement>("[data-tab-pane]"))
              : [];
            return tabs[tabs.length - 1] ?? null;
          },
        );
      } else {
        s.land(
          () => useLayout.getState().reorderTab(ss.paneId, ss.fromIdx, hit.index),
          () => {
            const bar = document.querySelector<HTMLElement>(`[data-tabbar-pane="${ss.paneId}"]`);
            const tabs = bar
              ? Array.from(bar.querySelectorAll<HTMLElement>("[data-tab-pane]"))
              : [];
            return tabs[hit.index] ?? null;
          },
        );
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, []);

  // ── 窗格指针拖拽交换（2026-12-08 用户需求「拖拽工作区交换」）：标签条空白处
  //    按下 → 位移超 6px 入拖拽态（ui.paneDragFrom/paneDragOver 跨实例广播）→
  //    elementsFromPoint 命中 [data-pane-id] 高亮目标窗格 → up 落位 =
  //    exchangePanes（互换两窗格的标签，几何位置不动）。与标签拖拽互斥：
  //    本会话仅从标签条空白处发起（target = 标签条本体），标签自身的拖拽
  //    （beginTabDrag）优先不受影响 ──
  const paneDragRef = useRef<{ paneId: string; x: number; y: number; moved: boolean } | null>(null);
  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const ss = paneDragRef.current;
      if (!ss) return;
      if (!ss.moved && Math.hypot(ev.clientX - ss.x, ev.clientY - ss.y) < 6) return;
      if (!ss.moved) {
        ss.moved = true;
        useUi.getState().setPaneDrag(ss.paneId);
      }
      const hit = document
        .elementsFromPoint(ev.clientX, ev.clientY)
        .find(
          (el) => el instanceof HTMLElement && el.dataset.paneId !== undefined,
        ) as HTMLElement | undefined;
      const target = hit?.dataset.paneId ?? null;
      const over = target && target !== ss.paneId ? target : null;
      // 落点分区（2026-12-19 与预览窗格同语义）：目标格四边 30% 边带 = 移动
      // 插入该侧（moveBeside 树重构），内心 = 交换（原语义）
      let side: PaneSide | null = null;
      if (hit && over) {
        const r = hit.getBoundingClientRect();
        const relX = (ev.clientX - r.left) / Math.max(r.width, 1);
        const relY = (ev.clientY - r.top) / Math.max(r.height, 1);
        const near: [PaneSide, number][] = [
          ["left", relX],
          ["right", 1 - relX],
          ["top", relY],
          ["bottom", 1 - relY],
        ];
        const best = near.reduce((a2, b2) => (b2[1] < a2[1] ? b2 : a2));
        side = best[1] < 0.3 ? best[0] : null;
      }
      if (useUi.getState().paneDragOver !== over || useUi.getState().paneDragSide !== side) {
        useUi.getState().setPaneDrag(ss.paneId, over, side);
      }
    };
    const finish = (commit: boolean) => {
      const ss = paneDragRef.current;
      paneDragRef.current = null;
      if (!ss?.moved) return;
      const over = useUi.getState().paneDragOver;
      // side 在清场前读取（setPaneDrag(null) 连 side 一起清——与预览窗格同坑）
      const side = useUi.getState().paneDragSide;
      useUi.getState().setPaneDrag(null);
      if (commit && over && over !== ss.paneId) {
        if (side) {
          useLayout.getState().moveBeside(ss.paneId, over, side);
          useUi.getState().firePaneFx("receive", [ss.paneId]);
        } else {
          useLayout.getState().exchangePanes(ss.paneId, over);
          useUi.getState().firePaneFx("swap", [ss.paneId, over]);
        }
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, []);

  // 放大/拖拽会话的窗格级清理：窗格关闭（组件卸载）时若还占着全局态，
  // 就地归还——否则 Esc 还原与拖拽指示会指向已不存在的窗格
  useEffect(
    () => () => {
      const u = useUi.getState();
      if (u.zoomPaneId === pane.id) u.closeZoomPane();
      if (u.paneDragFrom === pane.id) u.setPaneDrag(null);
    },
    [pane.id],
  );
  const [searchPopX, setSearchPopX] = useState(0);
  useLayoutEffect(() => {
    if (!searching) return;
    const measure = () => {
      const el = searchAnchorRef.current;
      const nav = el?.closest(".np-nav");
      if (!el || !nav) return;
      const x = el.getBoundingClientRect().left - nav.getBoundingClientRect().left;
      // 浮层 320px 宽（输入框 + 类型选择，2026-10-17）：右缘钳制留 8px 边距
      setSearchPopX(Math.max(0, Math.min(x, nav.clientWidth - 328)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    const nav = searchAnchorRef.current?.closest(".np-nav");
    if (nav) ro.observe(nav);
    return () => ro.disconnect();
  }, [searching]);
  const toolTitle = (key: string) => {
    switch (key) {
      // 快捷键经 data-kbd 键帽展示（TOOL_KBD），文案不再内嵌括号式键位
      case "up":
        return t("上一级");
      case "newFolder":
        return t("新建文件夹");
      case "search":
        return t("搜索当前文件夹");
      case "swap":
        return t("交换窗格（点选目标窗格换位）");
      case "openTerminal":
        return t("在终端打开当前文件夹");
      case "addFavorite":
        return t("收藏当前文件夹");
      default:
        return t(builtinByKey(key)?.label ?? key);
    }
  };
  /** 常驻档（NAV_HIDE_AT 之外的 always 组：up/newFolder/refresh/view/addr），
   *  <299 极简档整组让位（.np-nav-mid 档） */
  const tierCls = (key: string) => (NAV_HIDE_AT[key] !== undefined ? "" : "np-nav-mid");
  const renderTool = ({ en, fn }: { en: MenuEntry; fn: BuiltinFn }) => {
    const key = fn.key;
    const ready = toolReady(en, key);
    const off = !ready || toolDisabled(key);
    // 地址框（固定条目，不可移除、可排序）：占用主位，键入/补全/回车导航。
    // 非聚焦态叠加面包屑覆盖层（np-addr-crumbs，:focus-within 隐藏），Explorer Win11
    // 口径：自左向右 = 此电脑（显示器图标）› 盘符（卷标）› 目录段 › 尾箭头（当前
    // 文件夹的子文件夹下拉）；超宽把前段收进 "…"（点击弹出被隐藏的上级），
    // 点空白进入编辑态显示完整路径
    if (key === "addr") {
      const crumbs = crumbSegs(path);
      // 双保险：≤3 段时折叠态本不该进入（热更新残留等），此时隐藏段为空，
      // "…" 是死按钮——渲染端一并拦掉
      const collapsed = crumbCollapsed && crumbs.length > 3;
      const shownCrumbs = collapsed ? crumbs.slice(-3) : crumbs;
      const hiddenCrumbs = collapsed ? crumbs.slice(0, -3) : [];
      // 盘符段卷标（仅未折叠时可见）：driveLabels 命中显示 "文件 (E:)"，否则 "E:"
      const driveRoot = crumbs[0]?.target ?? "";
      const vol = driveLabels.get(driveRoot);
      const driveLabel = vol ? `${vol} (${driveRoot[0]}:)` : crumbs[0]?.label ?? "";

      /** 箭头下拉：展示 target 的直接子文件夹（此电脑虚拟页 = 盘符列表），
       *  Explorer Win11 式逐层深入导航 */
      const openChildMenu = (target: string, x: number, y: number) => {
        if (target === THIS_PC) {
          const ds = useDrives.getState().drives;
          useUi.getState().openMenu(
            ds.map((d) => ({
              label: d.label ? `${d.label} (${d.letter})` : d.letter,
              action: () => go(`${d.letter}\\`),
            })),
            x,
            y,
          );
          return;
        }
        void api
          .listDirs(target, false)
          .then((dirs) => {
            if (!dirs.length) return;
            useUi.getState().openMenu(
              dirs.map((d) => ({
                label: d,
                action: () => go(joinPath(target, d)),
              })),
              x,
              y,
            );
          })
          .catch(() => undefined);
      };
      /** 层间箭头 = 前一段的子文件夹下拉按钮（分隔与导航二合一，替代纯分隔符） */
      const arrow = (prevTarget: string) => (
        <button
          className="np-crumb-tail"
          data-tip={t("浏览子文件夹")}
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openChildMenu(prevTarget, r.left, r.bottom + 4);
          }}
        >
          <AppIcon icon={ChevronRight} size={DENSITY.iconXs} />
        </button>
      );

      const nodes: { key: string; el: ReactElement }[] = [];
      // 此电脑根节点：仅图标（悬停提示），点击回此电脑虚拟页
      nodes.push({
        key: "pc",
        el: (
          <button className="np-crumb" data-tip={t("此电脑")} onClick={() => go(THIS_PC)}>
            <AppIcon icon={Computer} size={DENSITY.iconSm} />
          </button>
        ),
      });
      shownCrumbs.forEach((c, ci) => {
        // 段前的箭头 = 上一层的子文件夹下拉（全局段下标：折叠态 shown 取末 3 段）
        const gi = collapsed ? crumbs.length - 3 + ci : ci;
        const prevTarget = gi === 0 ? THIS_PC : crumbs[gi - 1].target;
        nodes.push({ key: `a${gi}`, el: arrow(prevTarget) });
        const label = gi === 0 ? driveLabel : c.label;
        nodes.push({
          key: `s${gi}`,
          el: (
            <button
              className={`np-crumb${gi === crumbs.length - 1 ? " np-crumb-last" : ""}`}
              data-tip={c.target}
              onClick={() => go(c.target)}
            >
              <span className="np-ellipsis">{label}</span>
            </button>
          ),
        });
      });
      if (collapsed) {
        nodes.splice(1, 0, {
          key: "more",
          el: (
            <button
              className="np-crumb np-crumb-more"
              data-tip={t("更多上级目录")}
              onClick={(e) => {
                if (!hiddenCrumbs.length) return;
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                useUi.getState().openMenu(
                  hiddenCrumbs.map((h) => ({
                    label: h.label,
                    action: () => go(h.target),
                  })),
                  r.left,
                  r.bottom + 4,
                );
              }}
            >
              …
            </button>
          ),
        });
      }
      return (
        <div
          key={en.id}
          className="np-addrwrap"
          data-tip={path}
          ref={addrWrapRef}
          onMouseDown={(e) => {
            // 编辑态 = 原生输入行为；面包屑按钮（层级段/箭头/省略号）自带 onClick。
            // 其余空白 = 进入编辑态（全选完整路径）。处理器挂容器而非覆盖层：
            // 覆盖层点击会冒泡到这里，事件路由再多一层兜底。
            // 聚焦双保险：Blueprint inputRef 实测可能为空，回落 DOM 查询（Alt+D 同路径）；
            // preventDefault 防止浏览器把焦点转给其它可聚焦目标
            if (addrFocused) return;
            if ((e.target as HTMLElement).closest("button")) return;
            e.preventDefault();
            addrInputEl()?.focus();
          }}
        >
          <InputGroup
            size="small"
            className="np-addr"
            data-address={pane.id}
            inputRef={addrRef}
            // "此电脑"/"回收站"用占位符而非值：写成 value 会让键入从哨兵串后面
            // 继续拼，回车必失败；回收站页此前地址栏完全空白，看不到当前在哪
            value={addr === THIS_PC || addr === RECYCLE_BIN ? "" : addr}
            placeholder={addr === THIS_PC ? t("此电脑") : addr === RECYCLE_BIN ? t("回收站") : undefined}
            intent={ui?.error ? "danger" : undefined}
            data-tip={ui?.error ?? undefined}
            onChange={(e) => {
              setAddr(e.target.value);
              setAddrDirty(true);
            }}
            onFocus={(e) => {
              setAddrFocused(true);
              setAddrDirty(false);
              // Explorer 惯例：聚焦即全选路径文本（点击/Tab/Alt+D 一致）；
              // 已聚焦后再点击不触发 focus，浏览器正常落 caret，可微调光标
              e.target.select();
            }}
            onBlur={() => {
              setAddrFocused(false);
              setAddrDirty(false);
              setSugg([]);
            }}
            onKeyDown={(e) => {
              if (sugg.length) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSuggIdx((i) => Math.min(sugg.length - 1, i + 1));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSuggIdx((i) => Math.max(-1, i - 1));
                  return;
                }
                if (e.key === "Tab" && suggIdx >= 0) {
                  e.preventDefault();
                  setAddr(sugg[suggIdx]);
                  return;
                }
              }
              if (e.key === "Enter") {
                // 键盘高亮的补全候选随 Enter 一起接受（浏览器地址栏惯例，
                // 2026-11-27 审查修复——此前仅 Tab 接受候选，Enter 仍按原始
                // 输入跳转，↑↓ 选择形同虚设）
                if (sugg.length && suggIdx >= 0) setAddr(sugg[suggIdx]);
                const target = sugg.length && suggIdx >= 0 ? sugg[suggIdx] : addr.trim();
                if (target) go(target);
                (e.target as HTMLInputElement).blur();
              }
              // Esc 还原路径并失焦（清空建议，快捷键清单 addr-revert 语义）
              if (e.key === "Escape") {
                setAddr(path);
                (e.target as HTMLInputElement).blur();
              }
            }}
            spellCheck={false}
          />
          {!addrFocused && crumbs.length > 0 && (
            <div ref={crumbsRef} className="np-addr-crumbs">
              {syncRoot && (
                <span className="np-syncchip">
                  {syncRoot.icon && (
                    <img src={syncRoot.icon} width={DENSITY.iconSm} height={DENSITY.iconSm} alt="" draggable={false} />
                  )}
                  <span>{syncRoot.label}</span>
                </span>
              )}
              {nodes.map((n) => (
                <Fragment key={n.key}>{n.el}</Fragment>
              ))}
            </div>
          )}
        </div>
      );
    }
    // 递归搜索键：搜索框以浮层锚在其正下方（2026-10-15，不占导航栏布局；
    // 点击本窗格以外区域自动退出，见下方 mousedown 监听）。浮层本体挂在
    // 导航栏层级渲染（与本栏补全下拉同款定位，避免被下邻行遮挡），
    // 水平位置由 searchAnchorRef 实测跟随
    if (key === "search") {
      return (
        <div key={en.id} ref={searchAnchorRef} className={`${tierCls(key)} np-search-anchor`}>
          <Button
            minimal
            size="small"
            icon={ic(Search)}
            active={searching}
            disabled={toolDisabled(key)}
            data-tip={`${toolTitle(key)}${t("（再点一次或 Esc 退出）")}`}
            data-kbd={TOOL_KBD[key]}
            onClick={() => runTool(key)}
          />
        </div>
      );
    }
    // 视图类型下拉（Ctrl+Shift+1/2/3 键盘直选）；PopoverNext 不透传 className，档位类挂 wrapper。
    // 尾附「按日期分组」开关（2027-01-01，默认态见组件体 groupOn）
    if (key === "view") {
      return (
        <div key={en.id} className={tierCls(key)}>
          <PopoverNext
            placement="bottom-start"
            arrow={false}
            content={
              <Menu>
                {(Object.keys(VIEW_META) as ViewMode[]).map((m) => (
                  <MenuItem
                    key={m}
                    icon={ic(VIEW_META[m].icon)}
                    text={t(VIEW_META[m].label)}
                    active={m === viewMode}
                    onClick={() => usePanes.getState().setView(tabId, m)}
                  />
                ))}
                <MenuDivider />
                <MenuItem
                  icon={ic(CalendarRange)}
                  text={t("按日期分组")}
                  active={groupOn}
                  disabled={path === THIS_PC || path === RECYCLE_BIN}
                  onClick={() => usePanes.getState().setGroupDates(tabId, !groupOn)}
                />
              </Menu>
            }
          >
            <Button
              minimal
              size="small"
              icon={ic(FN_ICONS[key] ?? List)}
              disabled={toolDisabled(key)}
              data-tip={toolTitle(key)}
              data-kbd={TOOL_KBD[key]}
            />
          </PopoverNext>
        </div>
      );
    }
    // 通用菜单功能（定制页拖入）：执行项按当前选中上下文解析（FileList 执行器）；
    // 带子菜单的功能（颜色标记/旋转/编码/归类/互传窗格）用弹出菜单承载。
    // PopoverNext 不透传 className，档位类挂 wrapper
    if (!NATIVE_TOOL_KEYS.has(key)) {
      const mi = getList(tabId)?.builtinMenuItem?.(key, getSelItems());
      const btn = (extra?: { onClick?: () => void }) => (
        <Button
          minimal
          size="small"
          className={`${tierCls(key)}${off ? " np-tool-off" : ""}`}
          icon={ic(FN_ICONS[key] ?? List)}
          disabled={off}
          data-tip={`${toolTitle(key)}${ready ? "" : t("（启用条件未满足）")}`}
          data-kbd={TOOL_KBD[key]}
          onClick={extra?.onClick}
        />
      );
      if (mi?.sub?.length) {
        return (
          <div key={en.id} className={tierCls(key)}>
            <PopoverNext
              placement="bottom-start"
              arrow={false}
              content={
                <Menu>
                  {mi.sub.map((it: UiMenuItem, i: number) =>
                    it.sep ? (
                      <MenuDivider key={i} />
                    ) : (
                      <MenuItem
                        key={i}
                        text={it.label}
                        disabled={it.disabled}
                        intent={it.danger ? "danger" : undefined}
                        onClick={() => it.action?.()}
                      />
                    ),
                  )}
                </Menu>
              }
            >
              {btn()}
            </PopoverNext>
          </div>
        );
      }
      return (
        <Button
          key={en.id}
          minimal
          size="small"
          className={`${tierCls(key)}${off ? " np-tool-off" : ""}`}
          icon={ic(FN_ICONS[key] ?? List)}
          disabled={off}
          data-tip={`${toolTitle(key)}${ready ? "" : t("（启用条件未满足）")}`}
          data-kbd={TOOL_KBD[key]}
          onClick={(e) => {
            // 功能库面板按按钮锚位直开（其余走 FileList 执行器按选中上下文解析）
            if (key === "palette") {
              openPaletteAt(e);
              return;
            }
            const m = getList(tabId)?.builtinMenuItem?.(key, getSelItems());
            if (m && !m.disabled) m.action?.();
          }}
        />
      );
    }
    return (
      <Button
        key={en.id}
        minimal
        size="small"
        className={`${tierCls(key)}${off ? " np-tool-off" : ""}`}
        data-navtool={key}
        icon={ic(FN_ICONS[key] ?? List)}
        active={
          key === "search"
            ? searching
            : key === "swap"
              ? swapFrom === pane.id
              : undefined
        }
        disabled={off}
        data-tip={`${toolTitle(key)}${ready ? "" : t("（启用条件未满足）")}`}
        data-kbd={TOOL_KBD[key]}
        onClick={() => runTool(key)}
      />
    );
  };

  const pickSuggestion = (p: string) => {
    setSugg([]);
    setSuggIdx(-1);
    setAddr(p);
    go(p);
    addrInputEl()?.blur();
  };

  // 预览停靠栏有效宽度：每窗格独立（pane.pvDockW 随工作区持久化），未拖过回落
  // settings.pvDockWidth 全局默认档（2026-12-07 用户需求每窗格独立）。读取端只
  // 钳下限与非法值——上限交给 .np-pvdock CSS max-width 80% 渲染兜底（读时窗格
  // 宽未知且随窗口变化；拖拽写入侧已按当时窗格宽 80% 钳存）
  const dockWDef = useSettings((s) => s.pvDockWidth);
  const dockW = clampPvDockW(pane.pvDockW ?? dockWDef, Number.POSITIVE_INFINITY);

  return (
    <div
      data-pane-id={pane.id}
      onMouseDown={() => {
        // 交换选择模式：点到的窗格即目标（点源窗格=取消），换位后不改变激活归属
        const ui = useUi.getState();
        if (ui.swapFrom) {
          const from = ui.swapFrom;
          ui.cancelSwap();
          if (from !== pane.id) {
            useLayout.getState().exchangePanes(from, pane.id);
            ui.firePaneFx("swap", [from, pane.id]);
          }
          return;
        }
        useLayout.getState().setActive(pane.id);
      }}
      className={`np-pane ${active ? "np-pane-active" : ""} ${
        swapFrom && swapFrom !== pane.id ? "np-swap-pick" : ""
      } ${zoomed ? "np-pane-zoom" : ""} ${
        paneDragFrom === pane.id ? "np-pane-dragging" : ""
      } ${paneDragOver === pane.id ? "np-pane-drag-over" : ""} ${
        paneFxOn === "fade"
          ? "np-swap-fx"
          : paneFxOn === "fade+ring"
            ? "np-swap-fx np-swap-fx-target"
            : paneFxOn === "enter"
              ? "np-pane-enter"
              : paneFxOn === "exit"
                ? "np-pane-exit"
                : ""
      }`}
    >
      {/* 导航栏（§7.1：仅作用于本窗格）；历史经地址栏右侧下拉。
          工具栏由「定制」页编排（settings.toolbarEntries）*/}
      <div className="np-nav">
        {/* 窗格拖拽把手（2026-12-19 用户需求「固定到文件窗格顶栏的左上角，像
            预览窗格的拖动把手一样」）：恒驻顶栏左端首位（顶栏不横向滚动，天
            然固定），GripDotsIcon（4 点 2×2；2026-12-19 用户点名形态）常显 grab 光标——拖到目标窗格边带松手即
            移动/交换位置，内心松手交换；双击 = 临时放大/还原（同标签条空白
            处双击口径；标签条空白处拖拽入口保留） */}
        <span
          className="np-pane-grip"
          data-tip={t("拖动交换/移动窗格位置 · 双击临时放大")}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            paneDragRef.current = { paneId: pane.id, x: e.clientX, y: e.clientY, moved: false };
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            useUi.getState().toggleZoomPane(pane.id);
          }}
        >
          <AppIcon icon={GripDotsIcon} size={DENSITY.iconSm} />
        </span>
        {toolDefs.map(renderTool)}
        {/* 递归搜索浮层：挂导航栏层级（与补全下拉同款定位，不被下邻行遮挡），
            left 由锚点实测下发 */}
        {searching && (
          <div className="np-search-pop" style={{ left: searchPopX }}>
            <div className="np-search-row">
              <InputGroup
                size="small"
                className="np-search"
                data-search={pane.id}
                autoFocus
                leftElement={ic(Search)}
                value={ui?.search ?? ""}
                placeholder={searchDeep ? t("递归搜索…") : t("搜索当前目录…")}
                onChange={(e) => usePanes.getState().setSearch(tabId, e.target.value)}
                onKeyDown={(e) => {
                  // Esc 只关搜索框：阻断到 window 的 Esc 链（否则同一事件里
                  // 还会继续退过滤/清选择，一次 Esc 连清三层与清单宣称的
                  // 「逐级退出」语义不符——2026-11-27 审查修复）
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    usePanes.getState().setSearch(tabId, null);
                    return;
                  }
                  // Ctrl+C / Ctrl+X：复制 / 剪切列表选中文件（2026-12-24 用户
                  // 需求「窗格内搜索结果 ctrl+c 没用」）。搜索浮层驻留期间输入框
                  // 持有焦点（autoFocus），window 层全局键盘对 INPUT 目标早退，
                  // Ctrl+C 到不了 list.onCopy——输入框无选中文本时在此就地路由
                  // 文件复制（取注册列表快照 selected∩entries，与 FileList
                  // selectedPaths 同口径）；有选中文本让路原生文本复制
                  if (
                    (e.ctrlKey || e.metaKey) &&
                    !e.altKey &&
                    !e.shiftKey &&
                    (e.key.toLowerCase() === "c" || e.key.toLowerCase() === "x")
                  ) {
                    const el = e.currentTarget;
                    if (el.selectionStart !== el.selectionEnd) return;
                    const snap = getList(tabId)?.getSnapshot();
                    const selSet = new Set(snap?.selected ?? []);
                    const paths = (snap?.entries ?? [])
                      .filter((x) => selSet.has(x.path))
                      .map((x) => x.path);
                    if (paths.length) {
                      e.preventDefault();
                      useClipboard
                        .getState()
                        .set(e.key.toLowerCase() === "x" ? "cut" : "copy", paths);
                    }
                  }
                }}
                spellCheck={false}
              />
              <NpSelect
                value={searchType}
                data-tip={t("类型（选文件/文件夹或常用类型，等同于 ext: 过滤）")}
                options={SEARCH_TYPE_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))}
                popoverClassName="np-search-type-pop"
                onChange={(v) => usePanes.getState().setSearchType(tabId, v)}
              />
              {/* 穿透子文件夹开关（2026-11-01）：默认关 = 仅搜当前目录；跨导航粘性。
                  提示挂外层 span（Blueprint Switch 把 props 透传给内部 input，
                  data-tip 落在 label 外才可被悬停命中；§4.8 开关类口径） */}
              <span
                className="np-search-deep-sw"
                data-tip={
                  searchDeep
                    ? t("子文件夹：开（递归穿透子文件夹搜索，点击改为仅当前目录）")
                    : t("子文件夹：关（仅搜当前目录，点击改为递归穿透子文件夹）")
                }
              >
                <Switch
                  checked={searchDeep}
                  onChange={(e) =>
                    usePanes.getState().setSearchDeep(tabId, e.currentTarget.checked)
                  }
                />
              </span>
              <span className="np-search-deep-label">{t("子文件夹")}</span>
            </div>
          </div>
        )}
        {/* 自动补全下拉（V2 §3.2；仅聚焦且有待选时出现；绝对定位不占布局） */}
        {addrFocused && sugg.length > 0 && (
          <div className="np-sugg">
            {sugg.map((s, i) => (
              <div
                key={s}
                className={`np-sugg-item ${i === suggIdx ? "on" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault(); // 抢在输入框 blur 前生效
                  pickSuggestion(s);
                }}
              >
                <span className="np-ellipsis">{s}</span>
              </div>
            ))}
          </div>
        )}
        {/* 「更多」收纳菜单：常驻 DOM，仅 300–499px 档显示（PopoverNext 不透传
            className，档位类挂 wrapper）；内容 = 命令区可收纳工具，随自定义联动 */}
        <div className="np-nav-more">
          <PopoverNext
            placement="bottom-end"
            arrow={false}
            content={
              <Menu>
                {collapsibleTools.map(({ en, fn }) => {
                  // 菜单功能按当前选中上下文解析；带子菜单的功能挂二级菜单
                  const mi = NATIVE_TOOL_KEYS.has(fn.key)
                    ? null
                    : getList(tabId)?.builtinMenuItem?.(fn.key, getSelItems());
                  if (mi?.sub?.length) {
                    return (
                      <MenuItem
                        key={en.id}
                        icon={ic(FN_ICONS[fn.key] ?? List)}
                        text={fn.label}
                        disabled={toolDisabled(fn.key) || !toolReady(en, fn.key)}
                      >
                        <Menu>
                          {mi.sub.map((it: UiMenuItem, i: number) =>
                            it.sep ? (
                              <MenuDivider key={i} />
                            ) : (
                              <MenuItem
                                key={i}
                                text={it.label}
                                disabled={it.disabled}
                                intent={it.danger ? "danger" : undefined}
                                onClick={() => it.action?.()}
                              />
                            ),
                          )}
                        </Menu>
                      </MenuItem>
                    );
                  }
                  return (
                    <MenuItem
                      key={en.id}
                      icon={ic(FN_ICONS[fn.key] ?? List)}
                      text={fn.label}
                      active={
                        fn.key === "search"
                          ? searching
                          : fn.key === "swap"
                            ? swapFrom === pane.id
                            : undefined
                      }
                      disabled={toolDisabled(fn.key) || !toolReady(en, fn.key)}
                      onClick={(e) => runTool(fn.key, e)}
                    />
                  );
                })}
              </Menu>
            }
          >
            <Button minimal size="small" icon={ic(MoreHorizontal)} data-tip={t("更多")} />
          </PopoverNext>
        </div>
        <Button
          minimal
          size="small"
          icon={ic(X)}
          disabled={dfsPanes(useLayout.getState().tree!).length <= 1}
          onClick={() => closePaneConfirmed(pane.id)}
          data-tip={t("关闭窗格")} data-kbd="Ctrl+F4"
        />
        {/* 临时放大（2026-12-08）：放大态在窗格导航栏尾端补还原钮（鼠标路径，
            键盘 Esc / Ctrl+Alt+Z 同效，2026-12-24 移自 Ctrl+M）；icon=active 走
            accent 激活语言提示当前处于放大态 */}
        {zoomed && (
          <Button
            minimal
            size="small"
            icon={ic(Minimize2)}
            active
            aria-label={t("还原窗格")}
            data-tip={t("还原窗格（铺满顶层的临时放大态）")}
            data-kbd="Esc"
            onClick={() => useUi.getState().closeZoomPane()}
          />
        )}
      </div>

      {/* 标签条：横向溢出滚动（竖滚轮转横滚，非 passive 监听可拦截默认竖滚——
          溢出判定见 .np-tabbar 注释，2026-11-27 审查修复） */}
      <div
        className={`np-tabbar ${tabDragCross === pane.id ? "np-tabbar-cross" : ""}`}
        data-tabbar-pane={pane.id}
        ref={(el) => {
          tabbarRef.current = el;
        }}
        onWheel={(e) => {
          const el = tabbarRef.current;
          if (!el || el.scrollWidth <= el.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
        }}
        onPointerDown={(e) => {
          // 仅标签条空白处发起窗格拖拽交换（标签自身/新建钮有自己的行为；
          // target = 标签条本体才进入潜在会话，位移阈值由窗口级会话判定）
          if (e.target === e.currentTarget) {
            if (e.button !== 0) return;
            paneDragRef.current = { paneId: pane.id, x: e.clientX, y: e.clientY, moved: false };
          }
        }}
        onDoubleClick={(e) => {
          // 双击标签条空白处 = 临时放大/还原本窗格（Explorer 双击标题栏最大化
          // 同隐喻；仅空白处，双击标签无语义）
          if (e.target === e.currentTarget) useUi.getState().toggleZoomPane(pane.id);
        }}
      >
        {pane.tabs.map((tab, i) => {
          const isActive = i === pane.activeTab;
          // 真实图标优先（realIcons 开启且非此电脑）；未到位渲染预留空位防
          // 跳动（文件行 RowFileIcon 同口径），关闭/此电脑走 Lucide 语义兜底
          const realUrl = realIcons && tab.path !== THIS_PC ? iconMap[tab.path] : undefined;
          const spec = tabIconOf(tab.path, isActive);
          return (
          <div
            key={tab.id}
            data-tab-pane={pane.id}
            data-tab-idx={i}
            className={`np-tab ${isActive ? "np-tab-on" : ""}`}
            onClick={() => {
              // 指针拖拽已发生时吞掉补发 click（dragSwallowRef 300ms 窗）
              if (Date.now() < dragSwallowRef.current) return;
              useLayout.getState().activateTab(pane.id, i);
            }}
            onAuxClick={(e) => {
              // 鼠标中键关闭标签（浏览器/资源管理器习惯）；阻止冒泡避免触发激活
              if (e.button === 1) {
                e.preventDefault();
                e.stopPropagation();
                useLayout.getState().closeTab(pane.id, i);
              }
            }}
            onContextMenu={(e) => {
              // 标签右键菜单：复制 / 关闭其他 / 关闭右侧（复制=同路径新标签原位插入）
              e.preventDefault();
              useLayout.getState().setActive(pane.id);
              const items: UiMenuItem[] = [
                {
                  label: t("复制标签"),
                  action: () => useLayout.getState().duplicateTab(pane.id, i),
                },
                {
                  label: t("关闭标签"),
                  action: () => useLayout.getState().closeTab(pane.id, i),
                },
              ];
              if (pane.tabs.length > 1) {
                items.push({ sep: true });
                items.push({
                  label: t("关闭其他标签"),
                  action: () => useLayout.getState().closeOtherTabs(pane.id, i),
                });
                if (i < pane.tabs.length - 1) {
                  items.push({
                    label: t("关闭右侧标签"),
                    action: () => useLayout.getState().closeTabsRight(pane.id, i),
                  });
                }
              }
              useUi.getState().openMenu(items, e.clientX, e.clientY);
            }}
            onPointerDown={(e) => beginTabDrag(e, pane.id, i)}
          >
            {realUrl ? (
              <FadeInIcon src={realUrl} />
            ) : realIcons && tab.path !== THIS_PC ? (
              <span className="np-icon-slot" />
            ) : (
              <AppIcon icon={spec.icon} size={DENSITY.iconSm} colorVar={spec.colorVar} />
            )}
            <span className="np-ellipsis">{titleOf(tab.path)}</span>
            <span
              className="np-tab-close"
              aria-label={t("关闭标签")}
              data-tip={t("关闭标签")}
              data-kbd="Ctrl+W"
              onClick={(e) => {
                e.stopPropagation();
                useLayout.getState().closeTab(pane.id, i);
              }}
            >
              <AppIcon icon={X} size={DENSITY.iconXs} />
            </span>
          </div>
          );
        })}
        <Button
          minimal
          size="small"
          icon={ic(Plus)}
          aria-label={t("新建标签")}
          data-tip={t("新建标签")}
          data-kbd="Ctrl+T"
          onClick={() => useLayout.getState().newTab(pane.id)}
        />
      </div>

      {/* 视图过滤条（Ctrl+Shift+F）：就地收窄当前目录（Rust 端 nameFilter，不递归）；
          递归搜索打开期间让位（结果视图自有一套过滤语义）；"此电脑"页无名称可过滤 */}
      {filtering && !searching && path !== THIS_PC && (
        <div className="np-filterbar">
          <AppIcon icon={Filter} size={DENSITY.iconSm} />
          <input
            className="np-filter-input"
            data-filter={pane.id}
            value={ftext}
            placeholder={t("过滤当前文件夹（名称 / 拼音首字母，多词空格分隔）")}
            onChange={(e) => commitFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                // 同搜索框：Esc 只退过滤，不连带清空选择（stopPropagation
                // 阻断 window Esc 链，2026-11-27 审查修复）
                e.preventDefault();
                e.stopPropagation();
                usePanes.getState().setFilter(tabId, null);
              }
            }}
            spellCheck={false}
          />
          <span className="np-filter-count">{t("{n} 项", { n: (ui?.total ?? 0).toLocaleString() })}</span>
          <button
            className="np-filter-clear"
            data-tip={t("退出过滤")} data-kbd="Esc"
            onClick={() => usePanes.getState().setFilter(tabId, null)}
          >
            <AppIcon icon={X} size={DENSITY.iconXs} />
          </button>
        </div>
      )}

      {/* 列表 + 预览停靠栏（2026-12-07，Explorer 预览窗格口径）：行容器包住
          FileList，停靠栏开时占右侧固定宽——每窗格独立（pane.pvDockW 随工作区
          持久化，未拖过回落 settings.pvDockWidth 全局默认）；分隔条拖拽实时写树；
          窄窗格由容器查询整列隐藏（CSS 档位同导航收纳） */}
      <div className="np-pane-body">
        <FileList tabId={tabId} paneId={pane.id} path={path} active={active} />
        {pane.pvDock && (
          <>
            <span
              className="np-pvdock-split"
              data-tip={t("拖动调整预览面板宽度")}
              onMouseDown={(e) => startPvDockResize(e, pane.id, dockW)}
            />
            <PvDock paneId={pane.id} tabId={tabId} width={dockW} />
          </>
        )}
      </div>

      {/* 窗格交换落点徽标（2026-12-08 用户需求）：与文件拖放落点徽标同款
          accent pill（np-drop-badge，pointer-events none），仅窗格拖拽悬停
          在本窗格时显示——与 accent 内描边共同构成落点反馈 */}
      {paneDragOver === pane.id && paneDragSide && (
        <span className="np-drop-badge" aria-hidden>
          <AppIcon icon={SquareSplitHorizontal} size={DENSITY.iconSm} />
          {t("释放移动到此侧")}
        </span>
      )}
      {paneDragOver === pane.id && !paneDragSide && (
        <span className="np-drop-badge" aria-hidden>
          <AppIcon icon={ArrowLeftRight} size={DENSITY.iconSm} />
          {t("释放交换到此窗格")}
        </span>
      )}
      {paneDragOver === pane.id && paneDragSide && (
        <div className={`np-pane-dropside np-dropside-${paneDragSide}`} aria-hidden />
      )}
    </div>
  );
}

/** 本地建议源：本标签历史 + 收藏，按输入前缀过滤 */
function localSuggestions(lower: string, history: string[]): string[] {
  const favs = useSettings.getState().favorites.map((f) => f.path);
  const pool = [...history, ...favs];
  const out: string[] = [];
  for (const p of pool) {
    if (p === THIS_PC) continue;
    if (p.toLowerCase().startsWith(lower) && p.toLowerCase() !== lower && !out.includes(p)) {
      out.push(p);
    }
    if (out.length >= 5) break;
  }
  return out;
}
