import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Copy,
  FolderInput,
  Inbox,
  PanelLeftClose,
  PanelLeftOpen,
  Trash2,
  X,
} from "lucide-react";

import { api, THIS_PC } from "../lib/ipc";
import { applyPreset, mkPane, treeDividers, type LayoutNode, type Preset } from "../lib/layoutTree";
import { extOf, fileIcon } from "../lib/fileIcons";
import { fileNameOf } from "../lib/path";
import {
  shelfCtrlToggle,
  shelfEmptySel,
  shelfEntryIsDir,
  shelfPruneSel,
  shelfSelectAll,
  shelfSelectOnly,
  shelfSelectedPaths,
  shelfShiftRange,
  type ShelfSel,
} from "../lib/shelf";
import { DENSITY } from "../lib/tokens";
import { useDnd } from "../stores/dnd";
import { useIcons } from "../stores/icons";
import { useLayout } from "../stores/layout";
import { usePanes } from "../stores/panes";
import { useSettings } from "../stores/settings";
import { useT } from "../lib/i18n";
import { useUi } from "../stores/ui";
import { beginShelfDrag, endShelfDrag } from "../lib/oleDispatch";
import { revealInActivePane } from "../lib/reveal";
import { AppIcon } from "./AppIcon";
import { FadeInIcon } from "./FileList";

// 下限与默认宽同值：标题「收藏夹」+ 两钮单行最小需求（旧方案卡口径沿用 168）
const W_MIN = 168;
const W_MAX = 340;
/** 上下分割比例钳制（收藏夹卡占比）：两侧各保 20% 可用高度 */
const SPLIT_MIN = 0.2;
const SPLIT_MAX = 0.8;

/** 布局缩略图（描线风格，同布局预设图示）：外框圆角矩形 + 内部分割线；
 *  线段几何由 lib/layoutTree.ts 的 treeDividers 纯函数给出（带单测）。
 *  2026-12-08 起由顶部方案条带（SchemeStrip）共用 */
export function MiniTreeSvg({ node, size }: { node: LayoutNode; size: number }) {
  return (
    <svg
      className="np-side-svg"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden
    >
      <rect
        x={0.5}
        y={0.5}
        width={size - 1}
        height={size - 1}
        rx={2.5}
        fill="none"
        stroke="currentColor"
      />
      {treeDividers(node, size).map((l, i) => (
        <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} stroke="currentColor" />
      ))}
    </svg>
  );
}

/** 布局预设（顺序与图示一致）：应用 = 以当前窗格路径按预设重建分割树。
 *  导出供顶栏「更多」菜单的布局预设子菜单复用同一清单 */
export const PRESET_LIST: { id: Preset; label: string; tip: string }[] = [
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

/** 各预设的示意树：仅用于渲染描线缩略图，不参与真实布局 */
const PRESET_TREES = Object.fromEntries(
  PRESET_LIST.map((p) => [p.id, applyPreset(mkPane(THIS_PC), p.id)]),
) as Record<Preset, LayoutNode>;

/** 布局预设选择面板（16 种，4×4；挂在顶栏"布局预设"按钮下，2026-10-12 自边栏移入）：
 *  应用后弹层保持打开，可连续试排 */
export function PresetPicker() {
  const t = useT();
  return (
    <div className="np-layoutpicker">
      {PRESET_LIST.map((p) => (
        <button
          key={p.id}
          className="np-layouttile"
          data-tip={t(p.tip)}
          onClick={() => useLayout.getState().preset(p.id)}
        >
          <span className="np-side-thumb">
            <MiniTreeSvg node={PRESET_TREES[p.id]} size={DENSITY.sideThumbLg} />
          </span>
          <span>{t(p.label)}</span>
        </button>
      ))}
      <div className="np-layouthint">
        {t("预设之外，每个窗格可继续 ──/│ 递归分裂成任意混合布局")}
      </div>
    </div>
  );
}

/** 暂存区多选 + 行拖出（展开卡与折叠飞出面板共用，2026-12-07 用户需求
 *  「暂存区要支持多选」；选中模型纯函数在 lib/shelf.ts 配单测）：Explorer
 *  口径——plain 点击 = 单选（按下即选，未选中行；已选中行 up 未拖拽才折叠
 *  到该条，保住多选拖出）；Ctrl 点击 = 增减选（减选延迟到 up 未拖拽才生效，
 *  Ctrl+拖拽仍带整份选中）；Shift 点击 = anchor 连选区间。≥5px 位移进入
 *  OLE 拖出，载荷 = 整份选中（顺序同暂存列表）；Explorer 落点明确回传 move
 *  才成批移出暂存（应用内落点由 oleDispatch.handleDrop 统一决策）。右键 =
 *  应用菜单（全选/移出所选/清空），作用于当前选中集；右键落在未选中行先
 *  单选该条（Explorer 惯例）。 */
function useShelfSel(items: string[]) {
  const t = useT();
  const [sel, setSel] = useState<ShelfSel>(shelfEmptySel);
  const selRef = useRef(sel);
  const applySel = useCallback((next: ShelfSel) => {
    selRef.current = next;
    setSel(next);
  }, []);

  // 条目变动（行内 X/批量移出/拖出 move 结算/外部拖入）后修剪选中集；
  // 无变化时 shelfPruneSel 返回同引用，React 同值跳出不再渲染
  useEffect(() => {
    applySel(shelfPruneSel(selRef.current, items));
  }, [items, applySel]);

  // Esc 清选（捕获；飞出面板的 Esc 关面板并存——关面板卸载同样清空）。
  // 对话框/整页浮层打开时不连带清选——Esc 的首要语义是关浮层，暂存区选中
  // 不应被语义外溢清掉（2026-12-07 审查）
  useEffect(() => {
    if (!sel.keys.size) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const ui = useUi.getState();
      if (
        ui.dialog ||
        ui.settingsTab ||
        ui.menuPage ||
        ui.globalSearch ||
        ui.calendarOpen ||
        ui.statsOpen ||
        ui.aboutOpen
      ) {
        return;
      }
      applySel(shelfEmptySel);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [sel.keys.size, applySel]);

  const removeSelected = useCallback(() => {
    const paths = shelfSelectedPaths(useSettings.getState().staging, selRef.current);
    if (!paths.length) return;
    useSettings.getState().removeShelfMany(paths);
    applySel(shelfEmptySel);
  }, [applySel]);

  /** 行右键菜单：作用于当前选中集（未选中行先单选该条） */
  const rowContextMenu = useCallback(
    (e: React.MouseEvent, path: string) => {
      const key = path.toLowerCase();
      if (!selRef.current.keys.has(key)) applySel(shelfSelectOnly(key));
      const n = selRef.current.keys.size;
      useUi.getState().openMenu(
        [
          {
            label: t("全选"),
            disabled: n >= items.length,
            action: () => applySel(shelfSelectAll(items)),
          },
          { label: t("移出所选 {n} 项", { n }), danger: true, action: removeSelected },
          { sep: true },
          {
            label: t("清空暂存区"),
            danger: true,
            action: () => {
              useSettings.getState().clearShelf();
              applySel(shelfEmptySel);
            },
          },
        ],
        e.clientX,
        e.clientY,
      );
    },
    [items, applySel, removeSelected, t],
  );

  /** 行 mousedown：多选语义（见顶部注释）+ ≥5px 臂 OLE 拖出 */
  const rowMouseDown = useCallback(
    (e: React.MouseEvent, path: string) => {
      if (e.button !== 0) return; // 右键走 rowContextMenu，中键无语义
      const key = path.toLowerCase();
      const pressed = selRef.current.keys.has(key);
      const ctrl = e.ctrlKey || e.metaKey;
      let pendingCtrlRemove = false;
      let pendingCollapse = false;
      if (e.shiftKey) {
        applySel(shelfShiftRange(selRef.current, items, key));
      } else if (ctrl) {
        if (pressed) {
          // 视觉暂留：up 未拖拽才真减选（Ctrl+拖拽仍带整份选中）
          pendingCtrlRemove = true;
        } else {
          applySel(shelfCtrlToggle(selRef.current, key));
        }
      } else if (pressed) {
        // 已选中行 plain 按下：保持多选（拖出 = 整份），up 未拖拽折叠单选
        pendingCollapse = true;
      } else {
        applySel(shelfSelectOnly(key));
      }

      const startX = e.clientX;
      const startY = e.clientY;
      const onMove = (ev: MouseEvent) => {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        cleanup();
        // 标记暂存区拖拽源：落点分发按标题切换钮的 移动/复制 语义执行传输；
        // 应用内落点（窗格/暂存区）的移出由 handleDrop 统一决策（有完整落点
        // 上下文，暂存条目拖回暂存区 = 无操作），这里只结算拖出到 Explorer
        // 的 OLE 效果（明确回传 move 才成批移出暂存，copy 保留条目）
        const paths = shelfSelectedPaths(useSettings.getState().staging, selRef.current);
        const drag = paths.length ? paths : [path];
        beginShelfDrag();
        api
          .startDrag(drag)
          .then((effect) => {
            endShelfDrag();
            if (effect === "move") useSettings.getState().removeShelfMany(drag);
          })
          .catch((err) => {
            endShelfDrag();
            useUi.getState().toast(String(err), "error");
          });
      };
      const onUp = () => {
        cleanup();
        // 按下期间条目可能已被移走（理论边界），不回选已不存在的键
        const live = useSettings.getState().staging.some((p) => p.toLowerCase() === key);
        if (!live) return;
        if (pendingCtrlRemove) applySel(shelfCtrlToggle(selRef.current, key));
        else if (pendingCollapse) applySel(shelfSelectOnly(key));
      };
      const cleanup = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [items, applySel],
  );

  /** 列表空白按下 = 清选（Explorer 口径；行内按下冒泡 target ≠ 容器不触发） */
  const listMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget && selRef.current.keys.size) {
        applySel(shelfEmptySel);
      }
    },
    [applySel],
  );

  return { sel, rowMouseDown, rowContextMenu, listMouseDown, removeSelected };
}

/** 暂存区（侧边栏下半）：临时拖放文件/文件夹，用到时拖出到目标窗格。
 *  拖入 = OLE 落点分流（oleDispatch 命中 [data-shelf] 即入库，Explorer 拖入同管线）；
 *  拖出 = 行拖起走同一 startDrag 管线，落窗格即移动，effect ≠ none 视为已取走并移出暂存。 */
function Shelf() {
  const t = useT();
  const items = useSettings((s) => s.staging);
  const realIcons = useSettings((s) => s.realIcons);
  const stagingMode = useSettings((s) => s.stagingMode);
  const iconMap = useIcons((s) => s.icons);
  const extMap = useIcons((s) => s.exts);
  const point = useDnd((s) => s.point);
  const shelfSel = useShelfSel(items);
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);

  // 真实图标：与文件列表同源（设置 realIcons 开关 + icons store 路径表/扩展名共享表）；
  // 暂存区条目 ≤200 全量直发（immediate 跳过防抖，条目少无需可见窗裁剪）
  useEffect(() => {
    if (!realIcons || !items.length) return;
    useIcons.getState().requestIcons(items, true);
  }, [items, realIcons]);

  // OLE 拖拽悬停高亮：dnd store 推 CSS 坐标，与自身矩形判定
  useEffect(() => {
    if (!point || !ref.current) {
      setOver(false);
      return;
    }
    const r = ref.current.getBoundingClientRect();
    setOver(
      point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom,
    );
  }, [point]);

  return (
    <div ref={ref} className={`np-shelf${over ? " on" : ""}`} data-shelf>
      <div className="np-side-h">
        <span className="np-shelf-title">{t("暂存区")}</span>
        <div className="np-side-actions">
          {/* 拖出语义切换（2026-10-21 定案 · 方案 F 滑块式双图标分段，替换原双段
              文字分段）：thumb 滑块平移指示当前态，folder-input = 移动、copy = 复制，
              两态同见点另一半即切换；移动 = 落窗格即移动并移出暂存（默认）；
              复制 = 复制到目标窗格、条目保留。几何 2026-10-22 锁定 22+2+22，
              与布局方案卡标题行 .np-side-add 逐列对齐（见 index.css .np-shelf-modeseg） */}
          <span
            className="np-shelf-modeseg"
            role="group"
            aria-label={t("拖出语义：移动/复制")}
            data-mode={stagingMode}
          >
            <span className="np-shelf-modeseg-thumb" aria-hidden />
            <button
              className={stagingMode === "move" ? "on" : ""}
              data-tip={
                stagingMode === "move"
                  ? t("移动：拖动条目到窗格即移动，并移出暂存（当前模式）")
                  : t("切换为移动：拖动条目到窗格即移动，并移出暂存")
              }
              aria-label={t("拖出语义：移动")}
              aria-pressed={stagingMode === "move"}
              onClick={() => useSettings.getState().update({ stagingMode: "move" })}
            >
              <AppIcon icon={FolderInput} size={DENSITY.iconSm} />
            </button>
            <button
              className={stagingMode === "copy" ? "on" : ""}
              data-tip={
                stagingMode === "copy"
                  ? t("复制：拖动条目到窗格即复制，保留原件（当前模式）")
                  : t("切换为复制：拖动条目到窗格即复制，保留原件")
              }
              aria-label={t("拖出语义：复制")}
              aria-pressed={stagingMode === "copy"}
              onClick={() => useSettings.getState().update({ stagingMode: "copy" })}
            >
              <AppIcon icon={Copy} size={DENSITY.iconSm} />
            </button>
          </span>
          <button
            className="np-side-add"
            data-tip={t("清空暂存区")}
            disabled={!items.length}
            onClick={() => useSettings.getState().clearShelf()}
          >
            <AppIcon icon={Trash2} size={DENSITY.iconSm} />
          </button>
        </div>
      </div>
      {items.length === 0 ? (
        <div className="np-shelf-empty">
          <div className="np-shelf-empty-badge">
            <AppIcon icon={Inbox} size={DENSITY.iconLg} />
          </div>
          <div className="np-shelf-empty-main">{t("暂存区还是空的")}</div>
          <div className="np-shelf-empty-sub">{t("拖入文件/文件夹即可暂存，跨会话保留")}</div>
        </div>
      ) : (
        <div className="np-shelf-list" onMouseDown={shelfSel.listMouseDown}>
          {items.map((p) => {
            const name = fileNameOf(p);
            const isDir = shelfEntryIsDir(p);
            const spec = fileIcon(name, isDir);
            const k = p.toLowerCase();
            return (
              <div
                key={k}
                className={`np-shelf-row${shelfSel.sel.keys.has(k) ? " is-sel" : ""}`}
                data-tip={p}
                onMouseDown={(e) => shelfSel.rowMouseDown(e, p)}
                onContextMenu={(e) => shelfSel.rowContextMenu(e, p)}
              >
                {realIcons ? (
                  (() => {
                    const u = iconMap[p] ?? extMap[extOf(name)] ?? undefined;
                    return u ? (
                      <FadeInIcon src={u} />
                    ) : (
                      <span className="np-icon-slot" />
                    );
                  })()
                ) : (
                  <AppIcon
                    icon={spec.icon}
                    size={DENSITY.iconMd}
                    colorVar={spec.colorVar}
                  />
                )}
                <span className="np-shelf-name">{name}</span>
                <button
                  className="np-shelf-del"
                  data-tip={t("移出暂存区")}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => useSettings.getState().removeShelf(p)}
                >
                  <AppIcon icon={X} size={DENSITY.iconXs} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {/* 拖放语义徽标（2026-11-25）：与窗格落点徽标同款 accent pill，居中暂存卡 */}
      {over && (
        <span className="np-drop-badge">
          <AppIcon icon={Inbox} size={DENSITY.iconSm} />
          {t("释放加入暂存区")}
        </span>
      )}
    </div>
  );
}

/** 折叠边栏的暂存区（2026-11-12 用户需求「暂存区也要有折叠效果」）：mini 钮
 *  （Inbox + 计数占 char 槽）承接展开卡两个职责——① data-shelf 落点：拖文件
 *  到钮上即暂存（OLE 分流同展开卡，dnd 悬停同款淡染+虚线高亮）；② 点击弹
 *  右侧飞出面板列条目，行内拖出/移出/清空与展开卡同一管线（armShelfRowDrag） */
function ShelfMini() {
  const t = useT();
  const items = useSettings((s) => s.staging);
  const realIcons = useSettings((s) => s.realIcons);
  const iconMap = useIcons((s) => s.icons);
  const extMap = useIcons((s) => s.exts);
  const point = useDnd((s) => s.point);
  const shelfSel = useShelfSel(items);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  // 拖拽悬停高亮：dnd store 推 CSS 坐标，与钮矩形判定（同展开卡口径）
  useEffect(() => {
    if (!point || !btnRef.current) {
      setOver(false);
      return;
    }
    const r = btnRef.current.getBoundingClientRect();
    setOver(
      point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom,
    );
  }, [point]);

  const toggle = () => {
    // 空暂存不弹面板（钮上的 data-tip 已表达空态，面板只剩一句空话）；
    // 非空才定位展开：钮右侧 8px，右/下溢出回推（行高按两行名 40px 估，
    // 面板根再夹 maxHeight 兜底——估算误差不致溢出窗口）
    if (open || !items.length) {
      setOpen(false);
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const h = Math.min(items.length, 12) * 40 + 42;
    setPos({
      x: Math.min(r.right + 8, Math.max(8, window.innerWidth - 272)),
      y: Math.min(Math.max(8, r.top - 4), Math.max(8, window.innerHeight - h - 8)),
    });
    setOpen(true);
  };

  // Esc / 点击外部关闭（捕获；钮与面板内部点击不关）
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as Node;
      if (popRef.current?.contains(el) || btnRef.current?.contains(el)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        className={`np-side-mini np-side-shelfmini${open ? " on" : ""}${over ? " dnd-on" : ""}`}
        data-shelf
        data-tip={
          items.length
            ? t("暂存区 {n} 项（点击查看 · 拖文件到这里暂存）", { n: items.length })
            : t("暂存区还是空的（拖文件到这里暂存）")
        }
        onClick={toggle}
      >
        <span className="np-side-thumb">
          <AppIcon icon={Inbox} size={DENSITY.iconSm} />
        </span>
        <span className="np-side-char">
          {items.length > 99 ? "99+" : items.length}
        </span>
      </button>
      {open && items.length > 0 && (
        <div
          ref={popRef}
          className="np-shelf-flyout"
          data-shelf
          style={{
            left: pos.x,
            top: pos.y,
            maxHeight: window.innerHeight - pos.y - 8,
          }}
        >
          <div className="np-shelf-flyout-h">
            <span>
              {t("暂存区")} · {items.length}
            </span>
            <button
              className="np-side-add"
              data-tip={t("清空暂存区")}
              disabled={!items.length}
              onClick={() => useSettings.getState().clearShelf()}
            >
              <AppIcon icon={Trash2} size={DENSITY.iconSm} />
            </button>
          </div>
          <div className="np-shelf-flyout-list" onMouseDown={shelfSel.listMouseDown}>
              {items.map((p) => {
                const name = fileNameOf(p);
                const isDir = shelfEntryIsDir(p);
                const spec = fileIcon(name, isDir);
                const k = p.toLowerCase();
                return (
                  <div
                    key={k}
                    className={`np-shelf-row${shelfSel.sel.keys.has(k) ? " is-sel" : ""}`}
                    data-tip={p}
                    onMouseDown={(e) => shelfSel.rowMouseDown(e, p)}
                    onContextMenu={(e) => shelfSel.rowContextMenu(e, p)}
                  >
                    {realIcons ? (
                      (() => {
                        const u = iconMap[p] ?? extMap[extOf(name)] ?? undefined;
                        return u ? (
                          <FadeInIcon src={u} />
                        ) : (
                          <span className="np-icon-slot" />
                        );
                      })()
                    ) : (
                      <AppIcon
                        icon={spec.icon}
                        size={DENSITY.iconMd}
                        colorVar={spec.colorVar}
                      />
                    )}
                    <span className="np-shelf-name">{name}</span>
                    <button
                      className="np-shelf-del"
                      data-tip={t("移出暂存区")}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => useSettings.getState().removeShelf(p)}
                    >
                      <AppIcon icon={X} size={DENSITY.iconXs} />
                    </button>
                  </div>
                );
              })}
            </div>
        </div>
      )}
    </>
  );
}

/** 收藏夹卡（2026-12-08 用户需求「左侧布局方案的空间换成收藏夹」）：收藏的
 *  文件夹列表换入左侧栏主位（布局方案卡迁往顶部条带 SchemeStrip）。
 *  行 = 名称 + 完整路径（两行），点击活动窗格导航；行悬停移除、标题行
 *  「＋」收藏当前文件夹（与顶栏收藏夹弹层同一份 settings.favorites） */
function FavoritesCard({ ratio }: { ratio: number }) {
  const t = useT();
  const favorites = useSettings((s) => s.favorites);
  // 真实图标（2026-12-08 用户需求「收藏夹图标也判断是否启用真实图标」）：
  // 与文件列表/暂存区同源——realIcons 开关 + icons store 路径表/扩展名共享表；
  // 收藏条目少全量直发（immediate 跳过防抖）
  const realIcons = useSettings((s) => s.realIcons);
  const iconMap = useIcons((s) => s.icons);
  const extMap = useIcons((s) => s.exts);
  useEffect(() => {
    if (!realIcons || !favorites.length) return;
    useIcons
      .getState()
      .requestIcons(favorites.map((f) => f.path), true);
  }, [favorites, realIcons]);
  // OLE 拖入悬停高亮（2026-12-08 用户需求「拖入收藏夹 = 收藏」，同暂存卡口径：
  // dnd store 推 CSS 坐标与自身矩形判定，命中即淡染 + 落点徽标）
  const ref = useRef<HTMLDivElement>(null);
  const point = useDnd((s) => s.point);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!point || !ref.current) {
      setOver(false);
      return;
    }
    const r = ref.current.getBoundingClientRect();
    setOver(point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom);
  }, [point]);

  /** 活动窗格导航（文件夹收藏） */
  const navigate = (p: string) => {
    const pane = useLayout.getState().activePane();
    const tabId = pane?.tabs[pane.activeTab]?.id;
    if (tabId) usePanes.getState().navigate(tabId, p);
  };
  /** 收藏点击：文件夹 = 导航进入；文件 = 活动窗格定位到所在文件夹并选中
   *  （lib/reveal 真定位，同全盘搜索「打开所在文件夹」口径） */
  const openFav = (name: string, path: string) => {
    if (shelfEntryIsDir(path)) {
      navigate(path);
      return;
    }
    revealInActivePane({
      path,
      name,
      isDir: false,
      size: 0,
      mtimeMs: 0,
      ctimeMs: 0,
      attrs: { hidden: false, system: false, readonly: false },
      py: null,
    });
  };

  return (
    <div
      ref={ref}
      className={`np-side-card np-favcard${over ? " on" : ""}`}
      style={{ flex: `0 1 ${ratio * 100}%`, minHeight: 96 }}
      data-favcard
    >
      <div className="np-side-h">
        <span>{t("收藏夹")}</span>
        <div className="np-side-actions">
          <button
            className="np-side-add"
            data-tip={t("添加当前文件夹")}
            onClick={() => {
              const p = useLayout.getState().activePath();
              if (p === THIS_PC) {
                useUi.getState().toast(t("“此电脑”不能加入收藏"), "error");
              } else {
                useSettings.getState().addFavorite(p);
              }
            }}
          >
            <AppIcon icon={BookmarkPlus} size={DENSITY.iconSm} />
          </button>
          <button
            className="np-side-add"
            data-tip={t("折叠边栏")}
            onClick={() => useSettings.getState().update({ sidebarCollapsed: true })}
          >
            <AppIcon icon={PanelLeftClose} size={DENSITY.iconSm} />
          </button>
        </div>
      </div>
      {favorites.length === 0 ? (
        <div className="np-fav-empty">
          <div className="np-shelf-empty-badge">
            <AppIcon icon={BookmarkPlus} size={DENSITY.iconLg} />
          </div>
          <div className="np-shelf-empty-main">{t("收藏夹还是空的")}</div>
          <div className="np-shelf-empty-sub">
            {t("把文件或文件夹拖到这里，或进入文件夹后点上方“添加当前文件夹”。")}
          </div>
        </div>
      ) : (
        <div className="np-fav-list">
          {favorites.map((f) => {
            // 类型启发同暂存区（无扩展名 ≈ 文件夹）：行图标随类型、点击分流
            const isDir = shelfEntryIsDir(f.path);
            const spec = fileIcon(f.name, isDir);
            return (
              <div
                key={f.path}
                className="np-fav-item"
                data-tip={f.path}
                onClick={() => openFav(f.name, f.path)}
              >
                <span className="np-fav-item-l1">
                  {realIcons ? (
                    (() => {
                      const u = iconMap[f.path] ?? extMap[extOf(f.name)] ?? undefined;
                      return u ? (
                        <FadeInIcon src={u} />
                      ) : (
                        <span className="np-icon-slot" />
                      );
                    })()
                  ) : (
                    <AppIcon
                      icon={spec.icon}
                      size={DENSITY.iconMd}
                      colorVar={spec.colorVar}
                    />
                  )}
                  <span className="np-fav-name">{f.name}</span>
                </span>
                <span className="np-fav-path">{f.path}</span>
                <button
                  className="np-fav-del"
                  data-tip={t("移除收藏")}
                  onClick={(e) => {
                    e.stopPropagation();
                    useSettings.getState().removeFavorite(f.path);
                  }}
                >
                  <AppIcon icon={X} size={DENSITY.iconXs} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {/* 拖放落点徽标（2026-12-08 用户需求「增加拖动的组件和动效」）：与暂存区
          落点徽标同款 accent pill，居中收藏卡 */}
      {over && (
        <span className="np-drop-badge" aria-hidden>
          <AppIcon icon={BookmarkPlus} size={DENSITY.iconSm} />
          {t("释放加入收藏夹")}
        </span>
      )}
    </div>
  );
}

/** 左侧边栏：收藏夹（主位）+ 暂存区（下方）；可拖拽调宽、可折叠。
 *  布局方案卡已迁往顶部条带（components/SchemeStrip.tsx，2026-12-08 用户需求
 *  「左侧布局方案的空间换成收藏夹，方案收进最上面功能栏」） */
export function Sidebar() {
  const t = useT();
  // 宽度/折叠/上下分割集中存 settings（2026-10-12 配置集中化）；拖动经本地态实时反馈、松手提交
  const savedWidth = useSettings((s) => s.sidebarWidth);
  const collapsed = useSettings((s) => s.sidebarCollapsed);
  const savedRatio = useSettings((s) => s.sideSplitRatio);
  const [dragW, setDragW] = useState<number | null>(null);
  const dragWRef = useRef<number | null>(null);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const dragRatioRef = useRef<number | null>(null);
  const width = dragW ?? savedWidth;
  const ratio = dragRatio ?? savedRatio;
  const asideRef = useRef<HTMLElement>(null);

  function startResize(e: React.MouseEvent) {
    e.preventDefault();
    const handle = (e.currentTarget as HTMLElement);
    const startX = e.clientX;
    const startW = useSettings.getState().sidebarWidth;
    handle.classList.add("np-side-resizing");
    // rAF 节流（2026-11-06）：mousemove 直连 setState 的高频重排在长帧里
    // 让 WebView 合成器来不及绘制新区域（配合窗口底色=画布色双保险，
    // 消除拖宽时右缘露底黑条）；松手提交仍用 ref 内最新值
    let raf = 0;
    const move = (ev: MouseEvent) => {
      const latest = Math.min(W_MAX, Math.max(W_MIN, startW + ev.clientX - startX));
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
        useSettings.getState().update({ sidebarWidth: dragWRef.current });
      }
      dragWRef.current = null;
      setDragW(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  /** 两卡上下分割：按指针在边栏内的纵向位置归一为比例，钳 0.2–0.8，松手提交 */
  function startSplit(e: React.MouseEvent) {
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    const rect = asideRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    handle.classList.add("np-side-resizing");
    let raf = 0; // rAF 节流，同上（2026-11-06）
    const move = (ev: MouseEvent) => {
      const r = Math.min(
        SPLIT_MAX,
        Math.max(SPLIT_MIN, (ev.clientY - rect.top) / rect.height),
      );
      dragRatioRef.current = r;
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          setDragRatio(dragRatioRef.current);
        });
      }
    };
    const up = () => {
      if (raf) cancelAnimationFrame(raf);
      handle.classList.remove("np-side-resizing");
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (dragRatioRef.current !== null) {
        useSettings.getState().update({ sideSplitRatio: dragRatioRef.current });
      }
      dragRatioRef.current = null;
      setDragRatio(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  if (collapsed) {
    // 折叠态（2026-12-08 简化）：方案快捷切换已随方案卡迁往顶部条带，
    // 折叠侧栏只剩展开钮与暂存区 mini
    return (
      <aside className="np-sidebar np-sidebar-collapsed">
        <button
          className="np-side-add"
          data-tip={t("展开边栏")}
          onClick={() => useSettings.getState().update({ sidebarCollapsed: false })}
        >
          <AppIcon icon={PanelLeftOpen} size={DENSITY.iconSm} />
        </button>
        <ShelfMini />
      </aside>
    );
  }

  return (
    <aside ref={asideRef} className="np-sidebar" style={{ flexBasis: width }}>
      <FavoritesCard ratio={ratio} />

      <div
        className="np-side-split"
        onMouseDown={startSplit}
        data-tip={t("拖动调整上下高度")}
      />

      <Shelf />

      <div className="np-side-resize" onMouseDown={startResize} data-tip={t("拖动调整宽度")} />
    </aside>
  );
}
