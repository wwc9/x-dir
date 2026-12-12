import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Eraser,
  FolderInput,
  Inbox,
  Layers,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";

import { api, THIS_PC } from "../lib/ipc";
import { applyPreset, mkPane, treeDividers, type LayoutNode, type Preset } from "../lib/layoutTree";
import { favMoveBlock, favMoveGroup, favRangeSelect } from "../lib/favorites";
import { startReorder, type ReorderSession } from "../lib/reorderAnim";
import { rectsIntersect } from "../lib/hitTest";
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
import { useUi, type MenuItem as UiMenuItem } from "../stores/ui";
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
          {/* 关闭钮（2026-12-08 用户需求「关闭图标放到右侧」）：点击整卡隐藏
              消失，顶栏「暂存区」独立开关开回 */}
          <button
            className="np-side-add"
            aria-label={t("关闭暂存区")}
            data-tip={t("关闭暂存区（顶栏「暂存区」开关可再开启）")}
            onClick={() => useSettings.getState().update({ shelfVisible: false })}
          >
            <AppIcon icon={X} size={DENSITY.iconSm} />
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

/** 收藏夹卡 v2（2026-12-08 增强方案全量，D3 分组缓议）：
 *  A1 拖拽排序（仅手动档，指针会话同方案条带，顺序存 favorites 数组原序）；
 *  A2 排序档循环钮（手动/按名称/按类型）；B1 行右键菜单（打开/新标签/定位/
 *  复制路径/重命名/移除）；B2 显示名行内重命名（只改显示名不动磁盘）；
 *  B3 失效降灰 + 一键清理（stat_paths 差集探测，30s 轮询）；
 *  C1 卡内过滤（>10 条出现过滤钮，名称/路径即时收窄）；
 *  D1 颜色标记联动（colorTags 同源）；
 *  多选批管（2026-12-08 用户需求「划过/Ctrl 多选 + 批量拖拽到其他分组」）：
 *  空白处框选（同文件列表 rubber band 语言）/行上划选/Ctrl 点选/选中块整块
 *  拖拽移组；右键选中块任一行 = 批量移出收藏/移入分组（同日）；
 *  内联新建分组（同日「用搜索框类似组件，避免中间弹窗打扰」）；
 *  折叠/展开所有分组卡头钮（同日）；
 *  拖入收藏/类型图标/真图标/点击分流/悬停移除（前批既有能力保留）；
 *  fullHeight = 暂存卡关闭时收藏卡占满侧栏剩余全部高度（2026-12-08 用户
 *  需求「只有其中一个开启时占全部高度」，不再受 0.2–0.8 比例上限）；
 *  卡头关闭钮直接隐藏整卡（顶栏「收藏夹」独立开关开回） */
function FavoritesCard({
  ratio,
  fullHeight,
}: {
  ratio: number;
  fullHeight: boolean;
}) {
  const t = useT();
  const favorites = useSettings((s) => s.favorites);
  const colorTags = useSettings((s) => s.colorTags);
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
      attrs: { hidden: false, system: false, readonly: false, shared: false },
      py: null,
    });
  };

  // ── B3 失效探测：stat_paths 对缺失路径过滤返回，差集即失效集；
  //    收藏变化/每 30s 轮询（护栏：收藏上限即探测上限）──
  const [missing, setMissing] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!favorites.length) {
      setMissing(new Set());
      return;
    }
    let alive = true;
    const probe = () => {
      api
        .statPaths(favorites.map((f) => f.path))
        .then((entries) => {
          if (!alive) return;
          const ok = new Set(entries.map((e) => e.path.toLowerCase()));
          setMissing(
            new Set(
              favorites
                .filter((f) => !ok.has(f.path.toLowerCase()))
                .map((f) => f.path.toLowerCase()),
            ),
          );
        })
        .catch(() => undefined);
    };
    probe();
    const iv = window.setInterval(probe, 30_000);
    return () => {
      alive = false;
      window.clearInterval(iv);
    };
  }, [favorites]);
  const cleanMissing = () => {
    const kept = useSettings
      .getState()
      .favorites.filter((f) => !missing.has(f.path.toLowerCase()));
    useSettings.getState().update({ favorites: kept });
    useUi
      .getState()
      .toast(t("已移除失效收藏 {n} 项", { n: favorites.length - kept.length }));
  };
  const missingCount = missing.size;
  // 新收藏可见性（2026-12-08 用户反馈「拖放不是实时展示」）：头部插入的新
  // 条目到达时把列表滚回顶部，保证立即可见
  const listRef = useRef<HTMLDivElement>(null);
  const prevLenRef = useRef(favorites.length);
  useEffect(() => {
    if (favorites.length > prevLenRef.current) {
      listRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
    prevLenRef.current = favorites.length;
  }, [favorites.length]);

  // ── C1 卡内过滤：名称/路径即时收窄 ──
  const [filterOn, setFilterOn] = useState(false);
  const [filterText, setFilterText] = useState("");

  // ── 展示序：favorites 数组原序（头部插入 = 新收藏置顶）+ 过滤收窄 ──
  const shown = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return favorites;
    return favorites.filter(
      (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q),
    );
  }, [favorites, filterText]);

  // ── D3 分组分节：命名分组按 favGroups 注册表序在前，未分组节固定最后
  //     （2026-12-08 用户需求「未分组放到最下面，其他自定义分组放上面」；
  //     favGroups 注册表允许空分组存在）；单节且无分组时不渲染节头
  //     （保持平铺观感）──
  const favGroups = useSettings((s) => s.favGroups);
  // 外部拖放（文件列表/Explorer OLE 拖入）的落点分组节键：命中具体分组 =
  // 节头悬停染（与卡内重排 drag-over 同类），未分组节/不在卡上 = null/未分
  // 组键（未建分组时节头不渲染，无高亮 = 直接拖即可）
  const extFavDrop = useDnd((s) => s.favDrop);
  const sections = useMemo(() => {
    const map = new Map<string | null, typeof shown>();
    for (const f of shown) {
      const g = f.group ?? null;
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(f);
    }
    const out: { group: string | null; entries: typeof shown }[] = [];
    for (const g of favGroups) {
      out.push({ group: g, entries: map.get(g) ?? [] });
    }
    if (map.has(null)) out.push({ group: null, entries: map.get(null)! });
    return out;
  }, [shown, favGroups]);
  /** 任一条目带分组或注册表有分组 = 启用分组观感（节头渲染） */
  const groupMode = sections.some((sec) => sec.group !== null);
  const createGroup = (name: string) => {
    const trimmed = name.trim();
    if (
      !trimmed ||
      useSettings.getState().favGroups.some((g) => g.toLowerCase() === trimmed.toLowerCase())
    )
      return;
    useSettings.getState().update({
      favGroups: [...useSettings.getState().favGroups, trimmed],
    });
  };
  // ── 内联新建分组（2026-12-08 用户需求「新建分组用搜索框类似组件，避免
  //     中间的弹窗打扰」）：卡头钮 / 行右键「新建分组…」共用同一内联输入行
  //     （np-fav-filter 壳，取代旧 openDialog 中央输入弹窗），Enter 或点外
  //     提交、Esc/取消钮退出；带 targets = 建组成功即把对应收藏移入（顺带修
  //     旧右键项 createGroup(f.path) 把路径当组名的错用）──
  const [creating, setCreating] = useState(false);
  const [createText, setCreateText] = useState("");
  const createTargetsRef = useRef<string[] | null>(null);
  const beginCreateGroup = (targets?: string[]) => {
    createTargetsRef.current = targets?.length ? targets : null;
    setCreateText("");
    setCreating(true);
  };
  const cancelCreateGroup = () => {
    createTargetsRef.current = null;
    setCreateText("");
    setCreating(false);
  };
  const commitCreateGroup = () => {
    if (!creating) return;
    const name = createText.trim();
    const targets = createTargetsRef.current;
    cancelCreateGroup();
    if (!name) return;
    createGroup(name);
    if (!targets) return;
    const actual = useSettings
      .getState()
      .favGroups.find((g) => g.toLowerCase() === name.toLowerCase());
    if (!actual) return; // 重名被拒未建成——目标保持原分组
    useSettings.getState().update({
      favorites: useSettings
        .getState()
        .favorites.map((f) =>
          targets.includes(f.path) ? { ...f, group: actual } : f,
        ),
    });
  };
  const renameGroup = (group: string) => {
    void useUi
      .getState()
      .openDialog<string | null>({
        type: "input",
        title: t("重命名分组"),
        label: t("分组名称"),
        initial: group,
        okText: t("重命名"),
      })
      .then((next) => {
        if (!next || !next.trim() || next.trim() === group) return;
        useSettings.getState().update({
          favGroups: useSettings.getState().favGroups.map((g) => (g === group ? next.trim() : g)),
          favorites: useSettings
            .getState()
            .favorites.map((f) => (f.group === group ? { ...f, group: next.trim() } : f)),
        });
      });
  };
  const removeGroup = (group: string) => {
    useSettings.getState().update({
      favGroups: useSettings.getState().favGroups.filter((g) => g !== group),
      favorites: useSettings
        .getState()
        .favorites.map((f) => (f.group === group ? { ...f, group: undefined } : f)),
    });
  };
  /** 分组头右键菜单（仅命名分组） */
  const groupMenu = (e: React.MouseEvent, group: string) => {
    e.preventDefault();
    useUi.getState().openMenu(
      [
        { label: t("重命名分组"), action: () => renameGroup(group) },
        { label: t("删除分组"), danger: true, action: () => removeGroup(group) },
      ],
      e.clientX,
      e.clientY,
    );
  };

  // ── 指针会话：划选 / Ctrl 多选 / 批量拖拽（2026-12-08 用户需求「收藏夹
  //     文本不需要选中，按住鼠标划过多选、Ctrl 多选、批量拖到其他分组」，
  //     统一取代 A1 单行拖拽排序会话）：press 行起会话，≥4px 起步定模式——
  //     行在选中块内 = block（整块拖）；Ctrl 起手 = brush（并入既有选择）；
  //     其余 = single，但越到其他行即转 brush（划选语义优先，重排改由选中
  //     块拖拽承担）。brush 实时更新可视序闭区间选择，落点节头 = 整块移入
  //     该分组；block/single 落点行 = 按相对序插到目标位并随目标分组
  //     （favMoveBlock / 单行 splice 同语义）。过滤态禁用（展示序非数组序，
  //     落位索引错位）──
  const [selFavs, setSelFavs] = useState<Set<string>>(new Set());
  const selFavsRef = useRef(selFavs);
  selFavsRef.current = selFavs;
  // 选中集随收藏变化修剪（移除/失效清理后不留死路径）
  useEffect(() => {
    setSelFavs((prev) => {
      if (!prev.size) return prev;
      const alive = new Set(favorites.map((f) => f.path));
      const next = new Set([...prev].filter((p) => alive.has(p)));
      return next.size === prev.size ? prev : next;
    });
  }, [favorites]);
  const [dragOver, setDragOver] = useState<{
    kind: "row" | "group" | "gdrop";
    key: string;
  } | null>(null);
  const dragSessionRef = useRef<{
    path: string;
    x: number;
    y: number;
    moved: boolean;
    mode: "pending" | "single" | "block" | "brush" | "group";
    /** 起拖对象：row = 收藏行（选中块/划选/单行重排），group = 命名分组头
     *  （2026-12-12 用户需求「收藏夹分组之间随意调整顺序」，favGroups 注册
     *  表重排；未分组节固定最后不参与） */
    kind: "row" | "group";
    ctrl: boolean;
    sel: Set<string> | null;
    session: ReorderSession | null;
    /** group 模式落点：目标分组名 + before/after（中线判定，现算现存） */
    dropGroup: { name: string; before: boolean } | "append" | null;
  } | null>(null);
  const dragOverRef = useRef<{
    kind: "row" | "group" | "gdrop";
    key: string;
  } | null>(null);
  dragOverRef.current = dragOver;
  // 拖拽中卸载（侧栏卡关闭/整卡隐藏）：浮影复原
  useEffect(
    () => () => {
      dragSessionRef.current?.session?.restore();
      dragSessionRef.current = null;
    },
    [],
  );
  // 可视序（分节渲染后的平铺路径序）供 brush 区间计算；ref 供窗口监听读最新
  const visualOrder = useMemo(
    () => sections.flatMap((sec) => sec.entries.map((f) => f.path)),
    [sections],
  );
  const visualOrderRef = useRef(visualOrder);
  visualOrderRef.current = visualOrder;
  const swallowClickRef = useRef(0);
  // 划选/拖拽松手后的 click 吞除窗：pointerup 与 click 的派发顺序不保证，
  // setTimeout(0) 解锁存在竞态（划选松手即误打开落点行并清空选择的根因），
  // 改 300ms 时间窗——真实续点至少在数百 ms 之后
  const markSwallowClick = () => {
    swallowClickRef.current = Date.now() + 300;
  };
  useEffect(() => {
    /** 分节容器（含源行身份与插槽几何），起拖时快照 */
    const secEls = () => Array.from(document.querySelectorAll<HTMLElement>("[data-fav-sec]"));
    const rowEl = (p: string) =>
      document.querySelector<HTMLElement>(`[data-fav-path="${CSS.escape(p)}"]`);
    const onMove = (e: PointerEvent) => {
      const ss = dragSessionRef.current;
      if (!ss) return;
      if (!ss.moved && Math.hypot(e.clientX - ss.x, e.clientY - ss.y) < 4) return;
      // ── 分组头重排会话（2026-12-12 用户需求「收藏夹分组之间随意调整顺
      //    序」）：命名分组头起拖（未分组节固定最后不参与），落点 = 命名分
      //    组头（中线前/后定 before/after，末尾插槽 = append），提交 =
      //    favMoveGroup 重排 favGroups 注册表（分节渲染序随之）──
      if (ss.kind === "group") {
        if (!ss.moved) {
          ss.moved = true;
          ss.mode = "group";
          const srcEl = document.querySelector<HTMLElement>(
            `[data-fav-group="${CSS.escape(ss.path)}"]`,
          );
          if (srcEl) {
            try {
              srcEl.setPointerCapture(e.pointerId);
            } catch {
              /* 合成指针忽略 */
            }
            const listEl = srcEl.closest<HTMLElement>(".np-fav-list");
            if (listEl) {
              ss.session = startReorder({
                srcEl,
                containers: [
                  {
                    el: listEl,
                    rows: () =>
                      Array.from(
                        listEl.querySelectorAll<HTMLElement>("[data-fav-group]"),
                      ).filter((el) => el.dataset.favGroup !== ""),
                  },
                ],
                pointer: { clientX: e.clientX, clientY: e.clientY },
                reflow: false,
              });
            }
          }
        }
        const hit = ss.session?.move(e) ?? null;
        ss.dropGroup = null;
        setDragOver(null);
        if (hit) {
          const others = Array.from(
            hit.el.querySelectorAll<HTMLElement>("[data-fav-group]"),
          )
            .map((el) => el.dataset.favGroup!)
            .filter((g) => g !== "" && g !== ss.path);
          if (others.length) {
            if (hit.index >= others.length) {
              ss.dropGroup = "append";
              setDragOver({ kind: "gdrop", key: others[others.length - 1] });
            } else {
              const tn = others[hit.index];
              const tel = document.querySelector<HTMLElement>(
                `[data-fav-group="${CSS.escape(tn)}"]`,
              );
              if (tel) {
                const r = tel.getBoundingClientRect();
                ss.dropGroup = {
                  name: tn,
                  before: e.clientY < r.top + r.height / 2,
                };
                setDragOver({ kind: "gdrop", key: tn });
              }
            }
          }
        }
        return;
      }
      const els = document.elementsFromPoint(e.clientX, e.clientY);
      const rowHit = els.find(
        (el) => el instanceof HTMLElement && el.dataset.favPath,
      ) as HTMLElement | undefined;
      const groupHit = els.find(
        (el) => el instanceof HTMLElement && el.dataset.favGroup !== undefined,
      ) as HTMLElement | undefined;
      const hoverPath = rowHit?.dataset.favPath;
      if (!ss.moved) {
        ss.moved = true;
        ss.mode = ss.ctrl
          ? "brush"
          : selFavsRef.current.has(ss.path)
            ? "block"
            : "single";
        if (ss.mode === "brush") {
          ss.sel = ss.ctrl ? new Set(selFavsRef.current) : new Set([ss.path]);
          setSelFavs(ss.sel);
        } else {
          // 幽灵胶囊标准动效（lib/reorderAnim.ts）：single = 全量（塌缩+让位开槽），
          // block = ×N 徽标 + 块行淡显（非连续选不定插槽，落点行高亮保留）
          const srcEl = rowEl(ss.path);
          if (srcEl) {
            // 指针捕获：拖出窗口外松手（pointerup 不派发）导致会话残留的根治
            // （同 Pane.tsx 标签拖拽定案）；pointercancel 同清
            try {
              srcEl.setPointerCapture(e.pointerId);
            } catch {
              /* 合成指针忽略 */
            }
            const containers = secEls().map((sec) => ({
              el: sec,
              rows: () => Array.from(sec.querySelectorAll<HTMLElement>("[data-fav-path]")),
            }));
            if (ss.mode === "block") {
              ss.session = startReorder({
                srcEl,
                containers,
                pointer: { clientX: e.clientX, clientY: e.clientY },
                badge: `×${selFavsRef.current.size}`,
                hideEls: [...selFavsRef.current]
                  .filter((p) => p !== ss.path)
                  .map((p) => rowEl(p))
                  .filter((el): el is HTMLElement => !!el),
                reflow: false,
              });
            } else {
              ss.session = startReorder({
                srcEl,
                containers,
                pointer: { clientX: e.clientX, clientY: e.clientY },
              });
            }
          }
        }
      }
      if (ss.mode === "brush") {
        if (hoverPath) {
          const r = favRangeSelect(visualOrderRef.current, ss.path, hoverPath);
          const sel = new Set(ss.sel ?? new Set([ss.path]));
          r.forEach((p) => sel.add(p));
          ss.sel = sel;
          setSelFavs(sel);
        }
        setDragOver(
          groupHit ? { kind: "group", key: groupHit.dataset.favGroup ?? "" } : null,
        );
        return;
      }
      if (ss.mode === "block") {
        ss.session?.move(e);
        if (rowHit && rowHit.dataset.favPath && rowHit.dataset.favPath !== ss.path) {
          const hitPath = rowHit.dataset.favPath;
          if (selFavsRef.current.has(hitPath)) {
            setDragOver(null); // 落点在自己块内 = 无操作
          } else {
            setDragOver({ kind: "row", key: hitPath.toLowerCase() });
          }
        } else if (groupHit && groupHit.dataset.favGroup !== undefined) {
          setDragOver({ kind: "group", key: groupHit.dataset.favGroup });
        } else {
          setDragOver(null);
        }
        return;
      }
      // single：行落点 = 引擎插槽位（落位行 = 插槽后一行，随其分组）；
      // 节头 = 整节末尾插槽（移入该分组）
      const hit = ss.session?.move(e) ?? null;
      if (groupHit) {
        const key = groupHit.dataset.favGroup ?? "";
        setDragOver({ kind: "group", key });
        const sec = document.querySelector<HTMLElement>(
          `[data-fav-sec="${CSS.escape(key === "" ? "__ungrouped__" : key)}"]`,
        );
        if (sec && ss.session) ss.session.setAppend(sec);
        return;
      }
      if (hit) {
        const secKey = hit.el.getAttribute("data-fav-sec") ?? "__ungrouped__";
        const others = Array.from(hit.el.querySelectorAll<HTMLElement>("[data-fav-path]"))
          .map((r) => r.dataset.favPath!)
          .filter((p) => p !== ss.path);
        if (hit.index >= others.length) {
          setDragOver({ kind: "group", key: secKey === "__ungrouped__" ? "" : secKey });
        } else {
          setDragOver({ kind: "row", key: others[hit.index] });
        }
      } else {
        setDragOver(null);
      }
    };
    const onCancel = () => {
      const ss = dragSessionRef.current;
      dragSessionRef.current = null;
      ss?.session?.restore();
      setDragOver(null);
    };
    const onUp = () => {
      const ss = dragSessionRef.current;
      dragSessionRef.current = null;
      if (!ss?.moved) return;
      markSwallowClick();
      // 分组头重排提交（restore 弹回源位后按落点重排注册表；数据驱动重排
      // 一次到位，不走 FLIP 落位）
      if (ss.kind === "group") {
        const s = ss.session;
        const drop = ss.dropGroup;
        s?.restore();
        if (drop) {
          const cur = useSettings.getState().favGroups;
          const next = favMoveGroup(
            cur,
            ss.path,
            drop === "append" ? null : drop.name,
            drop === "append" ? false : drop.before,
          );
          if (next !== cur) useSettings.getState().update({ favGroups: next });
        }
        setDragOver(null);
        return;
      }
      // gdrop（分组头重排高亮）只在 group 会话出现且已提前 return，row 会话
      // 不可达——此处重建落点对象收窄回 favMoveBlock/单行 splice 的
      // row|group 类型（kind 字段为字面量联合，判别式收窄不适用）
      const target0 = dragOverRef.current;
      const target =
        target0 && target0.kind !== "gdrop"
          ? { kind: target0.kind, key: target0.key }
          : null;
      const cur = useSettings.getState().favorites;
      const s = ss.session;
      const commit =
        target && (ss.mode === "block" || ss.mode === "brush")
          ? () => {
              const sel = [...(ss.mode === "brush" && ss.sel ? ss.sel : selFavsRef.current)];
              const next = favMoveBlock(cur, sel, target);
              if (next !== cur) useSettings.getState().update({ favorites: next });
            }
          : ss.mode === "single" && target
            ? () => {
                const from = cur.findIndex(
                  (f) => f.path.toLowerCase() === ss.path.toLowerCase(),
                );
                if (from < 0) return;
                const next = [...cur];
                const [moved] = next.splice(from, 1);
                if (target.kind === "row") {
                  // 行落位：插到目标条目位并随目标分组（拖到哪个分组就归哪个分组）
                  const to = next.findIndex(
                    (f) => f.path.toLowerCase() === target.key.toLowerCase(),
                  );
                  if (to >= 0) {
                    next.splice(to, 0, { ...moved, group: next[to].group });
                  } else {
                    next.push(moved);
                  }
                } else {
                  // 节头落位：移入该分组（数组位不动，分节渲染自动归组）
                  next.push({
                    ...moved,
                    group: target.key === "" ? undefined : target.key,
                  });
                }
                useSettings.getState().update({ favorites: next });
              }
            : null;
      if (s) {
        if (commit && target) {
          s.land(commit, () => rowEl(ss.path));
        } else {
          s.restore();
        }
      } else if (commit) {
        commit();
      }
      setDragOver(null);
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

  // ── 空白处框选（rubber band，2026-12-08 用户需求「类似窗格文件列表一样，
  //    从空白处划选条目」，同 FileList.startMarquee 语言）：列表空白按下左键
  //    拖拽画带（.np-marquee），带内可见行实时选中；Ctrl 拖 = 在原选中上
  //    累加；行/节头按下走既有划选链路；内容坐标锚定 + 贴缘自动滚动（带随
  //    滚动不漂移）；过滤态禁用（同划选口径）──
  const [band, setBand] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  function startFavMarquee(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const sc = e.currentTarget;
    if (
      (e.target as HTMLElement).closest(
        "[data-fav-path], [data-fav-group], .np-rename, input, button",
      )
    )
      return;
    if (filterText.trim()) return;
    const scRect = sc.getBoundingClientRect();
    if (e.clientX - scRect.left >= sc.clientWidth) return; // 竖向滚动条
    // 空白按下时若重命名进行中：主动失焦提交（preventDefault 拦掉默认焦点转移）
    sc.querySelector<HTMLTextAreaElement>(".np-rename")?.blur();
    e.preventDefault();
    const additive = e.ctrlKey || e.metaKey;
    const base = additive ? new Set(selFavsRef.current) : new Set<string>();
    if (!additive) setSelFavs(new Set());
    const anchorX = e.clientX - scRect.left;
    const anchorY = e.clientY - scRect.top + sc.scrollTop;
    const onMove = (ev: MouseEvent) => {
      const rn = sc.getBoundingClientRect();
      // 指针贴近上下缘：自动滚动
      if (ev.clientY < rn.top + 24) sc.scrollTop -= 12;
      else if (ev.clientY > rn.bottom - 24) sc.scrollTop += 12;
      const bx = ev.clientX - rn.left;
      const by = ev.clientY - rn.top + sc.scrollTop;
      const cLeft = Math.min(anchorX, bx);
      const cTop = Math.min(anchorY, by);
      const cRight = Math.max(anchorX, bx);
      const cBottom = Math.max(anchorY, by);
      setBand({
        left: cLeft,
        top: cTop - sc.scrollTop,
        width: cRight - cLeft,
        height: cBottom - cTop,
      });
      // 带矩形（视口坐标）与可见行真实矩形求交（零 CSS 间距假设）
      const bandView = {
        left: cLeft + rn.left,
        right: cRight + rn.left,
        top: cTop - sc.scrollTop + rn.top,
        bottom: cBottom - sc.scrollTop + rn.top,
      };
      const paths = new Set<string>();
      sc.querySelectorAll<HTMLElement>("[data-fav-path]").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (!rectsIntersect(r, bandView)) return;
        paths.add(el.dataset.favPath!);
      });
      setSelFavs(additive ? new Set([...base, ...paths]) : paths);
    };
    const onUp = () => {
      setBand(null);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  // ── B2 显示名重命名（只改显示名不动磁盘；行内输入框，Enter/Esc/失焦收束）──
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  // 重命名框自动增高（2026-12-10 用户需求「收藏夹的条目也是如此优化」，
  // 同日历任务行编辑态）：textarea 随内容换行长高，长显示名编辑时整名可见
  const renameRef = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = renameRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [renameText, renaming]);
  const commitRename = () => {
    const path = renaming;
    setRenaming(null);
    if (!path) return;
    const name = renameText.trim();
    const cur = useSettings.getState().favorites;
    const old = cur.find((f) => f.path === path);
    if (!name || !old || old.name === name) return;
    useSettings
      .getState()
      .update({ favorites: cur.map((f) => (f.path === path ? { ...f, name } : f)) });
  };

  // ── B1 行右键菜单（右键行在多选块内 = 菜单作用于整块：移动到分组/移除
  //     批量；打开/复制路径/重命名保持单行语义）──
  const rowMenu = (e: React.MouseEvent, f: { name: string; path: string; group?: string }) => {
    e.preventDefault();
    const batch = selFavs.has(f.path) && selFavs.size > 1 ? [...selFavs] : [f.path];
    const batchKeys = new Set(batch);
    const setGroups = (group: string | null) => {
      useSettings.getState().update({
        favorites: useSettings
          .getState()
          .favorites.map((x) =>
            batchKeys.has(x.path) ? { ...x, group: group ?? undefined } : x,
          ),
      });
    };
    const isDir = shelfEntryIsDir(f.path);
    const items: UiMenuItem[] = [
      isDir
        ? { label: t("打开"), action: () => navigate(f.path) }
        : {
            label: t("打开"),
            action: () =>
              void api.openItem(f.path).catch((err) => useUi.getState().toast(String(err), "error")),
          },
      ...(isDir
        ? [
            {
              label: t("在新标签打开"),
              action: () => {
                const pane = useLayout.getState().activePane();
                if (pane) useLayout.getState().newTab(pane.id, f.path);
              },
            },
          ]
        : [
            {
              label: t("打开所在文件夹并定位"),
              action: () => openFav(f.name, f.path),
            },
          ]),
      { sep: true },
      {
        label: t("复制路径"),
        action: () =>
          navigator.clipboard
            .writeText(f.path)
            .then(() => useUi.getState().toast(t("路径已复制")))
            .catch(() => useUi.getState().toast(t("复制失败"), "error")),
      },
      {
        label: t("重命名收藏"),
        action: () => {
          setRenameText(f.name);
          setRenaming(f.path);
        },
      },
      {
        label: t("移动到分组"),
        sub: [
          { label: t("未分组"), action: () => setGroups(null) },
          ...(batch.length > 1
            ? favGroups
            : favGroups.filter((g) => g !== f.group)
          ).map((g) => ({ label: g, action: () => setGroups(g) })),
          { sep: true },
          { label: t("新建分组…"), action: () => beginCreateGroup(batch) },
        ],
      },
      { sep: true },
      {
        label: t("移除收藏"),
        danger: true,
        action: () =>
          useSettings.getState().update({
            favorites: useSettings
              .getState()
              .favorites.filter((x) => !batchKeys.has(x.path)),
          }),
      },
    ];
    useUi.getState().openMenu(items, e.clientX, e.clientY);
  };

  // ── 分组折叠（2026-12-08 用户需求「分组要支持折叠」；同日「未分组也要支持
  //     折叠」）：会话级，键 = 分组名，null = 未分组节 ──
  const [foldedGroups, setFoldedGroups] = useState<Set<string | null>>(new Set());
  const toggleGroupFold = (group: string | null) => {
    setFoldedGroups((prev) => {
      const next = new Set(prev);
      next.has(group) ? next.delete(group) : next.add(group);
      return next;
    });
  };
  /** 全部节（含未分组）都已折叠 = 折叠态（卡头钮据此切换双向） */
  const allFolded = groupMode && sections.every((sec) => foldedGroups.has(sec.group));

  return (
    <div
      ref={ref}
      className={`np-side-card np-favcard${over ? " on" : ""}`}
      style={
        fullHeight
          ? { flex: "1 1 auto", minHeight: 96 }
          : { flex: `0 1 ${ratio * 100}%`, minHeight: 96 }
      }
      data-favcard
    >
      <div className="np-side-h">
        <span>{t("收藏夹")}</span>
        <div className="np-side-actions">
          <button
            className="np-side-add"
            aria-label={t("过滤收藏（名称 / 路径）")}
            data-tip={t("过滤收藏（名称 / 路径）")}
            onClick={() => setFilterOn((o) => !o)}
          >
            <AppIcon icon={Search} size={DENSITY.iconSm} />
          </button>
          <button
            className="np-side-add"
            aria-label={t("新建分组")}
            data-tip={t("新建分组")}
            onClick={() => beginCreateGroup()}
          >
            <AppIcon icon={Layers} size={DENSITY.iconSm} />
          </button>
          {/* 折叠/展开所有分组（2026-12-08 用户需求；有分组观感时才出现，
              全折叠 ↔ 全展开双向切换，会话级同单节折叠） */}
          {groupMode && (
            <button
              className="np-side-add"
              aria-label={t(allFolded ? "展开所有分组" : "折叠所有分组")}
              data-tip={t(allFolded ? "展开所有分组" : "折叠所有分组")}
              onClick={() =>
                setFoldedGroups(allFolded ? new Set() : new Set(sections.map((sec) => sec.group)))
              }
            >
              <AppIcon
                icon={allFolded ? ChevronsUpDown : ChevronsDownUp}
                size={DENSITY.iconSm}
              />
            </button>
          )}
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
          {/* 关闭钮（2026-12-08 用户需求「关闭图标放到右侧」）：点击整卡隐藏
              消失，顶栏「收藏夹」独立开关开回 */}
          <button
            className="np-side-add"
            aria-label={t("关闭收藏夹")}
            data-tip={t("关闭收藏夹（顶栏「收藏夹」开关可再开启）")}
            onClick={() => useSettings.getState().update({ favVisible: false })}
          >
            <AppIcon icon={X} size={DENSITY.iconSm} />
          </button>
        </div>
      </div>
      {filterOn && (
        <div className="np-fav-filter">
          <AppIcon icon={Search} size={DENSITY.iconXs} />
          <input
            autoFocus
            value={filterText}
            placeholder={t("过滤收藏")}
            onChange={(e) => setFilterText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFilterText("");
                setFilterOn(false);
              }
            }}
            spellCheck={false}
          />
          <button
            className="np-fav-del"
            aria-label={t("退出过滤")}
            data-tip={t("退出过滤")}
            onClick={() => {
              setFilterText("");
              setFilterOn(false);
            }}
          >
            <AppIcon icon={X} size={DENSITY.iconXs} />
          </button>
        </div>
      )}
      {creating && (
        <div className="np-fav-filter">
          <AppIcon icon={Layers} size={DENSITY.iconXs} />
          <input
            autoFocus
            value={createText}
            placeholder={t("新分组名称")}
            onChange={(e) => setCreateText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitCreateGroup();
              if (e.key === "Escape") cancelCreateGroup();
            }}
            onBlur={commitCreateGroup}
            spellCheck={false}
          />
          <button
            className="np-fav-del"
            aria-label={t("取消新建分组")}
            data-tip={t("取消新建分组")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancelCreateGroup}
          >
            <AppIcon icon={X} size={DENSITY.iconXs} />
          </button>
        </div>
      )}
      {missingCount > 0 && (
        <button
          className="np-fav-clean"
          data-tip={t("清除失效收藏（{n} 项）", { n: missingCount })}
          onClick={cleanMissing}
        >
          <AppIcon icon={Eraser} size={DENSITY.iconXs} />
          {t("清除失效收藏（{n} 项）", { n: missingCount })}
        </button>
      )}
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
        <div ref={listRef} className="np-fav-list" onMouseDown={startFavMarquee}>
          {band && (
            <div
              className="np-marquee"
              style={{ left: band.left, top: band.top, width: band.width, height: band.height }}
              aria-hidden
            />
          )}
          {sections.map((sec) => {
            // D3 分组分节渲染：单节且无分组时不渲染节头（平铺观感不变）；
            // 命名分组按 favGroups 注册表序在前、未分组节固定最后（2026-12-08
            // 用户需求「未分组放到最下面」）；节头整行点击折叠（2026-12-08
            // 用户需求「整行都要支持点击折叠」，会话级，键 = 分组名/null）
            const isNamed = sec.group !== null;
            const showHead = groupMode;
            const gName = sec.group as string;
            const foldedThis = foldedGroups.has(sec.group);
            return (
              <div
                key={sec.group ?? "__ungrouped__"}
                data-fav-sec={sec.group ?? "__ungrouped__"}
                className={"np-fav-sec" + (showHead ? " has-head" : "")}
              >
                {showHead && (
                  <div
                    className={`np-fav-grouprow${dragOver?.kind === "group" && dragOver.key === (sec.group ?? "") ? " drag-over" : ""}${dragOver?.kind === "gdrop" && dragOver.key === gName ? " drag-over" : ""}${extFavDrop === (sec.group ?? "__ungrouped__") ? " drag-over" : ""}`}
                    data-fav-group={sec.group ?? ""}
                    data-tip={isNamed ? t("点击折叠/展开 · 拖动排序 · 右键重命名/删除分组") : t("点击折叠/展开")}
                    onClick={() => {
                      // 拖拽/划选落点在节头后吞掉这次 click（否则松手即折叠）
                      if (Date.now() < swallowClickRef.current) return;
                      toggleGroupFold(sec.group);
                    }}
                    onContextMenu={(e) => {
                      if (isNamed) groupMenu(e, gName);
                    }}
                    onPointerDown={(e) => {
                      // 命名分组头起拖 = favGroups 注册表重排会话（2026-12-12
                      // 用户需求「收藏夹分组之间随意调整顺序」；未分组节固定
                      // 最后不参与）。折叠钮让位按钮语义；过滤态禁拖（同划选
                      // 口径）；preventDefault 防起拖时选中标题文本
                      if (!isNamed || e.button !== 0 || filterText.trim()) return;
                      if ((e.target as HTMLElement).closest("button")) return;
                      e.preventDefault();
                      dragSessionRef.current = {
                        path: gName,
                        x: e.clientX,
                        y: e.clientY,
                        moved: false,
                        mode: "pending",
                        kind: "group",
                        ctrl: false,
                        sel: null,
                        session: null,
                        dropGroup: null,
                      };
                    }}
                  >
                    <button
                      className="np-side-add"
                      aria-label={t(foldedThis ? "展开分组" : "收起分组")}
                    >
                      <AppIcon
                        icon={foldedThis ? ChevronRight : ChevronDown}
                        size={DENSITY.iconXs}
                      />
                    </button>
                    <span className="np-ellipsis">{isNamed ? sec.group : t("未分组")}</span>
                    <span className="np-fav-gcount">{sec.entries.length}</span>
                  </div>
                )}
                {!foldedThis &&
                  sec.entries.map((f) => {
            // 类型启发同暂存区（无扩展名 ≈ 文件夹）：行图标随类型、点击分流
            const isDir = shelfEntryIsDir(f.path);
            const spec = fileIcon(f.name, isDir);
            const isMissing = missing.has(f.path.toLowerCase());
            const tag = colorTags[f.path] ?? null;
            return (
              <div
                key={f.path}
                data-fav-path={f.path}
                className={`np-fav-item${dragOver?.kind === "row" && dragOver.key === f.path.toLowerCase() && !selFavs.has(f.path) && dragSessionRef.current?.mode === "block" ? " drag-over" : ""}${isMissing ? " is-missing" : ""}${selFavs.has(f.path) ? " is-sel" : ""}`}
                data-tip={isMissing ? `${f.path}（${t("路径已不存在")}）` : f.path}
                onClick={(e) => {
                  if (Date.now() < swallowClickRef.current || renaming) return;
                  // Ctrl/⌘ + 点击 = 多选开关（不导航）
                  if (e.ctrlKey || e.metaKey) {
                    setSelFavs((prev) => {
                      const next = new Set(prev);
                      if (next.has(f.path)) next.delete(f.path);
                      else next.add(f.path);
                      return next;
                    });
                    return;
                  }
                  // 多选会话内普通点击 = 仅改选不打开（防整理时误点清空选择 +
                  // 误打开）；点在唯一选中行 = 收敛为打开并清选（2026-12-08
                  // 用户反馈「划选还有问题」：划完一落点即打开清选的另一半根因）
                  if (selFavs.size > 0 && !(selFavs.size === 1 && selFavs.has(f.path))) {
                    setSelFavs(new Set([f.path]));
                    return;
                  }
                  if (selFavs.size) setSelFavs(new Set());
                  openFav(f.name, f.path);
                }}
                onContextMenu={(e) => rowMenu(e, f)}
                onPointerDown={(e) => {
                  if (e.button !== 0 || renaming) return;
                  // 过滤态下拖拽/划选禁用——展示序非数组序时落位索引会错位
                  if (filterText.trim()) return;
                  dragSessionRef.current = {
                    path: f.path,
                    x: e.clientX,
                    y: e.clientY,
                    moved: false,
                    mode: "pending",
                    kind: "row",
                    ctrl: e.ctrlKey || e.metaKey,
                    sel: null,
                    session: null,
                    dropGroup: null,
                  };
                }}
              >
                <span className="np-fav-item-l1">
                  {realIcons ? (
                    (() => {
                      const u = iconMap[f.path] ?? extMap[extOf(f.name)] ?? undefined;
                      return u ? (
                        <FadeInIcon src={u} />
                      ) : isMissing ? (
                        /* 失效条目的路径提取必败（负缓存）且目录类无扩展名共享
                           兜底——直接回落 Lucide 语义图标，不留空占位槽 */
                        <AppIcon
                          icon={spec.icon}
                          size={DENSITY.iconMd}
                          colorVar={spec.colorVar}
                        />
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
                  {renaming === f.path ? (
                    <textarea
                      ref={renameRef}
                      autoFocus
                      className="np-rename"
                      rows={1}
                      value={renameText}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setRenameText(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        // Enter = 提交（显示名单段文本，换行不进数据）；Esc = 取消。
                        // textarea 内方向键/光标移动天然可用
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitRename();
                        }
                        if (e.key === "Escape") setRenaming(null);
                      }}
                      spellCheck={false}
                    />
                  ) : (
                    <span
                      className="np-fav-name"
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setRenameText(f.name);
                        setRenaming(f.path);
                      }}
                      style={tag ? { color: `var(--np-tag-${tag})` } : undefined}
                    >
                      {tag && (
                        <span
                          className="np-tagdot"
                          style={{ background: `var(--np-tag-${tag})` }}
                        />
                      )}
                      {f.name}
                    </span>
                  )}
                </span>
                {/* 条目行悬停钮与日历任务行同款（2026-12-09 用户需求「收藏夹的
                    条目修改和删除与任务条目的按钮保持一致」）：修改 = 裸铅笔
                    （重命名显示名，复用 B2 行内重命名）/ 删除 = 裸 ×；样式与
                    行尾几何共用 .np-cal-tmod/.np-cal-edel 规则（index.css）。
                    两钮仅在非编辑态渲染（2026-12-10 用户需求「修改状态下，
                    不展示右侧两个图标」——编辑框换行长高后图标不再浮压文本） */}
                {renaming !== f.path && (
                  <>
                    <button
                      className="np-fav-mod"
                      aria-label={t("重命名收藏")}
                      data-tip={t("重命名收藏")}
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (Date.now() < swallowClickRef.current) return;
                        setRenameText(f.name);
                        setRenaming(f.path);
                      }}
                    >
                      <AppIcon icon={Pencil} size={DENSITY.iconXs} />
                    </button>
                    <button
                      className="np-fav-del"
                      aria-label={t("移除收藏")}
                      data-tip={t("移除收藏")}
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (Date.now() < swallowClickRef.current) return;
                        useSettings.getState().removeFavorite(f.path);
                      }}
                    >
                      <AppIcon icon={X} size={DENSITY.iconXs} />
                    </button>
                  </>
                )}
              </div>
            );
                  })}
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
  // 两卡独立显隐（2026-12-08 用户需求「收藏夹和暂存区的开关是独立的」）：
  // 顶栏两枚开关各管各卡，卡头关闭钮直接隐藏；只剩一张时其占满全部高度
  const favVisible = useSettings((s) => s.favVisible);
  const shelfVisible = useSettings((s) => s.shelfVisible);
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

  return (
    <aside ref={asideRef} className="np-sidebar" style={{ flexBasis: width }}>
      {/* 两卡独立显隐（2026-12-08 用户需求「开关是独立的」）：只剩一张时其
          占满侧栏全部高度；分割把手仅在两卡同显时出现 */}
      {favVisible && (
        <FavoritesCard
          ratio={shelfVisible ? ratio : 0}
          fullHeight={!shelfVisible}
        />
      )}

      {favVisible && shelfVisible && (
        <div
          className="np-side-split"
          onMouseDown={startSplit}
          data-tip={t("拖动调整上下高度")}
        />
      )}

      {shelfVisible && <Shelf />}

      <div className="np-side-resize" onMouseDown={startResize} data-tip={t("拖动调整宽度")} />
    </aside>
  );
}
