// 预览独立窗口宿主（preview.html / pv-* 窗，2026-12-18 用户需求「改造为
// 独立窗口，不区分窗格同时展示多个预览，按空格一直新增，窗口可拖动/调整
// 大小/置顶，Esc 逐个关闭」；模式 2026-12-12 曾建成（cbd3e6a）同日撤除，
// 本次复活）：与 QuickPreview 浮层同源的渲染核心 PreviewBody + 自绘窗壳——
// 标题栏拖动区（data-tauri-drag-region）/ 八向边缘缩放热区 / 置顶开关
//（setAlwaysOnTop，每窗独立不记忆）/ 本地键盘（Space/Esc 关、↑↓ 切换、
// Ctrl+F 查找、Delete 删除）/ 本地删除确认。跨窗动作（定位/任务删除/应用
// 剪贴板/停靠栏）经 lib/pvBus 广播到主窗执行；主题/语言/缩放/强调色经
// settings store 只读水合对齐主窗（§4.7④ 独立 WebView 窗，无主窗恒比补偿
// 体系）。同文件多开由 Rust 侧 pv_open 去重聚焦（by_path 注册表）。
// 上屏协议：Rust 隐藏建窗 → pvTakeInit 取载荷渲染 → 首帧双 rAF 后 pvReady
// show+focus 原子上屏（同截图族防闪白口径）。

import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { t } from "../lib/i18n";
import { Button, Dialog, DialogBody, InputGroup } from "@blueprintjs/core";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCopy,
  Copy,
  FolderOpen,
  PanelRight,
  Pin,
  PinOff,
  RotateCw,
  Search,
  SquareArrowOutUpRight,
  Trash2,
  WrapText,
  X,
} from "lucide-react";

import { api, type FileEntry } from "../lib/ipc";
import { emitPvAction } from "../lib/pvBus";
import { recordRecentFile } from "../lib/recentFiles";
import { fileIcon } from "../lib/fileIcons";
import { PREVIEW_LABELS, previewKind, type PreviewKind } from "../lib/previewKind";
import { SEARCHABLE_KINDS, type PreviewSearchCtl } from "../lib/previewSearch";
import { DENSITY } from "../lib/tokens";
import { useSettings } from "../stores/settings";
import { AppIcon, ic } from "../components/AppIcon";
import { codeLangOf } from "../components/preview/DocPreview";
import {
  needsPreviewLoad,
  PreviewBody,
  type PreviewMeta,
} from "../components/preview/PreviewBody";

function wrap(i: number, n: number): number {
  return n <= 0 ? 0 : ((i % n) + n) % n;
}

const RESIZE_DIRS = [
  "North",
  "South",
  "East",
  "West",
  "NorthEast",
  "NorthWest",
  "SouthEast",
  "SouthWest",
] as const;

export function PvWindowApp() {
  // 载荷（pvTakeInit）与队列生命周期：本地自持快照（↑↓ 在快照内循环，删除
  // 前进；主窗后续变化不回写——独立窗口 = 打开时刻的浏览现场）
  const [queue, setQueue] = useState<FileEntry[] | null>(null);
  const [index, setIndex] = useState(0);
  const [settingsReady, setSettingsReady] = useState(false);
  const entry: FileEntry | null = queue?.[index] ?? null;
  // 文件夹不按扩展名路由：isDir 直取 folder（目录名可能带点）
  const kind: PreviewKind = entry
    ? entry.isDir
      ? "folder"
      : previewKind(entry.name)
    : "fallback";

  const [meta, setMeta] = useState<PreviewMeta>({
    load: { stage: "loading" },
    pdfPages: null,
    infoText: null,
  });
  const [rotateTick, setRotateTick] = useState(0);
  const [jumpSlot, setJumpSlot] = useState<HTMLSpanElement | null>(null);
  const [textWrap, setTextWrap] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [matchActive, setMatchActive] = useState(0);
  const [matchTotal, setMatchTotal] = useState(0);
  const searchable = SEARCHABLE_KINDS.has(kind);
  const searchRef = useRef<HTMLInputElement>(null);
  // 本地删除确认（浮层路径走主窗 confirmDialog，独立窗持不到 DialogHost，
  // 同口径在窗内自绘；confirmDelete=false 时直删不弹）
  const [confirmDel, setConfirmDel] = useState(false);

  const closeWin = () => void getCurrentWindow().close();
  // 置顶（always-on-top）：每窗独立开关不记忆（2026-12-18 用户定案——记忆
  // 会让「新窗莫名置顶」成为惊扰）；事件处理器内直接读当前态，updater 保持纯
  const [aot, setAot] = useState(false);
  const toggleAot = () => {
    const next = !aot;
    setAot(next);
    void getCurrentWindow()
      .setAlwaysOnTop(next)
      .catch(() => undefined);
  };
  const next = () => setIndex((i) => wrap(i + 1, queue?.length ?? 1));
  const prev = () => setIndex((i) => wrap(i - 1, queue?.length ?? 1));
  const stepMatch = (dir: 1 | -1) => {
    setMatchActive((a) =>
      matchTotal > 0 ? (a + dir + matchTotal) % matchTotal : 0,
    );
  };
  const closeSearch = () => {
    setSearchOpen(false);
    setTerm("");
    setMatchActive(0);
    setMatchTotal(0);
  };
  const searchCtl: PreviewSearchCtl | undefined = useMemo(
    () =>
      searchable && searchOpen
        ? { term, active: matchActive, onTotal: (n) => setMatchTotal(n) }
        : undefined,
    [searchable, searchOpen, term, matchActive],
  );

  // ── 挂载接线：boot 取载荷 + settings 只读水合（主题/语言/缩放/玻璃对齐
  //    主窗；preview 窗绝不调 update 之外的写路径——几何回写走 dialogPrefs
  //    与主窗同一份 settings.json）──
  useEffect(() => {
    document.body.classList.add("np-pvw-body");
    void api
      .pvTakeInit()
      .then((p) => {
        if (p && p.queue.length) {
          setQueue(p.queue);
          setIndex(p.index);
        }
      })
      .catch(() => undefined);
    void useSettings
      .getState()
      .load()
      .catch(() => undefined)
      .finally(() => setSettingsReady(true));
    return () => {
      document.body.classList.remove("np-pvw-body");
    };
  }, []);

  // 首帧就绪回执：载荷在库 + settings 水合完成 → 双 rAF（首绘落地）后
  // pvReady，Rust show+focus 原子上屏
  useEffect(() => {
    if (!queue || !settingsReady) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => void api.pvReady().catch(() => undefined));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [queue, settingsReady]);

  // 换条目：查找态与命中归零；换行开关重置为该类型默认（同 QuickPreview
  // 口径：代码文件默认不换行带行号）；选中同步主窗活动窗格（pv-action）
  const entryKey = entry?.path;
  useEffect(() => {
    setTerm("");
    setMatchActive(0);
    setMatchTotal(0);
    setSearchOpen(false);
    setRotateTick(0);
    setTextWrap(!(entry && !entry.isDir && codeLangOf(entry.name)));
    if (entryKey) {
      emitPvAction({ type: "select", paths: [entryKey], anchor: entryKey });
      // 窗口标题跟随文件名（preview.html 的 document.title 会在页面加载后
      // 覆盖 builder .title 的 OS 标题——换条目时同步改写，任务切换器/
      // 窗口枚举可见的不是笼统的「X-Dir 预览」）
      document.title = entry.name;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryKey]);

  // Ctrl+F 唤起后聚焦输入框
  useEffect(() => {
    if (searchOpen) requestAnimationFrame(() => searchRef.current?.focus());
  }, [searchOpen]);

  // ── 几何记忆：移动/缩放防抖 600ms 经 pv_save_geometry 直写
  //    settings.pvWindowGeom（顶层键单键 RMW，不经整档 store 写——预览窗
  //    store 是开窗快照，整档写会顶掉主窗后续改动）；逻辑坐标 = Tauri
  //    builder position/inner_size 同域（CSS px）──
  useEffect(() => {
    let saveT: number | undefined;
    const saveGeom = () => {
      const w = getCurrentWindow();
      void (async () => {
        try {
          const sf = await w.scaleFactor();
          const p = (await w.outerPosition()).toLogical(sf);
          void api
            .pvSaveGeometry({
              x: Math.round(p.x),
              y: Math.round(p.y),
              w: window.innerWidth,
              h: window.innerHeight,
            })
            .catch(() => undefined);
        } catch {
          /* 窗口已关等场景忽略 */
        }
      })();
    };
    const schedule = () => {
      window.clearTimeout(saveT);
      saveT = window.setTimeout(saveGeom, 600);
    };
    window.addEventListener("resize", schedule);
    let unMoved: (() => void) | undefined;
    void getCurrentWindow()
      .onMoved(schedule)
      .then((f) => {
        unMoved = f;
      });
    return () => {
      window.clearTimeout(saveT);
      window.removeEventListener("resize", schedule);
      unMoved?.();
    };
  }, []);

  function openDefault(en: FileEntry) {
    if (en.isDir) {
      // 文件夹「打开」= 主窗活动窗格导航进入（独立窗随后关闭）
      emitPvAction({ type: "reveal", entry: en });
      closeWin();
      return;
    }
    recordRecentFile(en.path);
    void api.openItem(en.path).catch(() => undefined);
  }

  function copyPath(en: FileEntry) {
    navigator.clipboard.writeText(en.path).catch(() => undefined);
  }

  function copyFile(en: FileEntry) {
    emitPvAction({ type: "copyFile", paths: [en.path] });
  }

  function askDelete() {
    if (!entry) return;
    if (useSettings.getState().confirmDelete) {
      setConfirmDel(true);
    } else {
      doDelete();
    }
  }

  function doDelete() {
    setConfirmDel(false);
    if (!entry) return;
    emitPvAction({ type: "delete", paths: [entry.path] });
    // 删除后前进（队列空即关窗），支持连续清点——与浮层 removeCurrent 同语义
    const q = queue ?? [];
    const rest = q.filter((_, i) => i !== index);
    setQueue(rest);
    setIndex(wrap(index, rest.length));
  }

  function reveal(en: FileEntry) {
    emitPvAction({ type: "reveal", entry: en });
    closeWin();
  }

  function pinToPane(en: FileEntry) {
    emitPvAction({ type: "pinPane", entry: en });
    closeWin();
  }

  // ── 本地键盘（浮层路径的键位在主窗 keyboard.ts，独立窗自持同款语义）：
  //    Space/Esc 关、↑↓ 切换、Enter 打开、Delete 删除、Ctrl+F 查找；
  //    输入框聚焦时键位让位输入（Esc 先收查找）；确认弹窗在场时 Esc 仅收弹窗
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirmDel) {
        if (e.key === "Escape") {
          e.preventDefault();
          setConfirmDel(false);
        }
        return;
      }
      const tgt = e.target as HTMLElement | null;
      const inInput = !!tgt?.closest?.("input, textarea");
      const k = e.key;
      if (k === "Escape") {
        e.preventDefault();
        searchOpen ? closeSearch() : closeWin();
        return;
      }
      // Ctrl+W 关窗（Windows 惯例；先于 inInput 让位守卫——查找输入框聚焦时
      // 同样生效，与系统级「Ctrl+W 关当前窗口」习惯一致）
      if ((e.ctrlKey || e.metaKey) && !e.altKey && k.toLowerCase() === "w") {
        e.preventDefault();
        closeWin();
        return;
      }
      if (inInput) return;
      // 焦点在按钮上时 Space/Enter 让位按钮激活语义（浏览器默认），不关窗
      const onBtn = document.activeElement?.tagName === "BUTTON";
      if (k === " " && !e.repeat && !onBtn) {
        e.preventDefault();
        closeWin();
        return;
      }
      if (k === "ArrowDown") {
        e.preventDefault();
        next();
        return;
      }
      if (k === "ArrowUp") {
        e.preventDefault();
        prev();
        return;
      }
      if (k === "Enter" && !onBtn && entry) {
        e.preventDefault();
        openDefault(entry);
        return;
      }
      if (k === "Delete" && !e.repeat) {
        e.preventDefault();
        askDelete();
        return;
      }
      if (searchable && (e.ctrlKey || e.metaKey) && !e.altKey && k.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmDel, searchOpen, searchable, entry, index, queue]);

  if (!queue) return null;

  const footerLeft = (): string => {
    if (!entry) return "";
    const canUseLoad = needsPreviewLoad(kind);
    if (canUseLoad && meta.load.stage === "text") {
      const d = meta.load.data;
      const lines = d.content ? d.content.split("\n").length : 0;
      return `${d.encoding} · ${t("{n} 行", { n: lines.toLocaleString() })}${d.truncated ? t(" · 已截断") : ""}`;
    }
    if (canUseLoad && meta.load.stage === "office") {
      const d = meta.load.data;
      return `${t("{n} 节", { n: d.sections.length })}${d.truncated ? t(" · 已截断") : ""}`;
    }
    if (kind === "pdf" && meta.pdfPages !== null)
      return t("PDF · {n} 页", { n: meta.pdfPages });
    if (kind === "officeBinary" && meta.pdfPages !== null)
      return t("转换预览 · {n} 页", { n: meta.pdfPages });
    if (kind === "archive" && meta.infoText) return meta.infoText;
    if (kind === "folder" && meta.infoText)
      return t("文件夹 · {x}", { x: meta.infoText });
    return t(PREVIEW_LABELS[kind]);
  };

  const spec = entry ? fileIcon(entry.name, entry.isDir, false) : null;
  if (!entry || !spec) return null;

  return (
    <div className="np-pvw">
      <header
        className="np-pvw-head"
        data-tauri-drag-region
        onMouseDown={(e) => {
          // 中键点标题栏关窗（Windows 惯例）：preventDefault 顺带掐掉浏览器
          // 中键自动滚锚；落在按钮/输入框上让位（控件自身语义优先）
          if (e.button === 1 && !(e.target as HTMLElement).closest("button, input")) {
            e.preventDefault();
            closeWin();
          }
        }}
      >
        <AppIcon icon={spec.icon} size={DENSITY.iconMd} colorVar={spec.colorVar} />
        <span className="np-pvw-name np-ellipsis" data-tauri-drag-region>
          {entry.name}
        </span>
        <span className="np-pv-badge" data-tauri-drag-region>
          {t(PREVIEW_LABELS[kind])}
        </span>
        <span className="np-pvw-head-spacer" data-tauri-drag-region />
        <Button
          minimal
          size="small"
          icon={ic(ChevronLeft)}
          className="np-pvw-prev"
          data-tip={t("上一个")} data-kbd="↑"
          disabled={queue.length <= 1}
          onClick={prev}
        />
        <Button
          minimal
          size="small"
          className="np-pvw-next"
          icon={ic(ChevronRight)}
          data-tip={t("下一个")} data-kbd="↓"
          disabled={queue.length <= 1}
          onClick={next}
        />
        {(kind === "image" || kind === "pdf") && (
          <Button
            minimal
            size="small"
            className="np-pvw-sec"
            icon={ic(RotateCw)}
            data-tip={t("顺时针旋转 90°")}
            onClick={() => setRotateTick((t) => t + 1)}
          />
        )}
        {kind === "text" && (
          <Button
            minimal
            size="small"
            className="np-pvw-sec"
            icon={ic(WrapText)}
            active={!textWrap}
            data-tip={
              textWrap
                ? t("自动换行：开（点击改为不换行 + 行号）")
                : t("自动换行：关（点击改为换行 + 行号）")
            }
            onClick={() => setTextWrap((w) => !w)}
          />
        )}
        {searchable &&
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
                {term ? `${matchTotal ? Math.min(matchActive + 1, matchTotal) : 0} / ${matchTotal}` : ""}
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
        <Button
          minimal
          size="small"
          className="np-pvw-sec"
          icon={ic(Copy)}
          data-tip={t("复制完整路径")}
          onClick={() => copyPath(entry)}
        />
        <Button
          minimal
          size="small"
          className="np-pvw-sec"
          icon={ic(ClipboardCopy)}
          data-tip={t("复制文件（可在窗格中粘贴）")} data-kbd="Ctrl+C"
          onClick={() => copyFile(entry)}
        />
        <Button
          minimal
          size="small"
          icon={ic(Trash2)}
          data-tip={t("删除到回收站")} data-kbd="Delete"
          className="np-pvw-danger np-pvw-sec"
          onClick={askDelete}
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
          className="np-pvw-sec"
          icon={ic(FolderOpen)}
          data-tip={t("打开所在文件夹")}
          onClick={() => reveal(entry)}
        />
        <Button
          minimal
          size="small"
          className="np-pvw-pin np-pvw-sec"
          icon={ic(PanelRight)}
          data-tip={t("固定到窗格右侧")}
          onClick={() => pinToPane(entry)}
        />
        <Button
          minimal
          size="small"
          className={`np-pvw-aot${aot ? " np-pvw-aot-on" : ""}`}
          icon={ic(aot ? PinOff : Pin)}
          active={aot}
          data-tip={aot ? t("取消置顶") : t("窗口置顶")}
          aria-pressed={aot}
          onClick={toggleAot}
        />
        <Button
          minimal
          size="small"
          icon={ic(X)}
          data-tip={t("关闭")} data-kbd="Esc / Space / Ctrl+W"
          onClick={closeWin}
        />
      </header>
      <PreviewBody
        entry={entry}
        rotateSignal={rotateTick}
        onOpen={openDefault}
        onReveal={reveal}
        onMeta={setMeta}
        search={searchCtl}
        textWrap={textWrap}
        jumpSlot={jumpSlot}
      />
      <footer className="np-pvw-foot">
        <span className="np-ellipsis">{footerLeft()}</span>
        <span className="np-pvw-foot-spacer" />
        <span ref={setJumpSlot} className="np-pv-foot-jumpslot" />
        <span className="np-pvw-foot-spacer" />
        <span className="np-pv-pos">
          {index + 1} / {queue.length}
        </span>
      </footer>
      {/* 八向边缘缩放热区（decorations(false) 无系统缩放框，Tauri 原生
          startResizeDragging 接管；z 轴高于内容低于弹窗） */}
      {RESIZE_DIRS.map((d) => (
        <div
          key={d}
          className={`np-pvw-rz np-pvw-rz-${d.toLowerCase()}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            void getCurrentWindow().startResizeDragging(d);
          }}
        />
      ))}
      <Dialog
        isOpen={confirmDel}
        className="np-dialog np-pvw-confirm"
        onClose={() => setConfirmDel(false)}
        isCloseButtonShown={false}
      >
        <DialogBody>
          <div className="np-pvw-confirm-title">{t("删除文件")}</div>
          <div className="np-pvw-confirm-msg">
            {t("确定将 \"{name}\" 移入回收站吗？", { name: entry.name })}
          </div>
        </DialogBody>
        <div className="np-pvw-confirm-foot">
          <Button size="small" onClick={() => setConfirmDel(false)}>
            {t("取消")}
          </Button>
          <Button size="small" intent="danger" onClick={doDelete}>
            {t("删除")}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
