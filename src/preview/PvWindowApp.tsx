// 多窗格预览界面宿主（preview.html / pv-main 窗，2026-12-18 用户需求「预览
// 做成像主界面一样的多窗格模式：预设布局快速切换、窗格拖动交换、所有预览
// 窗格在一个独立预览界面里，默认出现在主界面中间，可拖到主界面外，每个
// 窗格有独立顶栏按钮」；散开的逐文件多窗模型同日被本界面整体取代）：窗壳
// 自绘顶栏（拖动区 + 布局预设 picker + 置顶 + 关闭）+ 内容区 PvGrid 布局
// 树网格。渲染核心 PreviewBody 与浮层/停靠同源；主题/语言/缩放/玻璃经
// settings store 只读水合对齐主窗。
// 上屏协议：Rust 隐藏建窗 → pvTakeInit 取载荷渲染 → 首帧双 rAF 后 pvReady
// 原子上屏（防闪白口径）。填充协议：首开载荷走 pvTakeInit；已开窗补填走
// "pv-fill" 事件（主窗 emitTo pv-main）。
import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { Button, PopoverNext } from "@blueprintjs/core";
import { Images, LayoutTemplate, Pin, PinOff, X } from "lucide-react";

import { api, type FileEntry } from "../lib/ipc";
import { DENSITY } from "../lib/tokens";
import { t } from "../lib/i18n";
import {
  applyPreset,
  dfsPanes,
  mkPane,
  treeDividers,
  type LayoutNode,
  type Preset,
} from "../lib/layoutTree";
import { emitPvAction } from "../lib/pvBus";
import { stripPaths, usePvGrid } from "./pvGridStore";
import { PvGrid } from "./PvGrid";
import { useSettings } from "../stores/settings";
import { AppIcon, ic } from "../components/AppIcon";

/** 预设清单（与主窗 Sidebar PRESET_LIST 同源数据副本——不 import Sidebar
 *  避免 bundle 拖带；标签词条主窗已收录） */
const PRESET_LIST: { id: Preset; label: string; tip: string }[] = [
  { id: "1x1", label: "单格", tip: "单窗格" },
  { id: "1x2", label: "左右两栏 1×2", tip: "左右两栏" },
  { id: "2x1", label: "上下两行 2×1", tip: "上下两行" },
  { id: "1x3", label: "三栏 1×3", tip: "三栏" },
  { id: "3x1", label: "三行 3×1", tip: "三行" },
  { id: "2x2", label: "四宫格 2×2", tip: "四宫格" },
  { id: "2x3", label: "六宫格·竖 2×3", tip: "两行三列" },
  { id: "3x2", label: "六宫格·横 3×2", tip: "三行两列" },
  { id: "3x3", label: "九宫格 3×3", tip: "九宫格" },
  { id: "1|2", label: "左侧栏 + 右上下", tip: "左侧栏，右侧上下两格" },
  { id: "2|1", label: "右侧栏 + 左上下", tip: "右侧栏，左侧上下两格" },
  { id: "1+2", label: "顶栏 + 下左右", tip: "顶栏，下方左右两格" },
  { id: "2+1", label: "底栏 + 上左右", tip: "底栏，上方左右两格" },
  { id: "1+3", label: "顶栏 + 双侧栏", tip: "顶栏，下方三栏" },
  { id: "bento-t", label: "便当·上二下一", tip: "上两格 + 下整行（均分）" },
  { id: "bento-l", label: "便当·左一右二", tip: "左整列 + 右两格（均分）" },
];

/** 布局形状恢复校验（settings.pvWindowLayout 脏档兜底）：树根 type 合法即
 *  采纳（深层形状由 layoutTree 纯函数与渲染端兜底） */
function asLayout(v: unknown): LayoutNode | null {
  if (!v || typeof v !== "object") return null;
  const t = (v as { type?: unknown }).type;
  return t === "pane" || t === "split" ? (v as LayoutNode) : null;
}

// 预设树缓存（缩略图描线用；applyPreset 结果仅取结构，路径为空占位）
const _presetTrees = new Map<Preset, LayoutNode>();
function previewTreeCache(preset: Preset): LayoutNode {
  let tree = _presetTrees.get(preset);
  if (!tree) {
    tree = applyPreset(mkPane(""), preset);
    _presetTrees.set(preset, tree);
  }
  return tree;
}

/** 预设描线缩略（主窗 MiniTreeSvg 同款 treeDividers 描线，轻量副本） */
function MiniTree({ preset, size }: { preset: Preset; size: number }) {
  const dividers = treeDividers(previewTreeCache(preset), size);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <rect x={0.5} y={0.5} width={size - 1} height={size - 1} rx={2.5} fill="none" stroke="currentColor" />
      {dividers.map((l, i) => (
        <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} stroke="currentColor" />
      ))}
    </svg>
  );
}

export function PvWindowApp() {
  const tree = usePvGrid((s) => s.tree);
  const [aot, setAot] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const closeWin = () => void getCurrentWindow().close();
  const toggleAot = () => {
    const next = !aot;
    setAot(next);
    void getCurrentWindow()
      .setAlwaysOnTop(next)
      .catch(() => undefined);
  };

  // ── 挂载：pvTakeInit 取载荷 + settings 水合（含持久化布局形状恢复）→
  //    填充网格 → 双 rAF 后 pvReady 原子上屏；"pv-fill" 监听承接已开窗补填 ──
  useEffect(() => {
    document.body.classList.add("np-pvw-body");
    let raf2 = 0;
    let disposed = false;
    void (async () => {
      try {
        await useSettings.getState().load();
      } catch {
        /* 水合失败按默认主题走 */
      }
      const restored = asLayout(useSettings.getState().pvWindowLayout);
      const payload = await api.pvTakeInit().catch(() => null);
      if (disposed) return;
      usePvGrid
        .getState()
        .init(payload?.queue ?? [], payload?.selected ?? [], restored);
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => void api.pvReady().catch(() => undefined));
      });
      void raf1;
    })();
    const unFill = listen<{ queue: FileEntry[]; selected: string[] }>("pv-fill", ({ payload }) => {
      usePvGrid.getState().init(payload.queue, payload.selected, null);
    });
    // 主窗胶囊菜单「布局预设」快速切换（"pv-preset" 定点事件）
    const unPreset = listen<Preset>("pv-preset", ({ payload }) => {
      usePvGrid.getState().applyPreset(payload);
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(raf2);
      document.body.classList.remove("np-pvw-body");
      void unFill.then((f) => f());
      void unPreset.then((f) => f());
    };
  }, []);

  // ── 几何记忆：移动/缩放防抖 600ms 经 pv_save_geometry 直写（与散窗同口径）──
  useEffect(() => {
    let saveT: number | undefined;
    const saveGeom = () => {
      const w = getCurrentWindow();
      void (async () => {
        try {
          const sf = await w.scaleFactor();
          const p = (await w.outerPosition()).toLogical(sf);
          void api
            .pvSaveGeometry({ x: Math.round(p.x), y: Math.round(p.y), w: window.innerWidth, h: window.innerHeight })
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

  // ── 布局形状持久化：树变化（引用比较，拖拽高亮等噪声不触发）防抖 600ms
  //    → pv_save_layout（stripPaths 剥离文件路径，磁盘只存形状/sizes）──
  useEffect(() => {
    let saveT: number | undefined;
    let lastTree = usePvGrid.getState().tree;
    const un = usePvGrid.subscribe((s) => {
      if (s.tree === lastTree) return;
      lastTree = s.tree;
      window.clearTimeout(saveT);
      saveT = window.setTimeout(() => {
        void api
          .pvSaveLayout(stripPaths(s.tree) as unknown as Record<string, unknown>)
          .catch(() => undefined);
      }, 600);
    });
    return () => {
      window.clearTimeout(saveT);
      un();
    };
  }, []);

  // ── 本地键盘：Esc 关窗（一铳关全）、Ctrl+W 关窗、Delete 删活动格文件、
  //    Enter 打开、↑↓ 活动格队列循环（输入/按钮焦点让位）──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (tgt?.closest?.("input, textarea")) return;
      const k = e.key;
      const g = usePvGrid.getState();
      if (k === "Escape" || ((e.ctrlKey || e.metaKey) && !e.altKey && k.toLowerCase() === "w")) {
        e.preventDefault();
        closeWin();
        return;
      }
      const pane = dfsPanes(g.tree).find((p) => p.id === g.activePaneId) ?? dfsPanes(g.tree)[0];
      if (!pane) return;
      const path = pane.tabs[0].path;
      const entry = g.queue[g.queueIndex[path] ?? -1] ?? null;
      const onBtn = document.activeElement?.tagName === "BUTTON";
      if (k === "Delete" && !e.repeat && entry) {
        e.preventDefault();
        emitPvAction({ type: "delete", paths: [entry.path] });
        g.clearPane(pane.id);
        return;
      }
      if (k === "Enter" && !onBtn && entry) {
        e.preventDefault();
        void api.openItem(entry.path).catch(() => undefined);
        return;
      }
      if (k === "ArrowDown" || k === "ArrowUp") {
        e.preventDefault();
        g.cycle(pane.id, k === "ArrowDown" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="np-pvw">
      <header className="np-pvw-head" data-tauri-drag-region>
        <AppIcon icon={Images} size={DENSITY.iconSm} colorVar="--np-accent" />
        <span className="np-pvw-title" data-tauri-drag-region>
          {t("预览界面")}
        </span>
        <span className="np-pvw-head-spacer" data-tauri-drag-region />
        <PopoverNext
          isOpen={pickerOpen}
          onClose={() => setPickerOpen(false)}
          placement="bottom-end"
          arrow={false}
          content={
            <div className="np-pvw-picker">
              {PRESET_LIST.map((p) => (
                <button
                  key={p.id}
                  className="np-pvw-preset"
                  data-tip={`${t(p.label)} · ${t(p.tip)}`}
                  onClick={() => {
                    usePvGrid.getState().applyPreset(p.id);
                    setPickerOpen(false);
                  }}
                >
                  <MiniTree preset={p.id} size={30} />
                </button>
              ))}
            </div>
          }
        >
          <Button
            minimal
            size="small"
            icon={ic(LayoutTemplate)}
            data-tip={t("布局预设")}
            onClick={() => setPickerOpen((v) => !v)}
          />
        </PopoverNext>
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
          data-tip={t("关闭")} data-kbd="Esc / Ctrl+W"
          onClick={closeWin}
        />
      </header>
      <div className="np-pvw-body-grid">
        <PvGrid node={tree} />
      </div>
      {/* 八向边缘缩放热区（decorations(false) 无系统缩放框，startResizeDragging
          接管；z 轴高于内容低于弹窗） */}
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
    </div>
  );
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
