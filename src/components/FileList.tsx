import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { useVirtualizer } from "@tanstack/react-virtual";

import {
  api,
  PAGE_SIZE,
  RECYCLE_BIN,
  THIS_PC,
  type CmdError,
  type CloudRootInfo,
  type DateGroupKey,
  type DriveInfo,
  type FileEntry,
  type QuickAccessInfo,
  type RecycleEntry,
  type SearchBatchEvent,
  type SearchResult,
  type SortKey,
  type TagColor,
} from "../lib/ipc";
import {
  bandIndexOf,
  buildBands,
  buildDispRows,
  groupLabel,
  isDownloadsPath,
  type DispBand,
} from "../lib/dateGroups";
import { applyBatch, EMPTY_STREAM, nextPaneSearchReq } from "../lib/searchStream";
import { recordRecentFile } from "../lib/recentFiles";
import { formatBytes, formatElapsed, formatTime } from "../lib/format";
import { formatShortTime, selStats } from "../lib/selStats";
import { extOf, fileIcon, typeName } from "../lib/fileIcons";
import { DENSITY } from "../lib/tokens";
import { isValidName, joinPath, normKey, parentPath, samePathList, relativeTo, stemOf, toExtendedLength, toForwardSlash, toQuoted } from "../lib/path";
import { useUndo } from "../lib/undo";
import { rectsIntersect, rowDropDest } from "../lib/hitTest";
import { movePinned } from "../lib/pinnedOrder";
import { startReorder, type ReorderSession } from "../lib/reorderAnim";
import { getList, registerList } from "../lib/listRegistry";
import { diagLog, tallyCloud } from "../lib/diag";
import { useDnd } from "../stores/dnd";
import { useDirSizes } from "../stores/dirSizes";
import {
  applyRenames,
  cleanOfficeMeta,
  combineParts,
  compressPdfs,
  convertEncoding,
  convertEol,
  createEntry,
  createFolderInline as createFolderInlineOp,
  createFolders,
  createLinks,
  decryptPdfs,
  deletePaths,
  encryptPdfs,
  insertBlankPages,
  pdfToPngs,
  runExportListing,
  runPdfSplit,
  exportOfficeText,
  extractPdfPages,
  imgCompress,
  imgConvert,
  imgMontage,
  imgResize,
  imgWatermark,
  mergeCsvs,
  mergePdfs,
  mergeTexts,
  mergeXlsx,
  splitXlsx,
  officeToPdf,
  extractArchives,
  extractArchivesTo,
  pickExtractDestDir,
  organizeEntries,
  removePdfPages,
  rotatePdf,
  transfer,
  watermarkPdfs,
  zipEntries,
  cancelCreatedFolder,
  cancelPendingNew,
  commitNewEntry,
  isNewEntry,
  purgeNewRegistrations,
} from "../lib/operations";
import { resetTypeAhead } from "../lib/keyboard";
import type { ExportListingOptions } from "../lib/listing";
import type { PdfSplitOptions } from "../lib/pdfOps";
import { builtinByKey, entryVisible, type MenuArea } from "../lib/menuCommands";
import { dfsPanes } from "../lib/layoutTree";
import { useClipboard } from "../stores/clipboard";
import { useIcons } from "../stores/icons";
import { useOverlays } from "../stores/overlays";
import { useLayout } from "../stores/layout";
import { usePanes } from "../stores/panes";
import { pickStartIndex, usePreview } from "../stores/preview";
import { composeTypeFilterQuery } from "../lib/searchStream";
import { t } from "../lib/i18n";
import { settlePendingSave, useSettings } from "../stores/settings";
import { confirmDialog, useUi, type MenuItem, type TypeAheadState } from "../stores/ui";
import { matchRangeOf } from "../lib/typeAhead";
import { ascendToInTab, upRevealInTab } from "../lib/reveal";
import {
  COL_DEFAULTS,
  clampColWidth,
  detailsContentWidth,
  sanitizeColWidths,
  STATUS_W_ICON,
  STATUS_W_TEXT,
  type ColGroup,
  type ColKey,
  type ColWidths,
} from "../lib/columns";
import { AppIcon, StatusCircleCheckIcon, StatusCloudIcon, StatusLockIcon, StatusPinCheckIcon } from "./AppIcon";
import { useDragCtrl } from "./DropBadge";
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  CornerLeftUp,
  Download,
  FileText,
  Folder,
  HardDrive,
  Image,
  Monitor,
  Move,
  Music,
  Pin,
  SearchX,
  Trash2,
  Users,
  Video,
} from "lucide-react";
import { ColGrip, colDragClickGuard, type ColResizeCtl } from "./ColGrip";
import { primeSysDoubleClickTime, shouldOpenOnDblClick, sysDoubleClickTime } from "../lib/dblclick";
import { useDrives } from "../stores/drives";
const freeCache = new Map<string, number>();
/** 磁盘可用空间缓存上限：长会话不无界增长（LRU 淘汰，Map 保持插入序） */
const FREE_CACHE_MAX = 200;
/** 单击改名延迟 = Win32 ListView 同款：名称区松开等双击窗过去再进编辑态，
 *  双击永远优先开项。时窗 = GetDoubleClickTime（与浏览器 dblclick 判定同源，
 *  IPC 抵达前出厂默认 500 兜底）——固定 500ms 在用户调慢双击速度或启动卡顿
 *  延迟双击第二下派发时，计时器抢先进改名态、第二下被输入框守卫吞掉 =
 *  双击无反应（2026-12-17 用户反馈「刚打开最后一个文件夹双击打不开」） */
primeSysDoubleClickTime(() => api.doubleClickTime());
/** 加载骨架屏条数（2026-12-14 界面友好度批）：覆盖常见视口高度的最小静态
 *  占位量（行高 28px × 14 行 ≈ 392px；网格 104px 高 × 18 格）；固定常量
 *  不随目录大小——骨架是窗口期示意，不是数据 */
const SKEL_ROWS = 14;
const SKEL_CELLS = 18;
/** 颜色标记选项（键 = index.css --np-tag-* token） */
const TAG_COLORS: { key: TagColor; label: string }[] = [
  { key: "red", label: t("红") },
  { key: "orange", label: t("橙") },
  { key: "yellow", label: t("黄") },
  { key: "green", label: t("绿") },
  { key: "blue", label: t("蓝") },
  { key: "purple", label: t("紫") },
];

function driveName(d: DriveInfo): string {
  return d.label ? `${d.label} (${d.letter})` : d.letter;
}

/** 文本入剪贴板（复制路径/名称共用），toast 反馈 */
function copyText(text: string, okMsg: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => useUi.getState().toast(okMsg))
    .catch(() => useUi.getState().toast(t("复制失败"), "error"));
}

function driveEntries(drives: DriveInfo[]): FileEntry[] {
  return drives.map((d) => ({
    name: driveName(d),
    path: `${d.letter}\\`,
    isDir: true,
    size: d.totalBytes,
    mtimeMs: 0,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
  }));
}

/** 此电脑页云同步根行（OneDrive 等，2026-12-10）：真实路径直导航；
 *  无卷信息（总大小留空、可用空间「—」，OneDrive 配额 ≠ 宿主盘余量不误显）。
 *  自选同步文件夹（custom，2026-12-10 用户反馈「根目录不需要出现自选同步
 *  文件夹」）不出行——它是磁盘上的普通目录，经物理路径（E:\Tools\tc key）
 *  与云桥根内快捷方式即可访问；custom 仍留在 clouds 清单供状态列门控 */
function cloudEntries(clouds: CloudRootInfo[]): FileEntry[] {
  return clouds
    .filter((c) => !c.custom)
    .map((c) => ({
    name: c.name,
    path: c.path,
    isDir: true,
    size: 0,
    mtimeMs: 0,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
  }));
}

/** 此电脑页首行的回收站入口行（哨兵路径，双击进入回收站虚拟页） */
function recycleBinRow(): FileEntry {
  return {
    name: t("回收站"),
    path: RECYCLE_BIN,
    isDir: true,
    size: 0,
    mtimeMs: 0,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
  };
}

/** 快速访问行已知文件夹语义图标（Lucide 兜底通道）：kind 单源映射，未知
 *  kind 兜底 Folder；真图标开启时走路径表现提不经此表 */
const QA_ICONS: Record<string, typeof Monitor> = {
  desktop: Monitor,
  downloads: Download,
  documents: FileText,
  pictures: Image,
  music: Music,
  videos: Video,
};

/** 此电脑页快速访问行（2026-12-18，二轮定案「只映射系统文件夹就行」）：资源
 *  管理器「快速访问」同源映射中仅收已知文件夹（桌面/下载等，Rust 端已过滤），
 *  真实路径直导航；无卷信息（总大小/可用空间「—」，配额语义与磁盘不同） */
function qaEntries(qa: QuickAccessInfo[]): FileEntry[] {
  return qa.map((q) => ({
    name: q.name,
    path: q.path,
    isDir: true,
    size: 0,
    mtimeMs: 0,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
  }));
}

/** 回收站条目 → 列表行（path = $R 数据体路径，天然唯一；mtimeMs = 删除时刻
 *  供「删除时间」列复用 formatTime） */
function recycleEntries(items: RecycleEntry[]): FileEntry[] {
  return items.map((e) => ({
    name: e.name,
    path: e.rPath,
    isDir: e.isDir,
    size: e.size,
    mtimeMs: e.deletedMs,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
  }));
}

/** 着色规则匹配：*.ext 通配或名称子串（大小写不敏感），手动标记优先 */
/** 首字母定位行内命中高亮（2026-11-05）：matchRangeOf 的字符区间把名称分三段，
 *  匹配段包 np-ta-hit；未激活 / 未命中 / 对齐失败（罕见字符）原样渲染。
 *  isDir 透传：主名定位规则（文件夹整名不剥扩展名分隔）与匹配侧一致 */
function TaName({
  name,
  py,
  isDir,
  ta,
}: {
  name: string;
  py?: string[] | null;
  isDir?: boolean;
  ta: TypeAheadState | null;
}) {
  if (!ta?.needle || !ta.mode) return <>{name}</>;
  const range = matchRangeOf(name, py, ta.needle, ta.mode, isDir);
  if (!range) return <>{name}</>;
  const [start, len] = range;
  const chars = Array.from(name);
  return (
    <>
      {chars.slice(0, start).join("")}
      <span className="np-ta-hit">{chars.slice(start, start + len).join("")}</span>
      {chars.slice(start + len).join("")}
    </>
  );
}

function tagColorOf(entry: FileEntry): TagColor | null {
  const s = useSettings.getState();
  const manual = s.colorTags[entry.path];
  if (manual) return manual;
  const lower = entry.name.toLowerCase();
  for (const r of s.colorRules) {
    const p = r.pattern.trim().toLowerCase();
    if (!p) continue;
    if (p.startsWith("*.")) {
      if (!entry.isDir && extOf(entry.name) === p.slice(2)) return r.color;
    } else if (lower.includes(p)) {
      return r.color;
    }
  }
  return null;
}

/** 真实图标淡入（共享：文件列表行 + 暂存区行）：img 挂载后下一帧淡入（150ms）。
 *  必须停留在模块层：若定义在组件体内，父组件每次重渲染（如点击选中）都会
 *  产生新的函数身份，React 卸载重建整棵行子树，淡入状态被重置而反复重放 */
export function FadeInIcon({ src }: { src: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(id);
  }, [src]);
  return (
    <span className="np-icon-slot">
      <img
        className="np-realicon"
        src={src}
        alt=""
        draggable={false}
        style={{ opacity: on ? 1 : 0 }}
      />
    </span>
  );
}

/** 行内文件图标：真实图标（路径表或扩展名共享表）→ 空位。
 *  realIcons 开启时 Lucide 不再参与（用户预期"全部用真实图标"）：
 *  已知图标同步直渲染（零切换），未知路径渲染 16px 预留空位，图标到位后淡入 */
function RowFileIcon({
  entry,
  isThisPc,
  isCloud,
  qaKind,
  realIcons,
  iconMap,
  exts,
  statusCell,
}: {
  entry: FileEntry;
  isThisPc: boolean;
  /** 此电脑页云同步根行（OneDrive 等）：Lucide 兜底用 Cloud，真图标开启时
   *  仍走路径表现提（同步根目录带客户端定制图标） */
  isCloud?: boolean;
  /** 此电脑页快速访问行（2026-12-18）：已知文件夹 kind 语义图标（桌面/
   *  下载/文档…Explorer 同位；Rust 端仅收已知文件夹，kind 恒有值）；真
   *  图标开启时仍走路径表现提（Shell 真身图标） */
  qaKind?: string;
  realIcons: boolean;
  iconMap: Record<string, string>;
  exts: Record<string, string>;
  /** 本行状态格已渲染（详情视图）：状态列已呈现云状态，文件图标左下角不再
   *  叠处理器角标（np-has-status 标记，去重/窄窗格回归由 index.css 决定） */
  statusCell?: boolean;
}) {
  // shell overlay 角标（2026-12-11「挨个问」通道）：图标左下角叠加处理器
  // 自报角标（坚果云同步/待同步/只读、加密软件的锁等，零语义适配）。
  // 基础图标先渲染，有角标才包 np-icwrap（虚拟行零额外 DOM）
  const overlayOn = useSettings((s) => s.overlayBadges);
  const overlayId = useOverlays((s) =>
    overlayOn ? s.badges[entry.path]?.overlay : undefined,
  );
  const overlayPng = useOverlays((s) => (overlayId ? s.handlers[overlayId] : undefined));
  const base = (() => {
    if (!isThisPc) {
      if (realIcons) {
        const u =
          iconMap[entry.path] ?? exts[extOf(entry.name)] ?? undefined;
        if (u) return <FadeInIcon src={u} />;
        return <span className="np-icon-slot" />;
      }
      const spec = fileIcon(entry.name, entry.isDir, isThisPc && entry.isDir);
      return <AppIcon icon={spec.icon} size={DENSITY.iconMd} colorVar={spec.colorVar} />;
    }
    // 此电脑页的回收站入口行：realIcons 开时走路径表现提（Rust 对哨兵映射
    // shell: 真身现提，空/满随系统态翻面）；关时 Trash2 语义色。列表不轮询，
    // 翻面跟随到下一次刷新（导航回此电脑页/refreshTick）
    if (entry.path === RECYCLE_BIN && !realIcons)
      return <AppIcon icon={Trash2} size={DENSITY.iconMd} colorVar="--np-muted" />;
    // 此电脑页盘符只查路径表：盘符根在 Rust 端有专属真实提取（icons.rs icon_key），
    // 扩展名共享表对 "(C:)" 这类名称无意义
    if (realIcons) {
      const u = iconMap[entry.path];
      if (u) return <FadeInIcon src={u} />;
      return <span className="np-icon-slot" />;
    }
    // 快速访问行：已知文件夹语义图标（桌面/下载/文档…Explorer 同位），
    // 未知 kind 兜底 Folder；真图标通道已在上方路径表分支处理
    if (qaKind) {
      const QaIcon = QA_ICONS[qaKind] ?? Folder;
      return <AppIcon icon={QaIcon} size={DENSITY.iconMd} colorVar="--np-icon-drive" />;
    }
    if (isCloud) return <AppIcon icon={Cloud} size={DENSITY.iconMd} colorVar="--np-icon-drive" />;
    const spec = fileIcon(entry.name, entry.isDir, true);
    return <AppIcon icon={spec.icon} size={DENSITY.iconMd} colorVar={spec.colorVar} />;
  })();
  if (!overlayPng && !entry.attrs.shared) return base;
  // 处理器角标与共享小人同位互斥（处理器优先）改由 index.css 决定：两者
  // 都进 DOM，状态列已呈现云状态的行（np-has-status）处理器角标让位、
  // 共享小人顶上（2026-12-29 用户定案「左边的文件图标没有必要再叠加一层
  // 云状态图标」）
  return (
    <span className={statusCell ? "np-icwrap np-has-status" : "np-icwrap"}>
      {base}
      {overlayPng && (
        <img className="np-ovbadge np-ovbadge-handler" src={overlayPng} alt="" draggable={false} />
      )}
      {entry.attrs.shared && <SharedBadge />}
    </span>
  );
}

/** 局域网共享角标（2026-12-11「一劳永逸包」2a，Explorer 同款共享小人）：
 *  attrs.shared 仅目录下发（System.IsShared 标准属性），与处理器角标同位 */
function SharedBadge() {
  return (
    <span className="np-ovbadge np-ovbadge-sys" data-tip={t("已共享")}>
      <AppIcon icon={Users} size={DENSITY.iconXs} className="np-ovbadge-svg" colorVar="--np-muted" />
    </span>
  );
}

export function FileList({
  tabId,
  paneId,
  path,
  active,
}: {
  tabId: string;
  paneId: string;
  path: string;
  active: boolean;
}) {
  const showHidden = useSettings((s) => s.showHidden);
  // 云占位状态列显示文字（2026-12-10 用户定案「状态的中文语意默认不展示，
  // 可以在设置中打开显示」）：默认仅图标，开启后附「仅联机/本地可用/始终保留」
  const statusTextVisible = useSettings((s) => s.statusTextVisible);
  const confirmDelete = useSettings((s) => s.confirmDelete);
  const realIcons = useSettings((s) => s.realIcons);
  // shell overlay 角标开关（2026-12-11「挨个问」，默认开）
  const overlayBadgesOn = useSettings((s) => s.overlayBadges);
  // 「挨个问」询问结果（处理器角标图 + 逐路径认领分类）
  const overlayHandlers = useOverlays((s) => s.handlers);
  const overlayBadgeMap = useOverlays((s) => (overlayBadgesOn ? s.badges : {}));
  /** 处理器自报状态图标（状态列组合渲染，iconSm 档与三态同框） */
  const statusImg = (id: string) => {
    const src = overlayHandlers[id];
    return src ? (
      <img
        src={src}
        width={DENSITY.iconSm}
        height={DENSITY.iconSm}
        alt=""
        draggable={false}
      />
    ) : null;
  };
  const showFolderSize = useSettings((s) => s.showFolderSize);
  // 全局置顶（2026-12-08）：行标渲染 + 右键「置顶/取消置顶」标签的依据。
  // 排序在 Rust 端完成（置顶优先），前端只按路径标记行
  const pinnedFiles = useSettings((s) => s.pinnedFiles);
  const pinnedSet = useMemo(
    () => new Set(pinnedFiles.map((p) => p.toLowerCase())),
    [pinnedFiles],
  );
  const dirSizes = useDirSizes((s) => s.sizes);

  /** 大小列文本：文件 = 字节数；文件夹 = 开关开启时异步计算的递归体积
   *  （未算出留空，store 按父目录整批填充），关闭一律留空（2026-11-17 定案） */
  function sizeTextOf(entry: FileEntry): string {
    if (!entry.isDir) return formatBytes(entry.size);
    if (!showFolderSize) return "";
    const bytes = dirSizes[normKey(entry.path)];
    return bytes === undefined ? "" : formatBytes(bytes);
  }
  const iconMap = useIcons((s) => s.icons);
  const extMap = useIcons((s) => s.exts);
  const ui = usePanes((s) => s.tabs[tabId]);
  const typeAhead = useUi((s) => s.typeAhead);
  // 每窗格独立列宽：PaneNode.colWidths 覆盖全局默认（settings.colWidths 为回落，
  // 兼容旧档），随工作区树持久化（「上次会话」/「默认方案」）
  const paneNode = useLayout((s) =>
    s.tree ? dfsPanes(s.tree).find((p) => p.id === paneId) : undefined,
  );
  // 云状态列双默认宽（2026-12-10「状态列收窄」；2026-12-11 锁定徽章 32→36
  // 双图标容纳）：文字隐藏 = 仅图标 36px，设置开启状态文字 = 88px；用户显式
  // 拖过的持久化宽度优先。历史自动值 32（十三轮原默认）/ 56（COL_MIN 误钳
  // 产物，修复前默认从未真正生效）视同未拖拽随轮迁移，不覆盖真正的手动宽度
  const withStatusDefault = (c: ColWidths): ColWidths => {
    const other = statusTextVisible ? STATUS_W_ICON : STATUS_W_TEXT;
    if (c.status === other || c.status === 32 || c.status === 56) {
      return { ...c, status: statusTextVisible ? STATUS_W_TEXT : STATUS_W_ICON };
    }
    return c;
  };
  const colw = useMemo<ColWidths>(
    () =>
      withStatusDefault(
        sanitizeColWidths({ ...useSettings.getState().colWidths, ...paneNode?.colWidths }),
      ),
    [paneNode, statusTextVisible],
  );
  // 读当前有效列宽（store 实时取，避免拖拽长会话中的闭包过期）
  const paneColsNow = (): ColWidths => {
    const t = useLayout.getState().tree;
    const p = t ? dfsPanes(t).find((x) => x.id === paneId) : undefined;
    return withStatusDefault(
      sanitizeColWidths({ ...useSettings.getState().colWidths, ...p?.colWidths }),
    );
  };
  const paneCtl: ColResizeCtl<ColKey> = {
    getW: (k) => paneColsNow()[k],
    setLive: (k, w) => {
      const cols = paneColsNow();
      cols[k] = clampColWidth(w, k);
      useLayout.getState().setPaneColWidths(paneId, cols);
    },
    // 拖拽中的写树已由「上次会话」1s 防抖自动保存，松手无需再落盘
    commit: () => undefined,
    reset: (k) => {
      const cols = paneColsNow();
      cols[k] = COL_DEFAULTS[k];
      useLayout.getState().setPaneColWidths(paneId, cols);
    },
  };
  const viewMode = ui?.viewMode ?? "details";
  const sort = ui?.sort ?? { key: "name", dir: "asc" as const };
  const selected = ui?.selected ?? [];
  // 派生 Set（2026-12-16 大目录性能）：行渲染选中判定 O(1)——万级选中时
  // 逐行 includes 是 O(可见行数 × 选中数)/渲染（一次渲染数十万次字符串比较）
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const refreshTick = ui?.refreshTick ?? 0;
  const editing = ui?.editing ?? null;
  const pendingNew = ui?.pendingNew ?? null;
  const search = ui?.search ?? null;
  // 视图内过滤（Ctrl+Shift+F）：null = 关闭；非空词经 Rust 端 nameFilter 就地收窄
  const filter = ui?.filter ?? null;
  const filterActive = filter !== null && !!filter.trim();
  // 剪切行变淡（2026-12-10 用户需求，Explorer 同款）：剪贴板 cut 命中的条目
  // 行挂 is-cut（is-sel/is-drop 同款行级状态类，样式见 index.css）。Set 化避免
  // 逐行 O(n) includes（大剪切集 × 可见行）；copy 模式不挂，粘贴/清空后随
  // store 更新自动复原
  const clip = useClipboard((s) => s.clip);
  const cutPaths = useMemo(
    () => (clip?.mode === "cut" ? new Set(clip.paths) : null),
    [clip],
  );

  const isThisPc = path === THIS_PC;
  // 回收站虚拟页（2026-11-25）：$I 元数据清单直读，不走 list_dir
  const isRecycleBin = path === RECYCLE_BIN;
  // 云同步根目录（2026-12-10 OneDrive 同步状态列）：当前路径在任一云根
  // （含子目录）内 → cloud 列组（名称后插「状态」列，Explorer 同位）
  const cloudRoots = useDrives((s) => s.clouds);
  const cloudDir = useMemo(() => {
    const cp = path.toLowerCase();
    return cloudRoots.some((c) => {
      const p = c.path.toLowerCase();
      return cp === p || cp.startsWith(p.endsWith("\\") ? p : p + "\\");
    });
  }, [cloudRoots, path]);
  // 窗格序号（状态条左端标志）：本窗格在布局树 DFS 序中的位次（1 起），
  // 分裂/关闭窗格后按新树重排
  const paneNo = useLayout((s) =>
    s.tree ? dfsPanes(s.tree).findIndex((p) => p.id === paneId) + 1 : 0,
  );
  const searching = search !== null;
  // 空查询 = 搜索框开着但列表照常展示目录内容，键入非空才切搜索视图
  const searchActive = searching && !!search?.trim();
  const [pages, setPages] = useState(new Map<number, FileEntry[]>());
  // 日期分组桶号分页（2027-01-01）：与 pages 同页号、同到达时刻成对写入，
  // groups 数组按页号升序拼装后与 entryAt 位次逐条对齐（baseEntries 同口径）
  const [gpages, setGpages] = useState(new Map<number, DateGroupKey[]>());
  // ── 日期分组（2027-01-01 用户需求「下载文件夹要按照默认资源管理那样按照
  // 日期分组展示」）：分桶/重排在 Rust 端（list_dir group_dates，视图按日期
  // 桶为主键），前端只做组头合成行与折叠。显式偏好（ui.groupDates，标签级随
  // 工作区树持久）优先；未表态 = 下载文件夹默认开（Explorer 口径，
  // get_known_folder("downloads") 归一键比对，OneDrive 重定向也正确）；伪页
  // （此电脑/回收站）与搜索结果恒不分组
  const groupDatesPref = ui?.groupDates;
  const downloadsKey = usePanes((s) => s.downloadsKey);
  const groupOn =
    !isThisPc &&
    !isRecycleBin &&
    !searchActive &&
    (groupDatesPref ?? isDownloadsPath(path, downloadsKey));
  // 每目录会话级折叠桶集合（组头点击切换；跨标签共享同一目录，不落盘）
  const grpCollapsedArr = usePanes((s) => s.grpCollapsed[normKey(path)]);
  const collapsedSet = useMemo(
    () => new Set<DateGroupKey>(grpCollapsedArr ?? []),
    [grpCollapsedArr],
  );
  // 与 entryAt 位次对齐的桶号序列（按页号升序拼装；分组关 = undefined →
  // 纯行序列无组头，乐观新建合成行超出段同径）
  const groups = useMemo(() => {
    if (!groupOn || gpages.size === 0) return undefined;
    const out: DateGroupKey[] = [];
    for (const pi of [...gpages.keys()].sort((a, b) => a - b)) out.push(...gpages.get(pi)!);
    return out;
  }, [gpages, groupOn]);
  const [drives, setDrives] = useState<DriveInfo[] | null>(null);
  const [clouds, setClouds] = useState<CloudRootInfo[] | null>(null);
  // 快速访问（2026-12-18 此电脑页映射）：并行拉取，失败 = 空清单不拖 loaded 门闸
  const [qa, setQa] = useState<QuickAccessInfo[] | null>(null);
  const [rbItems, setRbItems] = useState<RecycleEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<CmdError | null>(null);
  const [free, setFree] = useState<number | null>(null);
  const [width, setWidth] = useState(600);
  const dndPoint = useDnd((s) => s.point);
  const dragCtrl = useDragCtrl();
  const [searchRes, setSearchRes] = useState<SearchResult | null>(null);
  // 搜索在途标记（2026-12-16 用户反馈「搜索无结果要有说明，不要一直在搜索
  // 中的动效」）：骨架屏门闸此前只看 loaded——搜索模式加载 effect 置 false
  // 后专用通道不回写，0 结果时骨架永驻。在途 = 骨架；终态（含 0 命中）让位
  // 空态说明
  const [searchBusy, setSearchBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // 框选（rubber band）：内容坐标（相对虚拟内容原点）的锚点 + 渲染矩形
  const innerRef = useRef<HTMLDivElement>(null);
  const bandRef = useRef<{
    base: string[]; // 起拖时的选中基准（Ctrl 拖 = 累加模式）
    additive: boolean;
    anchor: string | null; // 保留既有 shift 范围锚点
    x1: number;
    y1: number;
  } | null>(null);
  // 框选矩形走指令式 style（2026-12-16 大目录性能）：矩形每帧都变，若走
  // state 每帧触发整列表重渲染（万级选中叠加行判定开销必卡）；FadeInIcon
  // 同款「命令式不进 React diff」手法——React 不持有 left/top，重渲染不覆盖
  const bandElRef = useRef<HTMLDivElement | null>(null);
  // 单击改名延迟裁决（2026-12-10 二轮，用户反馈「当前的效果和双击有重叠，
  // 双击文件夹会失败」）：Win32 ListView 同款——名称区松开不立即进编辑态，
  // 等双击窗（RENAME_DELAY_MS）内无后续按下才进；窗内任何按下（双击第二下/
  // 点他行/框选起手）与 dblclick 一律取消，双击永远优先开项
  const renameTimerRef = useRef<number | null>(null);
  const cancelPendingRename = () => {
    if (renameTimerRef.current !== null) {
      window.clearTimeout(renameTimerRef.current);
      renameTimerRef.current = null;
    }
  };
  // 自动改名标记：计时器到点真正进入编辑态时记录（行路径 + 时刻）。行双击
  // 据此识别「编辑态是本双击手势自己催生的」（宽限窗内）——撤销并照常开项
  const autoEditRef = useRef<{ path: string | null; at: number }>({ path: null, at: 0 });
  // 行双击 = 开项（详情/图标/列表三视图同源）。双击永远优先：先撤销未决
  // 单击改名；若编辑态已被本手势催生（系统双击窗 > 旧固定 500ms，或启动
  // 卡顿延迟了第二下派发——计时器先行到点），撤销已进入的改名照常打开。
  // 手动改名（F2/右键/新建文件夹）不带 autoEdit 标记，输入框内双击选词
  // 语义不变（2026-12-17 用户反馈「刚打开最后一个文件夹双击打不开无反应」）
  function rowDblClick(e: React.MouseEvent, entry: FileEntry) {
    cancelPendingRename();
    const editingNow = usePanes.getState().tabs[tabId]?.editing ?? null;
    if (
      !shouldOpenOnDblClick({
        targetInRename: !!(e.target as HTMLElement).closest(".np-rename"),
        editingPath: editingNow,
        entryPath: entry.path,
        autoEditPath: autoEditRef.current.path,
        autoEditAt: autoEditRef.current.at,
        now: Date.now(),
      })
    )
      return;
    if (editingNow === entry.path) usePanes.getState().setEditing(tabId, null);
    openEntry(entry);
  }
  // V3 OLE 拖拽落点高亮：Rust DragOver 推送的 CSS 点落在本列表矩形内。
  // 点压在本列表的文件夹行上 = 投放目标改为该文件夹（§7.4）：行级 is-drop
  // 高亮取代整表高亮；rowDropDest 判定见 lib/hitTest（单测锁定）
  const dropRowPath = (() => {
    if (!dndPoint) return null;
    const row = document
      .elementFromPoint(dndPoint.x, dndPoint.y)
      ?.closest<HTMLElement>(".np-row[data-dir]");
    if (!row || !scrollRef.current?.contains(row)) return null;
    return rowDropDest(row.dataset);
  })();
  const dropHover =
    !!dndPoint &&
    !dropRowPath &&
    (() => {
      const r = scrollRef.current?.getBoundingClientRect();
      return !!r && dndPoint.x >= r.left && dndPoint.x < r.right && dndPoint.y >= r.top && dndPoint.y < r.bottom;
    })();
  const fetched = useRef(new Set<number>());
  const forceRef = useRef(false);

  /** 数据到达时刻的图标预热：跳过防抖直发 IPC（首批 48 个 ≈ 可见窗口），
   *  让真实图标赶在首帧绘制前后到位，把"内置 → 真实"的切换压到不可感知 */
  const prefetchIcons = (entries: FileEntry[]) => {
    if (realIcons) {
      useIcons
        .getState()
        .requestIcons(entries.slice(0, 48).map((e) => e.path), true);
    }
    // 角标重问（2026-12-11「挨个问」）：换目录数据到达 = 新鲜度时机，
    // 已知角标也强制重问（占用/同步/共享态随客户端变化）
    if (overlayBadgesOn && !isThisPc && !isRecycleBin) {
      useOverlays.getState().ensureHandlers();
      useOverlays.getState().revalidateBadges(entries.slice(0, 48).map((e) => e.path));
    }
  };

  const baseEntries: FileEntry[] = useMemo(() => {
    if (searchActive) return searchRes?.entries ?? [];
    if (isThisPc)
      return [
        recycleBinRow(),
        // 快速访问（2026-12-18，二轮定案仅系统文件夹）：资源管理器同源映射，
        // 回收站之下、磁盘之上（Explorer「此电脑」文件夹组首位语义，桌面/
        // 下载等高频入口置顶）
        ...qaEntries(qa ?? []),
        ...driveEntries(drives ?? []),
        ...cloudEntries(clouds ?? []),
      ];
    if (isRecycleBin) return recycleEntries(rbItems ?? []);
    const flat: FileEntry[] = [];
    // 按页号升序拼装：补页按滚动顺序到达（快速 PageDown / 跳滚会让后页先于
    // 前页入表），插入序拼装会让路径索引与视觉顺序错位（范围选/定位落错行）
    for (const pi of [...pages.keys()].sort((a, b) => a - b)) flat.push(...pages.get(pi)!);
    return flat;
  }, [pages, drives, clouds, qa, isThisPc, isRecycleBin, rbItems, searchActive, searchRes]);

  // 乐观插入（2026-11-11 Explorer 式新建文件夹）：createDir 在途时合成行追加
  // 在清单尾立即上屏（点击到出现零延迟）；软刷新带回真实条目（同 path）后
  // 自动让位；换目录即弃
  const optimisticActive =
    !!pendingNew && !baseEntries.some((e) => e.path === pendingNew.path);
  const entries: FileEntry[] = useMemo(
    () => (optimisticActive ? [...baseEntries, pendingNew!] : baseEntries),
    [baseEntries, optimisticActive, pendingNew],
  );
  const count =
    isThisPc
      ? (qa?.length ?? 0) + (drives?.length ?? 0) + (clouds?.length ?? 0) + 1
      : isRecycleBin
        ? (rbItems?.length ?? 0)
        : searchActive
          ? entries.length
          : total + (optimisticActive ? 1 : 0);

  // 真实条目随软刷新到达 → 合成行让位
  useEffect(() => {
    if (pendingNew && baseEntries.some((e) => e.path === pendingNew.path)) {
      usePanes.getState().setPendingNew(tabId, null);
    }
  }, [baseEntries, pendingNew, tabId]);
  // 换目录即弃（合成行不能带进别的目录）
  useEffect(() => {
    usePanes.getState().setPendingNew(tabId, null);
  }, [path, tabId]);

  const drivesFree = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of drives ?? []) m.set(`${d.letter}\\`, d.freeBytes);
    return m;
  }, [drives]);

  // 卷可达性（2026-11-27 审查修复）：断连网络盘/未就绪设备 GetDiskFreeSpaceExW
  // 失败静默 0 值——此电脑页「可用空间」列显式标「不可用」，不再显示误导的 0 B
  const drivesReachable = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const d of drives ?? []) m.set(`${d.letter}\\`, d.reachable !== false);
    return m;
  }, [drives]);

  // 盘类型（2026-11-25 网络位置）：此电脑页类型列文案按实际类型渲染
  const drivesType = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of drives ?? []) m.set(`${d.letter}\\`, d.driveType);
    return m;
  }, [drives]);

  // 云同步根路径集（2026-12-10）：此电脑页类型列「云同步」/可用空间「—」/图标分支的依据
  const cloudPaths = useMemo(
    () => new Set((clouds ?? []).map((c) => c.path)),
    [clouds],
  );

  // 快速访问路径 → 已知文件夹身份（2026-12-18）：类型列「系统文件夹」与
  // 语义图标分支的依据（Rust 端仅收已知文件夹，kind 恒有值）
  const qaKinds = useMemo(() => {
    const m = new Map<string, string>();
    for (const q of qa ?? []) m.set(q.path, q.kind);
    return m;
  }, [qa]);

  // 回收站 $R 路径 → 原条目（原位置列 + 还原/删除动作按行取元数据）
  const rbMeta = useMemo(() => {
    const m = new Map<string, RecycleEntry>();
    for (const e of rbItems ?? []) m.set(e.rPath, e);
    return m;
  }, [rbItems]);

  /** 回收站还原：按原路径送回 + 相关目录立即刷新 + 本页重拉 */
  function recycleRestore(items: RecycleEntry[]) {
    if (!items.length) return;
    void api
      .recyclebinRestore(items)
      .then((r) => {
        const dirs = [
          ...new Set(
            items
              .map((i) => parentPath(i.origPath))
              .filter((p): p is string => !!p),
          ),
        ];
        if (dirs.length) usePanes.getState().bumpAffected(dirs, { immediate: true });
        useUi
          .getState()
          .toast(
            r.failed.length
              ? t("已还原 {n} 项 · {m} 项失败：{first}", {
                  n: r.ok,
                  m: r.failed.length,
                  first: r.failed[0].message,
                })
              : t("已还原 {n} 项", { n: r.ok }),
          );
        usePanes.getState().bumpRefresh(tabId);
      })
      .catch((e) => useUi.getState().toast(String(e), "error"));
  }

  /** 回收站永久删除（danger 确认；清空 = 全量本命令） */
  async function recycleDelete(items: RecycleEntry[]) {
    if (!items.length) return;
    const ok = await confirmDialog({
      title: t("永久删除"),
      message:
        items.length === 1
          ? t("确定要永久删除「{name}」吗？此操作不可恢复。", { name: items[0].name })
          : t("确定要永久删除这 {n} 项吗？此操作不可恢复。", { n: items.length }),
      kind: "warn",
      okText: t("删除"),
    });
    if (!ok) return;
    void api
      .recyclebinDelete(items.map((i) => i.rPath))
      .then((r) => {
        useUi
          .getState()
          .toast(
            r.failed.length
              ? t("已删除 {n} 项 · {m} 项失败：{first}", {
                  n: r.ok,
                  m: r.failed.length,
                  first: r.failed[0].message,
                })
              : t("已删除 {n} 项", { n: r.ok }),
          );
        usePanes.getState().bumpRefresh(tabId);
      })
      .catch((e) => useUi.getState().toast(String(e), "error"));
  }

  /** 清空回收站 = 全量永久删除 */
  async function recycleEmpty() {
    const items = rbItems ?? [];
    if (!items.length) return;
    const ok = await confirmDialog({
      title: t("清空回收站"),
      message: t("确定要永久删除回收站中的全部 {n} 项吗？此操作不可恢复。", { n: items.length }),
      kind: "warn",
      okText: t("清空"),
    });
    if (!ok) return;
    void api
      .recyclebinDelete(items.map((i) => i.rPath))
      .then(() => {
        useUi.getState().toast(t("回收站已清空"));
        usePanes.getState().bumpRefresh(tabId);
      })
      .catch((e) => useUi.getState().toast(String(e), "error"));
  }

  const entryAt = (i: number): FileEntry | undefined => {
    if (searchActive) return entries[i];
    if (isThisPc) return entries[i];
    if (isRecycleBin) return entries[i];
    const fromPage = pages.get(Math.floor(i / PAGE_SIZE))?.[i % PAGE_SIZE];
    if (fromPage) return fromPage;
    // 乐观插入的合成行在已加载页之后
    return optimisticActive && i === baseEntries.length ? pendingNew : undefined;
  };

  // 键盘导航跨页补选中（2026-11-27 停摆修复）：方向键落进未加载页时补页在途，
  // entryAt 取不到条目——先记 pendingFocus，页到达后补上选中（此前选中与滚动
  // 脱节，按住方向键会在页边界反复空转）
  const [pendingFocus, setPendingFocus] = useState<number | null>(null);
  useEffect(() => {
    if (pendingFocus === null) return;
    // 用户已显式改选（Esc 清空 / Ctrl+A 全选都会改变 selected）时放弃补
    // 焦点：否则补页到达会把选择「复活/覆盖」成单行（2026-11-28 二轮）。
    // 方向键正常导航期间 selected 恒为 1 项，不影响本流程
    const cur = usePanes.getState().tabs[tabId]?.selected ?? [];
    if (cur.length !== 1) {
      setPendingFocus(null);
      return;
    }
    const en = entryAt(pendingFocus);
    if (en) {
      usePanes.getState().setSelected(tabId, [en.path], en.path);
      setPendingFocus(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, pendingFocus, tabId]);

  // 选中/定位用：路径 → 当前视图位置（搜索结果跨目录同名时名字会撞，必须按路径）
  const pathIndex = useMemo(() => {
    const m = new Map<string, number>();
    entries.forEach((e, i) => m.set(e.path, i));
    return m;
  }, [entries]);

  // 数据加载：路径/排序/隐藏开关/刷新信号变化时取第一页（§6.4）。
  // 上下文未变（仅 refreshTick 变化）= 软刷新：不清旧数据、不重置滚动，
  // 新首页到达后就地替换——目录监控/拖放引发的自动刷新不再整表闪烁。
  // 上下文变了（换目录/排序/视图开关）= 硬切换：清空重来、滚动归零
  const loadCtxRef = useRef<string | null>(null);
  // 竞态守卫：每次上下文变化自增；在途响应到达时核对代数，旧代结果直接丢弃。
  // 没有它，快速切换目录时旧目录的首页/补页会写进新目录的视图（可致误操作）
  const loadGenRef = useRef(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const ctx = [path, sort.key, sort.dir, showHidden, searchActive, filterActive, filter, groupOn].join("\u0000");
    const soft = loadCtxRef.current === ctx;
    loadCtxRef.current = ctx;
    const gen = ++loadGenRef.current;
    // 诊断日志（2026-12-29）：加载起止入时间线——软/硬切换、代数、刷新信号、
    // 耗时、首页云态计数（「刷新后状态消失」在传输/渲染层的判定依据）
    const diagT0 = Date.now();
    if (!isThisPc && !isRecycleBin && !searchActive) {
      diagLog(
        "I",
        "list",
        `load-start tab=${tabId} gen=${gen} ${soft ? "soft" : "hard"} tick=${refreshTick} force=${forceRef.current} path=${path}`,
      );
    }
    if (!soft) {
      // 换目录/换排序/过滤切换：清 type-ahead 缓冲与回显 pill（模块级会话态，
      // 不清则旧缓冲接续匹配、旧 pill 残留到超时——2026-11-27 审查修复）
      resetTypeAhead();
      // 清「新建未提交」登记（语义只在本目录编辑期间有效；跨目录残留会让
      // 日后 F2+Esc 误触发永久删除——2026-11-28 二轮）
      purgeNewRegistrations();
      setPendingFocus(null);
      // 挂起定位只保留目标就在新上下文目录里的（定位入口先于列表渲染到达、
      // 目标页靠后等情形）；指向别处的陈旧请求作废
      const pend = pendingRevealRef.current;
      if (pend && normKey(parentPath(pend.path) ?? "") !== normKey(path)) {
        pendingRevealRef.current = null;
      }
      setPages(new Map());
      setGpages(new Map());
      setTotal(0);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      // 目录硬切换进场动效（2026-12-10 动效整体优化 P0）：换目录/排序/过滤时
      // 整表轻淡入示意内容已换；软刷新（watcher 自动/手动刷新钮）走 soft 分支
      // 不重播不打断。重播用行内样式 none→reflow→复位（className 由 React
      // diff 管理，行内不参与 diff 可靠存续）；html.nofx-anim 与系统减弱动效在
      // CSS 侧以 !important 禁用（index.css .np-rows 段）
      const rowsFx = scrollRef.current;
      if (rowsFx) {
        rowsFx.style.animation = "none";
        void rowsFx.offsetWidth;
        rowsFx.style.animation = "np-list-in var(--np-dur-med) var(--np-ease-out)";
      }
    }
    setLoaded(false);
    setError(null);
    usePanes.getState().setError(tabId, null);
    fetched.current = new Set();
    if (isThisPc) {
      api
        .getDrives()
        .then((ds) => {
          if (loadGenRef.current !== gen) return;
          setDrives(ds);
          setLoaded(true);
          prefetchIcons(driveEntries(ds));
        })
        .catch((e) => {
          if (loadGenRef.current !== gen) return;
          setError(e);
          setLoaded(true);
        });
      // 云同步根（OneDrive 等）并行拉取：失败不回写空（2026-12-28 状态列
      // 消失修复，与 drives store 同口径——保留旧值/初值 null 等下一次成功
      // 重拉），不拖垮盘符行的 loaded 门闸
      api
        .getCloudRoots()
        .then((cs) => {
          if (loadGenRef.current !== gen) return;
          setClouds(cs);
          prefetchIcons(cloudEntries(cs));
        })
        .catch(() => {
          if (loadGenRef.current !== gen) return;
        });
      // 快速访问（2026-12-18）并行拉取：Win7/8 等无此命名空间环境 = 空清单
      api
        .getQuickAccess()
        .then((qs) => {
          if (loadGenRef.current !== gen) return;
          setQa(qs);
          prefetchIcons(qaEntries(qs));
        })
        .catch(() => {
          if (loadGenRef.current !== gen) return;
          setQa([]);
        });
      return;
    }
    if (isRecycleBin) {
      api
        .recyclebinList()
        .then((items) => {
          if (loadGenRef.current !== gen) return;
          // 删除时刻降序（最新删的排最前）
          const sorted = [...items].sort((a, b) => b.deletedMs - a.deletedMs);
          setRbItems(sorted);
          setLoaded(true);
          prefetchIcons(recycleEntries(sorted));
        })
        .catch((e) => {
          if (loadGenRef.current !== gen) return;
          setError(e);
          setLoaded(true);
        });
      return;
    }
    if (searchActive) return; // 搜索模式（非空查询）由下方专用 effect 取数
    const force = forceRef.current;
    forceRef.current = false;
    fetched.current.add(0);
    api
      .listDir({
        path,
        sort,
        showHidden,
        offset: 0,
        limit: PAGE_SIZE,
        force,
        nameFilter: filterActive ? filter.trim() : undefined,
        groupDates: groupOn,
      })
        .then((r) => {
          if (loadGenRef.current !== gen) {
            diagLog("D", "list", `load-stale tab=${tabId} gen=${gen} cur=${loadGenRef.current} path=${path}`);
            return;
          }
          setTotal(r.total);
          setLoaded(true);
          diagLog(
            "I",
            "list",
            `load-done tab=${tabId} gen=${gen} ms=${Date.now() - diagT0} total=${r.total} n=${r.entries.length} cloudDir=${cloudDir ? 1 : 0} states=[${tallyCloud(r.entries)}] path=${path}`,
          );
          // 就地替换第 0 页并保留其余旧页展示：数据置陈，fetched 已在 effect
          // 入口清过——可视窗落在旧页时补页 effect 立即重拉换新。丢弃旧页
          // （new Map([[0,...]])）会让深滚动处的可见行整屏闪空一个 IPC 往返
          setPages((prev) => new Map(prev).set(0, r.entries));
          setGpages((prev) => new Map(prev).set(0, r.groups ?? []));
          prefetchIcons(r.entries);
        // 文件夹体积（2026-11-17 定案）：开关开启时按父目录整批异步拉取，
        // 到位后 store 订阅驱动行内补齐；刷新（refreshTick）同 effect 重跑即重算
        if (showFolderSize) useDirSizes.getState().request(path);
      })
      .catch((e) => {
        if (loadGenRef.current !== gen) return;
        setError(e);
        setLoaded(true);
        usePanes.getState().setError(tabId, String(e));
        diagLog(
          "E",
          "list",
          `load-fail tab=${tabId} gen=${gen} ms=${Date.now() - diagT0} path=${path} err=${String(e)}`,
        );
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, sort, showHidden, refreshTick, searchActive, filter, groupOn]);

  // V2 递归搜索：防抖 250ms；reqId 竞态守卫 + search-batch 流式累积（边扫边出），
  // 输入变化/退出搜索显式取消在途扫描
  const searchReqRef = useRef<number | null>(null);
  useEffect(() => {
    const un = listen<SearchBatchEvent>("search-batch", (ev) => {
      setSearchRes((prev) => {
        const base = prev ?? EMPTY_STREAM;
        const next = applyBatch(base, ev.payload, searchReqRef.current);
        // reqId 不匹配（别的窗格在搜索）时 applyBatch 原样返回——必须保持
        // 引用不变返回 prev（null 同理保持 null），否则非搜索窗格逐批次
        // 全列表重拍平（2026-11-01 审查修复：无条件包新对象破坏了 reqId 短路）
        if (next === base) return prev;
        return {
          entries: next.entries,
          truncated: next.truncated,
          scanned: next.scanned,
          elapsedMs: 0, // 流式期间未知耗时，终态响应带回
          engine: "scan", // 流式批次仅来自遍历通道
        };
      });
    });
    return () => {
      void un.then((f) => f());
    };
  }, []);

  const cancelSearchReq = () => {
    const prev = searchReqRef.current;
    if (prev !== null) api.cancelSearch(prev).catch(() => undefined);
    searchReqRef.current = null;
  };

  // 搜索类型（搜索浮层的类型选择；all/files/dirs 直发 typeFilter，预设组合 ext: 词）
  const searchType = usePanes((s) => s.tabs[tabId]?.searchType ?? "all");
  // 穿透子文件夹（2026-11-01）：默认关 = 仅当前目录；跨导航粘性
  const searchDeep = usePanes((s) => s.tabs[tabId]?.searchDeep === true);

  useEffect(() => {
    if (!searching || isThisPc || isRecycleBin) {
      cancelSearchReq();
      setSearchRes(null);
      setSearchBusy(false);
      return;
    }
    const typeFilter =
      searchType === "files" || searchType === "dirs" ? searchType : undefined;
    const composed = composeTypeFilterQuery(search ?? "", searchType);
    if (!composed.trim() && !typeFilter) {
      // 无关键词且未选类型（all）：不触发递归搜索
      cancelSearchReq();
      setSearchRes(null);
      setSearchBusy(false);
      return;
    }
    let stale = false;
    const seq = window.setTimeout(() => {
      cancelSearchReq();
      const reqId = nextPaneSearchReq(paneId);
      searchReqRef.current = reqId;
      setSearchRes({ entries: [], truncated: false, scanned: 0, elapsedMs: 0, engine: "scan" });
      setSearchBusy(true); // 在途：骨架屏门闸（终态在 then/catch 解除）
      // 新搜索发起前清错误态：主加载 effect 在搜索词变化（searchActive 已
      // true）时不重跑，上一次搜索失败的整页错误态不会被清除，成功结果
      // 永远被 error 短路
      setError(null);
      usePanes.getState().setError(tabId, null);
      api
        .searchDir({ path, query: composed, typeFilter, reqId, deep: searchDeep })
        .then((r) => {
          if (stale || searchReqRef.current !== reqId) return;
          searchReqRef.current = null;
          setError(null);
          setSearchRes(r);
          setSearchBusy(false); // 终态（含 0 命中）：空态说明让位骨架
          prefetchIcons(r.entries);
        })
        .catch((e) => {
          if (stale || searchReqRef.current !== reqId) return;
          searchReqRef.current = null;
          setError(e);
          setSearchBusy(false);
          setSearchRes({ entries: [], truncated: false, scanned: 0, elapsedMs: 0, engine: "scan" });
        });
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(seq);
      // 卸载/依赖变化即取消在途扫描：切标签后后端遍历不再白耗 IO；
      // reqId 守卫保证新旧请求互不串扰
      cancelSearchReq();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, search, searching, isThisPc, isRecycleBin, refreshTick, searchType, searchDeep]);

  // 可用空间（窗格状态条）。闭包捕获请求时的 path，响应到达时与当前路径
  // 比对——快速导航下旧盘的慢响应不得覆盖新盘读数（2026-11-01 审查修复：
  // 列表/搜索主链路都有 loadGen 守卫，唯这里漏了）
  useEffect(() => {
    if (isThisPc || isRecycleBin) {
      setFree(null);
      return;
    }
    const c = freeCache.get(path);
    if (c !== undefined) {
      setFree(c);
      return;
    }
    const want = path;
    api
      .getVolume(want)
      .then((v) => {
        if (freeCache.size >= FREE_CACHE_MAX) {
          const oldest = freeCache.keys().next().value;
          if (oldest !== undefined) freeCache.delete(oldest);
        }
        freeCache.set(want, v.freeBytes);
        if (want === usePanes.getState().currentPathOf(tabId)) setFree(v.freeBytes);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, isThisPc, isRecycleBin, tabId]);

  // 目录监控：仅可见窗格挂 watcher，生命周期随路径（§6.8，铁律 3）
  useEffect(() => {
    if (isThisPc || isRecycleBin) return;
    api
      .watchDir(path)
      .then(() => diagLog("D", "watch", `attached tab=${tabId} path=${path}`))
      .catch(() => undefined);
    return () => {
      api.unwatchDir(path).catch(() => undefined);
    };
  }, [path, isThisPc, isRecycleBin]);

  // 诊断日志：列表挂载 / 卸载留痕——「界面自己刷新」若是整组件重挂（分页 /
  // 角标 / 补丁等本地状态全丢后重新加载），时间线上表现为成对 mount/unmount
  useEffect(() => {
    diagLog("I", "list", `mount tab=${tabId} pane=${paneId} path=${path}`);
    return () => {
      diagLog("I", "list", `unmount tab=${tabId} pane=${paneId}`);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, paneId]);

  useEffect(() => {
    usePanes.getState().setTotal(tabId, count);
  }, [tabId, count]);

  // 宽度测量 → 每行单元格数
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // 表头横滚同步：.np-rows 横向滚动时平移表头（transform 不触发回流；
  // resize 收窄使 scrollLeft 被浏览器钳回时也会触发 scroll，无需额外监听）
  function syncHeadX() {
    const el = scrollRef.current;
    const head = headRef.current;
    if (el && head) head.style.transform = `translateX(${-el.scrollLeft}px)`;
  }

  // 缩略图视图（2026-11-25 grid）：单元格 100 / 行高 104（DENSITY 同名条款）
  const cellW = viewMode === "grid" ? DENSITY.cellWGrid : DENSITY.cellWList;
  const rowH = viewMode === "grid" ? DENSITY.rowHGrid : DENSITY.rowH;
  const perRow = viewMode === "details" ? 1 : Math.max(1, Math.floor((width - 8) / cellW));

  // ── 显示行模型（2027-01-01 日期分组）：条目位次 → 显示行（组头 + 条目 +
  // 占位）→ 行带（虚拟器计数单位）。分组关 = 纯行序列、一带一行格，与旧
  // 「row.index*perRow+col 算术行模型」逐位等价；选择/键盘/框选等全部条目
  // 位次语义零改动（组头不占条目索引）。entryAt 走 ref——闭包每次渲染重建，
  // 直接进 memo 依赖会让显示序列每次渲染 O(count) 重算（10 万条目录不可接受）
  const entryAtRef = useRef(entryAt);
  entryAtRef.current = entryAt;
  const disp = useMemo(
    () => buildDispRows(count, groups, (i) => entryAtRef.current(i), collapsedSet),
    [count, groups, collapsedSet, entries],
  );
  const bands = useMemo(() => buildBands(disp, perRow), [disp, perRow]);
  const bandsRef = useRef(bands);
  bandsRef.current = bands;
  const bandH = (b: DispBand | undefined) =>
    b?.kind === "hdr" ? DENSITY.rowH : rowH;

  // 详情视图自然宽（lib/columns 纯函数）：各列定宽互不影响，超出容器即横向滚动。
  // 内容层与表头共用该 minWidth；仅当真正放不下时 .np-rows 才开横向滚动。
  // 浅搜结果全部在当前目录（位置列恒 "."，无意义）→ 用常规列组（2026-11-01）
  const searchCols = searchActive && searchDeep;
  // 状态列通用化（2026-12-11「一劳永逸包」第 5 项）：Explorer 的「状态」列
  // 是通用列不挑目录——云根之外的目录（公司加密目录、SVN 工作副本等）只要
  // 该页存在处理器认领/占位状态即渲染状态列（列随徽章数据异步出现）。
  // 判据 = states 非空（replace/append 认领）——与格子渲染条件同源（2026-12-30：
  // 首版还看 overlay != null，Skip-only 认领会把表头顶出来而格子全空）
  const overlayHasClaims = useMemo(() => {
    if (searchActive || isThisPc || isRecycleBin) return false;
    return baseEntries.some((e) => {
      const b = overlayBadgeMap[e.path];
      return !!b && b.states.length > 0;
    });
  }, [baseEntries, overlayBadgeMap, searchActive, isThisPc, isRecycleBin]);
  const colGroup: ColGroup = isThisPc
    ? "thispc"
    : searchCols
      ? "search"
      : cloudDir || overlayHasClaims
        ? "cloud"
        : "normal";
  // 诊断日志：状态列显隐的两个前端门控各自翻转时留痕——「刷新后状态列没了」
  // 先看这里是 cloudDir 掉了（云根清单 / 路径前缀判定）还是 claims 掉了
  useEffect(() => {
    diagLog("I", "cloud", `cloudDir=${cloudDir ? 1 : 0} tab=${tabId} roots=${cloudRoots.length} path=${path}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudDir, cloudRoots.length]);
  // 诊断（2026-12-29 盲区补齐）：认领翻转留痕——云根目录里 colGroup 恒为 cloud，
  // 处理器（OneDrive dll 状态图标）停止认领时列组不翻、只有图标悄悄退回基础三态，
  // 此前时间线上不可见
  useEffect(() => {
    diagLog(
      "I",
      "overlay",
      `claims=${overlayHasClaims ? 1 : 0} tab=${tabId} cloudDir=${cloudDir ? 1 : 0} path=${path}`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayHasClaims]);
  useEffect(() => {
    diagLog(
      "I",
      "list",
      `col-group ${colGroup} tab=${tabId} claims=${overlayHasClaims ? 1 : 0} cloudDir=${cloudDir ? 1 : 0} path=${path}`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colGroup]);
  const contentW = viewMode === "details" ? detailsContentWidth(width, colw, colGroup) : 0;
  const innerMinW = viewMode === "details" ? Math.max(width, contentW) : undefined;

  const virtualizer = useVirtualizer({
    count: bands.length,
    getScrollElement: () => scrollRef.current,
    // 行带高 = 组头 28 / 条目带随视图（details·list 28 / grid 104）；同档恒定，
    // 无需动态测量（estimateSize 即真实高度）
    estimateSize: (i) => bandH(bands[i]),
    overscan: DENSITY.overscan,
  });

  const rows = virtualizer.getVirtualItems();

  // 行内重命名目标滚动定位（2026-11-11 Explorer 式新建文件夹）：editing 变化
  // 时行已可见则不动（F2 重命名），不在视口 / 尚未到达（乐观插入 + 软刷新在
  // 途 / Pane 工具栏入口 setEditing 早于行渲染）则挂起，行出现即居中——虚拟
  // 行未渲染则重命名输入不存在，必须先滚到位
  /** 挂起的定位请求（2026-12-27 扩展）：path = 目标条目；select = 到达后同时置选
   *  （定位入口用；行内改名只要滚动）；index = 已查到的分页序号（未加载页目标）。
   *  目标不在已加载页时由下方 effect 向后端查分页序号并滚到目标页——补页 effect
   *  随可视窗拉取该页，条目到达后置选 + 居中。此前定位只认已加载页，大目录靠后
   *  条目（CLI --select / Quicker reveal / 搜索「打开所在文件夹」）静默丢失 */
  const pendingRevealRef = useRef<{
    path: string;
    select: boolean;
    /** 到达后要恢复的选中集（定位入口已有的多选不缩成单选） */
    selectPaths?: string[];
    index: number | null;
  } | null>(null);
  /** 挂起请求写入后触发一次重渲染（ref 变更本身不触发 effect；列表已加载完的
   *  常见情形下没有后续状态变化可搭车） */
  const [revealTick, setRevealTick] = useState(0);
  const locateBusyRef = useRef(false);
  const prevEditingRef = useRef<string | null>(null);
  // 条目位次 → 行带定位（2027-01-01 日期分组适配）：组头合成行不占条目索引，
  // 旧 floor(idx/perRow) 算术在分组开启时必然错位。目标所在组被折叠时先展开
  // 并返回 null（行带随后整体变化，调用方 effect 依赖 collapsedSet 重跑补滚）
  const revealBandOf = (idx: number): number | null => {
    const b = bandsRef.current;
    const bi = bandIndexOf(b, idx);
    const band = b[bi];
    const hit =
      band?.kind === "row" && band.rows.some((r) => r.idx === idx) ? bi : null;
    if (hit === null && groups?.[idx] !== undefined && collapsedSet.has(groups[idx])) {
      usePanes.getState().toggleGroupCollapsed(path, groups[idx]);
      return null;
    }
    return hit;
  };

  useEffect(() => {
    if (!editing || prevEditingRef.current === editing) return;
    const idx = entries.findIndex((e) => e.path === editing);
    if (idx < 0) {
      prevEditingRef.current = editing;
      pendingRevealRef.current = { path: editing, select: false, index: null };
      return;
    }
    // 目标组刚被展开：本轮行带不含目标（revealBandOf 返回 null），等 collapsed
    // 依赖触发重跑；prevEditing 不置位，重跑按新编辑目标语义继续
    const bi = revealBandOf(idx);
    if (bi === null) return;
    prevEditingRef.current = editing;
    pendingRevealRef.current = null;
    const sc = scrollRef.current;
    const off = virtualizer.getOffsetForIndex(bi);
    const top = off ? off[0] : idx * rowH;
    const viewTop = sc?.scrollTop ?? 0;
    const viewBot = viewTop + (sc?.clientHeight ?? 0);
    if (top < viewTop || top + rowH > viewBot) {
      virtualizer.scrollToIndex(bi, { align: "center" });
    }
  }, [editing, entries, virtualizer, perRow, rowH, collapsedSet, groups]);

  // 挂起的行到达 → 定位入口同时置选（新标签的界面状态在面板挂载时才建、首次
  // 导航会清掉预置选中，置选必须落在条目到达之后）→ 居中定位
  useEffect(() => {
    const p = pendingRevealRef.current;
    if (!p) return;
    const idx = entries.findIndex((e) => e.path === p.path);
    if (idx < 0) return;
    const bi = revealBandOf(idx);
    if (bi === null) return; // 目标组刚展开，bands 更新后本 effect 重跑补滚
    pendingRevealRef.current = null;
    if (
      p.select &&
      !(usePanes.getState().tabs[tabId]?.selected ?? []).includes(p.path)
    ) {
      usePanes.getState().setSelected(tabId, p.selectPaths ?? [p.path], p.path);
    }
    virtualizer.scrollToIndex(bi, { align: "center" });
  }, [entries, virtualizer, perRow, tabId, revealTick, collapsedSet, groups]);

  // 挂起的行不在已加载页 → 查它在当前排序视图里的分页序号并滚过去（序号已知
  // 则只滚；目标不在视图 = 已删 / 被过滤 → 放弃，保留调用方已置的选中态）。
  // 只管定位入口（select）：行内改名的挂起行靠软刷新到达，建目录在途时磁盘上
  // 尚无此名，查序号必空，查了反而把挂起清掉。搜索模式的结果集不是分页视图，不查
  useEffect(() => {
    const p = pendingRevealRef.current;
    if (!p || !p.select || locateBusyRef.current) return;
    if (isThisPc || isRecycleBin || searchActive || error) return;
    if (p.index != null) {
      // 序号已知只滚（挂起保留：条目到达后由上一 effect 补置选 + 居中）
      const bi = revealBandOf(p.index);
      if (bi !== null) virtualizer.scrollToIndex(bi, { align: "center" });
      return;
    }
    locateBusyRef.current = true;
    const gen = loadGenRef.current;
    api
      .locateInDir({
        path,
        target: p.path,
        sort,
        showHidden,
        nameFilter: filterActive ? filter.trim() : undefined,
        groupDates: groupOn,
      })
      .then((hit) => {
        if (loadGenRef.current !== gen || pendingRevealRef.current?.path !== p.path) return;
        if (!hit) {
          pendingRevealRef.current = null;
          return;
        }
        pendingRevealRef.current = { ...p, index: hit.index };
        // 虚拟行数随 total 状态就位：行数未含目标页（首页未到）先补 total，滚动留给
        // 本 effect 随 total 变化的下一跑（序号已知只滚）；行数已对则立即滚——
        // 可视窗落到的页由补页 effect 拉取
        if (hit.total === total) {
          const bi = revealBandOf(hit.index);
          if (bi !== null) virtualizer.scrollToIndex(bi, { align: "center" });
        } else {
          setTotal(hit.total);
        }
      })
      .catch(() => {
        /* 定位失败：选中态保留，由状态条提示 */
      })
      .finally(() => {
        locateBusyRef.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, sort, showHidden, total, error, isThisPc, isRecycleBin, searchActive, filterActive, revealTick, collapsedSet, groups]);

  // 未决单击改名的生命周期清理：换目录/卸载丢弃计时器（路径已变编辑目标
  // 失效）；编辑态被其他入口（F2/右键/新建文件夹行内改名）接管时同样撤销
  useEffect(
    () => () => {
      if (renameTimerRef.current !== null) window.clearTimeout(renameTimerRef.current);
    },
    [path],
  );
  useEffect(() => {
    if (editing !== null) cancelPendingRename();
  }, [editing]);

  // 滚动分页：按需补齐可见页（铁律 1/3）。依赖含 pages：软刷新会先丢弃
  // 第 0 页以外的旧页，可视窗落在被丢弃页时靠本 effect 重新拉取。
  // 可视条目窗口从行带取（组头不占条目位次、折叠带无行——旧 row.index×perRow
  // 算术在分组行模型下失效）；空窗（纯组头）回落 (0,0) 语义与旧代码一致
  const firstIdx = (() => {
    let lo = Infinity;
    for (const r of rows) {
      const b = bands[r.index];
      if (!b || b.kind !== "row") continue;
      if (b.first < lo) lo = b.first;
    }
    return Number.isFinite(lo) ? lo : 0;
  })();
  const lastIdx = (() => {
    let hi = -1;
    for (const r of rows) {
      const b = bands[r.index];
      if (!b || b.kind !== "row") continue;
      const last = b.rows[b.rows.length - 1].idx;
      if (last > hi) hi = last;
    }
    return hi >= 0 ? hi : 0;
  })();
  useEffect(() => {
    if (isThisPc || searchActive || isRecycleBin) return;
    const gen = loadGenRef.current; // 补页归属当前加载代；换目录后的旧响应直接丢弃
    const fp = Math.floor(firstIdx / PAGE_SIZE);
    const lp = Math.floor(lastIdx / PAGE_SIZE);
    for (let p = fp; p <= lp; p++) {
      if (fetched.current.has(p)) continue;
      fetched.current.add(p);
      const diagT0 = Date.now();
      api
        .listDir({
          path,
          sort,
          showHidden,
          offset: p * PAGE_SIZE,
          limit: PAGE_SIZE,
          nameFilter: filterActive ? filter.trim() : undefined,
          groupDates: groupOn,
        })
        .then((r) => {
          if (loadGenRef.current !== gen) return;
          setTotal(r.total);
          setPages((prev) => new Map(prev).set(p, r.entries));
          setGpages((prev) => new Map(prev).set(p, r.groups ?? []));
          usePanes.getState().setError(tabId, null);
          // 云目录翻页恒记 Info（补全 / 占用探测逐页在跑，「分块卡顿」主要在此，
          // 与 Rust list_dir 云目录翻页同级）；普通目录翻页 Debug
          diagLog(
            cloudDir ? "I" : "D",
            "list",
            `page p=${p} ok tab=${tabId} gen=${gen} ms=${Date.now() - diagT0} n=${r.entries.length} states=[${tallyCloud(r.entries)}] path=${path}`,
          );
        })
        .catch((e) => {
          fetched.current.delete(p); // 允许下次滚动重试
          if (loadGenRef.current !== gen) return;
          // 补页失败不整页替换为错误态（位置本身可打开，列表已大半在档）：
          // 状态条感知 + toast，滚动重试可恢复；整页错误态只属于首页/上下文失败
          usePanes.getState().setError(tabId, String(e));
          useUi.getState().toast(String(e), "error");
          diagLog("W", "list", `page p=${p} fail tab=${tabId} gen=${gen} path=${path} err=${String(e)}`);
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstIdx, lastIdx, isThisPc, isRecycleBin, searchActive, path, sort, showHidden, refreshTick, pages, filter]);

  // 真实图标 / 缩略图：只对可见窗口请求（铁律 3），批量去重交给 stores/icons
  const visibleEntries = useMemo(() => {
    const out: FileEntry[] = [];
    for (let i = firstIdx; i <= lastIdx; i++) {
      const e = entryAt(i);
      if (e) out.push(e);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstIdx, lastIdx, entries]);

  useEffect(() => {
    if (!realIcons || searchActive) return;
    useIcons
      .getState()
      .requestIcons(visibleEntries.slice(0, 60).map((e) => e.path));
  }, [visibleEntries, realIcons, searchActive]);

  // 角标「挨个问」：只对可见窗口请求（铁律 3）；滚动增量走去重（已知角标
  // 不重问），换目录的新鲜度由 prefetchIcons 的 revalidateBadges 承担
  useEffect(() => {
    if (!overlayBadgesOn || searchActive || isThisPc || isRecycleBin) return;
    useOverlays.getState().ensureHandlers();
    useOverlays
      .getState()
      .requestBadges(visibleEntries.slice(0, 60).map((e) => e.path));
  }, [visibleEntries, overlayBadgesOn, searchActive, isThisPc, isRecycleBin]);

  // 占用/认领瞬态保鲜（2026-12-11 二十三轮，用户问「占用锁定可以在检测到
  // 文件关闭之后主动刷新消失吗」；同日用户实测「关闭文件之后金锁大概 5 秒
  // 才消失」收紧）：关闭句柄不产生目录事件（watch 链路收不到，~$ 锁文件
  // 增删是 Office 特例），提供商上传完成（Pending 认领消失）更是零本地事件
  // ——Explorer 的新鲜度来自提供商主动 SHChangeNotify，x-dir 等价通道 =
  // 可见瞬态行 800ms 稳态轮询双通道复探：占用锁定逐条 CreateFileW 复探
  // （微秒级，结果回写 occPatch），提供商认领强制重问（毫秒级，overlays
  // store 自更新）；占用翻 false = 文件刚关，对释放路径立即重问认领（无需
  // 上传的 Pending 当拍撤锁）。实绩教训：节拍只随「有无瞬态行」布尔启停、
  // 不随数据更新重置——首版 effect 依赖 transient 对象身份，occPatch/角标
  // 一更新计时器归零重数，关闭瞬间的连锁更新把实际拍距拉到 4s+（5s 体感
  // 主因）。瞬态集为空零开销；窗口隐藏跳过；换目录即弃补丁。残差 = 坚果云
  // 自身探测关闭+完成上传的时长（Explorer 对同一文件同款等待，不可压缩）
  const [occPatch, setOccPatch] = useState<Record<string, boolean | null>>({});
  const occPatchRef = useRef<Record<string, boolean | null>>({});
  useEffect(() => {
    occPatchRef.current = {};
    setOccPatch({});
  }, [path]);
  const transient = useMemo(() => {
    const occ: { path: string; isDir: boolean }[] = [];
    const claimed: string[] = [];
    for (const e of visibleEntries) {
      if (occPatch[e.path] ?? e.attrs.occupied) occ.push({ path: e.path, isDir: e.isDir });
      if ((overlayBadgeMap[e.path]?.states ?? []).length > 0) claimed.push(e.path);
    }
    return { occ, claimed };
  }, [visibleEntries, occPatch, overlayBadgeMap]);
  const transientRef = useRef(transient);
  useEffect(() => {
    transientRef.current = transient;
  }, [transient]);
  const hasTransient = transient.occ.length > 0 || transient.claimed.length > 0;
  useEffect(() => {
    if (searchActive || isThisPc || isRecycleBin || !hasTransient) return;
    // 复探结果对照基准：探测值回落到 attrs 原值时删补丁键（补丁表只留偏差）
    const baseOcc = new Map(visibleEntries.map((e) => [e.path, e.attrs.occupied ?? null]));
    const t = window.setInterval(() => {
      if (document.hidden) return;
      const cur = transientRef.current;
      if (cur.claimed.length) {
        useOverlays.getState().revalidateBadges(cur.claimed);
      }
      if (cur.occ.length) {
        // 补丁走 ref 同步结转（setState updater 是渲染期才执行，回调内
        // 读不到最新值；ref 同步写 + 整值 setState）
        const prev = occPatchRef.current;
        const next = { ...prev };
        const freed: string[] = [];
        let changed = false;
        api
          .probeOccupied(cur.occ)
          .then((list) => {
            for (const r of list) {
              const base = baseOcc.get(r.path) ?? null;
              if (r.occupied !== (prev[r.path] ?? base)) {
                changed = true;
                if (r.occupied === base) delete next[r.path];
                else next[r.path] = r.occupied;
                if (!r.occupied) freed.push(r.path);
              }
            }
            if (changed) {
              occPatchRef.current = next;
              setOccPatch(next);
            }
            // 文件刚关（占用释放）：认领立即重问，撤锁不等下一拍
            if (freed.length) useOverlays.getState().revalidateBadges(freed);
          })
          .catch(() => undefined);
      }
    }, 800);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasTransient, searchActive, isThisPc, isRecycleBin]);

  // 缩略图（2026-11-25 grid 视图）：可见窗口批量拉取（铁律 2/3）——取不到的
  // 类型（无预览处理器）记入 tried 集防滚动反复重试；换目录即清
  const [thumbMap, setThumbMap] = useState<Record<string, string>>({});
  const thumbTriedRef = useRef(new Set<string>());
  useEffect(() => {
    setThumbMap({});
    thumbTriedRef.current = new Set();
  }, [path]);
  const gridMode = viewMode === "grid" && !isThisPc && !isRecycleBin && !searchActive;
  useEffect(() => {
    if (!gridMode) return;
    const missing: string[] = [];
    for (const e of visibleEntries) {
      if (e.isDir || thumbMap[e.path] || thumbTriedRef.current.has(e.path)) continue;
      missing.push(e.path);
      if (missing.length >= 40) break;
    }
    if (!missing.length) return;
    for (const p of missing) thumbTriedRef.current.add(p);
    void api
      .getThumbnails(missing)
      .then((m) => {
        if (Object.keys(m).length) setThumbMap((prev) => ({ ...prev, ...m }));
      })
      .catch(() => undefined);
  }, [visibleEntries, gridMode, thumbMap]);

  const selectedEntries = (): FileEntry[] => {
    // listRegistry 处理器（Ctrl+C/V/X、Enter、F2、Delete、Alt+Enter）走本组件
    // 闭包，而 registerList 依赖数组不含 selected——此处必须实时读 store，否则
    // 鼠标/键盘改选后这些操作仍作用于上次注册时的旧选中（典型症状：Ctrl+C 无效果）
    const sel = usePanes.getState().tabs[tabId]?.selected ?? [];
    if (!sel.length) return [];
    // 选中标识 = 路径（搜索结果跨目录同名时按名匹配会误伤同名文件）
    const set_ = new Set(sel);
    return entries.filter((e) => set_.has(e.path));
  };
  const selectedPaths = (): string[] => selectedEntries().map((e) => e.path);
  /** 跨窗格对比对（2026-12-16 §3.3「窗格间文件对比」）：本窗格恰选 1 个文件
   *  且恰好一个其他窗格恰选 1 个文件 → [本侧路径, 对侧路径]；多个窗格都各选
   *  1 个时语义不明返回 null（不猜对象） */
  const crossPaneDiffPair = (): [string, string] | null => {
    const entries = selectedEntries();
    if (entries.length !== 1 || entries[0].isDir) return null;
    const { tree, activePaneId } = useLayout.getState();
    if (!tree || !activePaneId) return null;
    const mine = entries[0].path;
    let found: string | null = null;
    const paneTabs = usePanes.getState().tabs;
    for (const p of dfsPanes(tree)) {
      if (p.id === activePaneId) continue;
      const tab = p.tabs[p.activeTab];
      if (!tab) continue;
      const selected = paneTabs[tab.id]?.selected ?? [];
      if (selected.length !== 1) continue;
      const snap = getList(tab.id)?.getSnapshot();
      const en = snap?.entries.find((e) => e.path === selected[0]);
      if (!en || en.isDir) continue;
      if (found) return null;
      found = selected[0];
    }
    return found ? [mine, found] : null;
  };

  function openEntry(entry: FileEntry) {
    if (isRecycleBin) return; // $R 数据体不可打开：动作只经右键还原/删除
    if (entry.isDir) {
      usePanes.getState().navigate(tabId, entry.path);
      return;
    }
    // 文件夹快捷方式（.lnk → 目录，2026-12-10 用户反馈「坚果云中的自选同步
    // 文件夹快捷方式点击之后要能进入对应的文件夹，而不是调用资源管理器来
    // 打开这个文件夹」——云桥根内客户端为自选同步文件夹生成 tc key.lnk）：
    // 解析目标为目录 = 应用内导航（路径栏/历史/树定位全链路既有）；其余 .lnk
    // 与普通文件照旧默认程序打开（解析失败同回落）
    if (entry.name.toLowerCase().endsWith(".lnk")) {
      const fallback = () => {
        recordRecentFile(entry.path);
        api.openItem(entry.path).catch((e) => useUi.getState().toast(String(e), "error"));
      };
      api
        .lnkTarget(entry.path)
        .then((target) => {
          if (target) usePanes.getState().navigate(tabId, target);
          else fallback();
        })
        .catch(fallback);
      return;
    }
    recordRecentFile(entry.path);
    api.openItem(entry.path).catch((e) => useUi.getState().toast(String(e), "error"));
  }

  function clickSelect(e: React.MouseEvent, entry: FileEntry) {
    const idx = pathIndex.get(entry.path) ?? 0;
    const uiNow = usePanes.getState().tabs[tabId];
    if (!uiNow) return;
    if (e.ctrlKey) {
      const next = uiNow.selected.includes(entry.path)
        ? uiNow.selected.filter((n) => n !== entry.path)
        : [...uiNow.selected, entry.path];
      usePanes.getState().setSelected(tabId, next, entry.path);
    } else if (e.shiftKey && uiNow.anchor) {
      selectRange(uiNow.anchor, idx);
    } else {
      usePanes.getState().setSelected(tabId, [entry.path], entry.path);
    }
    // 导航树联动已随选择移动收敛到真正的目录切换（panes.navigate/back/forward
    // → relocateTree）：点文件行不再改写树展开态——此前每次点击都把展开集
    // 整链替换为目标祖先链，手动展开的旁支会被折叠（2026-11-27 审查修复）
  }

  function selectRange(anchorPath: string, toIdx: number) {
    const a = pathIndex.get(anchorPath) ?? toIdx;
    const [lo, hi] = [Math.min(a, toIdx), Math.max(a, toIdx)];
    // 范围跨未加载页：先补齐范围内的页再取路径（Shift+End 到大目录末尾时
    // 未加载项不再被静默跳过——2026-11-27 半选修复）
    void ensureRangeLoaded(lo, hi).then((r) => {
      if (!r.ok) return;
      const paths: string[] = [];
      for (let i = lo; i <= hi; i++) {
        const en = entryAtFrom(r.pages, i);
        if (en) paths.push(en.path);
      }
      usePanes.getState().setSelected(tabId, paths, anchorPath);
    });
  }

  /** 指定页表下的按索引取条目（selectRange 补页回调用：闭包 entryAt 读的还是
   *  渲染时的旧 pages，刚补的页不在其中） */
  const entryAtFrom = (src: Map<number, FileEntry[]>, i: number): FileEntry | undefined => {
    if (searchActive || isThisPc || isRecycleBin) return entries[i];
    const fromPage = src.get(Math.floor(i / PAGE_SIZE))?.[i % PAGE_SIZE];
    if (fromPage) return fromPage;
    return optimisticActive && i === baseEntries.length ? pendingNew : undefined;
  };

  /** 大目录补页护栏：全选/范围选触发补齐的总条目上限（超过只选已加载部分
   *  并提示——10 万路径 ≈ 数 MB IPC 参数，再大就该按目录整体操作而非逐路径） */
  const SELECT_ALL_CAP = 100_000;

  /** 补齐 [lo, hi] 索引范围内的缺失页（全选/范围选用）；gen 守卫防换目录后
   *  旧页写入新视图。返回最新页表（无缺页时原表）；失败返回原因——调用方
   *  据此区分「换目录放弃」（静默）与「补页失败」（提示），避免把一切误报
   *  成「超过 10 万项」（2026-11-28 二轮）。setPages 交由调用方按需执行 */
  type RangePageResult =
    | { ok: true; pages: Map<number, FileEntry[]> }
    | { ok: false; reason: "superseded" | "failed" };
  const ensureRangeLoaded = async (
    lo: number,
    hi: number,
  ): Promise<RangePageResult> => {
    if (isThisPc || isRecycleBin || searchActive) return { ok: true, pages };
    const gen = loadGenRef.current;
    const next = new Map(pages);
    // 分组桶号与条目页成对补齐（两组表不同步会让组头按错误桶界合成）
    const nextG = new Map(gpages);
    let pulled = false;
    for (let pi = Math.floor(lo / PAGE_SIZE); pi * PAGE_SIZE <= hi; pi++) {
      if (next.has(pi)) continue;
      try {
        const r = await api.listDir({
          path,
          sort,
          showHidden,
          offset: pi * PAGE_SIZE,
          limit: PAGE_SIZE,
          // 过滤态补页必须带同一过滤词：缺了会写入未过滤页，过滤视图
          // 第 500 行以后混入非命中条目、范围选随之失真（2026-11-28 二轮）
          nameFilter: filterActive ? filter.trim() : undefined,
          groupDates: groupOn,
        });
        if (loadGenRef.current !== gen) return { ok: false, reason: "superseded" };
        next.set(pi, r.entries);
        nextG.set(pi, r.groups ?? []);
        pulled = true;
      } catch {
        return { ok: false, reason: "failed" };
      }
    }
    if (pulled) {
      for (const pi of next.keys()) fetched.current.add(pi);
      setPages(next);
      setGpages(nextG);
    }
    return { ok: true, pages: next };
  };

  /** 全量条目（全选 / 反选用）：已加载不足 total 时补齐全部页；超过护栏返回
   *  null（调用方回落已加载部分并提示） */
  type AllLoadedResult =
    | { ok: true; entries: FileEntry[] }
    | { ok: false; reason: "superseded" | "failed" | "cap" };
  const ensureAllLoaded = async (): Promise<AllLoadedResult> => {
    if (isThisPc || isRecycleBin || searchActive) return { ok: true, entries };
    if (total <= entries.length) return { ok: true, entries };
    if (total > SELECT_ALL_CAP) return { ok: false, reason: "cap" };
    const r = await ensureRangeLoaded(0, total - 1);
    // 换目录竞态：静默放弃（写旧目录路径进新目录 = 幽灵选中）
    if (!r.ok) return { ok: false, reason: r.reason };
    const flat: FileEntry[] = [];
    for (const pi of [...r.pages.keys()].sort((a, b) => a - b)) flat.push(...r.pages.get(pi)!);
    return { ok: true, entries: flat };
  };

  async function selectAll() {
    const r = await ensureAllLoaded();
    if (!r.ok) {
      if (r.reason === "cap") {
        useUi
          .getState()
          .toast(t("目录超过 {n} 项，仅选中已加载部分", { n: SELECT_ALL_CAP.toLocaleString() }));
        usePanes
          .getState()
          .setSelected(tabId, entries.map((e) => e.path), entries[0]?.path ?? null);
      }
      // superseded（已换目录）/ failed：静默，不动选中
      return;
    }
    setPendingFocus(null); // 全选后补焦点单选不得覆盖全选集（2026-11-28 二轮）
    usePanes
      .getState()
      .setSelected(tabId, r.entries.map((e) => e.path), r.entries[0]?.path ?? null);
  }

  /** 行按下（详情/图标视图共用）：中键 = 文件夹新标签打开；右键 = 已选中保持
   *  多选、未选中先单选；左键 = 未选项/带 Ctrl·Shift 立即改选，已选项裸按不动
   *  选中（多选整体可拖），收敛与否交给 armRowDrag 的「待定单击」裁决 */
  function rowMouseDown(e: React.MouseEvent, entry: FileEntry) {
    // 任何行内按下都撤销未决单击改名（双击第二下/改点他行——双击窗内改名让位）
    cancelPendingRename();
    // 重命名输入框内按下：完全交给浏览器原生 caret 定位/拖选——改选与 armRowDrag
    // 都不适用（armed 拖拽会把框内拖选文字劫持成 OLE 文件拖动）
    if ((e.target as HTMLElement).closest(".np-rename")) return;
    if (e.button === 1) {
      // 中键 = 文件夹在新标签打开（浏览器/Explorer 惯例；preventDefault 顺带
      // 拦掉中键自动滚动）
      e.preventDefault();
      if (entry.isDir) useLayout.getState().newTab(paneId, entry.path);
      return;
    }
    if (e.button === 2) {
      // 右键（2026-10-22 修复）：已选中项保持多选不动（此前走 clickSelect，
      // 多选被替换成单项）
      const uiNow = usePanes.getState().tabs[tabId];
      if (uiNow && !uiNow.selected.includes(entry.path)) clickSelect(e, entry);
      return;
    }
    const uiNow = usePanes.getState().tabs[tabId];
    const inSel = !!uiNow?.selected.includes(entry.path);
    if (!inSel || e.ctrlKey || e.shiftKey) clickSelect(e, entry);
    // inSel = 按下前选中态，先于 clickSelect 捕获——单击改名前提「先选中
    // 再单击」（三轮用户口径）：改选那一次按下永远不算「已选项裸按」
    armRowDrag(e, entry, inSel);
  }

  /** V3 原生拖拽：左键按下位移 ≥5px 触发 OLE DoDragDrop（拖出窗口/窗格间同管线）。
   *  路径在触发时刻解析：拖已选集合或该行。Explorer 惯例（2026-11-01 修复多选
   *  拖动丢选中）：裸按在已选项上 = 「待定单击」——mousedown 不改选中，成拖则
   *  整组带走，原地松开（未成拖）才收敛为单选；松开裁决加单击改名（2026-12-10
   *  用户需求，features.md §2.11）：命中名称区且非双击第二下 = 起延迟计时器，
   *  双击窗（RENAME_DELAY_MS）无后续按下才进编辑态（Win32 ListView 同款，
   *  双击永远优先开项——二轮用户反馈「双击文件夹会失败」修正）。
   *  wasSelected = 按下前选中态（三轮用户口径「单击改名的前提是需要先选中
   *  这个文件，再单击」）：pendingClick 只认按下前已选项，未选项的首击（那
   *  一次改选按下）永不触发改名。 */
  function armRowDrag(e: React.MouseEvent, entry: FileEntry, wasSelected: boolean) {
    if (e.button !== 0) return;
    // 哨兵行不可拖出（盘符/回收站 $R 记录）：startDrag 会把 "C:\" /
    // "::{…}" 发给后端拖放引擎，拖回任何窗格都是「源不存在」失败回执
    // （2026-11-28 二轮：拖拽源侧补齐与删除/重命名同口径的守卫）
    if (isThisPc || isRecycleBin) return;
    // 置顶排序（2026-12-12 用户需求「置顶后能自己随意调整置顶文件间的
    // 顺序」）：图钉握把（.np-pin-mark）起拖 = 置顶组内重排会话；行体起拖
    // 仍走 OLE 拖出，语义零变化
    if (
      (e.target as HTMLElement).closest?.(".np-pin-mark") &&
      pinnedSet.has(entry.path.toLowerCase())
    ) {
      startPinnedReorderDrag(e, entry);
      return;
    }
    const startX = e.clientX;
    const startY = e.clientY;
    const pendingClick = !e.ctrlKey && !e.shiftKey && wasSelected;
    // 单击改名手势（Explorer 同款）：按下前已选项裸按名称区松开 = 行内编辑态。
    // e.detail>1 = 系统双击阈值内的第二下按下（首击选中后的快速第二击此时也是
    // 「已选项」）——不改名，交回 dblclick 打开；双击节奏语义归浏览器判定，
    // 不自造计时器
    const onNameArea = !!(e.target as HTMLElement).closest(".np-namearea");
    const clickSeq = e.detail;
    let started = false;
    const onMove = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
      started = true;
      cleanup();
      const now = usePanes.getState().tabs[tabId];
      const sel = now?.selected ?? [];
      const paths = sel.includes(entry.path) ? selectedPaths() : [entry.path];
      api
        .startDrag(paths)
        .then((effect) => {
          if (effect !== "none") usePanes.getState().bumpRefresh(tabId);
        })
        .catch((err) => useUi.getState().toast(String(err), "error"));
    };
    const onUp = () => {
      cleanup();
      if (!started && pendingClick) {
        clickSelect(e, entry);
        // 单击改名延迟裁决（Win32 ListView 同款，2026-12-10 二轮用户反馈
        // 「和双击有重叠，双击文件夹会失败」）：名称区松开不立即进编辑态，
        // 等 RENAME_DELAY_MS 双击窗内无后续按下才进——双击的第二下 mousedown
        // 取消计时器、dblclick 兜底取消，双击永远优先开项；detail>1（双击
        // 第二下松开）直接不起计时器。按住拖出（≥5px）已在 started 分支走
        // OLE 拖拽不进裁决，按住未松期间编辑态同样不启动
        if (onNameArea && clickSeq <= 1) {
          renameTimerRef.current = window.setTimeout(() => {
            renameTimerRef.current = null;
            autoEditRef.current = { path: entry.path, at: Date.now() };
            usePanes.getState().setEditing(tabId, entry.path);
          }, sysDoubleClickTime());
        }
      }
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  /** 置顶顺序拖拽（2026-12-12 用户需求「文件置顶后，能自己随意调整置顶文件
   *  间的顺序」）：图钉握把起拖的指针会话——≥5px 起拖挂 reorderAnim 幽灵
   *  胶囊（reflow:false，虚拟列表不做让位），落点 = 置顶行（指针在目标行
   *  视觉中线前/后定 before/after），松手 movePinned 写回 settings.pinnedFiles
   *  （数组序 = 置顶显示序，Rust build_page 按位次排序，fs/sort.rs）+ 软刷
   *  新。落点高亮走指令式 classList（会话内无重渲染，np-pin-drop） */
  function startPinnedReorderDrag(e: React.MouseEvent, entry: FileEntry) {
    const startX = e.clientX;
    const startY = e.clientY;
    let session: ReorderSession | null = null;
    let target: { path: string; before: boolean } | null = null;
    let hlEl: HTMLElement | null = null;
    const clearHl = () => {
      hlEl?.classList.remove("np-pin-drop");
      hlEl = null;
    };
    const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const wrapEl = () =>
      document.querySelector<HTMLElement>(`[data-path="${CSS.escape(entry.path)}"]`)?.closest<HTMLElement>(".np-rows-wrap") ?? null;
    const pinnedEls = (scope: HTMLElement) =>
      Array.from(scope.querySelectorAll<HTMLElement>("[data-path]")).filter(
        (el) => samePath(el.dataset.path ?? "", "") === false && pinnedSet.has((el.dataset.path ?? "").toLowerCase()),
      );
    const onMove = (ev: PointerEvent) => {
      if (!session) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        const srcEl = (ev.target as HTMLElement | null)?.closest?.("[data-path]") as HTMLElement | null;
        const wrap = wrapEl();
        if (!srcEl || !wrap) return;
        // 指针捕获：拖出窗口外松手（pointerup 不派发）导致会话残留的根治
        // （同 Sidebar 收藏夹 / Pane 标签定案）
        try {
          srcEl.setPointerCapture(ev.pointerId);
        } catch {
          /* 合成指针忽略 */
        }
        session = startReorder({
          srcEl,
          containers: [{ el: wrap, rows: () => pinnedEls(wrap) }],
          pointer: { clientX: ev.clientX, clientY: ev.clientY },
          reflow: false,
        });
      }
      const hit = session.move(ev);
      clearHl();
      target = null;
      if (!hit) return;
      const others = pinnedEls(hit.el)
        .map((el) => el.dataset.path!)
        .filter((p) => !samePath(p, entry.path));
      if (!others.length) return;
      if (hit.index >= others.length) {
        // 末尾插槽 = 插到最后一行之后
        target = { path: others[others.length - 1], before: false };
        hlEl = document.querySelector<HTMLElement>(`[data-path="${CSS.escape(others[others.length - 1])}"]`);
      } else {
        const tp = others[hit.index];
        const el = document.querySelector<HTMLElement>(`[data-path="${CSS.escape(tp)}"]`);
        if (!el) return;
        const r = el.getBoundingClientRect();
        target = { path: tp, before: ev.clientY < r.top + r.height / 2 };
        hlEl = el;
      }
      hlEl?.classList.add("np-pin-drop");
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      clearHl();
      const s = session;
      session = null;
      const t = commit ? target : null;
      target = null;
      s?.restore();
      if (!t) return;
      const st = useSettings.getState();
      const next = movePinned(st.pinnedFiles, entry.path, t.path, t.before);
      if (next !== st.pinnedFiles) {
        st.update({ pinnedFiles: next });
        // 即时冲刷并等 save_settings 回执后再软刷新（2026-12-17 用户反馈
        // 「拖动排序后没有立即体现出来，还要刷新一次」）：update 只排 800ms
        // 防抖落盘（update 内并无 settle），不冲刷 = 软刷新的 list_dir 必
        // 读旧序缓存；save_settings 返回前刷新置顶缓存，回执后的 list_dir
        // 必读到新序（与 pinFile 菜单同一契约）
        settlePendingSave().then(() => usePanes.getState().bumpRefresh(tabId));
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  /** 框选多选（rubber band）：列表空白处按住左键拖拽，带内可见行实时选中。
   *  命中判定取可见行真实矩形（对 CSS 间距零假设）；Ctrl 拖 = 在原选中上累加；
   *  指针贴近上下缘自动滚动（内容坐标锚定，带随内容滚动不漂移）。
   *  2026-12-16 大目录性能三件套：mousemove → rAF 合帧（高轮询鼠标 125Hz+
   *  事件流压到每帧一次）；矩形指令式 style（不进 React 状态，拖选零重渲染）；
   *  选中无变化帧跳过 setSelected（静止/缓移不再整表重渲染） */
  function startMarquee(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const sc = e.currentTarget;
    if ((e.target as HTMLElement).closest(".np-row")) return; // 行内按下 = 点选/拖出
    const scRect = sc.getBoundingClientRect();
    if (e.clientX - scRect.left >= sc.clientWidth) return; // 竖向滚动条
    // 空白按下时若重命名进行中：先主动失焦提交——下方 preventDefault 会拦掉
    // 浏览器默认的焦点转移，onBlur 不触发，重命名模式就退不出去
    sc.querySelector<HTMLInputElement>(".np-rename")?.blur();
    cancelPendingRename(); // 空白起手框选同样让位双击窗内的未决单击改名
    e.preventDefault();
    const inner = innerRef.current?.getBoundingClientRect();
    if (!inner) return;
    const uiNow = usePanes.getState().tabs[tabId];
    const additive = e.ctrlKey;
    bandRef.current = {
      base: additive ? (uiNow?.selected ?? []) : [],
      additive,
      anchor: additive ? (uiNow?.anchor ?? null) : null,
      x1: e.clientX - inner.left,
      y1: e.clientY - inner.top,
    };
    if (!additive) usePanes.getState().setSelected(tabId, [], null);

    let rafId = 0;
    let lastEv: MouseEvent | null = null;
    let lastSel: string[] | null = null; // 上一帧下发结果（同帧恒等跳过下发）
    let lastAnchor: string | null = null;
    const applyMove = (ev: MouseEvent) => {
      const b = bandRef.current;
      const innerNow = innerRef.current?.getBoundingClientRect();
      const scNow = scrollRef.current;
      if (!b || !innerNow || !scNow) return;
      // 指针贴近上下缘：自动滚动（先滚再取坐标，带与命中同步滚动后的内容）
      const scb = scNow.getBoundingClientRect();
      if (ev.clientY < scb.top + 28) scNow.scrollTop -= 14;
      else if (ev.clientY > scb.bottom - 28) scNow.scrollTop += 14;
      const x2 = ev.clientX - innerNow.left;
      const y2 = ev.clientY - innerNow.top;
      const rect = {
        left: Math.min(b.x1, x2),
        top: Math.min(b.y1, y2),
        width: Math.abs(x2 - b.x1),
        height: Math.abs(y2 - b.y1),
      };
      // 带矩形（视口坐标）与可见行矩形求交
      const bandView = {
        left: rect.left + innerNow.left,
        right: rect.left + rect.width + innerNow.left,
        top: rect.top + innerNow.top,
        bottom: rect.top + rect.height + innerNow.top,
      };
      const paths: string[] = [];
      scNow.querySelectorAll<HTMLElement>(".np-row[data-idx]").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (!rectsIntersect(r, bandView)) return;
        const en = entryAt(Number(el.dataset.idx));
        if (en) paths.push(en.path);
      });
      const merged = b.additive ? [...new Set([...b.base, ...paths])] : paths;
      const anchor = b.additive ? b.anchor : (paths[0] ?? null);
      // 选中无变化帧跳过：静止或 1px 内抖动不再下发（anchor 未变可安全略过）
      const unchanged =
        lastSel !== null &&
        lastSel.length === merged.length &&
        lastAnchor === anchor &&
        lastSel.every((p, i) => p === merged[i]);
      if (!unchanged) {
        lastSel = merged;
        lastAnchor = anchor;
        usePanes.getState().setSelected(tabId, merged, anchor);
      }
      // 矩形指令式跟手（每帧必有位移，直接写 style 不触发渲染）
      const el = bandElRef.current;
      if (el) {
        el.style.display = "block";
        el.style.left = `${rect.left}px`;
        el.style.top = `${rect.top}px`;
        el.style.width = `${rect.width}px`;
        el.style.height = `${rect.height}px`;
      }
    };
    const onMove = (ev: MouseEvent) => {
      lastEv = ev;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (lastEv && bandRef.current) applyMove(lastEv);
      });
    };
    const onUp = () => {
      bandRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      const el = bandElRef.current;
      if (el) el.style.display = "none";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  /** 双轨右键菜单：Shift+右键 = 系统原生 IContextMenu（§3.3），否则自绘 */
  function openRowMenu(e: React.MouseEvent, entry: FileEntry) {
    // 重命名框内右键 = 浏览器原生文本编辑菜单（剪切/复制/粘贴），不出文件菜单
    if ((e.target as HTMLElement).closest(".np-rename")) return;
    e.preventDefault();
    const now = usePanes.getState().tabs[tabId];
    const sel = now?.selected ?? [];
    const multi = sel.includes(entry.path);
    const paths = multi ? selectedPaths() : [entry.path];
    if (e.shiftKey) {
      api.showContextMenu(paths).catch((err) => useUi.getState().toast(String(err), "error"));
      return;
    }
    if (!multi) usePanes.getState().setSelected(tabId, [entry.path], entry.path);
    useUi.getState().openMenu(rowMenuItems(entry), e.clientX, e.clientY);
  }

  function toggleSort(key: SortKey) {
    if (colDragClickGuard()) return; // 列宽拖拽结束的误触 click 不切换排序
    usePanes
      .getState()
      .setSort(tabId, {
        key,
        dir: sort.key === key && sort.dir === "asc" ? "desc" : "asc",
      });
  }

  const forceBump = () => {
    forceRef.current = true;
    usePanes.getState().bumpRefresh(tabId);
  };

  /** Ctrl+Shift+C / X 与右键"复制/移动到窗格"共用：传输到目标窗格当前目录。
   *  目标 = 每窗格记忆的上次对侧（未记忆回落 DFS 序首个其他窗格），成功发起
   *  后写入记忆，下一次快捷键直达同一目标 */
  function transferToPane(move: boolean) {
    const layout = useLayout.getState();
    const targetId = layout.paneTargetOf(paneId);
    if (!targetId) {
      useUi.getState().toast(t("没有其他窗格可作目标"), "error");
      return;
    }
    const target = layout.tree
      ? dfsPanes(layout.tree).find((p) => p.id === targetId)
      : undefined;
    const dest = target?.tabs[target.activeTab]?.path;
    if (!dest || dest === THIS_PC) {
      useUi.getState().toast(t("目标窗格在「此电脑」页，请先进入一个文件夹"), "error");
      return;
    }
    const paths = selectedPaths();
    if (!paths.length) {
      useUi.getState().toast(t("未选中任何项"), "error");
      return;
    }
    layout.setPaneTarget(paneId, targetId);
    void transfer(paths, dest, move ? "move" : "copy");
  }

  /** 内置功能执行器：key → 菜单项（闭包持有当前列表上下文；注册表在 lib/menuCommands） */
  function builtinMenuItem(key: string, sel: FileEntry[]): MenuItem | null {
    const entry0 = sel[0];
    const layout = useLayout.getState();
    switch (key) {
      case "palette":
        // 功能库面板（2026-11-12 入库为普通功能）：锚位 = 当前右键菜单落点。
        // 仅右键菜单路径走此执行器——工具栏入口在 Pane 侧按按钮锚位直开
        return {
          label: t("功能库…"),
          action: () => {
            const m = useUi.getState().menu;
            useUi.getState().openPalette({ x: m?.x ?? 0, y: m?.y ?? 0, tabId, sel });
          },
        };
      case "open":
        // 多选全开（2026-12-14 用户需求）：与 Enter 键同语义（2026-11-06 定案
        // Explorer 同款）——文件逐个调默认程序打开；文件夹逐个导航（多夹连续
        // 导航到最后一项，窗格内导航语义只有「一个当前目录」）。功能库面板与
        // 右键菜单共用本执行器，行为随此对齐
        return { label: t("打开"), action: () => { for (const e of sel) openEntry(e); } };
      case "openTab":
        return {
          label: t("在新标签打开"),
          action: () => {
            const paneId = layout.activePaneId;
            if (paneId) useLayout.getState().newTab(paneId, entry0.path);
          },
        };
      case "rename":
        // 哨兵行（盘符 / 回收站 $R 记录）不可重命名/剪切/删除：菜单整条隐藏，
        // 与键盘路径 onDelete/onRename 拦截同口径（2026-11-27 审查修复）
        if (isRecycleBin || isThisPc) return null;
        return { label: t("重命名"), action: () => usePanes.getState().setEditing(tabId, entry0.path) };
      case "delete":
        if (isRecycleBin || isThisPc) return null;
        return {
          label: t("删除"),
          danger: true,
          action: () => deletePaths(selectedPaths(), confirmDelete),
        };
      case "deletePerm":
        if (isRecycleBin || isThisPc) return null;
        return {
          label: t("永久删除"),
          danger: true,
          action: () => void deletePaths(selectedPaths(), true, true),
        };
      case "properties":
        // 多选聚合属性（Explorer 口径）：>1 项传 entries 走聚合面板
        return {
          label: t("属性"),
          action: () =>
            useUi.getState().openDialog(
              sel.length > 1
                ? { type: "properties", entries: sel, freeBytes: free ?? undefined }
                : { type: "properties", entry: entry0, freeBytes: free ?? undefined },
            ),
        };
      case "cut":
        if (isRecycleBin || isThisPc) return null;
        return { label: t("剪切"), action: () => useClipboard.getState().set("cut", selectedPaths()) };
      case "copy":
        return { label: t("复制"), action: () => useClipboard.getState().set("copy", selectedPaths()) };
      case "paste":
        return { label: t("粘贴"), action: () => void doPaste() };
      case "pinFile": {
        // 全局置顶（2026-12-08）：多选整批置顶/取消；已置顶整批取消（标签随态）。
        // 落盘即时冲刷（togglePinned 返回 save_settings 回执）→ Rust 缓存随
        // save_settings 刷新 → 回执后的软刷新按置顶优先重排（时序契约见 ipc.ts；
        // 2026-12-17 前不等回执就刷新 = 两条 IPC 并发，list_dir 可能先到读旧序）
        if (isRecycleBin || isThisPc) return null;
        const st = useSettings.getState();
        const pinned = st.pinnedFiles.some((p) =>
          p.toLowerCase() === entry0.path.toLowerCase(),
        );
        return {
          label: pinned ? t("取消置顶") : t("置顶"),
          action: () => {
            const paths = selectedPaths();
            st
              .togglePinned(paths.length ? paths : [entry0.path])
              .then(() => usePanes.getState().bumpRefresh(tabId));
          },
        };
      }
      case "copyPath": {
        // 空白处右键 = 复制当前目录路径
        const text = sel.length ? selectedPaths().join("\n") : path;
        return {
          label: sel.length ? t("复制路径") : t("复制当前目录路径"),
          action: () => copyText(text, t(t("路径已复制"))),
        };
      }
      case "copyName":
        return {
          label: t("复制名称"),
          action: () => copyText(sel.map((e2) => e2.name).join("\n"), t("名称已复制")),
        };
      case "copyNameStem":
        return {
          label: t("复制名称（无扩展名）"),
          action: () =>
            copyText(sel.map((e2) => stemOf(e2.name)).join("\n"), t("名称已复制")),
        };
      // 复制路径变体（2026-11-09，对标 XYplorer/TC 多格式复制）：
      // 空白处右键 = 当前目录路径的各格式变体
      case "copyPathVariants": {
        const items = sel.length ? selectedPaths() : [path];
        return {
          label: sel.length ? t("复制路径变体") : t("复制路径变体"),
          sub: [
            {
              label: t("复制为正斜杠路径"),
              action: () =>
                copyText(items.map(toForwardSlash).join("\n"), t("路径已复制")),
            },
            {
              label: t("复制为带引号路径"),
              action: () => copyText(items.map(toQuoted).join("\n"), t("路径已复制")),
            },
            {
              label: t("复制为扩展长路径（\\\\?\\）"),
              action: () =>
                copyText(items.map(toExtendedLength).join("\n"), t("路径已复制")),
            },
            {
              label: t("复制相对路径（相对当前目录）"),
              action: () => {
                const texts = items.map((p2) => relativeTo(p2, path) ?? p2);
                copyText(texts.join("\n"), t("路径已复制"));
              },
            },
            {
              label: t("复制所在文件夹路径"),
              action: () => {
                const texts = sel.length
                  ? [...new Set(sel.map((e2) => parentPath(e2.path) ?? path))]
                  : [path];
                copyText(texts.join("\n"), t("路径已复制"));
              },
            },
          ],
        };
      }
      case "copyToPane":
      case "moveToPane": {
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
        const label =
          key === "copyToPane" ? t("复制到窗格") : t("移动到窗格");
        if (!others.length) return { label, disabled: true };
        return {
          label,
          sub: others.map((o) => ({
            label: o.label,
            action: () => {
              // 子菜单点选即记忆为目标窗格：Ctrl+Shift+C/X 下次直达此处
              if (layout.activePaneId) {
                useLayout.getState().setPaneTarget(layout.activePaneId, o.paneId);
              }
              void transfer(selectedPaths(), o.path, key === "copyToPane" ? "copy" : "move");
            },
          })),
        };
      }
      case "colorTag":
        return {
          label: t("颜色标记"),
          sub: [
            ...TAG_COLORS.map((c) => ({
              label: c.label,
              action: () => useSettings.getState().setTagged(entry0.path, c.key),
            })),
            { sep: true },
            {
              label: t("清除标记"),
              action: () => useSettings.getState().setTagged(entry0.path, null),
            },
          ],
        };
      case "addFavorite": {
        const paths = selectedPaths();
        return {
          label: t("添加到收藏夹"),
          action: () => {
            const st = useSettings.getState();
            for (const p of paths) st.addFavorite(p);
            useUi.getState().toast(t("已加入收藏"));
          },
        };
      }
      case "shelfAdd": {
        const paths = selectedPaths();
        return {
          label: t("添加到暂存区"),
          action: () => {
            const added = useSettings.getState().addShelf(paths);
            useUi.getState().toast(
              added
                ? t("已暂存 {n} 项", { n: added })
                : t("这些项已在暂存区（或暂存区已满）"),
            );
          },
        };
      }
      case "sysMenu":
        return {
          label: t("更多系统选项（Shift+右键）"),
          action: () => {
            // 系统二级菜单锚定自定义菜单的呼出点（Explorer「显示更多选项」同
            // 惯例：二级菜单出现在最初右键处，而非「更多系统选项」菜单项位置
            // ——自定义菜单条目多、sysMenu 驻尾部，项位离文件可达数百 px）
            const at = useUi.getState().menu;
            api
              .showContextMenu(selectedPaths(), at?.x, at?.y)
              .catch((err) => useUi.getState().toast(String(err), "error"));
          },
        };
      case "openTerminal": {
        // 选中条目 = 其所在目录；空白处 = 当前目录；"此电脑"伪路径无终端可开
        const dir = sel.length ? (parentPath(entry0.path) ?? path) : path;
        return {
          label: t("在终端打开"),
          disabled: dir === THIS_PC,
          action: () =>
            api
              .openTerminal(dir, useSettings.getState().terminal)
              .catch((err) => useUi.getState().toast(String(err), "error")),
        };
      }
      case "pdfMerge":
        return { label: t("合并为 PDF…"), action: () => void mergePdfs(sel, path, "files") };
      case "pdfMergeFolders":
        return {
          label: t("按文件夹合并 PDF…"),
          action: () => void mergePdfs(sel, path, "folders"),
        };
      case "pdfSplit":
        // 参数面板（2026-11-10 参数化）：拆分方式/页数或书签层级/命名规则/子文件夹
        return {
          label: t("PDF 拆分"),
          action: () => {
            void useUi
              .getState()
              .openDialog<PdfSplitOptions & { outDir: string } | null>({
                type: "pdfSplit",
                entry: entry0,
                dir: path,
              })
              .then((opts) => {
                if (opts) void runPdfSplit(entry0, path, opts);
              });
          },
        };
      case "pdfWatermark":
        return { label: t("PDF 加水印…"), action: () => void watermarkPdfs(sel, path) };
      case "pdfExtract":
        return { label: t("PDF 提取页…"), action: () => void extractPdfPages(entry0, path) };
      case "pdfRemove":
        return { label: t("PDF 删除页…"), action: () => void removePdfPages(entry0, path) };
      case "pdfRotate":
        // 三项口径（2026-11-09 P1：原 4 项中「逆时针 90°」与「270°」数学等效
        // 重复）；统一发顺时针等效度数，Rust 旁写 _旋转<度数>.pdf 与菜单一致
        return {
          label: t("PDF 旋转"),
          sub: [
            { deg: 90, label: t("顺时针 {d}°", { d: 90 }) },
            { deg: 180, label: t("旋转 {d}°", { d: 180 }) },
            { deg: 270, label: t("逆时针 {d}°", { d: 90 }) },
          ].map(({ deg, label }) => ({
            label,
            action: () => void rotatePdf(entry0, deg),
          })),
        };
      case "pdfCompress":
        return { label: t("PDF 轻压缩"), action: () => void compressPdfs(sel, path) };
      case "pdfInsertBlank":
        // 参数面板（2026-11-11）：12 种插入模式 + 指定页码 + 间隔 N
        return { label: t("PDF 插入空白页…"), action: () => void insertBlankPages(sel, path) };
      case "pdfToPng":
        // 前端 pdf.js 渲染（本地任务通道推进度），独立子文件夹/直存两态
        return { label: t("PDF 转图片…"), action: () => void pdfToPngs(sel, path) };
      case "pdfEncrypt":
        // AES-128 + 三权限位（默认全禁止）
        return { label: t("PDF 加密…"), action: () => void encryptPdfs(sel, path) };
      case "pdfDecrypt":
        // 权限密码输入，旁写 _解密.pdf
        return { label: t("PDF 解密…"), action: () => void decryptPdfs(sel, path) };
      case "imgCompress":
        return { label: t("图片压缩…"), action: () => void imgCompress(sel, path) };
      case "imgWatermark":
        return { label: t("图片加水印…"), action: () => void imgWatermark(sel, path) };
      case "imgConvert":
        return { label: t("图片格式转换…"), action: () => void imgConvert(sel, path) };
      case "imgResize":
        return { label: t("图片尺寸调整…"), action: () => void imgResize(sel, path) };
      case "imgMontage":
        return { label: t("宫格拼图…"), action: () => void imgMontage(sel, path) };
      case "officeToPdf":
        return { label: t("转为 PDF…"), action: () => void officeToPdf(sel, path) };
      case "officeClean":
        return { label: t("清理隐私属性"), action: () => void cleanOfficeMeta(sel, path) };
      case "officeToTxt":
        return { label: t("导出文本 TXT"), action: () => void exportOfficeText(sel, path) };
      case "csvConvert":
        return {
          label: t("编码转换"),
          sub: [
            { label: t("转为 UTF-8 BOM（Excel 友好）"), action: () => void convertEncoding(sel, "utf8bom") },
            { label: t("转为 UTF-8"), action: () => void convertEncoding(sel, "utf8") },
            { label: t("转为 GBK"), action: () => void convertEncoding(sel, "gbk") },
          ],
        };
      // 行尾转换（2026-11-09）：字节级重写不改编码，旁写 *_crlf/_lf.ext
      case "eolConvert":
        return {
          label: t("行尾转换"),
          sub: [
            { label: t("转为 CRLF（Windows）"), action: () => void convertEol(sel, "crlf") },
            { label: t("转为 LF（Unix）"), action: () => void convertEol(sel, "lf") },
          ],
        };
      case "csvMerge":
        return { label: t("CSV 合并…"), action: () => void mergeCsvs(sel, path) };
      case "xlsxMerge":
        return { label: t("Excel 合并…"), action: () => void mergeXlsx(sel, path) };
      case "xlsxSplit":
        return { label: t("Excel 拆分…"), action: () => void splitXlsx(sel, path) };
      case "textMerge":
        return { label: t("文本合并…"), action: () => void mergeTexts(sel, path) };
      case "exportList":
        // 参数面板（2026-11-10 五次定案）：穿透/内容筛选/格式/文件名确认后
        // 导出。空白处 = 整个文件夹语境（默认穿透）（「此电脑」页禁用）
        return {
          label: t("导出文件清单"),
          disabled: sel.length === 0 && isThisPc,
          action: () => {
            void useUi
              .getState()
              .openDialog<ExportListingOptions | null>({
                type: "exportListing",
                entries: sel,
                dir: path,
              })
              .then((opts) => {
                if (opts) void runExportListing(sel, path, opts);
              });
          },
        };
      case "batchRename":
        return {
          label: t("批量重命名…"),
          action: () => {
            void useUi
              .getState()
              .openDialog<{ path: string; newName: string }[] | null>({
                type: "batchRename",
                entries: sel,
              })
              .then((plan) => {
                if (plan?.length) void applyRenames(plan, forceBump);
              });
          },
        };
      case "zipHere":
        return { label: t("压缩…"), action: () => void zipEntries(sel, path) };
      case "extractTo":
        return {
          label: t("解压到…"),
          action: () =>
            void (async () => {
              const dest = await pickExtractDestDir();
              if (dest) extractArchivesTo(selectedPaths(), dest);
            })(),
        };
      case "extract":
        return {
          label: t("解压到此处"),
          action: () => void extractArchives(selectedPaths()),
        };
      case "findDuplicates":
        return {
          label: t("查找重复文件"),
          action: () =>
            void useUi
              .getState()
              .openDialog({ type: "duplicates", dir: entry0.path }),
        };
      case "findEmpty":
        return {
          label: t("清理空文件/空文件夹"),
          action: () =>
            void useUi.getState().openDialog({ type: "emptyScan", dir: entry0.path }),
        };
      case "dirSizes":
        return {
          label: t("空间分析"),
          action: () =>
            void useUi.getState().openDialog({ type: "dirsizes", dir: entry0.path }),
        };
      case "compareFiles":
        // 同窗格选 2 文件 = 直接对比；跨窗格 1+1 = 另一侧取其他窗格唯一选中。
        // 都不成立时人话提示（可见性已放行跨窗格路径，防御性兜底）
        return {
          label: t("文件对比"),
          action: () => {
            const cross = crossPaneDiffPair();
            if (sel.length >= 2) {
              const [x, y] = selectedPaths();
              if (x && y) void useUi.getState().openDialog({ type: "fileDiff", a: x, b: y });
            } else if (cross) {
              void useUi
                .getState()
                .openDialog({ type: "fileDiff", a: cross[0], b: cross[1] });
            } else {
              useUi
                .getState()
                .toast(t("选中 2 个文件（或两个窗格各选 1 个）即可对比"), "error");
            }
          },
        };
      case "compareFolders":
        return {
          label: t("文件夹比较"),
          action: () => {
            const [x, y] = selectedPaths();
            if (x && y) void useUi.getState().openDialog({ type: "compare", a: x, b: y });
          },
        };
      case "organizeBy":
        return {
          label: t("按规则归类"),
          sub: [
            { label: t("按扩展名分组"), action: () => void organizeEntries(sel, path, "ext") },
            { label: t("按修改年月分组"), action: () => void organizeEntries(sel, path, "month") },
          ],
        };
      // ── 工具（2026-11-09 功能库「工具」组）──
      case "hashCalc":
        return {
          label: t("计算校验值…"),
          action: () =>
            void useUi.getState().openDialog({ type: "hashCalc", entries: sel }),
        };
      case "hashVerify":
        return {
          label: t("校验核对"),
          action: () =>
            void useUi.getState().openDialog({ type: "hashVerify", path: entry0.path }),
        };
      case "fileTouch":
        return {
          label: t("修改时间与属性…"),
          action: () =>
            void useUi.getState().openDialog({ type: "fileTouch", entries: sel }),
        };
      case "createLink":
        return {
          label: t("创建链接"),
          sub: [
            {
              label: t("创建硬链接（同卷文件）"),
              action: () => void createLinks(sel, true, forceBump),
            },
            {
              label: t("创建符号链接（需管理员或开发者模式）"),
              action: () => void createLinks(sel, false, forceBump),
            },
          ],
        };
      case "fileSplit":
        return {
          label: t("文件分割…"),
          action: () =>
            void useUi.getState().openDialog({ type: "fileSplit", entry: entry0 }),
        };
      case "fileCombine":
        return { label: t("文件合并"), action: () => void combineParts(selectedPaths()) };
      case "newFolder":
        return { label: t("新建文件夹"), action: () => void createFolderInline(path) };
      case "newFile":
        return { label: t("新建文本文件"), action: () => createEntry(path, "file", forceBump) };
      case "newFolders":
        return {
          label: t("批量新建文件夹…"),
          action: () =>
            void createFolders(
              path,
              entries.map((e2) => e2.name),
              forceBump,
            ),
        };
      // 「新建」子菜单：文件夹 + 常用格式（2026-11-12 扩充 CSV/RTF/Python；
      // txt/md/csv/py 为合法空文件 0 字节；docx/xlsx/pptx 由 Rust create_file
      // 落盘最小合法 OOXML 模板、rtf 带规范头——方案 A，2026-11-05 定案，
      // Office/WPS 干净打开不报修复）
      case "new":
        return {
          label: t("新建"),
          sub: (
            [
              ["文件夹", "新建文件夹", "新建文件夹", "dir"],
              ["文本文档", "新建文本文档", "新建文本文档.txt", "file"],
              ["Word 文档", "新建 Word 文档", "新建 Word 文档.docx", "file"],
              ["Excel 工作表", "新建 Excel 工作表", "新建 Excel 工作表.xlsx", "file"],
              ["CSV 表格", "新建 CSV 表格", "新建 CSV 表格.csv", "file"],
              ["PowerPoint 演示文稿", "新建 PowerPoint 演示文稿", "新建 PowerPoint 演示文稿.pptx", "file"],
              ["Markdown 文档", "新建 Markdown 文档", "新建 Markdown 文档.md", "file"],
              ["RTF 富文本", "新建 RTF 富文本", "新建 RTF 富文本.rtf", "file"],
              ["Python 脚本", "新建 Python 脚本", "新建 Python 脚本.py", "file"],
            ] as const
          ).map(([label, title, initial, kind]) => ({
            label: t(label),
            // 文件夹走 Explorer 式内联创建（2026-11-11 用户定案），其余格式仍弹窗；
            // title/initial 一并翻译（EN 界面下新建文件名同为英文，对标 Explorer）
            action: () =>
              kind === "dir"
                ? createFolderInline(path)
                : createEntry(path, kind, forceBump, {
                    title: t(title),
                    initial: t(initial),
                  }),
          })),
        };
      // 预览：与 Space 同语义同路由（openRouted）——停靠模式开窗格右栏，
      // 独立窗模式按选中各开一窗（多选上限 8，2026-12-18），定位到选中项
      case "preview":
        return {
          label: t("预览"),
          action: () => {
            if (entries.length) {
              const selected = usePanes.getState().tabs[tabId]?.selected ?? [];
              usePreview
                .getState()
                .openRouted(entries, pickStartIndex(entries, selected), selected);
            }
          },
        };
      case "refresh":
        return {
          label: t("刷新"),
          action: () => {
            forceRef.current = true;
            usePanes.getState().bumpRefresh(tabId);
          },
        };
      case "selectAll":
        return { label: t("全选"), action: () => selectAll() };
      case "reverseSelect":
        return {
          label: t("反向选择"),
          action: () => {
            void ensureAllLoaded().then((r) => {
              const base = r.ok ? r.entries : entries;
              if (!r.ok && r.reason === "cap") {
                useUi
                  .getState()
                  .toast(t("目录超过 {n} 项，仅反选已加载部分", { n: SELECT_ALL_CAP.toLocaleString() }));
              }
              if (!r.ok && r.reason !== "cap") return; // superseded/failed 静默
              const cur = new Set(selectedPaths());
              const inv = base.filter((e2) => !cur.has(e2.path)).map((e2) => e2.path);
              usePanes.getState().setSelected(tabId, inv, inv[0] ?? null);
            });
          },
        };
      case "groupByDate": {
        // 按日期分组（2027-01-01）：显式切换标签级偏好（随工作区树持久）；
        // 伪页（此电脑/回收站）与搜索结果不支持，整条隐藏
        if (isThisPc || isRecycleBin || searchActive) return null;
        const on = groupOn;
        return {
          label: on ? t("取消按日期分组") : t("按日期分组"),
          action: () => {
            usePanes.getState().setGroupDates(tabId, !on);
          },
        };
      }
      case "toggleHidden": {
        const on = useSettings.getState().showHidden;
        return {
          label: on ? t("隐藏隐藏文件") : t("显示隐藏文件"),
          action: () => {
            const s = useSettings.getState();
            s.update({ showHidden: !s.showHidden });
          },
        };
      }
      default:
        return null;
    }
  }

  /** 规范驱动菜单（settings.menuEntries）：按区域 + 条件过滤，分割线整形 */
  function specMenuItems(area: MenuArea, sel: FileEntry[]): MenuItem[] {
    const items: MenuItem[] = [];
    const s = useSettings.getState();
    for (const en of s.menuEntries) {
      // "both" = 不限位置（仍受功能能力位 supportsSel/supportsBlank 约束）
      if (en.area !== area && en.area !== "both") continue;
      if (en.kind === "sep") {
        if (items.length && !items[items.length - 1].sep) items.push({ sep: true });
        continue;
      }
      if (en.kind !== "builtin") continue; // custom 条目已随命令模板下线剔除（防御性跳过）
      const fn = builtinByKey(en.id.slice("builtin:".length));
      if (!fn) continue;
      if (area === "blank" && !fn.supportsBlank) continue;
      if (area === "sel" && !fn.supportsSel) continue;
      if (!entryVisible(en.cond, area, area === "sel" ? sel : null)
        // 文件对比特例（2026-12-16 §3.3）：跨窗格 1+1（本窗格 1 文件 + 恰好
        // 一个其他窗格 1 文件）同样可见——cond 体系只表达本窗格选中条件
        && !(en.id === "builtin:compareFiles" && area === "sel" && crossPaneDiffPair() !== null)
      ) continue;
      const mi = builtinMenuItem(fn.key, sel);
      if (mi) items.push(mi);
    }
    while (items.length && items[0].sep) items.shift();
    while (items.length && items[items.length - 1].sep) items.pop();
    // 固定尾项（2026-10-15 定案）：「编辑菜单…」不属 menuEntries 存储、不可配置，
    // 任何配置/条件下恒在且排最后，直达右键菜单编辑页。
    // 「功能库…」2026-11-12 起入库为普通功能（builtin:palette）：默认布局
    // 尾段自带，可配置/可移除，不再固定注入
    if (items.length && !items[items.length - 1].sep) items.push({ sep: true });
    items.push({
      label: t("编辑菜单…"),
      action: () => useUi.getState().openMenuPage(),
    });
    return items;
  }

  function rowMenuItems(entry: FileEntry): MenuItem[] {
    // 回收站页：还原 / 永久删除（按选中集批量；右键行不在选中集时单行）
    if (isRecycleBin) {
      const nowSel = usePanes.getState().tabs[tabId]?.selected ?? [];
      const targets = (
        nowSel.includes(entry.path) ? selectedEntries() : [entry]
      )
        .map((e) => rbMeta.get(e.path))
        .filter((e): e is RecycleEntry => !!e);
      return [
        {
          label: t("还原"),
          disabled: targets.length === 0,
          action: () => recycleRestore(targets),
        },
        { sep: true },
        {
          label: t("永久删除"),
          disabled: targets.length === 0,
          danger: true,
          action: () => void recycleDelete(targets),
        },
      ];
    }
    const nowSel = usePanes.getState().tabs[tabId]?.selected ?? [];
    const sel = nowSel.includes(entry.path) ? selectedEntries() : [entry];
    const items = specMenuItems("sel", sel);
    // 云同步根目录内（2026-12-10）：cfapi 占位项右键「离线保存/释放空间」——
    // 仅联机项可离线保存（PINNED，客户端下载并常驻=始终保留）、本地项与
    // 已固定项可释放空间（UNPINNED，内容回收云端留占位）；属性存储无值
    // （普通文件）不出项。混选时两项都出、各自只作用于匹配子集
    if (cloudDir && !searchActive) {
      const cloudTargets = sel.filter((e) => e.attrs.cloudState != null);
      if (cloudTargets.length) {
        const onlyOf = (sts: ("cloudOnly" | "local" | "pinned")[]) =>
          cloudTargets
            .filter((e) => sts.includes(e.attrs.cloudState as "cloudOnly" | "local" | "pinned"))
            .map((e) => e.path);
        const hasCloudOnly = cloudTargets.some((e) => e.attrs.cloudState === "cloudOnly");
        const hasLocal = cloudTargets.some((e) => e.attrs.cloudState === "local");
        const hasPinned = cloudTargets.some((e) => e.attrs.cloudState === "pinned");
        items.push({ sep: true });
        if (hasCloudOnly) {
          items.push({
            label: t("离线保存"),
            action: () => void cloudSetPin(onlyOf(["cloudOnly"]), true),
          });
        }
        if (hasLocal) {
          // 本地可用项同样可固定为始终保留（Explorer 同款双项语义）
          items.push({
            label: t("离线保存"),
            action: () => void cloudSetPin(onlyOf(["local"]), true),
          });
        }
        if (hasLocal || hasPinned) {
          items.push({
            label: t("释放空间"),
            action: () => void cloudSetPin(onlyOf(["local", "pinned"]), false),
          });
        }
      }
    }
    return items;
  }

  /** 云占位项 pin 批量设置：回执 toast（含失败首因）+ 刷新翻状态 */
  function cloudSetPin(paths: string[], pinned: boolean) {
    void api
      .cloudSetPin(paths, pinned)
      .then((r) => {
        const fail = r.failed.length
          ? t("· {n} 项失败：{first}", { n: r.failed.length, first: r.failed[0] })
          : "";
        useUi
          .getState()
          .toast(
            (pinned
              ? t("已离线保存 {n} 项，客户端下载中", { n: r.ok })
              : t("已释放 {n} 项的空间", { n: r.ok })) + (fail ? ` ${fail}` : ""),
            r.failed.length ? "error" : undefined,
          );
        usePanes.getState().bumpRefresh(tabId);
      })
      .catch((e) => useUi.getState().toast(String(e), "error"));
  }

  function blankMenuItems(): MenuItem[] {
    return specMenuItems("blank", []);
  }

  async function doPaste() {
    // 系统剪贴板为准（2026-11-06 修复）：旧逻辑「缓存有值就直接用」导致
    // 外部（Explorer）复制的新内容被应用内旧缓存压过——桌面复制 A、窗格
    // 粘贴出的却是之前在窗格复制的 B。粘贴前读系统 CF_HDROP 比对：
    // 与缓存同一集合 → 用缓存（cut/copy 语义准确 + cut 后清缓存）；
    // 不一致 → 外部已换内容，以系统为准（cut 判定走 Preferred DropEffect）；
    // 系统读不到（剪贴板被占用等）→ 回落缓存
    const cur = useClipboard.getState().clip;
    const sys = await api.getClipboardFiles().catch(() => null);
    let mode: "copy" | "cut";
    let paths: string[];
    if (sys?.paths.length) {
      if (cur && samePathList(sys.paths, cur.paths)) {
        mode = cur.mode;
        paths = cur.paths;
      } else {
        mode = sys.cut ? "cut" : "copy";
        paths = sys.paths;
        useClipboard.getState().setInternal({ mode, paths, fromSystem: true });
      }
    } else if (cur) {
      mode = cur.mode;
      paths = cur.paths;
    } else {
      useUi.getState().toast(t("剪贴板里没有文件"), "error");
      return;
    }
    // 用户取消冲突框 / 落点拒绝（false）= 本次粘贴未发生：cut 缓存与系统
    // CF_HDROP 一并保留，剪切内容不丢（2026-11-28 二轮——此前无条件 clear
    // 会把取消后的剪切彻底清掉）
    const okToClear = await transfer(paths, path, mode === "copy" ? "copy" : "move");
    if (mode === "cut" && okToClear) useClipboard.getState().clear();
  }

  /** 新建文件夹（2026-11-11 用户定案改 Explorer 式）：乐观插入 + 行内重命名，
   *  编排收敛在 operations.createFolderInline（Pane 工具栏入口同款，点击到
   *  出现零延迟） */
  const createFolderInline = (dir: string) =>
    void createFolderInlineOp(
      dir,
      entries.map((e) => e.name),
      tabId,
    );

  /** 返回 true = 提交完成（含放弃原名）/ false = 失败（编辑保留）。Tab 跳转
   *  据此决定是否把编辑切到下一个：提交是异步的，先切后关会把目标编辑态
   *  竞态关掉（2026-11-28 二轮回归修复——setEditing(null) 移到 await 后与
   *  Tab 分支的 setEditing(next) 形成先后倒置） */
  async function commitRename(entry: FileEntry, newName: string): Promise<boolean> {
    // 编辑态归属守卫：收框前核对本条目仍是编辑目标——单击改名链路的失焦提交
    // 是异步的（A 名区改名中点已选 B 名区：blur 提交 A 与 mouseup setEditing(B)
    // 竞态），无守卫会把 B 的新编辑框关掉（2026-12-10，features.md §2.11）
    const stillEditing = () => usePanes.getState().tabs[tabId]?.editing === entry.path;
    // 失败保编辑（2026-11-27 审查修复）：非法名 / 后端失败不再关闭输入框——
    // 用户留在编辑态改错（Explorer 惯例），而不是 toast 后重打全名。
    // 空值 / 未变化 = 视为放弃（失焦提交原名），收编辑框并解除新建登记
    if (!newName || newName === entry.name) {
      commitNewEntry(entry.path);
      if (stillEditing()) usePanes.getState().setEditing(tabId, null);
      return true;
    }
    if (!isValidName(newName)) {
      useUi.getState().toast(t("名称含非法字符或为 Windows 保留名"), "error");
      return false;
    }
    try {
      await api.renameItem(entry.path, newName);
      commitNewEntry(entry.path);
      if (stillEditing()) usePanes.getState().setEditing(tabId, null);
      // 重命名可逆：撤销 = 改回原名（Ctrl+Z；单条也走批量结构）
      const parent = parentPath(entry.path);
      if (parent) {
        useUndo.getState().push({
          kind: "rename",
          ops: [{ from: entry.path, to: joinPath(parent, newName) }],
        });
      }
      // 选中集原地换名（幽灵选中修复）：否则状态条继续显示旧路径、Delete 落空
      usePanes
        .getState()
        .replaceSelection(tabId, entry.path, joinPath(parent ?? "", newName));
      forceBump();
      // 同目录他窗格零防抖同步：仅本窗格刷新会让他窗格等 watcher 全链路
      // （防抖 + 合并窗 + 重扫），主动 bump 250ms 合并窗直达
      const dir = parentPath(entry.path);
      if (dir) usePanes.getState().bumpAffected([dir], { immediate: true });
    } catch (e) {
      useUi.getState().toast(t("重命名失败：{e}", { e: String(e) }), "error");
      return false;
    }
    return true;
  }

  /** 行内重命名 Esc：普通条目 = 收编辑框；新建文件夹 = 取消创建（Explorer
   *  语义——覆盖 createDir 在途与已落盘两个窗口，2026-11-27 审查修复：
   *  此前仅在途窗口生效，createDir 900ms 内完成后 Esc 只退编辑，磁盘留下
   *  「新建文件夹」） */
  function cancelInlineRename() {
    const ui = usePanes.getState().tabs[tabId];
    const editingPath = ui?.editing;
    const pn = ui?.pendingNew;
    usePanes.getState().setEditing(tabId, null);
    if (!editingPath) return;
    if (pn) {
      // 合成行仍在（createDir 在途或软刷新未让位）：登记路径，在途由
      // createFolderInline 落盘返回时删；已落盘（isNewEntry）立即删
      usePanes.getState().setPendingNew(tabId, null);
      cancelPendingNew(pn.path);
      if (isNewEntry(pn.path)) cancelCreatedFolder(pn.path, tabId);
      return;
    }
    // 合成行已让位（createDir 已完成提交）：编辑中的就是新建目录本体
    if (isNewEntry(editingPath)) cancelCreatedFolder(editingPath, tabId);
  }

  // 全局快捷键接入（lib/listRegistry）
  useEffect(
    () =>
      registerList(tabId, {
        onArrow: (dir, extend) => {
          if (!count) return;
          const uiNow = usePanes.getState().tabs[tabId];
          if (!uiNow) return;
          const last = uiNow.selected[uiNow.selected.length - 1];
          const cur = last ? (pathIndex.get(last) ?? -1) : -1;
          const delta =
            dir === "up" ? -perRow : dir === "down" ? perRow : dir === "left" ? -1 : 1;
          const next = Math.min(count - 1, Math.max(0, Math.max(cur, 0) + delta));
          if (extend && uiNow.anchor !== null) {
            selectRange(uiNow.anchor, next);
          } else {
            const en = entryAt(next);
            if (en) usePanes.getState().setSelected(tabId, [en.path], en.path);
            else setPendingFocus(next); // 未加载页：补页到达后补选中（下方 effect）
          }
          virtualizer.scrollToIndex(Math.floor(next / perRow), { align: "auto" });
        },
        onNav: (key, extend) => {
          if (!count) return;
          const uiNow = usePanes.getState().tabs[tabId];
          if (!uiNow) return;
          const last = uiNow.selected[uiNow.selected.length - 1];
          const cur = last ? (pathIndex.get(last) ?? -1) : -1;
          const viewport = scrollRef.current?.clientHeight ?? 0;
          const page = Math.max(1, Math.floor(viewport / rowH) - 1);
          const base = cur < 0 ? 0 : cur;
          const next =
            key === "home"
              ? 0
              : key === "end"
                ? count - 1
                : key === "pageup"
                  ? Math.max(0, base - page)
                  : Math.min(count - 1, base + page);
          if (extend && uiNow.anchor !== null) {
            selectRange(uiNow.anchor, next);
          } else {
            const en = entryAt(next);
            if (en) usePanes.getState().setSelected(tabId, [en.path], en.path);
            else setPendingFocus(next); // 未加载页：补页到达后补选中（下方 effect）
          }
          virtualizer.scrollToIndex(Math.floor(next / perRow), { align: "auto" });
        },
        onEnter: () => {
          // 多选全开（2026-11-06 用户定案，Explorer 同款）：文件逐个调默认
          // 程序打开；文件夹逐个导航（多夹连续导航到最后一项，与 Explorer
          // 连开多窗的可达性等价——窗格内导航语义只有「一个当前目录」）
          for (const entry of selectedEntries()) openEntry(entry);
        },
        onBackspace: () => upRevealInTab(tabId),
        onDelete: (permanent) => {
          // 伪页哨兵行（盘符 / 回收站行）不是可删对象：此电脑页静默拦截 +
          // 回收站页给右键指引（永久删除只走右键，防一键误清）（2026-11-27
          // 审查修复：此前仅挡回收站页，此电脑页 Ctrl+A + Delete 会把
          // deleteItems(["C:\\", …]) 真实发给后端）
          if (isRecycleBin) {
            useUi
              .getState()
              .toast(t("回收站项请用右键「还原 / 永久删除」"));
            return;
          }
          if (isThisPc) {
            useUi.getState().toast(t("系统位置不支持删除"), "error");
            return;
          }
          const paths = selectedPaths();
          if (!paths.length) {
            // 幽灵选中兜底：raw selected 还有残留（状态条已不计入）时清空并
            // 提示，再按 Delete 不再是无声无息
            const raw = usePanes.getState().tabs[tabId]?.selected ?? [];
            if (raw.length) {
              usePanes.getState().setSelected(tabId, [], null);
              useUi.getState().toast(t("选中项已不在当前列表中，已清空选择"));
            }
            return;
          }
          deletePaths(paths, confirmDelete, permanent);
        },
        onRename: () => {
          if (isRecycleBin || isThisPc) return; // 哨兵行不可重命名
          const es = selectedEntries();
          if (es.length === 1) usePanes.getState().setEditing(tabId, es[0].path);
        },
        onProperties: () => {
          const es = selectedEntries();
          if (!es.length) return;
          useUi.getState().openDialog(
            es.length > 1
              ? { type: "properties", entries: es, freeBytes: freeCache.get(path) ?? undefined }
              : { type: "properties", entry: es[0], freeBytes: freeCache.get(path) ?? undefined },
          );
        },
        onContextMenu: () => {
          // 键盘呼出（Shift+F10 / ContextMenu 键）：菜单定位到选中行下方
          const p = usePanes.getState().tabs[tabId]?.selected[0];
          const i = p !== undefined ? pathIndex.get(p) : undefined;
          const en = i !== undefined ? entryAt(i) : undefined;
          if (!en) return;
          const row = scrollRef.current?.querySelector<HTMLElement>(
            `.np-row[data-idx="${i}"]`,
          );
          const rr = row?.getBoundingClientRect();
          const paneR = scrollRef.current?.getBoundingClientRect();
          useUi
            .getState()
            .openMenu(
              rowMenuItems(en),
              rr ? rr.left : (paneR?.left ?? 0) + 80,
              rr ? rr.bottom + 4 : (paneR?.top ?? 0) + 80,
            );
        },
        onSelectAll: selectAll,
        onCopy: (cut) =>
          useClipboard.getState().set(cut ? "cut" : "copy", selectedPaths()),
        onPaste: () => void doPaste(),
        onTransferToPane: (move) => transferToPane(move),
        onRefresh: (force) => {
          if (force) forceRef.current = true;
          // 刷新顺带取消剪切态（2026-12-10 用户需求「点击刷新/F5 后把剪切变淡
          // 的条目恢复正常颜色」）：仅 cut 清（连系统剪贴板——不清则 Ctrl+V 仍
          // 会暗移动，与已恢复常色的行自相矛盾）；copy 剪贴板不淡显、不受扰。
          // 挂在 onRefresh 单漏斗 = 工具栏刷新钮 / F5 / 右键刷新同口径；
          // watcher 自动软刷新走 bumpRefresh 不经此处，不打断用户剪切
          useClipboard.getState().clearIfCut();
          usePanes.getState().bumpRefresh(tabId, force ? "manual-force" : "manual");
        },
        onNewFolder: () => void createFolderInline(path),
        // selected 实时读 store（依赖数组不含 selected，闭包值会在鼠标改选后过期）
        getSnapshot: () => ({
          entries,
          selected: usePanes.getState().tabs[tabId]?.selected ?? [],
        }),
        revealEntry: (p) => {
          const i = pathIndex.get(p);
          if (i === undefined) {
            // 目标不在已加载页（新标签首页未到 / 大目录靠后条目）：先置选，再挂起
            // ——序号查询、翻页、到达后复置选中与滚动都由挂起定位 effect 接手。
            // 目标不属于当前目录 = 处理器闭包仍是换目录前的旧代，忽略
            if (normKey(parentPath(p) ?? "") !== normKey(path)) return;
            const sel = usePanes.getState().tabs[tabId]?.selected ?? [];
            if (!sel.includes(p)) usePanes.getState().setSelected(tabId, [p], p);
            pendingRevealRef.current = {
              path: p,
              select: true,
              selectPaths: sel.includes(p) ? sel : [p],
              index: null,
            };
            setRevealTick((x) => x + 1);
            return;
          }
          usePanes.getState().setSelected(tabId, [p], p);
          virtualizer.scrollToIndex(Math.floor(i / perRow), { align: "auto" });
        },
        // 定制工具栏：任意内置功能按当前选中上下文解析执行项
        builtinMenuItem: (key, sel) => builtinMenuItem(key, sel),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tabId, count, perRow, entries, pages, drives, confirmDelete, path],
  );

  // 选中统计（2026-11-03 方案 B）：多选 = 数量+大小+类型 Top2；单选 = 行内属性条
  const stats = useMemo(() => selStats(selected, entries), [selected, entries]);

  // 状态条计数 = 当前视图命中的选中（2026-11-27 幽灵选中修复）：已删除 /
  // 被过滤出视图的路径不再计入「选中 N 项」，与 Delete 的实际作用域
  // （selectedPaths() = selected ∩ entries）保持一致。命中判定复用
  // pathIndex（2026-12-16：不再每次重建全量路径 Set——万级条目 × 每次改选
  // 少付一次 O(n) Set 构造）
  const visibleSelCount = useMemo(() => {
    if (!selected.length) return 0;
    let n = 0;
    for (const p of selected) if (pathIndex.has(p)) n += 1;
    return n;
  }, [selected, pathIndex]);

  const sortArrow = (key: SortKey) =>
    sort.key === key ? (sort.dir === "asc" ? " ↑" : " ↓") : "";

  /** 搜索结果"位置"列：搜索根以下的相对父目录 */
  const relDirOf = (entry: FileEntry): string => {
    const parent = parentPath(entry.path);
    if (!parent) return entry.path;
    if (parent.toLowerCase() === path.toLowerCase()) return ".";
    return parent.toLowerCase().startsWith(path.toLowerCase())
      ? parent.slice(path.length + 1)
      : parent;
  };

  // 错误态逃生口（2026-11-06 用户需求）：目录打不开时给两条一键去处——
  // 桌面路径经 getKnownFolder 取真实位置（OneDrive 重定向也正确）
  const goDesktop = () => {
    api
      .getKnownFolder("desktop")
      .then((p) => usePanes.getState().navigate(tabId, p))
      .catch((e) => useUi.getState().toast(String(e), "error"));
  };
  const goThisPc = () => usePanes.getState().navigate(tabId, THIS_PC);

  return (
    <div
      className="np-pane-list relative flex min-h-0 min-w-0 flex-1 flex-col"
      ref={wrapRef}
      style={
        {
          "--np-colw-name": `${colw.name}px`,
          "--np-colw-status": `${colw.status}px`,
          "--np-colw-mtime": `${colw.mtime}px`,
          "--np-colw-type": `${colw.type}px`,
          "--np-colw-size": `${colw.size}px`,
          "--np-colw-loc": `${colw.loc}px`,
        } as CSSProperties
      }
    >
      {/* 列表头（详细信息 / 此电脑列组，§7.5；搜索模式第二列为"位置"）。
          clip 裁掉横向超出卡片的部分；ref + onScroll 同步平移（与行同滚不漂移） */}
      {viewMode === "details" && (
        <div className="np-head-clip">
          <div
            className="np-head"
            ref={headRef}
            style={innerMinW ? { minWidth: innerMinW } : undefined}
          >
          {isThisPc ? (
            <>
              <span className="np-col-name">
                {t("名称")}<ColGrip col="name" ctl={paneCtl} />
              </span>
              <span className="np-col-type">
                {t("类型")}<ColGrip col="type" ctl={paneCtl} />
              </span>
              <span className="np-col-size">
                {t("总大小")}<ColGrip col="size" ctl={paneCtl} />
              </span>
              <span className="np-col-size">
                {t("可用空间")}<ColGrip col="size" ctl={paneCtl} />
              </span>
            </>
          ) : isRecycleBin ? (
            <>
              <span className="np-col-name">
                {t("名称")}<ColGrip col="name" ctl={paneCtl} />
              </span>
              <span className="np-col-loc">
                {t("原位置")}<ColGrip col="loc" ctl={paneCtl} />
              </span>
              <span className="np-col-mtime">
                {t("删除时间")}<ColGrip col="mtime" ctl={paneCtl} />
              </span>
              <span className="np-col-size">
                {t("大小")}<ColGrip col="size" ctl={paneCtl} />
              </span>
            </>
          ) : searchCols ? (
            <>
              <span className="np-col-name">
                {t("名称")}<ColGrip col="name" ctl={paneCtl} />
              </span>
              <span className="np-col-loc">
                {t("位置")}<ColGrip col="loc" ctl={paneCtl} />
              </span>
              <span className="np-col-type">
                {t("类型")}<ColGrip col="type" ctl={paneCtl} />
              </span>
              <span className="np-col-size">
                {t("大小")}<ColGrip col="size" ctl={paneCtl} />
              </span>
            </>
          ) : cloudDir || overlayHasClaims ? (
            <>
              <button className="np-head-c np-col-name" onClick={() => toggleSort("name")}>
                {t("名称")}{sortArrow("name")}
                <ColGrip col="name" ctl={paneCtl} />
              </button>
              {/* 状态列（Explorer 同位：名称 | 状态 | 修改时间）不参与排序 */}
              <span className="np-col-status">
                {t("状态")}<ColGrip col="status" ctl={paneCtl} />
              </span>
              <button className="np-head-c np-col-mtime" onClick={() => toggleSort("mtime")}>
                {t("修改时间")}{sortArrow("mtime")}
                <ColGrip col="mtime" ctl={paneCtl} />
              </button>
              <button className="np-head-c np-col-type" onClick={() => toggleSort("type")}>
                {t("类型")}{sortArrow("type")}
                <ColGrip col="type" ctl={paneCtl} />
              </button>
              <button className="np-head-c np-col-size" onClick={() => toggleSort("size")}>
                {t("大小")}{sortArrow("size")}
                <ColGrip col="size" ctl={paneCtl} />
              </button>
            </>
          ) : (
            <>
              <button className="np-head-c np-col-name" onClick={() => toggleSort("name")}>
                {t("名称")}{sortArrow("name")}
                <ColGrip col="name" ctl={paneCtl} />
              </button>
              <button className="np-head-c np-col-mtime" onClick={() => toggleSort("mtime")}>
                {t("修改时间")}{sortArrow("mtime")}
                <ColGrip col="mtime" ctl={paneCtl} />
              </button>
              <button className="np-head-c np-col-type" onClick={() => toggleSort("type")}>
                {t("类型")}{sortArrow("type")}
                <ColGrip col="type" ctl={paneCtl} />
              </button>
              <button className="np-head-c np-col-size" onClick={() => toggleSort("size")}>
                {t("大小")}{sortArrow("size")}
                <ColGrip col="size" ctl={paneCtl} />
              </button>
            </>
          )}
          </div>
        </div>
      )}

      {/* 列表体（虚拟滚动）——外层 wrap 提供 relative 定位域：拖放徽标锚定
          内容区底部中央（方案 S2 淡染浮标，2026-11-11），不随滚动、不吃拖放 */}
      <div className="np-rows-wrap" role="listbox" aria-multiselectable="true" aria-label={t("文件列表")}>
      <div
        ref={scrollRef}
        className={`np-rows ${viewMode === "details" && contentW > width ? "np-scroll-x" : ""} ${dropHover ? "np-drop-hover" : ""}`}
        /* 视图模式落 data-view（2026-12-26）：蓝图皮肤只给详情视图画明细表行线 */
        data-view={viewMode}
        onScroll={syncHeadX}
        onMouseDown={startMarquee}
        onDoubleClick={(e) => {
          // 双击空白处返回上级（2026-12-14 界面友好度批，TC/OneCommander 惯例）：
          // 与空白框选（mousedown）不冲突——双击是独立的第二手势。仅常规目录
          // 视图生效：此电脑/回收站无上级语义，搜索/过滤是视图态（退出即还原，
          // 导航会丢上下文），加载失败时由空态逃生口承担返回。行上双击 = 打开
          // （行内 onDoubleClick 自己处理，closest 收口），这里天然只收空白；
          // 新建合成行/行内重命名进行中不抢——框选起手已让位改名，双击同理
          if ((e.target as HTMLElement).closest(".np-row")) return;
          if (isThisPc || isRecycleBin || searchActive || filterActive || error) return;
          if (pendingNew || editing) return;
          upRevealInTab(tabId);
        }}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest(".np-row")) return;
          e.preventDefault();
          // Explorer 惯例：右键空白处清空选择（空白菜单针对目录本身）
          usePanes.getState().setSelected(tabId, [], null);
          if (isRecycleBin) {
            useUi
              .getState()
              .openMenu(
                [
                  {
                    label: t("刷新 F5"),
                    action: () => usePanes.getState().bumpRefresh(tabId),
                  },
                  {
                    label: t("清空回收站"),
                    action: () => void recycleEmpty(),
                  },
                ],
                e.clientX,
                e.clientY,
              );
          } else if (isThisPc) {
            useUi
              .getState()
              .openMenu(
                [
                  {
                    label: t("刷新 F5"),
                    action: () => usePanes.getState().bumpRefresh(tabId),
                  },
                  { sep: true },
                  {
                    label: t("编辑菜单…"),
                    action: () => useUi.getState().openMenuPage(),
                  },
                ],
                e.clientX,
                e.clientY,
              );
          } else {
            useUi.getState().openMenu(blankMenuItems(), e.clientX, e.clientY);
          }
        }}
      >
        {error ? (
          <div className="np-list-error">
            <div className="np-list-error-title">
              {t(error.code === "E_NOT_FOUND" ? "文件夹不存在" : "无法打开此位置")}
            </div>
            <div className="np-list-error-path" title={path}>
              {path}
            </div>
            <div className="np-list-error-msg">
              {error.code === "E_NOT_FOUND"
                ? t("可能已被移动、重命名或删除，也可能路径输入有误。")
                : error.code === "E_PERM"
                  ? t("没有访问此位置的权限。")
                  : error.message}
            </div>
            <div className="np-list-error-actions">
              {parentPath(path) && (
                <button
                  className="np-list-error-btn"
                  data-tip={t("返回当前路径的父文件夹")}
                  onClick={() => {
                    const p = parentPath(path);
                    // 上行逃生口同口径锚定出错路径（目录被外部恢复时可直见，2026-12-22）
                    if (p) ascendToInTab(tabId, path, p);
                  }}
                >
                  <AppIcon icon={CornerLeftUp} size={DENSITY.iconSm} />
                  {t("返回上一级")}
                </button>
              )}
              <button
                className="np-list-error-btn"
                data-tip={t("跳转到桌面文件夹")}
                onClick={goDesktop}
              >
                <AppIcon icon={Monitor} size={DENSITY.iconSm} />
                {t("打开桌面")}
              </button>
              <button
                className="np-list-error-btn"
                data-tip={t("跳转到驱动器列表")}
                onClick={goThisPc}
              >
                <AppIcon icon={HardDrive} size={DENSITY.iconSm} />
                {t("打开此电脑")}
              </button>
            </div>
          </div>
        ) : !loaded &&
          count === 0 &&
          !isThisPc &&
          !isRecycleBin &&
          // 搜索终态豁免（2026-12-16）：在途才骨架；终态（含 0 命中）让位
          // 下方空态说明——搜索模式 loaded 恒 false（专用取数通道不回写），
          // 旧门闸让「无结果」永驻骨架动效。防抖窗口（请求未发/结果未清）
          // 仍走骨架，避免抢先闪「没有匹配的结果」
          !(searchActive && !searchBusy && searchRes !== null) ? (
          // 加载骨架屏（2026-12-14 界面友好度批）：换目录/过滤/搜索在途的窗口期
          // 占位，首页到达即让位真实列表（软刷新不清 loaded，不闪骨架；此前的
          // 纯文本「正在加载…」在搜索在途时会被下方空态分支抢先成「没有匹配的
          // 结果」——骨架分支置于空态之前顺带修复）。固定条数纯静态占位 DOM，
          // 不落数据（性能铁律）；形态随当前视图
          <div className={`np-list-skel ${viewMode === "grid" ? "is-grid" : ""}`} aria-hidden="true">
            {viewMode === "grid"
              ? Array.from({ length: SKEL_CELLS }, (_, i) => (
                  <div
                    key={i}
                    className="np-skl-cell"
                    style={{ width: DENSITY.cellWGrid, height: DENSITY.rowHGrid }}
                  >
                    <div className="np-skel-face np-skl-th" />
                    <div className="np-skel-face np-skl-bar np-skl-nm" />
                  </div>
                ))
              : viewMode === "list"
                ? Array.from({ length: SKEL_ROWS }, (_, i) => (
                    <div key={i} className="np-skl-row is-cols3">
                      <div className="np-skel-face np-skl-bar np-skl-nm" />
                      <div className="np-skel-face np-skl-bar np-skl-md" />
                      <div className="np-skel-face np-skl-bar np-skl-nm" />
                    </div>
                  ))
                : Array.from({ length: SKEL_ROWS }, (_, i) => (
                    <div key={i} className="np-skl-row">
                      <div className="np-skel-face np-skl-ic" />
                      <div className="np-skel-face np-skl-bar np-skl-nm" />
                      <div className="np-skel-face np-skl-bar np-skl-md" />
                      <div className="np-skel-face np-skl-bar np-skl-xs" />
                    </div>
                  ))}
          </div>
        ) : count === 0 ? (
          <div className="np-list-empty">
            {isThisPc ? (
              t("正在读取驱动器…")
            ) : isRecycleBin ? (
              t("回收站是空的")
            ) : searchActive ? (
              // 搜索空态（2026-12-16 用户反馈「无结果要有说明」）：图标 +
              // 结论 + 范围说明，与全盘搜索空态同构（np-gsearch-empty 同款
              // 布局基方成员）；范围说明随「子文件夹」开关给出下一步指引
              <div className="np-list-empty-search">
                <AppIcon icon={SearchX} size={DENSITY.iconLg} />
                <span>{t("没有匹配的结果")}</span>
                <span className="np-cell-muted">
                  {searchDeep
                    ? t("已搜索当前目录及子文件夹，试试更换关键词")
                    : t("仅在当前目录搜索，打开「子文件夹」可扩大范围")}
                </span>
              </div>
            ) : filterActive ? (
              t("没有匹配过滤词的条目")
            ) : loaded ? (
              t("此文件夹为空")
            ) : (
              t("正在加载…")
            )}
          </div>
        ) : (
          <div
            key={viewMode}
            ref={innerRef}
            className="relative"
            style={{
              height: virtualizer.getTotalSize(),
              // 自然宽撑开：各列定宽不互压，超出容器由 .np-rows 横向滚动
              minWidth: innerMinW,
            }}
          >
            {/* 框选矩形：常驻节点指令式驱动（display 切换），不走 React 状态
                ——拖选路径零重渲染（np-marquee 语义标记类，cssClasses 白名单） */}
            <div ref={bandElRef} className="np-marquee" style={{ display: "none" }} />
            {rows.map((vrow) => {
              const band = bands[vrow.index];
              if (!band) return null;
              // 组头行带（2027-01-01 日期分组）：全宽行，点击 = 折叠/展开本组
              // （会话级、按目录记忆）；stopPropagation 免被列表空白区框选
              // 起手与双击上行劫持。组头不占条目索引，无 data-idx
              if (band.kind === "hdr") {
                const isCollapsed = collapsedSet.has(band.g);
                return (
                  <div
                    key={vrow.key}
                    className="absolute inset-x-0"
                    style={{ height: vrow.size, transform: `translateY(${vrow.start}px)` }}
                  >
                    <button
                      type="button"
                      className="np-ghdr"
                      aria-expanded={!isCollapsed}
                      aria-label={`${groupLabel(band.g)}${isCollapsed ? t("（已折叠，点击展开）") : t("（点击折叠）")}`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onContextMenu={(e) => e.stopPropagation()}
                      onClick={() => usePanes.getState().toggleGroupCollapsed(path, band.g)}
                    >
                      <AppIcon icon={isCollapsed ? ChevronRight : ChevronDown} size={DENSITY.iconSm} />
                      <span className="np-ghdr-t">{groupLabel(band.g)}</span>
                    </button>
                  </div>
                );
              }
              return (
              <div
                key={vrow.key}
                className="absolute inset-x-0 flex"
                style={{ height: vrow.size, transform: `translateY(${vrow.start}px)` }}
              >
                {band.rows.map((r, col) => {
                  const idx = r.idx;
                  const entry = r.entry;
                  if (!entry) return <div key={col} className="flex-1" />;
                  const sel = selectedSet.has(entry.path);
                  const cut = !!cutPaths?.has(entry.path);
                  const editingThis = editing === entry.path;
                  const tag = tagColorOf(entry);
                  const nameEl = editingThis ? (
                    <input
                      autoFocus
                      defaultValue={entry.name}
                      className="np-rename"
                      spellCheck={false}
                      onFocus={(e) => {
                        // 预选口径 = Explorer 惯例：文件夹没有扩展名概念整名选中
                        // （名字里的「6.0」不是扩展名，与批量重命名 splitName 同口径）；
                        // 文件才按最后一个点选词干，隐藏文件（点在首位）整名
                        const end = entry.isDir ? entry.name.length : stemOf(entry.name).length;
                        e.target.setSelectionRange(0, end);
                      }}
                      onBlur={(e) => commitRename(entry, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter")
                          commitRename(entry, (e.target as HTMLInputElement).value);
                        if (e.key === "Escape") cancelInlineRename();
                        // Tab / Shift+Tab = 提交并跳下一个/上一个文件继续改名
                        // （Explorer 惯例，2026-11-25 用户需求）：非法名不跳、
                        // 原地报错；首尾循环。stopPropagation 防全局 type-ahead
                        // 的 Tab 循环抢键
                        if (e.key === "Tab") {
                          e.preventDefault();
                          e.stopPropagation();
                          const value = (e.target as HTMLInputElement).value;
                          if (!isValidName(value)) {
                            useUi.getState().toast(t("名称含非法字符或为 Windows 保留名"), "error");
                            return;
                          }
                          const cur = pathIndex.get(entry.path) ?? -1;
                          const raw = e.shiftKey ? cur - 1 : cur + 1;
                          const nextIdx = raw < 0 ? count - 1 : raw >= count ? 0 : raw;
                          const next = nextIdx !== cur ? entryAt(nextIdx) : null;
                          // 提交是异步的：先切编辑再等提交返回会把目标编辑态竞态
                          // 关掉（commitRename 内部 setEditing(null)）——改为提交
                          // 成功后再切（失败保编辑不跳，Explorer 同款）
                          void commitRename(entry, value).then((ok) => {
                            if (ok && next) {
                              usePanes.getState().setSelected(tabId, [next.path], next.path);
                              usePanes.getState().setEditing(tabId, next.path);
                            }
                          });
                        }
                      }}
                    />
                  ) : (
                    // np-namearea = 单击改名命中区标记（JS 查询钩子，cssClasses
                    // 白名单）：已选项裸按名称文本松开进编辑态的判定锚点——
                    // 详情视图图钉 / 名称列空白在其外，不算名称区
                    <span
                      className="np-ellipsis np-namearea"
                      style={tag ? { color: `var(--np-tag-${tag})` } : undefined}
                    >
                      {tag && <span className="np-tagdot" style={{ background: `var(--np-tag-${tag})` }} />}
                      <TaName
                        name={entry.name}
                        py={entry.py}
                        isDir={entry.isDir}
                        ta={active && !searching ? typeAhead : null}
                      />
                    </span>
                  );
                  // 置顶图钉（2026-12-08 用户反馈「移到文件名左侧 + 修错位」）：
                  // 行级 flex 子元素（视图三态各自的名称容器前插入），对齐由
                  // flex align-items:center 保证——内联文本流里的 svg 基线对齐
                  // 会把字形顶到行盒上方（实测实锤的错位根因）
                  const pinEl = pinnedSet.has(entry.path.toLowerCase()) ? (
                    <span className="np-pin-mark" data-tip={t("已置顶 · 拖动调整顺序")} role="button" aria-label={t("已置顶，拖动调整顺序")}>
                      <AppIcon icon={Pin} size={DENSITY.iconXs} />
                    </span>
                  ) : null;
                  // 占用锁定徽章（2026-12-11 十九轮，坚果云 Explorer 同款绿勾旁
                  // 黄锁）：attrs.occupied 仅云根分页探测下发，true = 被他进程
                  // 占用（Excel/Word 等）；只与云状态图标同框（Rust 端仅探占位
                  // 项），无文字档（状态列收窄定案的次级修饰语义）。
                  // 二十轮起：处理器认领状态（states 非空）时由提供商自己的
                  // 状态徽章接管（Explorer 同源），本兜底仅无认领时渲染。
                  // 二十三轮起 occupied 读瞬态轮询补丁覆盖值（文件关闭后 2s
                  // 内复探为未占用 → 锁定徽章自动消失，免手动刷新）
                  const ovlStates = overlayBadgeMap[entry.path]?.states ?? [];
                  const ovlReplace = ovlStates.find((s) => s.role === "replace");
                  const ovlAppends = ovlStates.filter((s) => s.role === "append");
                  const occupiedNow = occPatch[entry.path] ?? entry.attrs.occupied;
                  const occupiedEl =
                    occupiedNow && ovlStates.length === 0 ? (
                      <StatusLockIcon size={DENSITY.iconSm} colorVar="--np-icon-lock" />
                    ) : null;
                  // 基础状态图标 + 文字（replace 认领存在时被提供商图标顶替，
                  // 同步瞬态 Explorer 同款仅图标；非云根目录无基础三态，仅
                  // 渲染认领徽章）
                  let statusBase: ReactNode = null;
                  let statusText: string | null = null;
                  if (ovlReplace) {
                    statusBase = statusImg(ovlReplace.id);
                  } else if (cloudDir && entry.attrs.cloudState === "cloudOnly") {
                    statusBase = (
                      <StatusCloudIcon size={DENSITY.iconSm} colorVar="--np-icon-drive" />
                    );
                    statusText = statusTextVisible ? t("仅联机") : null;
                  } else if (cloudDir && entry.attrs.cloudState === "local") {
                    statusBase = (
                      <StatusCircleCheckIcon size={DENSITY.iconSm} colorVar="--np-success" />
                    );
                    statusText = statusTextVisible ? t("本地可用") : null;
                  } else if (cloudDir && entry.attrs.cloudState === "pinned") {
                    statusBase = (
                      <span className="np-pin-badge">
                        <StatusPinCheckIcon />
                      </span>
                    );
                    statusText = statusTextVisible ? t("始终保留") : null;
                  }
                  const showStatusCell = cloudDir
                    ? entry.attrs.cloudState != null || !!ovlReplace
                    : !!ovlReplace || ovlAppends.length > 0;
                  // 本行状态格实际渲染与否（详情视图、普通目录列组——与 showStatusCell
                  // 同源）：状态格已呈现状态的行，文件图标左下角不再叠处理器角标
                  // （2026-12-29 用户定案「左边的文件图标没有必要再叠加一层云状态
                  // 图标」）；非详情视图无状态列、窄窗格状态列让位（index.css 容器
                  // 查询）时角标照旧。2026-12-30 用户机实证修正：首版格子条件多了
                  // cloudDir——非云根目录（云根清单为空的机器 = 全部目录）处理器
                  // 认领把表头顶成「状态」列而格子全空、角标又留在文件图标上；
                  // 现与表头条件（cloudDir || overlayHasClaims）同源，认领徽章进格子
                  const statusCellShown =
                    !searchCols && !isRecycleBin && !isThisPc && showStatusCell;

                  if (viewMode === "details") {
                    return (
                      <div
                        key={col}
                        data-idx={idx}
                        data-path={entry.path}
                        data-dir={entry.isDir ? "1" : undefined}
                        role="option"
                        aria-selected={sel}
                        aria-label={`${entry.name}、${t(typeName(entry.name, entry.isDir), { ext: extOf(entry.name).toUpperCase() })}、${sizeTextOf(entry)}`}
                        className={`np-row ${sel ? "is-sel" : ""} ${cut ? "is-cut" : ""} ${
                          entry.path === dropRowPath ? "is-drop" : ""
                        }`}
                        style={{ width: "fit-content" }}
                        onMouseDown={(e) => rowMouseDown(e, entry)}
                        onDoubleClick={(e) => rowDblClick(e, entry)}
                        onContextMenu={(e) => openRowMenu(e, entry)}
                      >
                        <RowFileIcon
                          entry={entry}
                          isThisPc={isThisPc}
                          isCloud={cloudPaths.has(entry.path)}
                          qaKind={qaKinds.get(entry.path)}
                          realIcons={realIcons}
                          iconMap={iconMap}
                          exts={extMap}
                          statusCell={statusCellShown}
                        />
                        <span className="np-name">{pinEl}{nameEl}</span>
                        {searchCols ? (
                          <>
                            <span className="np-cell-muted np-col-loc">
                              {relDirOf(entry)}
                            </span>
                            <span className="np-cell-muted np-col-type">
                              {t(typeName(entry.name, entry.isDir), {
                                ext: extOf(entry.name).toUpperCase(),
                              })}
                            </span>
                            <span className="np-cell-muted np-col-size">
                              {sizeTextOf(entry)}
                            </span>
                          </>
                        ) : isRecycleBin ? (
                          <>
                            <span
                              className="np-cell-muted np-col-loc np-ellipsis"
                              title={rbMeta.get(entry.path)?.origPath}
                            >
                              {rbMeta.get(entry.path)?.origPath ?? ""}
                            </span>
                            <span className="np-cell-muted np-col-mtime">
                              {formatTime(entry.mtimeMs)}
                            </span>
                            <span className="np-cell-muted np-col-size">
                              {sizeTextOf(entry)}
                            </span>
                          </>
                        ) : !isThisPc ? (
                          <>
                            {statusCellShown && (
                              <span className="np-cell-muted np-col-status">
                                {/* 状态列组合（2026-12-11 二十轮「和资源管理器一样的通道」）：
                                    基础占位状态图标（cloudState 三态）+ 处理器认领徽章
                                    （replace 顶替基础 / append 并排附加，坚果云金锁/蓝
                                    箭头即此）， Explorer 状态列同源同观感 */}
                                {statusBase}
                                {ovlAppends.map((s) => (
                                  <span key={s.id}>{statusImg(s.id)}</span>
                                ))}
                                {occupiedEl}
                                {statusText}
                              </span>
                            )}
                            <span className="np-cell-muted np-col-mtime">
                              {formatTime(entry.mtimeMs)}
                            </span>
                            <span className="np-cell-muted np-col-type">
                              {t(typeName(entry.name, entry.isDir), {
                                ext: extOf(entry.name).toUpperCase(),
                              })}
                            </span>
                            <span className="np-cell-muted np-col-size">
                              {sizeTextOf(entry)}
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="np-cell-muted np-col-type">
                              {entry.path === RECYCLE_BIN || qaKinds.has(entry.path)
                                ? t("系统文件夹")
                                : cloudPaths.has(entry.path)
                                  ? t("云同步")
                                  : t(drivesType.get(entry.path) === "remote" ? "网络磁盘" : "本地磁盘")}
                            </span>
                            <span className="np-cell-muted np-col-size">
                              {sizeTextOf(entry)}
                            </span>
                            <span className="np-cell-muted np-col-size">
                              {entry.path === RECYCLE_BIN ||
                              cloudPaths.has(entry.path) ||
                              qaKinds.has(entry.path)
                                ? "—"
                                : !drivesReachable.get(entry.path)
                                  ? t("不可用")
                                  : formatBytes(drivesFree.get(entry.path) ?? 0)}
                            </span>
                          </>
                        )}
                      </div>
                    );
                  }
                  if (viewMode === "grid") {
                    return (
                      <div
                        key={col}
                        data-idx={idx}
                        data-path={entry.path}
                        data-dir={entry.isDir ? "1" : undefined}
                        role="option"
                        aria-selected={sel}
                        aria-label={`${entry.name}、${t(typeName(entry.name, entry.isDir), { ext: extOf(entry.name).toUpperCase() })}、${sizeTextOf(entry)}`}
                        className={`np-row np-cell-grid ${sel ? "is-sel" : ""} ${cut ? "is-cut" : ""} ${
                          entry.path === dropRowPath ? "is-drop" : ""
                        }`}
                        style={{ width: cellW, flex: "0 0 auto" }}
                        onMouseDown={(e) => rowMouseDown(e, entry)}
                        onDoubleClick={(e) => rowDblClick(e, entry)}
                        onContextMenu={(e) => openRowMenu(e, entry)}
                      >
                        <span className="np-thumbbox">
                          {!entry.isDir && thumbMap[entry.path] ? (
                            <img
                              className="np-thumb"
                              src={thumbMap[entry.path]}
                              alt=""
                              draggable={false}
                            />
                          ) : (
                            <RowFileIcon
                              entry={entry}
                              isThisPc={isThisPc}
                              realIcons={realIcons}
                              iconMap={iconMap}
                              exts={extMap}
                            />
                          )}
                        </span>
                        {pinEl}
                        {nameEl}
                      </div>
                    );
                  }
                  return (
                    <div
                      key={col}
                      data-idx={idx}
                      data-path={entry.path}
                      data-dir={entry.isDir ? "1" : undefined}
                      role="option"
                      aria-selected={sel}
                      aria-label={`${entry.name}、${t(typeName(entry.name, entry.isDir), { ext: extOf(entry.name).toUpperCase() })}、${sizeTextOf(entry)}`}
                      className={`np-row ${sel ? "is-sel" : ""} ${
                        entry.path === dropRowPath ? "is-drop" : ""
                      }`}
                      style={{ width: cellW, flex: "0 0 auto" }}
                      onMouseDown={(e) => rowMouseDown(e, entry)}
                      onDoubleClick={(e) => rowDblClick(e, entry)}
                      onContextMenu={(e) => openRowMenu(e, entry)}
                    >
                      <RowFileIcon
                        entry={entry}
                        isThisPc={isThisPc}
                        qaKind={qaKinds.get(entry.path)}
                        realIcons={realIcons}
                        iconMap={iconMap}
                        exts={extMap}
                      />
                      {pinEl}
                      {nameEl}
                    </div>
                  );
                })}
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 拖放语义徽标（2026-11-25 升级）：accent 实底 pill 直述落点动作——
          移动为默认语义、按住 Ctrl 切「复制」（与 OLE 修饰键协商同语义）；
          pointer-events none 不吃拖放/点击 */}
      {dropHover && (
        <span className="np-drop-badge">
          <AppIcon icon={dragCtrl ? Copy : Move} size={DENSITY.iconSm} />
          {dragCtrl ? t("释放复制到此处") : t("释放移动到此处")}
        </span>
      )}
      </div>

      {/* 首字母跳转回显（type-ahead）：输入缓冲 + 序位/总数 + 命中条目，悬于状态
          条右上角；Esc/停顿超时即消失（lib/keyboard 维护 useUi.typeAhead）。匹配集
          唯一时省略 x/y 免噪 */}
      {active && !searching && typeAhead && (
        <div className="np-typeahead">
          <span className="np-typeahead-buf">{typeAhead.buf}</span>
          {typeAhead.hit && (typeAhead.total ?? 0) > 1 && (
            <span className="np-typeahead-buf">
              {typeAhead.pos}/{typeAhead.total}
            </span>
          )}
          {typeAhead.hit && <span className="np-ellipsis">{typeAhead.hit}</span>}
        </div>
      )}

      {/* 窗格状态条（§7.1） */}
      <div className="np-pstatus">
        <span className="np-ellipsis">
          <span className="np-pane-no" title={t("窗格 {n}", { n: paneNo })}>
            <span className="np-pane-hash">#</span>
            {paneNo}
          </span>
          <span className="np-pane-dot" aria-hidden>
            ·
          </span>
          {searchActive
            ? `${t("搜索 “{q}” · {n} 项", { q: search, n: count.toLocaleString() })}${
                searchDeep ? "" : t(" · 当前目录")
              }${
                searchRes?.elapsedMs ? ` · ${formatElapsed(searchRes.elapsedMs)}` : ""
              }${
                searchRes?.engine === "index"
                  ? t(" · 索引")
                  : searchRes?.scanned
                    ? t(" · 已扫描 {n}", { n: searchRes.scanned.toLocaleString() })
                    : ""
              }${searchRes?.truncated ? t("（已截断）") : ""}`
            : filterActive
              ? t("过滤 “{q}” · {n} 项（Ctrl+Shift+F 编辑 · Esc 退出）", { q: filter?.trim(), n: count.toLocaleString() })
              : t("Σ {n} 个对象", { n: count.toLocaleString() })}
          {!searchActive &&
            visibleSelCount > 0 &&
            (stats.single
              ? stats.single.isDir
                ? t(" · {name} · 文件夹", { name: stats.single.name })
                : t(" · {name} · {size} · 修改于 {time}", {
                    name: stats.single.name,
                    size: formatBytes(stats.single.size),
                    time: formatShortTime(stats.single.mtimeMs),
                  })
              : t(" · 选中 {n} 项", { n: visibleSelCount }) +
                // 含文件夹 = 仅数量（合计不展示——文件夹大小未知，部分和误导）
                (!stats.hasDir && stats.size > 0
                  ? ` (${formatBytes(stats.size)})`
                  : ""))}
        </span>
        <span className="np-ellipsis">
          {free !== null && !searchActive && t("可用 {s}", { s: formatBytes(free) })}
          {dropHover && t(" · 释放以放入")}
        </span>
      </div>
    </div>
  );
}
