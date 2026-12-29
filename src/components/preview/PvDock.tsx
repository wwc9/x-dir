// 窗格预览停靠栏（2026-12-07，Explorer 预览窗格口径）：快速预览第三宿主
// （浮层 QuickPreview / 全盘搜索内嵌 / 本停靠栏），渲染核心复用 preview/PreviewBody。
// 条目模型与浮层的「队列快照」不同：实时跟随本窗格活动标签的选中（停靠栏不遮
// 列表，焦点留在列表，↑↓/鼠标改选即时换预览，键盘语义零接管）。开关态与宽度
// = 布局树 PaneNode.pvDock / pvDockW（每窗格独立，随工作区持久化；宽度缺省由
// 宿主 Pane 回落 settings.pvDockWidth 全局默认，props width 下发）。分隔条在
// Pane.tsx（startPvDockResize 导出给宿主，拖拽实时写树）。

import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { t } from "../../lib/i18n";
import { Button } from "@blueprintjs/core";
import { PanelRightClose, SquareArrowOutUpRight, X } from "lucide-react";

import { api, type FileEntry } from "../../lib/ipc";
import { recordRecentFile } from "../../lib/recentFiles";
import { fileIcon } from "../../lib/fileIcons";
import { getList } from "../../lib/listRegistry";
import { isPrefetchableImage, prefetchNeighbors } from "../../lib/pvPrefetch";
import { PREVIEW_LABELS, previewKind, type PreviewKind } from "../../lib/previewKind";
import { DENSITY } from "../../lib/tokens";
import { useLayout } from "../../stores/layout";
import { usePanes } from "../../stores/panes";
import { usePreview } from "../../stores/preview";
import { useUi } from "../../stores/ui";
import { AppIcon, ic } from "../AppIcon";
import { codeLangOf } from "./DocPreview";
import { PreviewBody } from "./PreviewBody";

/** 选中跟随防抖（ms）：合并按住方向键划选的连环取数，防 pdf/媒体预览连发加载 */
const FOLLOW_DEBOUNCE_MS = 150;

/** 从列表快照解析当前应预览条目（锚点口径与 keyboard.ts typeAhead 一致 = 选中末位）；
 *  空选/条目不在已加载快照（“此电脑”页等）= null（空态提示） */
function resolveEntry(tabId: string): FileEntry | null {
  const snap = getList(tabId)?.getSnapshot();
  const sel = snap?.selected ?? [];
  const last = sel[sel.length - 1];
  if (!snap || !last) return null;
  return snap.entries.find((f) => f.path === last) ?? null;
}

/** 停靠栏宽度拖拽（窗格级，同窗格列宽 setLive 口径）：向左拖加宽。动态上限 =
 *  min(拖拽起点实测窗格宽 80%, 窗格宽 − 列表保底 300px)（2026-12-07 用户定案 80%
 *  上限 + 审查补充的列表保底——430px 窗格 80% 直给会把列表挤到 73px）；写入经
 *  setPanePvDockW 钳制（下限 220 兜底），「上次会话」1s 防抖自动保存落盘。
 *  起始宽实测 aside 渲染宽而非存储值——窗口缩窄后陈旧超档存储值被 CSS max-width
 *  压窄渲染，拿存储值起算存在拖拽「死区」。mousemove 经 rAF 节流（高回报率鼠标
 *  直写布局树会全 Pane 子树重渲染，Sidebar 拖拽 2026-11-06 同病因先例）；
 *  cursor/禁选中复用 np-col-resizing */
export function startPvDockResize(e: ReactMouseEvent, paneId: string, startWStore: number) {
  e.preventDefault();
  const startX = e.clientX;
  const paneEl = document.querySelector<HTMLElement>(`[data-pane-id="${paneId}"]`);
  const paneW = paneEl?.clientWidth ?? 0;
  const startW =
    paneEl?.querySelector<HTMLElement>(".np-pvdock")?.getBoundingClientRect().width ??
    startWStore;
  const maxW = Math.min(Math.floor(paneW * 0.8), paneW - 300);
  let raf = 0;
  let latest = startW;
  const onMove = (ev: MouseEvent) => {
    latest = startW + (startX - ev.clientX);
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0;
        // 钳制在 setPanePvDockW 内（clampPvDockW：上限 maxW、下限 220 兜底）
        useLayout.getState().setPanePvDockW(paneId, latest, maxW);
      });
    }
  };
  const onUp = () => {
    if (raf) cancelAnimationFrame(raf);
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    document.body.classList.remove("np-col-resizing");
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  document.body.classList.add("np-col-resizing");
}

export function PvDock({ paneId, tabId, width }: { paneId: string; tabId: string; width: number }) {
  // 初值即当前选中（开栏零空闪）；此后选中变化经防抖换条目
  const [entry, setEntry] = useState<FileEntry | null>(() => resolveEntry(tabId));
  // 文本自动换行开关（默认开 = 历史行为；代码文件默认不换行，与浮层同默认）
  const [textWrap, setTextWrap] = useState(true);
  // 页码跳转/表格控件槽（PDF 注入跳转条、表格注入行高三档 Seg，与浮层同槽机制）
  const [jumpSlot, setJumpSlot] = useState<HTMLSpanElement | null>(null);
  // 选中末位（字符串身份，仅真实换选触发跟随）
  const selLast = usePanes((s) => {
    const sel = s.tabs[tabId]?.selected;
    return sel && sel.length ? sel[sel.length - 1] : null;
  });

  // 换活动标签：即时换源（不防抖）
  useEffect(() => {
    setEntry(resolveEntry(tabId));
  }, [tabId]);
  // 选中跟随：防抖换条目（挂载后的首跑与初值重复，幂等）
  useEffect(() => {
    const h = window.setTimeout(() => setEntry(resolveEntry(tabId)), FOLLOW_DEBOUNCE_MS);
    return () => window.clearTimeout(h);
  }, [tabId, selLast]);

  // 换条目：换行开关重置为该类型默认（代码不换行带行号，其余换行，同浮层口径）
  const entryPath = entry?.path;
  useEffect(() => {
    setTextWrap(!(entry && !entry.isDir && codeLangOf(entry.name)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryPath]);

  // 相邻图片预取（2026-12-29 预览性能批）：停靠栏跟随选中连看图片时，
  // 列表里的下一项先取数解码（掠过不停留的条目由宿主 150ms 跟随防抖天然过滤）
  useEffect(() => {
    if (!entry || !isPrefetchableImage(entry)) return;
    const files = getList(tabId)?.getSnapshot().entries ?? [];
    const i = files.findIndex((f) => f.path === entry.path);
    if (i >= 0) prefetchNeighbors(files, i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryPath]);

  // 文件夹不按扩展名路由：isDir 直取 folder（目录名可能带点，如 "v1.2 备份"）
  const kind: PreviewKind = entry
    ? entry.isDir
      ? "folder"
      : previewKind(entry.name)
    : "fallback";
  const spec = entry ? fileIcon(entry.name, entry.isDir, false) : null;
  // footer 槽只有两类消费方（PDF 页码跳转 / 表格行高控件组），其余类型不占高度
  const hasFoot = kind === "pdf" || kind === "officeBinary" || kind === "officeSheet";

  function openDefault(en: FileEntry) {
    // 文件夹"打开"= 本窗格导航进入（浮层是活动窗格，停靠栏固定归属本窗格）
    if (en.isDir) {
      usePanes.getState().navigate(tabId, en.path);
      return;
    }
    recordRecentFile(en.path);
    void api.openItem(en.path).catch((err) => useUi.getState().toast(String(err), "error"));
  }

  function reveal(en: FileEntry) {
    // 停靠栏条目恒来自本窗格当前列表（跟随选中）——定位 = 本窗格内滚动到可见；
    // 不走 revealInActivePane（活动窗格可能已切到别处，会导航到错误窗格）
    getList(tabId)?.revealEntry(en.path);
  }

  function unpin(en: FileEntry | null) {
    useLayout.getState().setPanePvDock(paneId, false);
    // 回浮层：按当前列表重建队列，序位落在当前预览条目（条目不在列表时不开）
    if (!en) return;
    const files = getList(tabId)?.getSnapshot().entries ?? [];
    const idx = files.findIndex((f) => f.path === en.path);
    if (idx >= 0) usePreview.getState().openPreview(files, idx);
  }

  return (
    <aside className="np-pvdock" style={{ width }}>
      <header className="np-pvdock-head">
        {spec && (
          <AppIcon icon={spec.icon} size={DENSITY.iconMd} colorVar={spec.colorVar} />
        )}
        <span className="np-pvdock-name np-ellipsis">
          {entry ? entry.name : t("未选中文件")}
        </span>
        {entry && <span className="np-pv-badge">{t(PREVIEW_LABELS[kind])}</span>}
        <span className="np-pvdock-spacer" />
        <Button
          minimal
          size="small"
          icon={ic(SquareArrowOutUpRight)}
          data-tip={t("用默认程序打开")}
          disabled={!entry}
          onClick={() => entry && openDefault(entry)}
        />
        <Button
          minimal
          size="small"
          icon={ic(PanelRightClose)}
          data-tip={t("取消固定（回到浮层预览）")}
          onClick={() => unpin(entry)}
        />
        <Button
          minimal
          size="small"
          icon={ic(X)}
          data-tip={t("关闭预览面板")}
          onClick={() => useLayout.getState().setPanePvDock(paneId, false)}
        />
      </header>
      <PreviewBody
        entry={entry}
        onOpen={openDefault}
        onReveal={reveal}
        /* 空态文案传中文源键，翻译收口在 PreviewBody 单点（此前宿主预翻 +
           宿内再翻的双 t() 属脆弱写法——t() 未命中恒等返回才碰巧正确） */
        emptyHint="未选中文件"
        textWrap={textWrap}
        jumpSlot={jumpSlot}
      />
      {hasFoot && (
        <footer className="np-pv-foot np-pvdock-foot">
          <span ref={setJumpSlot} className="np-pv-foot-jumpslot" />
        </footer>
      )}
    </aside>
  );
}
