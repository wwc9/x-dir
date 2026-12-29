// 预览界面窗格（2026-12-18 多窗格预览界面）：每格独立顶栏（拖拽把手 +
// 文件名/类型徽章 + 上一/下一个 + 旋转/换行/查找〔响应式收纳〕+ 关闭窗格）
// + PreviewBody 渲染主体 + 底栏（meta / 队列序位）。拖拽交换 = 主窗
// Pane.tsx 指针会话套路照抄（pointerdown 把手 → move ≥6px →
// elementsFromPoint 命中 data-pane-id → up 交换），高亮类复用既有样式。
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, InputGroup } from "@blueprintjs/core";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCopy,
  Copy,
  FolderOpen,
  ArrowLeftRight,
  PanelRight,
  SquareSplitHorizontal,
  RotateCw,
  Search,
  SquareArrowOutUpRight,
  Trash2,
  WrapText,
  X,
} from "lucide-react";

import { dfsPanes, type PaneNode, type PaneSide } from "../lib/layoutTree";
import type { PreviewKind } from "../lib/previewKind";
import type { FileEntry } from "../lib/ipc";
import { api } from "../lib/ipc";
import { DENSITY } from "../lib/tokens";
import { PREVIEW_LABELS, previewKind } from "../lib/previewKind";
import { prefetchNeighbors } from "../lib/pvPrefetch";
import { SEARCHABLE_KINDS, type PreviewSearchCtl } from "../lib/previewSearch";
import { emitPvAction } from "../lib/pvBus";
import { recordRecentFile } from "../lib/recentFiles";
import { fileIcon } from "../lib/fileIcons";
import { t } from "../lib/i18n";
import { entryOfPath, closePaneWithExitFx, usePvGrid } from "./pvGridStore";
import { AppIcon, GripDotsIcon, ic } from "../components/AppIcon";
import { codeLangOf } from "../components/preview/DocPreview";
import {
  needsPreviewLoad,
  PreviewBody,
  type PreviewMeta,
} from "../components/preview/PreviewBody";

function wrap(i: number, n: number): number {
  return n <= 0 ? 0 : ((i % n) + n) % n;
}

function metaText(kind: PreviewKind | null, meta: PreviewMeta): string {
  if (kind === null) return "";
  if (needsPreviewLoad(kind) && meta.load.stage === "text") {
    const d = meta.load.data;
    const lines = d.content ? d.content.split("\n").length : 0;
    return `${d.encoding} · ${t("{n} 行", { n: lines.toLocaleString() })}${d.truncated ? t(" · 已截断") : ""}`;
  }
  if (needsPreviewLoad(kind) && meta.load.stage === "office") {
    return `${t("{n} 节", { n: meta.load.data.sections.length })}${meta.load.data.truncated ? t(" · 已截断") : ""}`;
  }
  if ((kind === "pdf" || kind === "officeBinary") && meta.pdfPages !== null)
    return t("PDF · {n} 页", { n: meta.pdfPages });
  if (kind === "archive" && meta.infoText) return meta.infoText;
  if (kind === "folder" && meta.infoText) return t("文件夹 · {x}", { x: meta.infoText });
  return t(PREVIEW_LABELS[kind]);
}

export function PvPane({ pane }: { pane: PaneNode }) {
  const paneId = pane.id;
  const path = pane.tabs[0].path;
  const queue = usePvGrid((s) => s.queue);
  const queueIndex = usePvGrid((s) => s.queueIndex);
  const isActive = usePvGrid((s) => s.activePaneId) === paneId;
  const dragFrom = usePvGrid((s) => s.paneDragFrom);
  const dragOver = usePvGrid((s) => s.paneDragOver);
  const dragSide = usePvGrid((s) => s.paneDragSide);
  const single = usePvGrid((s) => dfsPanes(s.tree).length <= 1);
  const entry: FileEntry | null = entryOfPath(queue, queueIndex, path);
  const kind: PreviewKind | null = entry
    ? entry.isDir
      ? "folder"
      : previewKind(entry.name)
    : null;
  const spec = entry ? fileIcon(entry.name, entry.isDir, false) : null;
  const searchable = kind !== null && SEARCHABLE_KINDS.has(kind);

  // 相邻图片预取（2026-12-29 预览性能批）：队列内上一/下一个先取数解码
  useEffect(() => {
    if (kind !== "image" || !entry) return;
    prefetchNeighbors(queue, queueIndex[entry.path] ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, entry?.path, queue]);

  // ── 窗格级 UI 状态（旋转/换行/查找/重命名，换文件复位——与散窗旧口径一致）──
  const [rotateTick, setRotateTick] = useState(0);
  const [textWrap, setTextWrap] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [matchActive, setMatchActive] = useState(0);
  const [matchTotal, setMatchTotal] = useState(0);
  // PDF 懒抽取进行中（2026-12-29）：命中数替代为「索引中」
  const [matchIndexing, setMatchIndexing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState("");
  const [meta, setMeta] = useState<PreviewMeta>({
    load: { stage: "loading" },
    pdfPages: null,
    infoText: null,
  });
  const searchRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRotateTick(0);
    setTextWrap(!(entry && !entry.isDir && codeLangOf(entry.name)));
    setSearchOpen(false);
    setTerm("");
    setMatchActive(0);
    setMatchTotal(0);
    setRenaming(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  useEffect(() => {
    if (searchOpen) requestAnimationFrame(() => searchRef.current?.focus());
  }, [searchOpen]);

  // 预览窗 Ctrl+F 唤起（2026-12-19，PvWindowApp 键盘路由 → store 信号）：
  // nonce 比对防陈旧重放；窗格内容不可查找（非 searchable）时静默忽略
  const searchSignal = usePvGrid((s) => s.searchSignal);
  const searchNonceRef = useRef(0);
  useEffect(() => {
    if (!searchSignal || searchSignal.paneId !== paneId) return;
    if (searchSignal.nonce === searchNonceRef.current) return;
    searchNonceRef.current = searchSignal.nonce;
    if (searchable) setSearchOpen(true);
  }, [searchSignal, paneId, searchable]);

  // 预览窗 F2 就地重命名唤起（与 searchSignal 同机制）；进入时预填原名并全选
  const renameSignal = usePvGrid((s) => s.renameSignal);
  const renameNonceRef = useRef(0);
  useEffect(() => {
    if (!renameSignal || renameSignal.paneId !== paneId) return;
    if (renameSignal.nonce === renameNonceRef.current) return;
    renameNonceRef.current = renameSignal.nonce;
    if (entry) {
      setRenameVal(entry.name);
      setRenaming(true);
    }
  }, [renameSignal, paneId, entry]);

  useEffect(() => {
    if (renaming) requestAnimationFrame(() => renameRef.current?.select());
  }, [renaming]);

  /** 就地重命名提交（2026-12-19 预览窗 F2）：空名/原名/非法字符一律原样退
   *  出；rename_item 成功后队列条目与引用窗格换新路径（失败静默保留旧名，
   *  主窗列表刷新后以磁盘为准）。落点路径 = 父目录 + 新名（entry.path 恒以
   *  name 结尾） */
  const commitRename = () => {
    const en = entry;
    setRenaming(false);
    if (!en) return;
    const name = renameVal.trim();
    if (!name || name === en.name || /[\\/:*?"<>|]/.test(name)) return;
    const dir = en.path.slice(0, en.path.length - en.name.length);
    const next: FileEntry = { ...en, name, path: dir + name };
    void api
      .renameItem(en.path, name)
      .then(() => usePvGrid.getState().renameEntry(en.path, next))
      .catch(() => undefined);
  };

  const searchCtl: PreviewSearchCtl | undefined = useMemo(
    () =>
      searchable && searchOpen
        ? { term, active: matchActive, onTotal: setMatchTotal, onIndexing: setMatchIndexing }
        : undefined,
    [searchable, searchOpen, term, matchActive],
  );

  const stepMatch = (dir: 1 | -1) =>
    setMatchActive((a) => (matchTotal > 0 ? (a + dir + matchTotal) % matchTotal : 0));
  const closeSearch = () => {
    setSearchOpen(false);
    setTerm("");
    setMatchActive(0);
    setMatchTotal(0);
  };

  function openDefault(en: FileEntry) {
    recordRecentFile(en.path);
    void api.openItem(en.path).catch(() => undefined);
  }

  function askDelete(en: FileEntry) {
    // 删除经 pvBus 走主窗任务引擎（带进度/撤销回执）；完成后本格退场折叠
    //（不留空窗格；最后一格 = 关闭预览界面）
    emitPvAction({ type: "delete", paths: [en.path] });
    closePaneWithExitFx([paneId]);
  }

  // ── 指针拖拽交换会话（Pane.tsx L782 套路照抄，store 换 usePvGrid）──
  const dragRef = useRef<{ paneId: string; x: number; y: number; moved: boolean } | null>(null);
  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const ss = dragRef.current;
      if (!ss) return;
      if (!ss.moved && Math.hypot(ev.clientX - ss.x, ev.clientY - ss.y) < 6) return;
      if (!ss.moved) {
        ss.moved = true;
        usePvGrid.getState().setPaneDrag(ss.paneId);
      }
      const hit = document
        .elementsFromPoint(ev.clientX, ev.clientY)
        .find((el) => el instanceof HTMLElement && el.dataset.paneId !== undefined) as
        | HTMLElement
        | undefined;
      const target = hit?.dataset.paneId ?? null;
      const over = target && target !== ss.paneId ? target : null;
      // 落点分区（2026-12-19 用户需求「拖到窗格左侧以及其他方向 = 移动插入
      // 该侧」）：目标格四边 30% 边带 = 移动插入该侧（树重构邻位插入），内
      // 心 = 交换（原语义）。边带取四向距边最近者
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
      if (usePvGrid.getState().paneDragOver !== over || usePvGrid.getState().paneDragSide !== side) {
        usePvGrid.getState().setPaneDrag(ss.paneId, over, side);
      }
    };
    const finish = (commit: boolean) => {
      const ss = dragRef.current;
      dragRef.current = null;
      if (!ss?.moved) return;
      const over = usePvGrid.getState().paneDragOver;
      // side 必须在 setPaneDrag(null) 清场前读取（清场连 side 一起清 → 恒走
      // 交换路径，四边移动永远不触发——回归实测）
      const side = usePvGrid.getState().paneDragSide;
      // @ts-ignore 临时诊断（回归完成后删除）
      console.log("[drag-finish]", JSON.stringify({ commit, over, side }));
      usePvGrid.getState().setPaneDrag(null);
      if (commit && over && over !== ss.paneId) {
        if (side) usePvGrid.getState().moveBeside(ss.paneId, over, side);
        else usePvGrid.getState().swap(ss.paneId, over);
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
  const beginDrag = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input")) return;
    dragRef.current = { paneId, x: e.clientX, y: e.clientY, moved: false };
  };

  const cls = [
    "np-pvpane",
    isActive ? "is-active" : "",
    dragFrom === paneId ? "np-pane-dragging" : "",
    dragOver === paneId ? "np-pane-drag-over" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={cls}
      data-pane-id={paneId}
      onMouseDown={() => {
        if (!isActive) usePvGrid.getState().setActive(paneId);
      }}
    >
      {dragOver === paneId && dragSide && (
        <div className={`np-pvpane-dropside np-dropside-${dragSide}`} aria-hidden />
      )}
      {dragOver === paneId && (
        <span className="np-drop-badge" aria-hidden>
          <AppIcon
            icon={dragSide ? SquareSplitHorizontal : ArrowLeftRight}
            size={DENSITY.iconSm}
          />
          {dragSide ? t("释放移动到此侧") : t("释放交换到此窗格")}
        </span>
      )}
      <header
        className="np-pvpane-head"
        onPointerDown={beginDrag}
        onDoubleClick={(e) => {
          // 双击顶栏临时放大/还原该格（2026-12-19，与主窗双击标签条放大同语
          // 义；按钮/输入/查找条上的双击不劫持）
          if ((e.target as HTMLElement).closest("button, input")) return;
          const g = usePvGrid.getState();
          g.setZoomed(g.zoomedPaneId === paneId ? null : paneId);
          g.setActive(paneId);
        }}
      >
        <span className="np-pvpane-grip" data-tip={t("拖动交换位置")}>
          <AppIcon icon={GripDotsIcon} size={DENSITY.iconSm} />
        </span>
        {entry && spec ? (
          <>
            <AppIcon icon={spec.icon} size={DENSITY.iconSm} colorVar={spec.colorVar} />
            {renaming ? (
              <input
                ref={renameRef}
                className="np-rename"
                value={renameVal}
                onChange={(e) => setRenameVal(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitRename();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setRenaming(false);
                  }
                }}
                onBlur={commitRename}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              />
            ) : (
              <span className="np-pvpane-name np-ellipsis" data-tip={entry.path}>
                {entry.name}
              </span>
            )}
            <span className="np-pvpane-kind np-pvw-sec">{kind !== null ? t(PREVIEW_LABELS[kind]) : ""}</span>
          </>
        ) : (
          <span className="np-pvpane-name np-ellipsis">{t("空窗格")}</span>
        )}
        <span className="np-pvpane-spacer" />
        <Button
          minimal
          size="small"
          className="np-pvw-prev"
          icon={ic(ChevronLeft)}
          data-tip={t("上一个")} data-kbd="↑"
          disabled={!entry || queue.length <= 1}
          onClick={() => usePvGrid.getState().cycle(paneId, -1)}
        />
        <Button
          minimal
          size="small"
          className="np-pvw-next"
          icon={ic(ChevronRight)}
          data-tip={t("下一个")} data-kbd="↓"
          disabled={!entry || queue.length <= 1}
          onClick={() => usePvGrid.getState().cycle(paneId, 1)}
        />
        {entry && kind !== null && (kind === "image" || kind === "pdf") && (
          <Button
            minimal
            size="small"
            className="np-pvw-sec"
            icon={ic(RotateCw)}
            data-tip={t("顺时针旋转 90°")}
            onClick={() => setRotateTick((t) => t + 1)}
          />
        )}
        {entry && kind === "text" && (
          <Button
            minimal
            size="small"
            className="np-pvw-sec"
            icon={ic(WrapText)}
            active={!textWrap}
            data-tip={textWrap ? t("自动换行：开（点击改为不换行 + 行号）") : t("自动换行：关（点击改为换行 + 行号）")}
            onClick={() => setTextWrap((w) => !w)}
          />
        )}
        {entry && searchable &&
          (searchOpen ? (
            <div className="np-pv-searchbar np-pvw-sec">
              <InputGroup
                small
                leftElement={ic(Search)}
                placeholder={t("查找…")}
                value={term}
                inputRef={searchRef}
                onChange={(e) => {
                  setTerm(e.target.value);
                  setMatchActive(0);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    stepMatch(e.shiftKey ? -1 : 1);
                    e.preventDefault();
                  } else if (e.key === "Escape") {
                    closeSearch();
                  }
                }}
              />
              <span className="np-pv-search-count">
                {term
                  ? `${matchTotal ? Math.min(matchActive + 1, matchTotal) : 0} / ${matchIndexing ? t("索引中…") : matchTotal}`
                  : ""}
              </span>
              <Button
                minimal
                size="small"
                icon={ic(ChevronUp)}
                data-tip={t("上一个命中")} data-kbd="Shift+Enter"
                disabled={!matchTotal}
                onClick={() => stepMatch(-1)}
              />
              <Button
                minimal
                size="small"
                icon={ic(ChevronDown)}
                data-tip={t("下一个命中")} data-kbd="Enter"
                disabled={!matchTotal}
                onClick={() => stepMatch(1)}
              />
              <Button
                minimal
                size="small"
                icon={ic(X)}
                data-tip={t("关闭查找")} data-kbd="Esc"
                onClick={closeSearch}
              />
            </div>
          ) : (
            <Button
              minimal
              size="small"
              className="np-pvw-sec"
              icon={ic(Search)}
              data-tip={t("预览内查找")} data-kbd="Ctrl+F"
              onClick={() => setSearchOpen(true)}
            />
          ))}
        {entry && (
          <>
            <Button
              minimal
              size="small"
              className="np-pvw-sec"
              icon={ic(Copy)}
              data-tip={t("复制完整路径")}
              onClick={() => navigator.clipboard.writeText(entry.path).catch(() => undefined)}
            />
            <Button
              minimal
              size="small"
              className="np-pvw-sec"
              icon={ic(ClipboardCopy)}
              data-tip={t("复制文件（可在窗格中粘贴）")} data-kbd="Ctrl+C"
              onClick={() => emitPvAction({ type: "copyFile", paths: [entry.path] })}
            />
            <Button
              minimal
              size="small"
              className="np-pvw-sec np-pvw-danger"
              icon={ic(Trash2)}
              data-tip={t("删除到回收站")} data-kbd="Delete"
              onClick={() => askDelete(entry)}
            />
            <Button
              minimal
              size="small"
              className="np-pvw-sec"
              icon={ic(SquareArrowOutUpRight)}
              data-tip={t("用默认程序打开")} data-kbd="Enter"
              onClick={() => openDefault(entry)}
            />
            <Button
              minimal
              size="small"
              icon={ic(FolderOpen)}
              data-tip={t("定位到文件所在文件夹")}
              onClick={() => emitPvAction({ type: "reveal", entry })}
            />
            <Button
              minimal
              size="small"
              className="np-pvw-sec np-pvw-pin"
              icon={ic(PanelRight)}
              data-tip={t("固定到窗格右侧")}
              onClick={() => emitPvAction({ type: "pinPane", entry })}
            />
          </>
        )}
        <Button
          minimal
          size="small"
          icon={ic(X)}
          data-tip={single ? t("关闭预览界面") : t("关闭窗格")}
          onClick={() => closePaneWithExitFx([paneId])}
        />
      </header>
      {entry ? (
        <PreviewBody
          entry={entry}
          rotateSignal={rotateTick}
          onOpen={openDefault}
          onReveal={(en) => emitPvAction({ type: "reveal", entry: en })}
          onMeta={setMeta}
          search={searchCtl}
          textWrap={textWrap}
        />
      ) : (
        <div className="np-pvpane-empty">
          <AppIcon icon={GripDotsIcon} size={DENSITY.iconLg} />
          <div>{t("空窗格")}</div>
          <div className="np-pvpane-empty-hint">{t("多选文件按空格即可填入")}</div>
        </div>
      )}
      <footer className="np-pvpane-foot">
        <span className="np-ellipsis">{metaText(kind, meta)}</span>
        <span className="np-pvpane-foot-spacer" />
        <span className="np-ellipsis">
          {entry && queue.length > 1
            ? `${wrap(queueIndex[path] ?? 0, queue.length) + 1} / ${queue.length}`
            : ""}
        </span>
      </footer>
    </div>
  );
}
