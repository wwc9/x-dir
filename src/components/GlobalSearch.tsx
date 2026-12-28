import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Button, InputGroup, PopoverNext } from "@blueprintjs/core";
import { recordRecentFile } from "../lib/recentFiles";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Filter,
  FolderOpen,
  LoaderCircle,
  PanelRight,
  Search,
  SearchX,
  SquareArrowOutUpRight,
} from "lucide-react";

import {
  api,
  THIS_PC,
  type FileEntry,
  type GlobalSearchResult,
  type SearchBatchEvent,
  type SearchTypeFilter,
} from "../lib/ipc";
import { formatSize, formatTime } from "../lib/format";
import { extOf, fileIcon, typeName } from "../lib/fileIcons";
import { PREVIEW_LABELS, previewKind, type PreviewKind } from "../lib/previewKind";
import {
  clampGsPreviewW,
  detailsContentWidth,
  gsMtimeVisible,
  COL_DEFAULTS,
  type GsColKey,
} from "../lib/columns";
import { parentPath } from "../lib/path";
import { revealInActivePane } from "../lib/reveal";
import { bumpTool } from "../lib/toolStats";
import { DENSITY } from "../lib/tokens";
import { dfsPanes } from "../lib/layoutTree";
import { enqueueDelete, transfer } from "../lib/operations";
import {
  EMPTY_STREAM,
  GS_MAX_OPTIONS,
  anchorIndexOf,
  applyBatch,
  backendSortOf,
  composeTypeFilterQuery,
  focusIndexOf,
  isTraversalTruncated,
  nextGlobalSearchReq,
  nextSort,
  pathIndexOf,
  pushSearchHistory,
  rangeOf,
  SEARCH_TYPE_OPTIONS,
  highlightParts,
  sortResults,
  type ResultSortKey,
  type StreamState,
} from "../lib/searchStream";
import { useClipboard } from "../stores/clipboard";
import { useLayout } from "../stores/layout";
import { useIcons } from "../stores/icons";
import { usePanes } from "../stores/panes";
import {
  commitGsCols,
  resetGsCol,
  setGsColLive,
  useGsColWidths,
} from "../stores/columns";
import { useSettings } from "../stores/settings";
import { useT } from "../lib/i18n";
import { useIsland } from "../stores/island";
import { confirmDialog, useUi, type MenuItem } from "../stores/ui";
import { AppIcon, ic } from "./AppIcon";
import { ColGrip, type ColResizeCtl } from "./ColGrip";
import { FadeInIcon } from "./FileList";
import { enableIndexFlow, IndexModeBar, IndexModeNote, useIndexStatus } from "./IndexMode";
import { NpSelect } from "./NpSelect";
import { PreviewBody } from "./preview/PreviewBody";

/** 类型单一选择器选项（2026-10-16 七次定案）：单一平铺清单——常用类型均为文件，
 *  文件夹并入同列，不再分组；无磁盘范围选择（恒全库） */


/** 搜索结果列宽控制（寄存 settings.gsearchColWidths，与窗格列表 colWidths 相互独立） */
const gsColCtl: ColResizeCtl<GsColKey> = {
  getW: (k) => useSettings.getState().gsearchColWidths[k],
  setLive: setGsColLive,
  commit: commitGsCols,
  reset: resetGsCol,
};

/** 预览面板宽度拖拽（生命周期模块级，同列宽把手）：向左拖加宽面板，
 *  拖拽中只写内存，松手经 update() 持久化；cursor/禁选中复用 np-col-resizing */
function startPreviewResize(e: ReactMouseEvent) {
  e.preventDefault();
  const startX = e.clientX;
  const startW = useSettings.getState().gsearchPreviewWidth;
  const onMove = (ev: MouseEvent) => {
    useSettings.setState({ gsearchPreviewWidth: clampGsPreviewW(startW + (startX - ev.clientX)) });
  };
  const onUp = () => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    document.body.classList.remove("np-col-resizing");
    useSettings
      .getState()
      .update({ gsearchPreviewWidth: useSettings.getState().gsearchPreviewWidth });
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  document.body.classList.add("np-col-resizing");
}
const EMPTY_RES: GlobalSearchResult = {
  entries: [],
  truncated: false,
  scanned: 0,
  elapsedMs: 0,
  engine: "scan",
  fallbackReason: null,
};

/** 搜索结果行图标：真实图标开启时与文件列表同规则（路径表 → 扩展名共享表 →
 *  空位淡入，stores/icons 负缓存防重复请求），关闭时回退 Lucide 语义图标 */
function SearchRowIcon({
  entry,
  realIcons,
  iconMap,
  extMap,
}: {
  entry: FileEntry;
  realIcons: boolean;
  iconMap: Record<string, string>;
  extMap: Record<string, string>;
}) {
  if (realIcons) {
    const u = iconMap[entry.path] ?? extMap[extOf(entry.name)] ?? undefined;
    if (u) return <FadeInIcon src={u} />;
    return <span className="np-icon-slot" />;
  }
  const spec = fileIcon(entry.name, entry.isDir, false);
  return <AppIcon icon={spec.icon} size={DENSITY.iconMd} colorVar={spec.colorVar} />;
}

/** 全盘搜索宿主（Everything 式）：居中 Dialog + 虚拟结果列表。
 *  唤起：顶栏按钮 / 系统级热键（默认 Ctrl+Alt+F，可录制，hotkeys.rs 分发）；索引模式可用时毫秒级出结果，
 *  否则 Rust 端并行遍历（流式回吐命中批次，边扫边看）。 */
export function GlobalSearchPage() {
  const t = useT();
  const showFolderSize = useSettings((s) => s.showFolderSize);
  const open = useUi((s) => s.globalSearch);
  const close = useUi((s) => s.closeGlobalSearch);
  const [query, setQuery] = useState("");
  const [stream, setStream] = useState<StreamState>(EMPTY_STREAM);
  const [res, setRes] = useState<GlobalSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  // 搜索进行中上报灵动岛（顶栏流式命中数；对话框关闭后仍持续至终态）
  useEffect(() => {
    useIsland
      .getState()
      .setGsearch(loading ? stream.entries.length : null);
  }, [loading, stream.entries.length]);
  /** 焦点行 / Shift 锚点按路径存（2026-12-28）：排序、二次过滤会改变行下标，按路径
   *  存才能保证焦点行仍是同一个文件——旧版按下标存，点列头重排后高亮与预览漂到
   *  别的文件上、Shift 范围选从错位的锚点起算。selPath = null = 未显式选中（默认首行） */
  const [selPath, setSelPath] = useState<string | null>(null);
  /** 排序态寄存 settings（整页关闭即卸载组件，纯组件态每次打开都回落名称升序） */
  const sort = useSettings((s) => s.gsearchSort);
  /** 多选集（按路径存，排序/过滤下稳定）；焦点行 = selPath 解析出的行（预览跟随 + 锚点） */
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const anchorPathRef = useRef<string | null>(null);
  /** 类型单一选择器（2026-10-16 六次定案，原 类型 seg + 常用类型 二合一如 Everything
   *  Filters 菜单）：all/files/dirs 直发 typeFilter；常用类型键组合成 ext: 词。
   *  类型选择 / 上限档寄存 settings（2026-12-28 第三批持久化：整页关闭即卸载
   *  组件，纯组件态每次打开都回落 全部/500） */
  const typeSel = useSettings((s) => s.gsearchType);
  const maxResults = useSettings((s) => s.gsearchMax);
  const setTypeSel = (v: string) => useSettings.getState().update({ gsearchType: v });
  const setMaxResults = (m: number) => useSettings.getState().update({ gsearchMax: m });
  /** 结果二次过滤（纯客户端）：结果集大时按名称/拼音首字母就地收窄，不再发起搜索 */
  const [rowFilter, setRowFilter] = useState("");
  /** 预览面板展示的文件（按路径存，排序 / 过滤后仍是同一个文件；null = 未选中）：
   *  仅单击/键盘选中后跟随（悬浮不高亮选中、不触发预览），与焦点行的差别只在
   *  右键——右键改焦点不出预览；160ms 防抖合并按住方向键的连续取数 */
  const [pvPath, setPvPath] = useState<string | null>(null);
  const [pvEntry, setPvEntry] = useState<FileEntry | null>(null);
  const history = useSettings((s) => s.recentSearches);
  const realIcons = useSettings((s) => s.realIcons);
  const previewOpen = useSettings((s) => s.gsearchPreview);
  const gsColw = useGsColWidths();
  const gsPvW = useSettings((s) => s.gsearchPreviewWidth);
  const iconMap = useIcons((s) => s.icons);
  const extMap = useIcons((s) => s.exts);
  // 索引状态（chip 展示 + 防抖自适应）：对话框打开期间 2s 轮询
  const indexStatus = useIndexStatus(open);
  const indexReady = Boolean(indexStatus?.enabled && indexStatus?.daemonAlive);
  /** size/mtime 排序 = 后端真排序（2026-12-28 第三批）：索引通道对全部命中补
   *  元数据后按请求序排序再截断；仅在索引就绪时随查询下发并触发重查询——遍历
   *  通道先到先得截断，重查询换不来更好的全序；name/path/type 客户端排序即
   *  全序（名称在索引内、类型由名称派生），不下发避免无谓重查询 */
  const sortForQuery = indexReady ? backendSortOf(sort) : null;
  const sortForQueryKey = sortForQuery ? `${sortForQuery.key}:${sortForQuery.dir}` : "";
  /** 上次发起的查询词与后端排序键：识别「排序触发的重查询」（同查询、排序键
   *  变化）→ 保留上一轮结果展示与焦点/多选，不按新一轮搜索复位 */
  const lastQueryRef = useRef<string | null>(null);
  const lastSortKeyRef = useRef("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /** 当前活跃请求号：流式批次与终态响应都按它守卫 */
  const activeReq = useRef<number | null>(null);

  // 流式批次监听（挂载一次；过期请求的批次直接丢弃）
  useEffect(() => {
    const un = listen<SearchBatchEvent>("search-batch", (ev) => {
      setStream((prev) => applyBatch(prev, ev.payload, activeReq.current));
    });
    return () => {
      void un.then((f) => f());
    };
  }, []);

  // 打开时重置（2026-10-16 七次定案：磁盘范围选择移除，恒全库检索）
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setStream(EMPTY_STREAM);
    setRes(null);
    setLoading(false);
    setSelPath(null);
    setRowFilter("");
    setChecked(new Set());
    anchorPathRef.current = null;
    // 横向残留归零：列表 scrollLeft 复位会触发 scroll 事件同步表头；
    // 已在原点时事件不触发，表头 transform 需手动还原
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
    if (headRef.current) headRef.current.style.transform = "";
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  // 系统热键/重复激活（2026-11-25）：页面已开时 App 的开页监听是空操作
  // （globalSearch 已 true 不触发重挂载），由本监听把光标定位回搜索框——
  // 「激活之后直接定位到搜索框」在冷开（挂载 effect 聚焦）与热开两路都成立
  useEffect(() => {
    if (!open) return;
    const un = listen("gsearch-open", () => {
      requestAnimationFrame(() => inputRef.current?.focus());
    });
    return () => {
      void un.then((f) => f());
    };
  }, [open]);

  // 关闭即取消在途搜索 + 复位灵动岛。必须挂卸载 cleanup：关闭页面时
  // App 条件渲染直接卸载本组件，[open] 收尾 effect 永远不会执行——
  // 在途扫描会继续烧 IO 直到扫完，且灵动岛恒显「全盘搜索… N 项」
  useEffect(() => {
    return () => {
      const req = activeReq.current;
      if (req !== null) api.cancelSearch(req).catch(() => undefined);
      activeReq.current = null;
      useIsland.getState().setGsearch(null);
    };
  }, []);

  // 搜索：防抖（索引就绪 120ms 秒搜体感 / 遍历 300ms）；发起前显式取消上一轮
  //（流式批次按 reqId 守卫，旧批次自动丢弃）。类型选择器二态：files/dirs 直发
  // typeFilter，常用类型键组合成 ext: 词随查询下发（仅类型选择无输入词也允许，
  // 如空输入选"文档" = 列出全部文档）
  useEffect(() => {
    if (!open) return;
    const composed = composeTypeFilterQuery(query, typeSel);
    const tf: SearchTypeFilter =
      typeSel === "files" || typeSel === "dirs" ? typeSel : "all";
    if (!composed) {
      const req = activeReq.current;
      if (req !== null) api.cancelSearch(req).catch(() => undefined);
      activeReq.current = null;
      lastQueryRef.current = null;
      lastSortKeyRef.current = "";
      setStream(EMPTY_STREAM);
      setRes(null);
      setLoading(false);
      setPvPath(null);
      setSelPath(null);
      anchorPathRef.current = null;
      setChecked(new Set());
      return;
    }
    setLoading(true);
    let stale = false;
    const timer = window.setTimeout(() => {
      const prev = activeReq.current;
      if (prev !== null) api.cancelSearch(prev).catch(() => undefined);
      const reqId = nextGlobalSearchReq();
      activeReq.current = reqId;
      // 排序触发的重查询（同查询、size/mtime 排序键变化）：用户只是换了排序
      // 视角——保留上一轮结果展示与焦点/多选（换索引通道毫秒级回替，不闪空）
      const sortRequery =
        lastQueryRef.current === composed && lastSortKeyRef.current !== sortForQueryKey;
      lastQueryRef.current = composed;
      lastSortKeyRef.current = sortForQueryKey;
      if (!sortRequery) {
        setStream(EMPTY_STREAM);
        // 上轮终态必须同时清掉：liveEntries 优先取 res，不清会把上一轮的
        // 结果整套展示在本轮扫描期间（流式批次全部被遮蔽，列表与状态栏自相矛盾）
        setRes(null);
        // 新一轮搜索：预览回到"未选中"等用户单击；焦点回默认首行、Shift 锚点一并
        // 复位（旧版锚点跨搜索残留，范围选会从上一轮结果的下标起算）
        setPvPath(null);
        setSelPath(null);
        anchorPathRef.current = null;
        setChecked(new Set());
      }
      api
        .searchAll({
          query: composed,
          maxResults,
          // roots 省略 = 服务端默认全部固定盘（磁盘范围选择已移除，恒全库）
          roots: undefined,
          typeFilter: tf,
          reqId,
          // size/mtime = 后端真排序键（索引通道全量排序后截断；其余键 undefined）
          sort: sortForQuery ?? undefined,
        })
        .then((r) => {
          if (stale || activeReq.current !== reqId) return;
          setRes(r);
          setLoading(false);
          if (!sortRequery) {
            bumpTool("gsearch"); // 工具统计：一次有效搜索计一次
            if (query.trim()) {
              const s = useSettings.getState();
              s.update({ recentSearches: pushSearchHistory(s.recentSearches, query) });
            }
          }
        })
        .catch((e) => {
          if (stale || activeReq.current !== reqId) return;
          setRes(EMPTY_RES);
          setLoading(false);
          useUi.getState().toast(t("全盘搜索失败：{e}", { e: String(e) }), "error");
        });
    }, indexReady ? 120 : 300);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, open, maxResults, typeSel, indexReady, sortForQueryKey]);

  const liveEntries = res?.entries ?? stream.entries;
  /** 类型列文本 = 行内渲染与类型排序共用的同一函数（排序键即用户看到的字）；
   *  t 随语言切换换新 → 类型序按新语言重排 */
  const typeLabel = useCallback(
    (e: FileEntry) => t(typeName(e.name, e.isDir), { ext: extOf(e.name).toUpperCase() }),
    [t],
  );
  const entries = useMemo(() => {
    const sorted = sortResults(liveEntries, sort.key, sort.dir, typeLabel);
    const q = rowFilter.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (e) => e.name.toLowerCase().includes(q) || (e.py?.includes(q) ?? false),
    );
  }, [liveEntries, sort.key, sort.dir, rowFilter, typeLabel]);
  // 焦点行 / 预览按路径解析成当前下标：重排后仍是同一个文件，被过滤隐藏 = -1
  const pathIndex = useMemo(() => pathIndexOf(entries), [entries]);
  const sel = focusIndexOf(selPath, pathIndex, entries.length);
  const pvTarget = pvPath === null ? null : (entries[pathIndex.get(pvPath) ?? -1] ?? null);

  // 预览条目防抖跟随显式选中；无选中或选中文件已被过滤隐藏即清空。依赖取解析
  // 出的条目而非 entries：遍历扫描的流式批次 ~100ms 一批，以 entries 为依赖会
  // 不断重置 160ms 防抖，扫描中途点选的行要等扫描结束才出预览
  useEffect(() => {
    if (pvTarget === null) {
      setPvEntry(null);
      return;
    }
    const timer = window.setTimeout(() => setPvEntry(pvTarget), 160);
    return () => window.clearTimeout(timer);
  }, [pvTarget]);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => DENSITY.rowH,
    overscan: DENSITY.overscan,
  });

  function navigateTo(path: string) {
    const pane = useLayout.getState().activePane();
    const tabId = pane?.tabs[pane.activeTab]?.id;
    if (tabId) usePanes.getState().navigate(tabId, path);
  }

  /** 激活结果：文件夹 = 活动标签导航进去；文件 = 系统打开 */
  function activate(e: FileEntry) {
    if (e.isDir) {
      navigateTo(e.path);
    } else {
      recordRecentFile(e.path);
      api.openItem(e.path).catch((err) => useUi.getState().toast(String(err), "error"));
    }
    close();
  }

  /** 在活动标签中打开所在文件夹并选中定位该条目（2026-12-03 用户需求「右键菜单
   *  要支持定位到文件或者文件夹位置」：不止导航到父目录，还要亮出该条目） */
  function reveal(e: FileEntry) {
    close();
    revealInActivePane(e);
  }

  /** 多选批量删除到回收站：确认后走任务引擎（灵动岛进度 + 回执 + 选中修剪 +
   *  撤销入栈，2026-11-27 审查修复——此前直调 api.deleteItems 绕过任务引擎，
   *  无进度卡、无「撤销」回执、不入撤销栈，与列表删除行为不等价） */
  async function deleteBatch(selEntries: FileEntry[]) {
    const ok = await confirmDialog({
      title: t("删除到回收站"),
      message: t("将把选中的 {n} 项移入回收站？", { n: selEntries.length }),
      kind: "warn",
      okText: t("删除"),
    });
    if (!ok) return;
    await enqueueDelete(
      selEntries.map((e) => e.path),
      false,
    );
    setChecked(new Set());
  }

  /** 复制/移动到窗格（同 FileList 菜单：点选子菜单即记忆目标窗格） */
  function paneMenuItems(paths: string[], mode: "copy" | "move"): MenuItem[] {
    const layout = useLayout.getState();
    const others = layout.tree
      ? dfsPanes(layout.tree)
          .filter((p) => p.id !== layout.activePaneId)
          .map((p) => ({
            paneId: p.id,
            label:
              p.tabs[p.activeTab]?.path === THIS_PC
                ? t("此电脑")
                : (p.tabs[p.activeTab]?.path ?? ""),
            path: p.tabs[p.activeTab]?.path ?? THIS_PC,
          }))
      : [];
    if (!others.length) return [{ label: t("（无其他窗格）"), disabled: true }];
    return others.map((o) => ({
      label: o.label,
      action: () => {
        if (layout.activePaneId) {
          useLayout.getState().setPaneTarget(layout.activePaneId, o.paneId);
        }
        void transfer(paths, o.path, mode);
      },
    }));
  }

  /** 右键菜单：右键行在多选集内 = 对整个选集批量操作，否则单选该行 */
  function rowMenu(e: FileEntry): MenuItem[] {
    const batch = checked.has(e.path) && checked.size > 1;
    const selEntries = batch
      ? entries.filter((x) => checked.has(x.path))
      : [e];
    const paths = selEntries.map((x) => x.path);
    const one = selEntries.length === 1 ? selEntries[0] : null;
    const copyPaths = () => {
      navigator.clipboard
        .writeText(paths.join("\n"))
        .then(() =>
          useUi
            .getState()
            .toast(
              paths.length > 1
                ? t("已复制 {n} 条路径", { n: paths.length })
                : t("路径已复制"),
            ),
        )
        .catch(() => undefined);
    };
    return [
      ...(one
        ? [
            {
              label: one.isDir ? t("打开文件夹") : t("打开"),
              action: () => activate(one),
            },
            { label: t("打开所在文件夹"), action: () => reveal(one) },
          ]
        : [
            {
              label: t("打开所在文件夹（首项）"),
              action: () => reveal(selEntries[0]),
            },
          ]),
      { sep: true },
      {
        label: one
          ? t("复制完整路径")
          : t("复制完整路径（{n} 项）", { n: paths.length }),
        action: copyPaths,
      },
      // 复制/剪切文件本体到剪贴板（2026-12-24 用户需求）：应用内窗格 Ctrl+V
      // 或资源管理器粘贴均可（useClipboard.set 同步写系统剪贴板 CF_HDROP）
      {
        label: one ? t("复制") : t("复制（{n} 项）", { n: paths.length }),
        action: () => useClipboard.getState().set("copy", paths),
      },
      {
        label: one ? t("剪切") : t("剪切（{n} 项）", { n: paths.length }),
        action: () => useClipboard.getState().set("cut", paths),
      },
      { label: t("复制到窗格"), sub: paneMenuItems(paths, "copy") },
      { label: t("移动到窗格"), sub: paneMenuItems(paths, "move") },
      { sep: true },
      {
        label: one
          ? t("删除")
          : t("删除到回收站（{n} 项）", { n: paths.length }),
        danger: true,
        action: () => void deleteBatch(selEntries),
      },
    ];
  }

  /** 行点击选择模型：普通 = 单选清多选；Ctrl = 翻选；Shift = 锚点范围。
   *  焦点与锚点记路径（重排 / 过滤后仍是同一个文件） */
  function focusRow(idx: number, ev: ReactMouseEvent) {
    const clamped = Math.min(idx, entries.length - 1);
    const p = entries[clamped]?.path;
    if (p === undefined) return;
    if (ev.shiftKey) {
      const [a, b] = rangeOf(anchorIndexOf(anchorPathRef.current, sel, clamped, pathIndex), clamped);
      setChecked(new Set(entries.slice(a, b + 1).map((x) => x.path)));
    } else if (ev.ctrlKey || ev.metaKey) {
      setChecked((prev) => {
        const next = new Set(prev);
        if (next.has(p)) {
          next.delete(p);
        } else {
          next.add(p);
        }
        return next;
      });
    } else {
      setChecked(new Set());
    }
    anchorPathRef.current = p;
    setSelPath(p);
    setPvPath(p);
  }

  /** 结果列表导航键共用处理（2026-12-28 第三批：搜索框与结果过滤框双入口——
   *  在过滤框里敲方向键 / Enter 也直接作用于列表）。↑/↓ 步进、PgUp/PgDn 按可视
   *  页翻页、Home/End 首末行（Shift 一律自锚点扩展范围选）；Enter / Ctrl+Enter
   *  打开 / 打开所在文件夹；Ctrl+C/X 复制剪切结果文件（本页模态守卫停用全局
   *  键盘路由〔keyboard.ts ui.globalSearch 早退〕，文件复制必须就地处理；本框
   *  有选中文本让路原生复制，否则 = 文件复制，取行勾选集优先、空 = 焦点行，
   *  Explorer 焦点行即复制对象同款）；Ctrl+A 全选结果（本框无文本时）。
   *  返回 true = 已消费 */
  function navKeys(ev: React.KeyboardEvent<HTMLInputElement>): boolean {
    if (!entries.length) return false;
    // 焦点文件被二次过滤隐藏时 sel = -1：Ctrl+C / Enter 不落到别的文件上，
    // 导航键从首行重建焦点（旧版把越界下标钳到末项 = 操作了别的文件）
    const focus = sel;
    const key = ev.key;
    if (
      ev.ctrlKey &&
      !ev.altKey &&
      !ev.shiftKey &&
      (key.toLowerCase() === "c" || key.toLowerCase() === "x")
    ) {
      const el = ev.currentTarget;
      if (el.selectionStart !== el.selectionEnd) return false; // 选中文本 = 原生复制
      const paths = checked.size
        ? entries.filter((x) => checked.has(x.path)).map((x) => x.path)
        : entries[focus]
          ? [entries[focus].path]
          : [];
      if (paths.length) {
        ev.preventDefault();
        useClipboard
          .getState()
          .set(key.toLowerCase() === "x" ? "cut" : "copy", paths);
      }
      return true;
    }
    // Ctrl+A（本输入框为空时）：全选结果；框内有文本 = 原生全选
    if (ev.ctrlKey && key.toLowerCase() === "a" && !ev.currentTarget.value.trim()) {
      ev.preventDefault();
      setChecked(new Set(entries.map((x) => x.path)));
      return true;
    }
    if (
      key === "ArrowDown" ||
      key === "ArrowUp" ||
      key === "PageDown" ||
      key === "PageUp" ||
      key === "Home" ||
      key === "End"
    ) {
      ev.preventDefault();
      const pageSize = Math.max(
        1,
        Math.floor((scrollRef.current?.clientHeight ?? DENSITY.rowH) / DENSITY.rowH),
      );
      const target =
        key === "Home"
          ? 0
          : key === "End"
            ? entries.length - 1
            : key === "PageDown"
              ? focus + pageSize
              : key === "PageUp"
                ? focus - pageSize
                : focus + (key === "ArrowDown" ? 1 : -1);
      const n = Math.max(0, Math.min(entries.length - 1, target));
      if (ev.shiftKey) {
        // Shift+导航键：自锚点扩展范围选
        const [a, b] = rangeOf(anchorIndexOf(anchorPathRef.current, focus, n, pathIndex), n);
        setChecked(new Set(entries.slice(a, b + 1).map((x) => x.path)));
      } else {
        setChecked(new Set());
        anchorPathRef.current = entries[n].path;
      }
      setSelPath(entries[n].path);
      setPvPath(entries[n].path);
      virtualizer.scrollToIndex(n, { align: "auto" });
      return true;
    }
    if (key === "Enter") {
      const cur = entries[focus];
      if (!cur) return true;
      if (ev.ctrlKey) {
        // Ctrl+Enter（Everything 同款）：在活动标签打开所在文件夹
        ev.preventDefault();
        reveal(cur);
      } else {
        activate(cur);
      }
      return true;
    }
    return false;
  }

  const onInputKey = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (!entries.length) {
      if (ev.key === "Escape") close();
      return;
    }
    if (navKeys(ev)) return;
    if (ev.key === "Escape" && checked.size > 0) {
      // Esc 先清多选，再按关闭处理
      ev.preventDefault();
      ev.stopPropagation();
      setChecked(new Set());
      anchorPathRef.current = entries[sel]?.path ?? null;
      return;
    }
    if (ev.key === "Escape") {
      // 整页模式：输入框内 Esc 直接关闭（阻止全局键盘分支重复处理）
      ev.stopPropagation();
      close();
    }
  };

  /** 列头排序：同列点击反向，异列切到该列起步方向（名称 / 类型 / 位置升序，修改
   *  时间最新在前、大小最大在前）；排序态寄存 settings，跨会话记忆 */
  function toggleSort(key: ResultSortKey) {
    useSettings.getState().update({
      gsearchSort: nextSort(useSettings.getState().gsearchSort, key),
    });
  }

  /** 列头单元格：五列全可排，当前列带方向箭头。按钮 mousedown 阻止默认 = 不抢
   *  焦点（与行同款保焦点设计）：点完列头输入框仍持焦，接着改关键词 / 敲方向键
   *  直接生效——旧版真按钮吃掉焦点，点列头后敲键全落空，得再点回搜索框 */
  function headLabel(key: ResultSortKey, text: string) {
    text = t(text);
    const active = sort.key === key;
    return (
      <button
        className={`np-gsearch-sort${active ? " is-active" : ""}`}
        data-tip={
          t("按 {x} 排序{tail}", {
            x: text,
            tail: active
              ? t("（{d}，点击反向）", { d: sort.dir === "asc" ? t("升序") : t("降序") })
              : "",
          })
        }
        onMouseDown={(ev) => ev.preventDefault()}
        onClick={toggleSort.bind(null, key)}
      >
        {text}
        {active && (
          <AppIcon icon={sort.dir === "asc" ? ChevronUp : ChevronDown} size={DENSITY.iconXs} />
        )}
      </button>
    );
  }

  // 万级缩写随语言：EN 直接千分位全量（"25 万" ↔ "250,000"）
  const lang = useSettings((s) => s.lang);
  const wan = (n: number) =>
    lang === "en"
      ? n.toLocaleString("en-US")
      : n >= 10000
        ? `${Math.round(n / 10000)} 万`
        : `${n}`;
  // 结果被截断时排序只在已加载的这一批里进行（Rust 端按名称序取满上限即止）：
  // 非默认排序下如实提示，免得把「前 N 项里的最大」误读成「全盘最大」（零结果
  // 无从排序，不提示）。后端真排序（size/mtime + 索引引擎）返回的就是全量命中
  // 排序后的前 N 条，前端再排不改变全序——不提示
  const backendSorted = sortForQuery !== null && res?.engine === "index";
  const sortCaveat =
    res?.truncated === true &&
    entries.length > 0 &&
    !backendSorted &&
    (sort.key !== "name" || sort.dir !== "asc");
  // 遍历截断（没扫完就停了，同词随机漏目录）+ 索引未生效 = 可操作的补全入口；
  // 索引就绪时引擎本就是 index，不会落到这里
  const traversalTruncated = !loading && isTraversalTruncated(res);
  const truncatedEmpty =
    traversalTruncated && entries.length === 0 && !rowFilter.trim();
  const statusText = loading
    ? stream.scanned > 0
      ? t("正在扫描… 已扫描 {n} 项", { n: stream.scanned.toLocaleString() })
      : t("正在扫描磁盘…")
    : res
      ? `${res.engine === "index" ? t("索引") : t("遍历")} · ${t("{n} 项结果", { n: entries.length.toLocaleString() })}${rowFilter.trim() ? t("（过滤自 {n}）", { n: res.entries.length.toLocaleString() }) : ""} · ${res.engine === "index" ? t("全库 {n} 条", { n: wan(res.scanned) }) : t("已扫描 {n} 项", { n: res.scanned.toLocaleString() })} · ${res.elapsedMs} ms${res.truncated ? t(" · 已截断") : ""}${sortCaveat ? t(" · 排序仅作用于已加载结果") : ""}${res.fallbackReason ? t(" · 索引不可用：{r}", { r: res.fallbackReason }) : ""}`
      : t("Enter 打开 · Ctrl+Enter 定位 · Shift 多选 · Ctrl+A 全选");
  const statusSuffix = checked.size > 1 ? t(" · 已选 {n} 项", { n: checked.size }) : "";

  const rows = virtualizer.getVirtualItems();
  const pvSpec = pvEntry ? fileIcon(pvEntry.name, pvEntry.isDir, false) : null;
  // 文件夹不按扩展名路由：isDir 直取 folder（目录名可能带点）
  const pvKind: PreviewKind = pvEntry
    ? pvEntry.isDir
      ? "folder"
      : previewKind(pvEntry.name)
    : "fallback";

  // 面板宽度测量 → 详情列自然宽（Explorer 口径，同 FileList .np-rows）：列宽总和
  // 超出面板即 .np-gsearch-list 横向滚动，表头经 clip + onScroll 平移与行同步
  const [panelW, setPanelW] = useState(0);
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPanelW(el.clientWidth));
    ro.observe(el);
    setPanelW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  // status 键为文件列表「状态」列宽，gsearch 列组不消费（补齐 ColWidths 形状）
  const contentW = detailsContentWidth(
    panelW,
    { status: COL_DEFAULTS.status, ...gsColw },
    "gsearch",
  );
  const innerMinW = Math.max(panelW, contentW);

  // 表头横滚同步：列表横向滚动时平移表头（transform 不触发回流）
  function syncHeadX() {
    const el = scrollRef.current;
    const head = headRef.current;
    if (el && head) head.style.transform = `translateX(${-el.scrollLeft}px)`;
  }

  // 可见窗真实图标请求（铁律 3：只取可见行；批量去重/防抖/负缓存交给 stores/icons）
  const firstIdx = rows.length ? rows[0].index : 0;
  const lastIdx = rows.length ? rows[rows.length - 1].index : -1;
  const visiblePaths = useMemo(() => {
    const out: string[] = [];
    for (let i = firstIdx; i <= lastIdx && i < entries.length; i++) {
      out.push(entries[i].path);
    }
    return out;
  }, [firstIdx, lastIdx, entries]);
  useEffect(() => {
    if (!realIcons || !visiblePaths.length) return;
    useIcons.getState().requestIcons(visiblePaths.slice(0, 60));
  }, [visiblePaths, realIcons]);

  return (
    <section className="np-gsearchpage">
      <header className="np-gsearchpage-head">
        <button
          className="np-menupage-back"
          data-tip={t("返回主界面")} data-kbd="Esc"
          onClick={close}
        >
          <AppIcon icon={ArrowLeft} size={DENSITY.iconSm} />
          <span>{t("返回主界面")}</span>
        </button>
        <span className="np-menupage-title">{t("全盘搜索")}</span>
        {/* 索引模式说明条（索引未生效时显示）：内嵌页头行，一句话讲清价值 + 开启入口 */}
        <IndexModeNote status={indexStatus} />
        {/* 空 query 时的最近搜索 chips：收纳在头部右侧（不占独立行，出现/消失不推挤布局） */}
        {!query.trim() && history.length > 0 && (
          <div className="np-gsearch-history">
            <span className="np-gsearch-hist-label">{t("最近")}</span>
            {history.slice(0, 8).map((h) => (
              <button key={h} className="np-gsearch-chip" onClick={() => setQuery(h)}>
                {h}
              </button>
            ))}
          </div>
        )}
      </header>
        <div className="np-gsearch-filters">
          <InputGroup
          inputRef={inputRef}
          className="np-gsearch-input"
          leftElement={ic(Search)}
          rightElement={
            <PopoverNext
              placement="bottom-end"
              arrow={false}
              content={
                <div className="np-gsearch-help">
                  <div className="np-gsearch-help-title">{t("查询语法速查")}</div>
                  {[
                    ["词1 词2", "多词 = 且（全部命中）"],
                    ['"报表 2026"', '双引号短语 = 含空格字面'],
                    ["!旧", "! 排除（名称/路径/ext: 均可）"],
                    ["*.xlsx ?", "通配符：* 任意串、? 单字符"],
                    ["ext:jpg;png", "扩展名（; 取或，可 ! 取反）"],
                    ["size:>100mb", "体积：> >= < <= 精确 A..B 区间"],
                    ["dm:today", "时间：today/yesterday/thisweek/last7days/2025-06"],
                    ["点击列头", "排序（再点反向）· Shift/Ctrl 多选"],
                  ].map(([k, v]) => (
                    <div key={k} className="np-gsearch-help-row">
                      <span className="np-kbd">{t(k)}</span>
                      <span className="np-gsearch-help-desc">{t(v)}</span>
                    </div>
                  ))}
                </div>
              }
            >
              <Button
                minimal
                size="small"
                icon={ic(CircleHelp)}
                data-tip={t("查询语法速查")}
                className="np-gsearch-help-btn"
              />
            </PopoverNext>
          }
          value={query}
          placeholder={t('搜索所有磁盘 · ext: size: dm: 过滤 · !排除 · "短语" · 拼音首字母')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKey}
          spellCheck={false}
          size="small"
        />
          <NpSelect<string>
            value={typeSel}
            data-tip={t("类型（选文件/文件夹或常用类型，等同于 ext: 过滤）")}
            options={SEARCH_TYPE_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))}
            onChange={setTypeSel}
          />
          <InputGroup
            className="np-gsearch-rowfilter"
            size="small"
            leftElement={ic(Filter)}
            value={rowFilter}
            placeholder={t("结果过滤…")}
            data-tip={t("在当前结果中再筛选（名称 / 拼音首字母，不重新搜索）")}
            onChange={(e) => setRowFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                if (rowFilter) setRowFilter("");
                else close();
                return;
              }
              // 导航/复制/打开键直达结果列表（2026-12-28 第三批）：过滤框里
              // 敲方向键/翻页键/Enter 与搜索框同效
              navKeys(e);
            }}
            spellCheck={false}
          />
          <NpSelect<number>
            value={maxResults}
            data-tip={t("结果数量上限")}
            options={GS_MAX_OPTIONS.map((m) => ({ value: m, label: t("上限 {n}", { n: m }) }))}
            onChange={setMaxResults}
          />
          <span className="np-gsearch-filter-spacer" />
          <Button
            minimal
            size="small"
            className="np-gsearch-pv-toggle"
            icon={ic(PanelRight)}
            active={previewOpen}
            data-tip={t("显示/隐藏预览面板")}
            onClick={() => useSettings.getState().update({ gsearchPreview: !previewOpen })}
          />
        </div>
        <div className="np-gsearch-main">
          <div
            ref={panelRef}
            className="np-gsearch-panel"
            style={
              {
                "--np-colw-name": `${gsColw.name}px`,
                "--np-colw-loc": `${gsColw.loc}px`,
                "--np-colw-size": `${gsColw.size}px`,
                "--np-colw-type": `${gsColw.type}px`,
                "--np-colw-mtime": `${gsColw.mtime}px`,
              } as CSSProperties
            }
          >
            {/* 表头：clip 裁掉横向超出卡片的部分，ref + onScroll 平移同步（与行同滚不
                漂移）；对齐算术同 .np-head（padding4+margin2+padding8=14，右缘补滚动条槽）。
                五列全可排（名称/位置/大小/类型/修改时间），箭头 = 当前方向 */}
            <div className="np-head-clip">
              <div className="np-gsearch-head" ref={headRef} style={{ minWidth: innerMinW }}>
                <span className="np-gsearch-hc np-col-name">
                  {headLabel("name", "名称")}
                  <ColGrip col="name" ctl={gsColCtl} />
                </span>
                <span className="np-gsearch-hc np-col-loc">
                  {headLabel("path", "位置")}
                  <ColGrip col="loc" ctl={gsColCtl} />
                </span>
                <span className="np-gsearch-hc np-col-size">
                  {headLabel("size", "大小")}
                  <ColGrip col="size" ctl={gsColCtl} />
                </span>
                <span className="np-gsearch-hc np-col-type">
                  {headLabel("type", "类型")}
                  <ColGrip col="type" ctl={gsColCtl} />
                </span>
                {gsMtimeVisible(panelW) && (
                  <span className="np-gsearch-hc np-col-mtime">
                    {headLabel("mtime", "修改时间")}
                    <ColGrip col="mtime" ctl={gsColCtl} />
                  </span>
                )}
              </div>
            </div>
            <div
              ref={scrollRef}
              className={`np-gsearch-list ${contentW > panelW ? "np-scroll-x" : ""}`}
              onScroll={syncHeadX}
            >
              {entries.length === 0 ? (
                <div className="np-list-empty np-gsearch-empty">
                  {loading ? (
                    <span className="np-spin">
                      <AppIcon icon={LoaderCircle} size={DENSITY.iconLg} />
                    </span>
                  ) : (
                    <AppIcon
                      icon={query.trim() ? SearchX : Search}
                      size={DENSITY.iconLg}
                    />
                  )}
                  <span>
                    {loading
                      ? t("正在扫描磁盘…")
                      : truncatedEmpty
                        ? t("已达单次扫描上限，部分目录未及扫描——结果可能不全")
                        : query.trim()
                          ? t("没有匹配的结果")
                          : t("输入关键词开始搜索（文件名 / 通配符 / 拼音首字母）")}
                  </span>
                  {/* 遍历截断打空的查询（文件其实存在，只是没扫到那个目录）：
                      直接给补全入口，不再误导用户「没有匹配」 */}
                  {truncatedEmpty && !indexReady && (
                    <Button
                      size="small"
                      intent="primary"
                      data-tip={t("遍历已达扫描上限，结果可能不全；索引模式可全库毫秒级搜索")}
                      onClick={enableIndexFlow}
                    >
                      {t("开启索引模式")}
                    </Button>
                  )}
                </div>
              ) : (
                <div
                  className="relative"
                  style={{ height: virtualizer.getTotalSize(), minWidth: innerMinW }}
                >
                  {rows.map((row) => {
                    const e = entries[row.index];
                    const isSelected = row.index === sel || checked.has(e.path);
                    return (
                      <div
                        key={row.key}
                        className={`np-row ${isSelected ? "is-sel" : ""}`}
                        style={{
                          position: "absolute",
                          insetInline: 0,
                          width: "fit-content",
                          height: row.size,
                          transform: `translateY(${row.start}px)`,
                        }}
                        // 不抢焦点：保持输入框持有焦点，Space/方向键不落到全局快捷键
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={(ev) => focusRow(row.index, ev)}
                        onDoubleClick={() => activate(e)}
                        onContextMenu={(ev) => {
                          ev.preventDefault();
                          // 右键未选行 = 先改为单选该行，再出菜单（Windows 惯例）
                          if (!checked.has(e.path) && row.index !== sel) {
                            setChecked(new Set());
                            anchorPathRef.current = e.path;
                            setSelPath(e.path);
                          }
                          useUi.getState().openMenu(rowMenu(e), ev.clientX, ev.clientY);
                        }}
                      >
                        <SearchRowIcon entry={e} realIcons={realIcons} iconMap={iconMap} extMap={extMap} />
                        <span className="np-name">
                          <span className="np-ellipsis" title={e.name}>
                            {highlightParts(e.name, query, e.py).map((p, i) =>
                              p.hit ? (
                                <mark key={i} className="np-hl">
                                  {p.text}
                                </mark>
                              ) : (
                                <span key={i}>{p.text}</span>
                              ),
                            )}
                          </span>
                        </span>
                        <span
                          className="np-cell-muted np-col-loc np-ellipsis"
                          data-tip={e.path}
                        >
                          {parentPath(e.path) ?? e.path}
                        </span>
                        <span className="np-cell-muted np-col-size">{e.isDir ? (showFolderSize ? "—" : "") : formatSize(e)}</span>
                        <span className="np-cell-muted np-col-type np-ellipsis">
                          {typeLabel(e)}
                        </span>
                        {gsMtimeVisible(panelW) && (
                          <span className="np-cell-muted np-col-mtime">
                            {formatTime(e.mtimeMs)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          {/* 分隔条：隐形沟槽，悬停/拖拽以强调色轻染（§4.1） */}
          {previewOpen && (
            <span
              className="np-gsearch-split"
              data-tip={t("拖动调整预览面板宽度")}
              onMouseDown={startPreviewResize}
            />
          )}
          {previewOpen && (
            <aside className="np-gsearch-pv" style={{ width: gsPvW }}>
              <header className="np-gsearch-pv-head">
                {pvSpec && (
                  <AppIcon icon={pvSpec.icon} size={DENSITY.iconMd} colorVar={pvSpec.colorVar} />
                )}
                <span className="np-gsearch-pv-name np-ellipsis">
                  {pvEntry ? pvEntry.name : t("未选中结果")}
                </span>
                {pvEntry && <span className="np-pv-badge">{t(PREVIEW_LABELS[pvKind])}</span>}
                <span className="np-gsearch-pv-spacer" />
                <Button
                  minimal
                  size="small"
                  icon={ic(SquareArrowOutUpRight)}
                  data-tip={t("用默认程序打开")} data-kbd="Enter"
                  disabled={!pvEntry}
                  onClick={() => pvEntry && activate(pvEntry)}
                />
                <Button
                  minimal
                  size="small"
                  icon={ic(FolderOpen)}
                  data-tip={t("打开所在文件夹")}
                  disabled={!pvEntry}
                  onClick={() => pvEntry && reveal(pvEntry)}
                />
              </header>
              <PreviewBody
                entry={pvEntry}
                onOpen={activate}
                onReveal={reveal}
                /* 空态文案传中文源键，翻译收口在 PreviewBody 单点（同 PvDock） */
                emptyHint="选择结果以预览"
              />
            </aside>
          )}
        </div>
        {/* 状态条：左端索引模式控制组（开关常驻 + 状态 chip）+ 右侧引擎/计数回执 */}
        <div className="np-gsearch-status">
          <IndexModeBar status={indexStatus} />
          <span className="np-gsearch-status-text np-ellipsis">
            {statusText}
            {statusSuffix}
          </span>
          {/* 遍历截断且索引未生效：状态条右端直接给补全入口（页头说明条可被
              关闭，这里的入口跟着「已截断」回执在场，所见即可修） */}
          {traversalTruncated && entries.length > 0 && !indexReady && (
            <Button
              size="small"
              intent="primary"
              data-tip={t("遍历已达扫描上限，结果可能不全；索引模式可全库毫秒级搜索")}
              onClick={enableIndexFlow}
            >
              {t("开启索引模式")}
            </Button>
          )}
        </div>
    </section>
  );
}
