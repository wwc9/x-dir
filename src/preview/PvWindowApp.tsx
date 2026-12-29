// 多窗格预览界面宿主（preview.html / pv-main 窗；2026-12-18 用户需求「预览
// 做成像主界面一样的多窗格模式」+ 2026-12-19 智能布局重设计「不留空窗格、
// 窗格四角/四边可拖拽调整尺寸邻居同步缩放、窗格数量根据预览内容确定 1-9
// 任意组合」——预设 picker 退役，布局 = 智能排列）：窗壳自绘顶栏（拖动区 +
// 智能重排 + 置顶 + 关闭）+ 内容区 PvGrid 绝对定位网格。渲染核心
// PreviewBody 与浮层/停靠同源；主题/语言/缩放/玻璃经 settings store 只读水
// 合对齐主窗。
// 上屏协议：Rust 隐藏建窗 → pvTakeInit 取载荷渲染 → 首帧双 rAF 后 pvReady
// 原子上屏（防闪白口径）。填充协议：首开载荷走 pvTakeInit；已开窗补填走
// "pv-fill" 事件（主窗 emitTo pv-main）。
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { Button } from "@blueprintjs/core";
import { Copy, Eye, Images, LayoutGrid, Pin, Square, X } from "lucide-react";

import { api, type FileEntry } from "../lib/ipc";
import { DENSITY } from "../lib/tokens";
import { t } from "../lib/i18n";
import { initTooltip } from "../lib/tooltip";
import { zoomStep } from "../lib/zoom";
import { previewKind } from "../lib/previewKind";
import { SEARCHABLE_KINDS } from "../lib/previewSearch";
import { dfsPanes, type LayoutNode } from "../lib/layoutTree";
import { emitPvAction } from "../lib/pvBus";
import { closePaneWithExitFx, stripPaths, usePvGrid } from "./pvGridStore";
import { PvGrid } from "./PvGrid";
import { useSettings } from "../stores/settings";
import { AppIcon, ic } from "../components/AppIcon";

/** 布局形状恢复校验（settings.pvWindowLayout 脏档兜底）：树根 type 合法即
 *  采纳（格数一致性由 store.init 判断，不一致按命中数智能重排） */
function asLayout(v: unknown): LayoutNode | null {
  if (!v || typeof v !== "object") return null;
  const t = (v as { type?: unknown }).type;
  return t === "pane" || t === "split" ? (v as LayoutNode) : null;
}

export function PvWindowApp() {
  const tree = usePvGrid((s) => s.tree);
  // 置顶显示（2026-12-19；settings.pvAlwaysOnTop 跨会话记忆，Rust 建窗按键
  // 定初始置顶，钉钮切换写回）——仅管窗口置顶，不再影响填充语义（同日废止
  // 「未置顶 = 替换内容」：用户定案空格恒为追加窗格，预览界面永不主动关闭）。
  // 默认不置顶（2026-12-19 用户需求改定案，settings 缺省同改 false）
  const [aot, setAot] = useState(false);
  // 语言订阅（2026-12-19 设置实时跟随）：t() 读 settings.lang，但本组件不订
  // 阅则 settings 更新不触发重渲染、界面文案停留在旧语言——订阅即重渲染链
  useSettings((s) => s.lang);
  // 跟随选中开关（2026-12-19 跟随模式）：Eye 钮切换，settings.pvFollowSelection
  // 持久化（单窗格时主窗选中变化自动换内容，多窗格布局不跟随）
  const follow = useSettings((s) => s.pvFollowSelection);
  // 最大化态（2026-12-19 双击界面顶栏拖动区 / 顶栏钮切换）：随 tauri://resize
  // 读 isMaximized 同步按钮图标（Square/Copy 与主窗 TitleBar 同语言）；放大态
  // 八向缩放热区让位（handler 读 maximizedRef）
  const [maximized, setMaximized] = useState(false);
  const maximizedRef = useRef(false);
  // 原生手势热窗（2026-12-19 边缘缩放三修；2026-12-21 扩至顶栏拖动区）：
  // 八向热区与顶栏拖动区按下即盖时间戳，失焦收回守卫读它——原生缩放/移动
  // 循环期间 Windows 可能送失焦（实测链路，循环内窗被误收回 = 缩放立即中
  // 断、顶栏/角落一点就收回后台），手势后 4s 内的失焦不收回
  const nativeGestureAtRef = useRef(0);

  const closeWin = () => void getCurrentWindow().close();
  const toggleMax = () =>
    void getCurrentWindow()
      .toggleMaximize()
      .catch(() => undefined);
  const toggleAot = () => {
    const next = !aot;
    setAot(next);
    void getCurrentWindow()
      .setAlwaysOnTop(next)
      .catch(() => undefined);
    // 置顶态跨会话记忆（2026-12-19 改定案）：写回 settings，Rust 建窗读此键
    // 定初始置顶
    void useSettings.getState().update({ pvAlwaysOnTop: next });
  };

  // ── 挂载：pvTakeInit 取载荷 + settings 水合（含持久化布局形状恢复）→
  //    填充网格 → 双 rAF 后 pvReady 原子上屏；"pv-fill" 监听承接已开窗补填 ──
  useEffect(() => {
    document.body.classList.add("np-pvw-body");
    // data-tip 气泡引擎（2026-12-19 缺口补齐）：tooltip 委托单例此前只在主
    // 窗/剪贴板浮窗/贴图窗初始化，预览窗整面 data-tip 全部哑然
    const offTip = initTooltip();
    let raf2 = 0;
    let disposed = false;
    void (async () => {
      try {
        await useSettings.getState().load();
      } catch {
        /* 水合失败按默认主题走 */
      }
      // 置顶态水合（2026-12-19 改定案置顶跨会话记忆）：Rust 建窗已按
      // settings.pvAlwaysOnTop 定初始置顶，前端仅镜像钉钮显示
      const aotSaved = useSettings.getState().pvAlwaysOnTop;
      setAot(aotSaved);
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
    // 已开窗补填（2026-12-19 用户定案「空格恒为追加窗格」）：预览界面永不主
    // 动关闭/替换——每次空格都在现有界面上新增窗格（「已在预览中的文件再按
    // = 关闭该格」toggle 见 store.append）；sameQueue = 主窗列表快照未变（方
    // 案 5 免重传）：队列沿用已有，只换命中集——队列字段缺省不可直接用
    const unFill = listen<{ queue?: FileEntry[]; selected: string[]; sameQueue?: boolean }>(
      "pv-fill",
      ({ payload }) => {
        const q = payload.sameQueue ? usePvGrid.getState().queue : payload.queue ?? [];
        usePvGrid.getState().append(q, payload.selected);
      },
    );
    // 主窗胶囊菜单「智能排列」（"pv-relayout" 定点事件）
    const unRelayout = listen("pv-relayout", () => {
      usePvGrid.getState().relayout();
    });
    // 跟随选中（2026-12-19 跟随模式）：主窗转发器定点推送的选中条目，store
    // 仅单窗格换内容（多窗格布局不跟随）
    const unFollowEvt = listen<FileEntry>("pv-follow", ({ payload }) => {
      usePvGrid.getState().followEntry(payload);
    });
    // 设置实时跟随（2026-12-19）：主窗 save_settings 成功后 Rust 定点广播，
    // 防抖重跑 load——load 内对当前 WebView 重放主题/玻璃/缩放/字体/度量并
    // 刷 store，语言经上方 lang 订阅触发重渲染。pv 自身 update 保存也会收到
    // 回声（同值重放，无害）
    let settingsT = 0;
    const unSettings = listen("settings-changed", () => {
      window.clearTimeout(settingsT);
      settingsT = window.setTimeout(() => {
        void useSettings.getState().load().catch(() => undefined);
      }, 150);
    });
    return () => {
      disposed = true;
      offTip();
      cancelAnimationFrame(raf2);
      window.clearTimeout(settingsT);
      document.body.classList.remove("np-pvw-body");
      void unFill.then((f) => f());
      void unRelayout.then((f) => f());
      void unFollowEvt.then((f) => f());
      void unSettings.then((f) => f());
    };
  }, []);

  // ── 最大化态跟踪（2026-12-19 顶栏钮 + 双击拖动区）：resize 事件读
  //    isMaximized 同步按钮图标与热区守卫 ──
  useEffect(() => {
    const win = getCurrentWindow();
    const un = win.onResized(async () => {
      const m = await win.isMaximized().catch(() => false);
      maximizedRef.current = m;
      setMaximized(m);
    });
    return () => {
      void un.then((f) => f()).catch(() => undefined);
    };
  }, []);

  // ── 失焦即收回（2026-12-19 弹出/收回节奏）：预览窗激活时用户点击窗外任
  //    何地方（主窗列表 / 其他应用）→ 退到主窗之后不再挡内容；下次空格再弹
  //    出到前台。聚焦中的点击窗内元素不触发 ──
  useEffect(() => {
    const win = getCurrentWindow();
    const un = win.onFocusChanged(({ payload }) => {
      // 缩放手势守卫：八向热区按下后的失焦 = 原生缩放循环的伴生事件，不是
      // 「用户点击窗外」——照常收回会把正在调整的窗拽到主窗背后（2026-12-19）
      if (!payload && Date.now() - nativeGestureAtRef.current > 4000)
        void api.pvRecede().catch(() => undefined);
    });
    return () => {
      void un.then((f) => f()).catch(() => undefined);
    };
  }, []);

  // ── 窗几何无记忆（2026-12-19 同心圆环模型）：尺寸恒按主窗外框比例面积
  //    守恒展开、外框中心对齐主窗中心，全在 Rust 建窗路径；几何记忆 retired
  //    （旧记忆覆盖曾把手拖形状带回破坏同心比例），Moved/Resized 落盘钩子
  //    已拆 ──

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

  // ── 本地键盘：Esc 关窗（一铳关全）、Ctrl+W 关窗、Ctrl+±/0 界面缩放、
  //    Ctrl+F 预览内查找、Delete 删活动格文件、Enter 打开、↑↓ 活动格队列
  //    循环（输入/按钮焦点让位）──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (tgt?.closest?.("input, textarea")) return;
      const k = e.key;
      const ctrl = e.ctrlKey || e.metaKey;
      const g = usePvGrid.getState();
      // 界面缩放（2026-12-19 缺口补齐，与主窗 keyboard.ts 同分支同口径）：
      // 此前该组合落 WebView2 原生页面缩放，与受管 uiZoom 打架且无钳制
      if (ctrl && ["=", "+", "-", "0"].includes(k)) {
        const s = useSettings.getState();
        s.update({ uiZoom: k === "0" ? 1 : zoomStep(s.uiZoom, k === "-" ? -1 : 1) });
        e.preventDefault();
        return;
      }
      if (k === "Escape" || (ctrl && !e.altKey && k.toLowerCase() === "w")) {
        e.preventDefault();
        // Esc 阶梯：临时放大态先还原（2026-12-19），再一铳关全；Ctrl+W 恒关窗
        if (k === "Escape" && g.zoomedPaneId) {
          g.setZoomed(null);
          return;
        }
        closeWin();
        return;
      }
      // Ctrl+1~9 聚焦第 N 预览窗格（2026-12-19，与主窗 Ctrl+数字聚焦窗格同
      // 族；只依赖布局树，置于活动格解析之前）
      if (ctrl && !e.altKey && !e.shiftKey && /^[1-9]$/.test(k)) {
        const target = dfsPanes(g.tree)[parseInt(k, 10) - 1];
        if (target) {
          e.preventDefault();
          g.setActive(target.id);
        }
        return;
      }
      const pane = dfsPanes(g.tree).find((p) => p.id === g.activePaneId) ?? dfsPanes(g.tree)[0];
      if (!pane) return;
      const path = pane.tabs[0].path;
      const entry = g.queue[g.queueIndex[path] ?? -1] ?? null;
      // Ctrl+M 临时放大/还原活动窗格（2026-12-19，与主窗 Ctrl+M 同键位族；
      // 双击窗格顶栏同效，Esc 还原）
      if (ctrl && !e.altKey && !e.shiftKey && k.toLowerCase() === "m") {
        e.preventDefault();
        g.setZoomed(g.zoomedPaneId === pane.id ? null : pane.id);
        return;
      }
      // 预览内查找（2026-12-19 缺口补齐，shortcuts preview-search 承诺键位，
      // 此前只能点击查找钮唤起；活动格内容不可查找时静默）
      if (ctrl && !e.altKey && !e.shiftKey && k.toLowerCase() === "f") {
        if (entry && !entry.isDir && SEARCHABLE_KINDS.has(previewKind(entry.name))) {
          e.preventDefault();
          g.requestSearch(pane.id);
        }
        return;
      }
      const onBtn = document.activeElement?.tagName === "BUTTON";
      // Space 关闭聚焦窗格（2026-12-19 用户需求）：预览界面激活（聚焦）时按
      // 空格 = 关闭当前聚焦窗格（树折叠邻居吞并）；仅一个窗格时连闭整个预览
      // 界面。按钮聚焦时空格让位原生激活（与 Enter 同口径）
      if (k === " " && !e.repeat && !onBtn) {
        e.preventDefault();
        closePaneWithExitFx([pane.id]);
        return;
      }
      // Ctrl+X 剪切活动格文件（2026-12-19，pvBus 走主窗应用剪贴板）；正文选
      // 区在场时交还浏览器原生剪切（主窗 keyboard 文本复制让路同口径）
      if (ctrl && !e.altKey && !e.shiftKey && k.toLowerCase() === "x") {
        const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
        if (sel && sel.type === "Range" && !sel.isCollapsed) return;
        if (entry) {
          e.preventDefault();
          emitPvAction({ type: "cutFile", paths: [entry.path] });
        }
        return;
      }
      // F2 就地重命名（2026-12-19，窗格顶栏文件名变输入框，Enter 提交 / Esc
      // 或失焦退出）
      if (k === "F2" && !e.repeat && entry) {
        e.preventDefault();
        g.requestRename(pane.id);
        return;
      }
      if (k === "Delete" && !e.repeat && entry) {
        e.preventDefault();
        emitPvAction({ type: "delete", paths: [entry.path] });
        // 删除后本格退场折叠（np-pane-exit 淡出；不留空窗格；最后一格 = 关
        // 闭预览界面）
        closePaneWithExitFx([pane.id]);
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

  // ── Ctrl+滚轮 / 触控板捏合缩放（2026-12-19 缺口补齐，App.onZoomWheel 同
  //    款）：deltaY 累积过阈值步进一档防捏合连跳，preventDefault 拦下页面
  //    原生缩放；图片上的滚轮由 ImagePreview 自行消费（阻断到 window）──
  useEffect(() => {
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      acc += e.deltaY;
      if (Math.abs(acc) < 40) return;
      const dir = acc < 0 ? 1 : -1;
      acc = 0;
      const s = useSettings.getState();
      s.update({ uiZoom: zoomStep(s.uiZoom, dir) });
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div className="np-pvw">
      <header
        className="np-pvw-head"
        data-tauri-drag-region
        onPointerDown={() => {
          // 顶栏拖动区按下盖手势时间戳（2026-12-21 用户实报「点顶栏/右上角
          // 一点就自动收回后台」）：startDragging 原生移动循环的伴生失焦与
          // 缩放循环同病；点击顶栏 ≠ 点击窗外，永不收回
          nativeGestureAtRef.current = Date.now();
        }}
        onDoubleClick={(e) => {
          // 双击拖动区最大化/还原（2026-12-19；按钮上双击不劫持）
          if ((e.target as HTMLElement).closest("button")) return;
          void getCurrentWindow()
            .toggleMaximize()
            .catch(() => undefined);
        }}
      >
        <AppIcon icon={Images} size={DENSITY.iconSm} colorVar="--np-accent" />
        <span className="np-pvw-title" data-tauri-drag-region>
          {t("预览界面")}
        </span>
        <span className="np-pvw-head-spacer" data-tauri-drag-region />
        <Button
          minimal
          size="small"
          icon={ic(LayoutGrid)}
          data-tip={t("智能排列") + " · " + t("双击窗格交点同效")}
          onClick={() => usePvGrid.getState().relayout()}
        />
        <Button
          minimal
          size="small"
          icon={ic(Eye)}
          active={follow}
          data-tip={
            follow
              ? t("跟随主窗选中：开（点击关闭；单窗格时主窗选中变化自动换内容）")
              : t("跟随主窗选中：关（点击开启；单窗格时主窗选中变化自动换内容）")
          }
          aria-pressed={follow}
          onClick={() => void useSettings.getState().update({ pvFollowSelection: !follow })}
        />
        <Button
          minimal
          size="small"
          className={`np-pvw-aot${aot ? " np-pvw-aot-on" : ""}`}
          icon={ic(Pin)}
          data-tip={aot ? t("取消置顶") : t("窗口置顶")}
          aria-pressed={aot}
          onClick={toggleAot}
        />
        <Button
          minimal
          size="small"
          icon={ic(maximized ? Copy : Square)}
          data-tip={maximized ? t("还原") : t("最大化")}
          aria-pressed={maximized}
          onClick={toggleMax}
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
          接管；z 轴高于内容低于弹窗，顶栏上方四角/上缘也归热区——右上角落偏
          到拖动区 = 拖动不收回 2026-12-21）。顶栏按钮经 CSS
          （.np-pvw-head .bp6-button z95）浮到热区之上（2026-12-28 用户实报
          「边框太大挡住点击角度的按钮」；12-29 收窄后角热区与按钮矩形已零
          重叠，z95 保留为保险）。热区尺寸 = 贴边细带 中缘 4px / 角 8px
          （index.css 同处记录沿革：2026-12-19 加宽到 10/22 → 2026-12-29 用户
          实报「右上角激活拖拽的地方太宽了，有时候鼠标在关闭按钮上也能激活
          拖拽右上角的鼠标样式，应该要鼠标悬停在边框线条上再激活」收窄；窗外
          脱靶与带宽无关，不复发脱靶收回）。
          最大化态拖边缘 = 先还原再继续调尺寸（Windows 惯例，2026-12-19 前是
          静默 return——用户观感「不支持拖拽调整大小」）；按下先 setFocus（非
          激活窗首按即调整，激活与调整同手势一步完成）并盖原生手势时间戳
          （失焦收回守卫读它） */}
      {RESIZE_DIRS.map((d) => (
        <div
          key={d}
          className={`np-pvw-rz np-pvw-rz-${d.toLowerCase()}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            nativeGestureAtRef.current = Date.now();
            const win = getCurrentWindow();
            if (maximizedRef.current) {
              maximizedRef.current = false;
              setMaximized(false);
              void win.unmaximize().catch(() => undefined);
            }
            void win.setFocus().catch(() => undefined);
            void win.startResizeDragging(d);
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
