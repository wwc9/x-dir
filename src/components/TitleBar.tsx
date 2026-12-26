import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Button,
  Menu,
  MenuDivider,
  MenuItem,
  PopoverNext,
  Switch,
} from "@blueprintjs/core";

import { api, THIS_PC } from "../lib/ipc";
import { PRESET_LIST } from "../lib/layoutTree";
import {
  CalendarDays,
  Camera,
  ChartColumn,
  ClipboardList,
  Copy,
  Ellipsis,
  FolderBookmark,
  FolderOpen,
  FolderTree,
  History,
  Info,
  Inbox,
  Languages,
  LayoutTemplate,
  Minus,
  Moon,
  Palette,
  PanelsLeftBottom,
  PanelsTopLeft,
  WandSparkles,
  Search,
  Send,
  Settings,
  Square,
  Star,
  Trash2,
  VenetianMask,
  X,
  ZoomIn,
} from "lucide-react";
import { AppIcon, GiteeIcon, GithubIcon, ic } from "./AppIcon";
import { AboutBadge } from "./AboutDialog";
import { BrandLogo } from "./BrandLogo";
import { IslandPill } from "./IslandPill";
import { PresetPicker } from "./Sidebar";
import { Seg } from "./ImgDialogs";
import { NpSelect } from "./NpSelect";
import { applyThemePreset } from "./ThemePresetCards";
import { DENSITY } from "../lib/tokens";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ISSUE_URLS, REPO_URLS, isUpdateAvailable } from "../lib/update";
import { useLayout } from "../stores/layout";
import { usePanes } from "../stores/panes";
import { setThemeWithFx, useSettings } from "../stores/settings";
import { useT } from "../lib/i18n";
import { THEME_PRESETS, resolveThemePreset, type ThemePreset } from "../lib/themePreset";
import { zoomStep } from "../lib/zoom";
import { useHistory } from "../stores/history";
import { useUi } from "../stores/ui";

/** 顶栏浏览记录弹层的展示上限（settings.recentFolders 存储上限 50 条，超出只存不显） */
const HISTORY_SHOW_MAX = 20;

/** 顶栏收纳档位（顶栏 content-box 宽 px）——与 index.css「顶栏渐进收纳」段
 *  同名档位保持同值，改一处必须改另一处。更多钮 = 左段被收纳功能的聚合
 *  入口（2026-11-18 用户定案「左段图标隐藏后纳入更多按钮」）；各项并入
 *  菜单的档位与对应按钮的 CSS 收纳档同值。档位在 TSX 侧算是因为弹层经
 *  portal 挂 body，容器查询够不着 portal 内容 */
/** 顶栏图标逐个收纳档（2026-12-08 用户需求「随宽度减少逐个收纳/隐藏图标」，
 *  取代旧「按组同收」梯度）：键 = 收纳序（低频先收），值 = 顶栏 content-box
 *  CSS 宽 ≤值 时该钮隐藏并入「更多」菜单；index.css「顶栏渐进收纳」段同名
 *  data-tb 档同值，改一处必须改另一处。「更多」钮出现档 = 表内最大值（宽度
 *  递减时首个被收纳的档，1120）——被收纳图标从那一刻起全部经更多菜单可达。
 *  右段不进表：关于钮 ≤640（.np-about-btn，档不变）、显示与外观 ≤780
 *  （tb-sys，原 np-pop-trigger 组收档平移）、设置/窗口控制永不收纳。 */
const TB_HIDE_AT: Record<string, number> = {
  stats: 1120, // 使用统计
  customize: 1040, // 定制（会话组空 → 组界分隔线 tb-sep-sess 同档收）
  calendar: 960, // 工作日历
  clipboard: 880, // 剪贴板历史
  camera: 800, // 截图（搜索捕获组空 → 组界分隔线 tb-sep-cap 同档收）
  panels: 720, // 面板显示
  presets: 640, // 布局预设
  history: 560, // 浏览记录
  gsearch: 280, // 全盘搜索（深水档左段最后一钮）
};
// 更多钮出现 = 首个收纳档（宽度递减方向的最大阈值）：取最小值会让更多钮
// 迟到 280px——首个被藏图标（1120 起）整段无入口（2026-12-08 用户实测修复）
const TB_MORE_AT = Math.max(...Object.values(TB_HIDE_AT));
const TB_FLOOR = 250; // 物理下限：更多钮自身隐藏


/** 自绘顶栏（2026-11-11 方案 A 三段居中定案）：三段网格挂 np-tb-grid 内衬层
 *  （2026-11-18 改：容器查询不能样式化容器自身，且中岛撤收后右轨 1fr 转
 *  auto、左轨独享全部余量——旧 1fr auto 1fr 的空轨白吃一半余量，深水档左段
 *  提前挤爆）——左 = 品牌 + 三组各三钮（2026-12-08 用户需求「3个3个一组」
 *  回正三三制）：弹层组（浏览记录/布局预设/面板显示〔导航树/收藏夹/暂存区/
 *  布局方案栏四开关合并钮，2026-12-08〕）| 搜索与捕获组（全盘搜索/截图/
 *  剪贴板历史）| 会话工具组（工作日历/定制/使用统计）；中 = 灵动岛居中于
 *  左右按钮群之间的空白区（2026-11-24 用户定案，auto 1fr auto 三段网格，
 *  非窗口正中）；右 = 反馈（设置钮左侧，2026-12-10）+ 设置/关于 + 系统态
 *  （缩放/主题/语言）+ 窗口控制。
 *  高缩放渐进收纳口径单源 index.css「顶栏渐进收纳」段：分组分隔线挂同名
 *  data-tb 随组同收（孤儿线防护），被收纳的左段图标并入「更多」聚合钮
 *  （菜单项档位见 TB_MORE_* 常量），深水档保三段 = logo | 更多钮 | 设置+
 *  窗口控制（2026-11-18 用户定案）。段容器与段尾 np-tb-fill 弹性补白均带
 *  拖拽区：顶栏空白处可拖动窗口、双击最大化/还原 */
export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  // 右键菜单独立页/全盘搜索页开合（整页互斥）+ 设置浮窗直达分类（状态在 useUi）
  const menuPage = useUi((s) => s.menuPage);
  const gsearchOpen = useUi((s) => s.globalSearch);
  const settingsTab = useUi((s) => s.settingsTab);
  const [presetOpen, setPresetOpen] = useState(false);
  // 切片订阅：顶栏只关心这几个字段。整店订阅（useSettings() 无 selector）会让
  // 拖列宽、搜索落历史等高频 set 整帧重渲染顶栏
  const treeVisible = useSettings((s) => s.navTreeVisible);
  // 布局方案条带开合（2026-12-08 二轮用户需求「方案栏类似导航栏：顶栏按钮开合，
  // 默认开启；栏尾折叠钮同开关」，与导航树钮同一交互范式）
  const stripVisible = useSettings((s) => s.schemeStripVisible);
  // 面板显示合并开关（2026-12-08 用户需求「四开关合并成单钮悬浮面板」）
  const [panelOpen, setPanelOpen] = useState(false);
  // 收藏夹/暂存卡独立开关（2026-12-08 用户需求「开关是独立的」）
  const favVisible = useSettings((s) => s.favVisible);
  const shelfVisible = useSettings((s) => s.shelfVisible);
  const recentFolders = useSettings((s) => s.recentFolders);
  const theme = useSettings((s) => s.theme);
  const uiZoom = useSettings((s) => s.uiZoom);
  const lang = useSettings((s) => s.lang);
  // 截图/剪贴板热键键位（tooltip 键帽随设置实时跟随）
  const shotEnabled = useSettings((s) => s.shotEnabled);
  const shotHotkey = useSettings((s) => s.shotHotkey);
  const cliphistEnabled = useSettings((s) => s.cliphistEnabled);
  const cliphistHotkey = useSettings((s) => s.cliphistHotkey);
  // 全盘搜索唯一快捷键（2026-11-27 应用内 Ctrl+Shift+F 退役）= 系统级热键，可录制
  const gsearchHotkey = useSettings((s) => s.gsearchHotkey);
  // 工作日历（2026-11-13）：开合态 + 热键键位（tooltip 键帽随设置实时跟随）
  const calendarOpen = useUi((s) => s.calendarOpen);
  const statsOpen = useUi((s) => s.statsOpen);
  const calendarEnabled = useSettings((s) => s.calendarEnabled);
  const calendarHotkey = useSettings((s) => s.calendarHotkey);
  const t = useT();
  // 更新检查结果（启动静默检查 / 关于浮窗写入）：有新版本时关于钮亮角标
  const updateCheck = useUi((s) => s.updateCheck);
  const hasNewVersion = isUpdateAvailable(updateCheck);
  // 关于钮徽标显示条件（与 AboutBadge 内部判定同源）：children 必须在
  // 不显示时传 false——传 <AboutBadge/>（内部渲染 null）会被 Blueprint
  // 判定"有文字内容"，图标失去 icon-only 负边距补偿，关于钮两侧多出空白
  const aboutOpen = useUi((s) => s.aboutOpen);
  const dotVisible = !aboutOpen && hasNewVersion;
  const [histOpen, setHistOpen] = useState(false);
  // 显示与外观快捷面板（2026-11-23 三钮合一）：缩放/主题/语言/毛玻璃悬浮直设
  const [qsOpen, setQsOpen] = useState(false);
  // 问题反馈面板（2026-12-10 用户需求）：反馈钮悬停展开引导面板
  const [fbOpen, setFbOpen] = useState(false);
  // 主题方案（2026-12-26）：由 skin + windowGlass + glassBg 派生，写同一份设置
  const themePreset = useSettings((st) => resolveThemePreset(st));
  // 更多钮（左段收纳聚合入口）：开合态 + 顶栏实际宽驱动档位。按钮显隐由
  // TSX 条件渲染（菜单项并入档位也靠它），CSS 容器查询只管各功能钮本体
  const [moreOpen, setMoreOpen] = useState(false);
  const tbRef = useRef<HTMLElement | null>(null);
  const [tbW, setTbW] = useState(0);
  const activePath = useLayout((s) =>
    s.activePane()?.tabs[s.activePane()!.activeTab]?.path ?? THIS_PC,
  );

  useEffect(() => {
    const w = getCurrentWindow();
    let un: (() => void) | undefined;
    let disposed = false;
    w.isMaximized().then(setMaximized).catch(() => undefined);
    w.listen("tauri://resize", () => {
      w.isMaximized().then(setMaximized).catch(() => undefined);
    }).then((u) => {
      if (disposed) u(); // 卸载先于 listen resolve：当场反注册，不泄漏
      else un = u;
    });
    return () => {
      disposed = true;
      un?.();
    };
  }, []);

  // 顶栏宽度观测：contentRect.width = content-box 宽，与容器查询同口径基准
  useEffect(() => {
    const el = tbRef.current;
    if (!el) return;
    const ro = new ResizeObserver((es) => setTbW(es[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 更多钮档位（与 index.css 收纳梯度同名档，阈值见 TB_HIDE_AT 表）：出现区间
  // = 首个收纳档 → 物理下限之前；菜单逐项并入档与对应按钮的 CSS 收纳档同值
  const moreShown = tbW > TB_FLOOR && tbW <= TB_MORE_AT;
  const tbHidden = (k: string) => moreShown && tbW <= (TB_HIDE_AT[k] ?? 0);
  const hPop =
    tbHidden("history") || tbHidden("presets") || tbHidden("panels");
  const hCap =
    tbHidden("gsearch") || tbHidden("camera") || tbHidden("clipboard");
  const hSess =
    tbHidden("calendar") || tbHidden("customize") || tbHidden("stats");

  // ── 弹层按钮悬浮打开（2026-10-17）：浏览记录/收藏夹/布局预设悬浮即开 ──
  // 关闭 = 指针离开按钮与弹层（共享宽限 DENSITY.hoverCloseMs，横穿缝隙不闪跳），
  // 或再点按钮 / 点顶栏空白。整页（全盘搜索/定制）开着时悬浮不动作——弹层的
  // 导航目标作用于主界面窗格，路过顶栏不应把整页顶掉（点击路径仍 exitPages）。
  const hoverCloseTimer = useRef<number | null>(null);
  const cancelHoverClose = () => {
    if (hoverCloseTimer.current !== null) {
      clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  };
  useEffect(() => cancelHoverClose, []);
  /** 进入触发钮：清宽限、互斥开自己；on = 该弹层的 set(true) */
  const hoverEnter = (on: () => void) => () => {
    cancelHoverClose();
    if (useUi.getState().globalSearch || useUi.getState().menuPage) return;
    setHistOpen(false);
    setPresetOpen(false);
    setMoreOpen(false);
    setQsOpen(false);
    setPanelOpen(false);
    setFbOpen(false);
    on();
  };
  /** 离开触发钮/弹层：宽限后关闭（期间进入任一悬浮面即取消） */
  const hoverLeave = (off: () => void) => () => {
    cancelHoverClose();
    hoverCloseTimer.current = window.setTimeout(() => {
      hoverCloseTimer.current = null;
      off();
    }, DENSITY.hoverCloseMs);
  };
  /** 弹层内容包裹层：进入取消关闭、离开续接宽限（按钮与弹层两段悬浮面拼接） */
  const hoverProps = (off: () => void) => ({
    onMouseEnter: cancelHoverClose,
    onMouseLeave: hoverLeave(off),
  });

  function navigateActive(path: string) {
    const pane = useLayout.getState().activePane();
    const tabId = pane?.tabs[pane.activeTab]?.id;
    if (tabId) usePanes.getState().navigate(tabId, path);
  }

  /* 空白拖拽区双击 = 最大化/还原由 Tauri 原生 drag-region 脚本承载
     （mousedown detail=2 → internal_toggle_maximize，2026-12-18 修复灵动岛
     旁双击「放大又缩小」：此处曾再挂 React onDoubleClick 二次切换 = 一开
     一关双触发；原生脚本对可点击元素/岛 pill 自有守卫，语义等价旧 closest
     过滤，不可再叠 JS 路径） */

  return (
    <header
      ref={tbRef}
      className="np-titlebar"
      data-tauri-drag-region
      data-tip-down=""
      onMouseDown={(e) => {
        // 地址栏编辑态退出（Explorer 口径）：拖拽区按下会进入原生拖拽循环，
        // Pane 的 window 级外点失焦监听在部分路径下不可依赖——顶栏统一显式失焦兜底
        const ae = document.activeElement;
        if (ae instanceof HTMLInputElement && ae.closest(".np-addrwrap")) ae.blur();
        // 顶栏带拖拽区（data-tauri-drag-region）：空白处按下会进入原生窗口拖动，
          // click 事件被拖动循环吞掉，Blueprint 的"点外关闭"收不到 → 弹层关不上。
          // 因此按下时主动关闭弹层；按在触发钮（.np-pop-trigger / 更多钮
          // data-tb=more——后者不带该类，≤780 弹层收纳规则按类隐藏，更多钮
          // 必须存活）上则交给按钮自身 toggle。
          // 弹层内容经 React portal 挂在 body，合成事件却沿 React 树冒泡回 header——
          // portal 内部（.bp6-portal）的按下必须排除，否则弹层在 mousedown 阶段被卸载，
          // mouseup 落空，MenuItem.onClick 永远收不到 click（收藏夹/历史菜单失灵的根因）
          const t = e.target as HTMLElement;
          if (
            !t.closest(".np-pop-trigger") &&
            !t.closest('[data-tb="more"]') &&
            !t.closest(".bp6-portal")
          ) {
            setHistOpen(false);
            setPresetOpen(false);
            setMoreOpen(false);
            setQsOpen(false);
            setPanelOpen(false);
          }
        }}
    >
      {/* 三段网格内衬：gap 区拖拽由本层承载（属性语义与 header 同），详见
          .np-tb-grid 注释 */}
      <div className="np-tb-grid" data-tauri-drag-region>
      {/* ── 左段：品牌 + 弹层组 + 模式组 ── */}
      <div className="np-tb-side np-tb-l" data-tauri-drag-region>
      {/* 品牌标：九宫格对角渐变（与应用/任务栏图标同源，BrandLogo 与「关于」浮窗共用） */}
      <span className="np-logo">
        <BrandLogo />
      </span>
      <span className="np-title">X-Dir</span>
      {/* 段首分隔线（logo/标题 | 弹层组）：随弹层组清空同收（data-tb=
          tb-sep-lead，≤560 浏览记录收罄档），组界消失线不留孤儿 */}
      <span className="np-tb-sep" aria-hidden data-tb="tb-sep-lead" />

      <PopoverNext
        isOpen={histOpen}
        onClose={() => setHistOpen(false)}
        placement="bottom-start"
        arrow={false}
        content={
          <div {...hoverProps(() => setHistOpen(false))}>
          <Menu className="np-hist-menu">
            {recentFolders.length === 0 && (
              <MenuItem text={t("暂无浏览记录")} disabled />
            )}
            {recentFolders.slice(0, HISTORY_SHOW_MAX).map((p) => (
              <MenuItem
                key={p}
                icon={ic(FolderOpen)}
                text={p === THIS_PC ? t("此电脑") : p}
                onClick={() => {
                  setHistOpen(false);
                  navigateActive(p);
                }}
              />
            ))}
            {recentFolders.length > HISTORY_SHOW_MAX && (
              <MenuItem
                text={t("仅显示最近 {a} 条（共 {b} 条）", {
                  a: HISTORY_SHOW_MAX,
                  b: recentFolders.length,
                })}
                disabled
              />
            )}
            {recentFolders.length > 0 && (
              <>
                <MenuDivider />
                <MenuItem
                  icon={ic(Trash2)}
                  text={t("清空浏览记录")}
                  onClick={() => {
                    useHistory.getState().clear();
                    setHistOpen(false);
                  }}
                />
              </>
            )}
          </Menu>
          </div>
        }
      >
        <Button
          minimal
          size="small"
          className="np-pop-trigger"
          data-tb="tb-history"
          icon={ic(History)}
          active={histOpen}
          data-tip={t("浏览记录")}
          onMouseEnter={hoverEnter(() => setHistOpen(true))}
          onMouseLeave={hoverLeave(() => setHistOpen(false))}
          onClick={() => {
            // 整页打开时先回主界面：浏览记录的导航目标作用于主界面窗格
            useUi.getState().exitPages();
            setHistOpen((o) => !o);
            setPresetOpen(false);
            setMoreOpen(false);
            setPanelOpen(false);
          }}
        />
      </PopoverNext>

      {/* 收藏夹顶栏弹层已取消（2026-12-08 用户需求「顶栏的收藏夹功能取消」）：
          收藏夹主位在左侧栏（拖入即收藏、文件定位/文件夹导航），顶栏不再重复 */}

      {/* 面板显示合并开关（2026-12-08 用户需求「四个开关图标合并成一个，悬浮
          展示面板，面板设 4 个开关状态」）：导航树/收藏夹/暂存区/布局方案栏
          四枚独立按钮合并为单钮（PanelsLeftBottom），悬浮弹 np-qs 同款面板，
          四行 Switch 各管各面板；与导航树钮同组同收纳档 ≤380 入更多菜单 */}

      {/* 布局预设（2026-10-12 自边栏移入）：16 宫格选择器，应用后弹层保持打开可连续试排 */}
      <PopoverNext
        isOpen={presetOpen}
        onClose={() => setPresetOpen(false)}
        placement="bottom-start"
        arrow={false}
        content={
          <div {...hoverProps(() => setPresetOpen(false))}>
            <PresetPicker />
          </div>
        }
      >
        <Button
          minimal
          size="small"
          className="np-pop-trigger"
          data-tb="tb-presets"
          icon={ic(LayoutTemplate)}
          active={presetOpen}
          data-tip={t("窗格布局预设")}
          onMouseEnter={hoverEnter(() => setPresetOpen(true))}
          onMouseLeave={hoverLeave(() => setPresetOpen(false))}
          onClick={() => {
            // 整页打开时先回主界面：预设排布作用于主界面窗格
            useUi.getState().exitPages();
            setPresetOpen((o) => !o);
            setHistOpen(false);
            setMoreOpen(false);
          }}
        />
      </PopoverNext>

      {/* 面板显示合并开关（2026-12-08 用户需求）：导航树/收藏夹/暂存区/布局
          方案栏四枚独立按钮合并为单钮，悬浮弹四行 Switch 面板（np-qs 同款）；
          同日「3个3个一组」回正归入弹层组第三钮——本体随 tb-panels 档收纳，
          更多菜单四开关项同档出现 */}
      <PopoverNext
        isOpen={panelOpen}
        onClose={() => setPanelOpen(false)}
        placement="bottom-start"
        arrow={false}
        content={
          <div {...hoverProps(() => setPanelOpen(false))}>
            <div className="np-qs-panel np-qs-panel-sm">
              <div className="np-qs-row">
                <AppIcon icon={FolderTree} size={DENSITY.iconSm} className="np-qs-ic" />
                <span className="np-qs-label">{t("导航树")}</span>
                <Switch
                  checked={treeVisible}
                  onChange={(e) => {
                    useUi.getState().exitPages();
                    useSettings.getState().update({ navTreeVisible: e.currentTarget.checked });
                  }}
                />
              </div>
              <div className="np-qs-row">
                <AppIcon icon={FolderBookmark} size={DENSITY.iconSm} className="np-qs-ic" />
                <span className="np-qs-label">{t("收藏夹")}</span>
                <Switch
                  checked={favVisible}
                  onChange={(e) => {
                    useUi.getState().exitPages();
                    useSettings.getState().update({ favVisible: e.currentTarget.checked });
                  }}
                />
              </div>
              <div className="np-qs-row">
                <AppIcon icon={Inbox} size={DENSITY.iconSm} className="np-qs-ic" />
                <span className="np-qs-label">{t("暂存区")}</span>
                <Switch
                  checked={shelfVisible}
                  onChange={(e) => {
                    useUi.getState().exitPages();
                    useSettings.getState().update({ shelfVisible: e.currentTarget.checked });
                  }}
                />
              </div>
              <div className="np-qs-row">
                <AppIcon icon={PanelsTopLeft} size={DENSITY.iconSm} className="np-qs-ic" />
                <span className="np-qs-label">{t("布局方案栏")}</span>
                <Switch
                  checked={stripVisible}
                  onChange={(e) => {
                    useUi.getState().exitPages();
                    useSettings.getState().update({ schemeStripVisible: e.currentTarget.checked });
                  }}
                />
              </div>
              <div className="np-qs-hint">{t("开关即时生效")}</div>
            </div>
          </div>
        }
      >
        <Button
          minimal
          size="small"
          className="np-pop-trigger"
          data-tb="tb-panels"
          icon={ic(PanelsLeftBottom)}
          active={panelOpen}
          aria-label={t("面板显示")}
          data-tip={t("面板显示")}
          onMouseEnter={hoverEnter(() => setPanelOpen(true))}
          onMouseLeave={hoverLeave(() => setPanelOpen(false))}
          onClick={() => {
            useUi.getState().exitPages();
            setPanelOpen((o) => !o);
            setHistOpen(false);
            setPresetOpen(false);
            setMoreOpen(false);
            setQsOpen(false);
          }}
        />
      </PopoverNext>

      {/* 语义分组分隔：弹层组 | 搜索与捕获组（2026-12-08 用户需求「3个3个一组」：
          浏览记录/布局预设/面板显示 | 全盘搜索/截图/剪贴板历史 | 工作日历/定制/
          使用统计；data-tb=tb-sep-cap 随搜索捕获组清空同收 ≤800） */}
      <span className="np-tb-sep" aria-hidden data-tb="tb-sep-cap" />

      {/* 全盘搜索（深水档左段最后一钮，2026-11-18 用户定案三段结构不灭的落点） */}
      <Button
        minimal
        size="small"
        icon={ic(Search)}
        data-tb="tb-gsearch"
        active={gsearchOpen}
        aria-label={t("全盘搜索")}
        data-tip={t("全盘搜索")} data-kbd={gsearchHotkey}
        onClick={() =>
          gsearchOpen
            ? useUi.getState().closeGlobalSearch()
            : useUi.getState().openGlobalSearch()
        }
      />

      {/* 截图（2026-11-06）：与系统热键同效——定格光标所在显示器并打开覆盖窗；
          2026-12-08 用户需求「设置增加启用/关闭开关」：shotEnabled 关闭 = 按钮
          与更多菜单项一并隐藏（热键同步失效），键帽只在热键启用时展示键位 */}
      {shotEnabled && (
        <Button
          minimal
          size="small"
          icon={ic(Camera)}
          data-tb="tb-camera"
          aria-label={t("截图")}
          data-tip={t("截图")} data-kbd={shotEnabled ? shotHotkey : undefined}
          onClick={() => {
            void api.shotBegin().catch((e) => useUi.getState().toast(String(e), "error"));
          }}
        />
      )}

      {/* 剪贴板历史（2026-11-06）：与系统热键同入口的开/关浮窗；开 = 抓主窗
          为粘贴目标、光标显示器居中上屏，已开 = 收浮窗。2026-12-08「3个3个
          一组」归入搜索与捕获组第三钮；cliphistEnabled 关闭 = 按钮与更多
          菜单项一并隐藏（监听与热键同步停用，浮窗收起） */}
      {cliphistEnabled && (
        <Button
          minimal
          size="small"
          icon={ic(ClipboardList)}
          data-tb="tb-clipboard"
          aria-label={t("剪贴板历史")}
          data-tip={t("剪贴板历史")} data-kbd={cliphistHotkey}
          onClick={() => {
            void api.cliphistToggle().catch((e) => useUi.getState().toast(String(e), "error"));
          }}
        />
      )}

      {/* 语义分组分隔：搜索与捕获组 | 会话工具组（2026-11-14 用户定案 3/3/3，
          2026-12-08「3个3个一组」回正；data-tb=tb-sep-sess 随会话组清空同收
          ≤960 工作日历收罄档） */}
      <span className="np-tb-sep" aria-hidden data-tb="tb-sep-sess" />

      {/* 工作日历（2026-11-13）：与系统热键同入口；2026-12-09 用户需求「点击
          这个就要回到日历的今天单元格」——点击语义统一为「打开并回到今天」
          （已开时不再关闭整页而是 snap 回今天，openCalendar 自增请求计数），
          关闭只走 Esc / 返回主界面；按钮不受 calendarEnabled 门控（热键可关，
          手动入口常开），键帽只在热键启用时展示 */}
      <Button
        minimal
        size="small"
        icon={ic(CalendarDays)}
        data-tb="tb-calendar"
        active={calendarOpen}
        aria-label={t("工作日历")}
        data-tip={calendarOpen ? t("回到今天") : t("工作日历")} data-kbd={calendarEnabled ? calendarHotkey : undefined}
        onClick={() => useUi.getState().openCalendar()}
      />

      {/* 定制（右键菜单与工具栏编辑入口，会话工具组末位） */}
      <Button
        minimal
        size="small"
        icon={ic(WandSparkles)}
        data-tb="tb-customize"
        active={menuPage}
        aria-label={t("定制")}
        data-tip={t("定制右键菜单与工具栏")}
        onClick={() =>
          menuPage
            ? useUi.getState().closeMenuPage()
            : useUi.getState().openMenuPage()
        }
      />

      {/* 使用统计（2026-12-03 用户需求「顶栏入口」；2026-12-08「3个3个一组」
          定位会话工具组第三钮——更多菜单仅在快捷组收纳档（≤900）后出现，
          宽窗口下原本无入口可见；≤900 收纳后由更多菜单恒在项接管） */}
      <Button
        minimal
        size="small"
        icon={ic(ChartColumn)}
        data-tb="tb-stats"
        active={statsOpen}
        aria-label={t("使用统计")}
        data-tip={t("使用统计")}
        onClick={() =>
          statsOpen
            ? useUi.getState().closeStatsPage()
            : useUi.getState().openStatsPage()
        }
      />

      {/* 更多（2026-11-18 用户定案：左段图标被收纳后并入此钮保住入口）。
          点按开合（非悬浮），项随各自收纳档逐个并入（tbHidden = 顶栏宽 ≤
          TB_HIDE_AT 档）；菜单项序 = 顶栏钮序，组间分隔线按两侧并入情况
          出现。宽度驱动见 TB_HIDE_AT 表 */}
      {moreShown && (
        <PopoverNext
          isOpen={moreOpen}
          onClose={() => setMoreOpen(false)}
          placement="bottom-start"
          arrow={false}
          content={
            <Menu className="np-tb-morepop">
              {/* 三组子菜单拍平为一级项（2026-12-08 用户实测「面板显示无法打开」：
                  Blueprint MenuItem 子菜单内部走经典 Popover，React 19 下静默
                  错位 = 子菜单打不开——与 NpSelect 立项同根因。浏览记录/布局
                  预设/面板显示四开关全部平铺，菜单容器 np-tb-morepop 限高滚动） */}
              {tbHidden("history") && (
                <>
                  {recentFolders.length === 0 && (
                    <MenuItem icon={ic(History)} text={t("暂无浏览记录")} disabled />
                  )}
                  {recentFolders.slice(0, HISTORY_SHOW_MAX).map((p) => (
                    <MenuItem
                      key={p}
                      icon={ic(FolderOpen)}
                      text={p === THIS_PC ? t("此电脑") : p}
                      onClick={() => {
                        setMoreOpen(false);
                        useUi.getState().exitPages();
                        navigateActive(p);
                      }}
                    />
                  ))}
                  {recentFolders.length > HISTORY_SHOW_MAX && (
                    <MenuItem
                      text={t("仅显示最近 {a} 条（共 {b} 条）", {
                        a: HISTORY_SHOW_MAX,
                        b: recentFolders.length,
                      })}
                      disabled
                    />
                  )}
                  {recentFolders.length > 0 && (
                    <MenuItem
                      icon={ic(Trash2)}
                      text={t("清空浏览记录")}
                      onClick={() => {
                        useHistory.getState().clear();
                        setMoreOpen(false);
                      }}
                    />
                  )}
                </>
              )}
              {(tbHidden("history") && tbHidden("presets")) && <MenuDivider />}
              {tbHidden("presets") && (
                <>
                  {PRESET_LIST.map((p) => (
                    <MenuItem
                      key={p.id}
                      icon={ic(LayoutTemplate)}
                      text={t(p.label)}
                      onClick={() => {
                        setMoreOpen(false);
                        useUi.getState().exitPages();
                        useLayout.getState().preset(p.id);
                      }}
                    />
                  ))}
                </>
              )}
              {(tbHidden("presets") && tbHidden("panels")) && <MenuDivider />}
              {tbHidden("panels") && (
                <>
                  <MenuItem
                    icon={ic(FolderTree)}
                    text={t("显示/隐藏导航树（所有窗格共用）")}
                    onClick={() => {
                      setMoreOpen(false);
                      useUi.getState().exitPages();
                      useSettings.getState().update({ navTreeVisible: !treeVisible });
                    }}
                  />
                  <MenuItem
                    icon={ic(FolderBookmark)}
                    text={t("显示/隐藏收藏夹")}
                    onClick={() => {
                      setMoreOpen(false);
                      useUi.getState().exitPages();
                      useSettings.getState().update({ favVisible: !favVisible });
                    }}
                  />
                  <MenuItem
                    icon={ic(Inbox)}
                    text={t("显示/隐藏暂存区")}
                    onClick={() => {
                      setMoreOpen(false);
                      useUi.getState().exitPages();
                      useSettings.getState().update({ shelfVisible: !shelfVisible });
                    }}
                  />
                  <MenuItem
                    icon={ic(PanelsTopLeft)}
                    text={t("显示/隐藏布局方案栏（默认开启）")}
                    onClick={() => {
                      setMoreOpen(false);
                      useUi.getState().exitPages();
                      useSettings.getState().update({ schemeStripVisible: !stripVisible });
                    }}
                  />
                </>
              )}
              {(hPop && (hCap || hSess)) && <MenuDivider />}
              {tbHidden("gsearch") && (
                <MenuItem
                  icon={ic(Search)}
                  text={t("全盘搜索")}
                  onClick={() => {
                    setMoreOpen(false);
                    if (gsearchOpen) useUi.getState().closeGlobalSearch();
                    else useUi.getState().openGlobalSearch();
                  }}
                />
              )}
              {tbHidden("gsearch") && <MenuDivider />}
              {tbHidden("camera") && shotEnabled && (
                <MenuItem
                  icon={ic(Camera)}
                  text={t("截图")}
                  onClick={() => {
                    setMoreOpen(false);
                    void api.shotBegin().catch((e) => useUi.getState().toast(String(e), "error"));
                  }}
                />
              )}
              {tbHidden("clipboard") && cliphistEnabled && (
                <MenuItem
                  icon={ic(ClipboardList)}
                  text={t("剪贴板历史")}
                  onClick={() => {
                    setMoreOpen(false);
                    void api.cliphistToggle().catch((e) => useUi.getState().toast(String(e), "error"));
                  }}
                />
              )}
              {((tbHidden("camera") || tbHidden("clipboard") || tbHidden("gsearch")) && hSess) && <MenuDivider />}
              {tbHidden("calendar") && (
                <MenuItem
                  icon={ic(CalendarDays)}
                  text={t("工作日历")}
                  onClick={() => {
                    setMoreOpen(false);
                    // 与顶栏钮同语义（2026-12-09）：打开并回到今天，已开时 snap 不关闭
                    useUi.getState().openCalendar();
                  }}
                />
              )}
              {tbHidden("customize") && (
                <MenuItem
                  icon={ic(WandSparkles)}
                  text={t("定制")}
                  onClick={() => {
                    setMoreOpen(false);
                    if (menuPage) useUi.getState().closeMenuPage();
                    else useUi.getState().openMenuPage();
                  }}
                />
              )}
              {tbHidden("stats") && (
                <MenuItem
                  icon={ic(ChartColumn)}
                  text={t("使用统计")}
                  onClick={() => {
                    setMoreOpen(false);
                    useUi.getState().openStatsPage();
                  }}
                />
              )}
            </Menu>
          }
        >
          <Button
            minimal
            size="small"
            icon={ic(Ellipsis)}
            active={moreOpen}
            data-tb="more"
            aria-label={t("更多")}
            data-tip={t("更多")}
            onClick={() => {
              setMoreOpen((o) => !o);
              setHistOpen(false);
              setPresetOpen(false);
            }}
          />
        </PopoverNext>
      )}

      {/* 左段尾弹性拖拽补白：接管左段右侧大片空白（拖动窗口 / 双击最大化） */}
      <span
        className="np-tb-fill"
        data-tauri-drag-region
        data-tip={t("拖动窗口 · 双击最大化/还原")}
      />
      </div>

      {/* ── 中段：灵动岛（活动路径 pill / 任务通道），居中于左右按钮群之间的空白区 ── */}
      <div
        className="np-tb-mid"
        data-tauri-drag-region
        data-tip={t("拖动窗口 · 双击最大化/还原")}
      >
        <IslandPill path={activePath} />
      </div>

      {/* ── 右段：设置/关于 + 显示与外观快捷面板 + 窗口控制 ── */}
      <div className="np-tb-side np-tb-r" data-tauri-drag-region>
      <span
        className="np-tb-fill"
        data-tauri-drag-region
        data-tip={t("拖动窗口 · 双击最大化/还原")}
      />

      {/* 问题反馈入口（2026-12-10 用户需求「顶栏右侧增加反馈图标，图标颜色
          用主题蓝，旁边两个字『反馈』，悬停展示反馈面板，引导用户到 Gitee/
          GitHub 提问区提 Issue」；同日二轮：图标换 lucide Send 纸飞机——
          三案（对话气泡/灯泡/纸飞机）比选用户选定，并移动到设置钮左侧）：
          accent 图标 + 文字；悬停即开（弹层组悬浮约定），面板 = 引导文案 +
          双提问区跳转项 + 提示行。收纳档 ≤880（.np-fb-btn，右段 CSS 口径同
          关于钮 ≤640，不入更多菜单——关于/显示与外观同前例，Issue 入口
          关于浮窗可达） */}
      <PopoverNext
        isOpen={fbOpen}
        onClose={() => setFbOpen(false)}
        placement="bottom-end"
        arrow={false}
        content={
          <div {...hoverProps(() => setFbOpen(false))}>
            <div className="np-fb-panel">
              <div className="np-fb-guide">
                <AppIcon icon={Send} size={DENSITY.iconLg} colorVar="--np-accent" />
                <div className="np-fb-guide-t">
                  <div className="np-fb-title">{t("反馈与需求")}</div>
                  <div className="np-fb-desc">
                    {t("遇到问题或有新想法？欢迎到提问区提 Issue，你的建议会直接帮助 X-Dir 变得更好")}
                  </div>
                </div>
              </div>
              <div className="np-fb-actions">
                <button
                  className="np-fb-item"
                  onClick={() => void openUrl(ISSUE_URLS.gitee).catch(() => undefined)}
                >
                  <GiteeIcon size={DENSITY.iconLg} />
                  <span className="np-fb-item-t">
                    {t("Gitee 提问区")}
                    <span className="np-fb-item-d">{t("国内访问更快")}</span>
                  </span>
                </button>
                <button
                  className="np-fb-item"
                  onClick={() => void openUrl(ISSUE_URLS.github).catch(() => undefined)}
                >
                  <GithubIcon size={DENSITY.iconLg} />
                  <span className="np-fb-item-t">
                    {t("GitHub 提问区")}
                    <span className="np-fb-item-d">{t("国际网络推荐")}</span>
                  </span>
                </button>
              </div>
              <div className="np-fb-hint">
                {t("提 Issue 时附上复现步骤与截图，定位更快")}
              </div>
              {/* Star 引导（2026-12-10 用户需求「温馨提示用户帮忙点一下 Star」）：
                  提示行下方的友好求助行——accent Star 图标 + 文案 + 双仓库
                  跳转小胶囊（accent 描边 pill，系统浏览器开仓库主页） */}
              <div className="np-fb-star">
                <AppIcon icon={Star} size={DENSITY.iconSm} colorVar="--np-accent" />
                <span className="np-fb-star-t">
                  {t("觉得好用的话，欢迎点一个 Star 支持作者")}
                </span>
                <span className="np-fb-star-links">
                  <button
                    onClick={() => void openUrl(REPO_URLS.gitee).catch(() => undefined)}
                  >
                    Gitee
                  </button>
                  <button
                    onClick={() => void openUrl(REPO_URLS.github).catch(() => undefined)}
                  >
                    GitHub
                  </button>
                </span>
              </div>
            </div>
          </div>
        }
      >
        <Button
          minimal
          size="small"
          className="np-fb-btn"
          active={fbOpen}
          icon={<AppIcon icon={Send} size={DENSITY.iconSm} colorVar="--np-accent" />}
          aria-label={t("反馈")}
          data-tip={t("反馈与需求")}
          onMouseEnter={hoverEnter(() => setFbOpen(true))}
          onMouseLeave={hoverLeave(() => setFbOpen(false))}
          onClick={() => {
            setFbOpen((o) => !o);
            setHistOpen(false);
            setPresetOpen(false);
            setMoreOpen(false);
            setQsOpen(false);
          }}
        >
          {t("反馈")}
        </Button>
      </PopoverNext>

      <Button
        minimal
        size="small"
        icon={ic(Settings)}
        active={settingsTab !== null}
        aria-label={t("设置")}
        data-tip={t("设置")}
        onClick={() => {
          // 整页打开时先回主界面：设置浮窗作用于主界面观感
          useUi.getState().exitPages();
          useUi.getState().openSettings("appearance");
        }}
      />

      {/* 关于 X-Dir：简介/开源地址/作者 + 更新检查；发现新版本时常驻「新」
          字徽标（方案二，2026-12-09），悬浮 tip 两行 = 新旧版本 + 行动指引 */}
      <Button
        minimal
        size="small"
        className="np-about-btn"
        icon={ic(Info)}
        aria-label={t("关于")}
        data-tip={
          hasNewVersion
            ? t("发现新版本 {v}（当前 {cur}）\n点击查看更新内容", {
                v: `v${updateCheck?.manifest?.version}`,
                cur: `v${updateCheck?.current}`,
              })
            : t("关于 X-Dir")
        }
        onClick={() => useUi.getState().openAbout()}
      >
        {dotVisible ? <AboutBadge /> : false}
      </Button>

      {/* 显示与外观快捷面板（2026-11-23 用户定案「三钮合一 + 悬浮直接设置」）：
          缩放/主题/语言/窗口毛玻璃四项收纳进单一功能钮（用户选定面具图标
          lucide VenetianMask），悬浮即开（沿用弹层组悬浮约定），全部控件与
          设置浮窗同一 store 双向同步；毛玻璃开关回执与设置页逐字一致（§4.8） */}
      <PopoverNext
        isOpen={qsOpen}
        onClose={() => setQsOpen(false)}
        placement="bottom-end"
        arrow={false}
        content={
          <div {...hoverProps(() => setQsOpen(false))}>
            <div className="np-qs-panel">
              <div className="np-qs-row">
                <AppIcon icon={ZoomIn} size={DENSITY.iconSm} className="np-qs-ic" />
                <span className="np-qs-label">{t("界面缩放")}</span>
                <span className="np-qs-step">
                  <button
                    className="np-qs-stepbtn"
                    aria-label={t("缩小")}
                    data-tip={t("缩小")}
                    data-kbd="Ctrl+-"
                    onClick={() => useSettings.getState().update({ uiZoom: zoomStep(uiZoom, -1) })}
                  >
                    −
                  </button>
                  <button
                    className="np-qs-val"
                    aria-label={t("点击重置 100%")}
                    data-tip={t("点击重置 100%")}
                    data-kbd="Ctrl+0"
                    onClick={() => useSettings.getState().update({ uiZoom: 1 })}
                  >
                    {Math.round(uiZoom * 100)}%
                  </button>
                  <button
                    className="np-qs-stepbtn"
                    aria-label={t("放大")}
                    data-tip={t("放大")}
                    data-kbd="Ctrl+="
                    onClick={() => useSettings.getState().update({ uiZoom: zoomStep(uiZoom, 1) })}
                  >
                    +
                  </button>
                </span>
              </div>
              <div className="np-qs-row">
                <AppIcon icon={Moon} size={DENSITY.iconSm} className="np-qs-ic" />
                <span className="np-qs-label">{t("明暗模式")}</span>
                {/* 共享 Seg（滑块层供 accent 胶囊）；揭示特效取选中按钮圆心 */}
                <Seg<"light" | "dark" | "system">
                  value={theme}
                  options={[
                    { value: "light", label: t("浅色") },
                    { value: "dark", label: t("深色") },
                    { value: "system", label: t("跟随系统") },
                  ]}
                  onChange={(th, e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setThemeWithFx(th, {
                      x: r.left + r.width / 2,
                      y: r.top + r.height / 2,
                    });
                  }}
                />
              </div>
              <div className="np-qs-row">
                <AppIcon icon={Languages} size={DENSITY.iconSm} className="np-qs-ic" />
                <span className="np-qs-label">{t("语言")}</span>
                {/* 专属字面量「中文」：不得复用尺寸档的 t("中")（其 EN 词条是 Medium） */}
                <Seg<"zh" | "en">
                  value={lang}
                  options={[
                    { value: "zh", label: t("中文") },
                    { value: "en", label: "EN" },
                  ]}
                  onChange={(l) => useSettings.getState().update({ lang: l })}
                />
              </div>
              {/* 主题方案（2026-12-26 用户需求「对主题进行统一管理」）：原「窗口毛玻璃」
                  开关行退役，与设置 → 外观「主题方案」同一份名单（lib/themePreset），
                  选中由当前设置派生、双向恒一致；方案预览图在设置页 */}
              <div className="np-qs-row">
                <AppIcon icon={Palette} size={DENSITY.iconSm} className="np-qs-ic" />
                <span className="np-qs-label">{t("主题方案")}</span>
                <NpSelect<ThemePreset>
                  value={themePreset}
                  options={THEME_PRESETS.map((p) => ({ value: p.key, label: t(p.label) }))}
                  onChange={(k) => applyThemePreset(k)}
                />
              </div>
              <div className="np-qs-hint">{t("改动即时生效，与设置浮窗同步")}</div>
            </div>
          </div>
        }
      >
        <Button
          minimal
          size="small"
          className="np-pop-trigger"
          data-tb="tb-sys"
          icon={ic(VenetianMask)}
          active={qsOpen}
          aria-label={t("显示与外观")}
          data-tip={t("显示与外观")}
          onMouseEnter={hoverEnter(() => setQsOpen(true))}
          onMouseLeave={hoverLeave(() => setQsOpen(false))}
          onClick={() => {
            setQsOpen((o) => !o);
            setHistOpen(false);
            setPresetOpen(false);
            setMoreOpen(false);
          }}
        />
      </PopoverNext>

      {/* 窗口控制与功能钮之间：分组边界 + 安全间距（防误触窗口钮） */}
      <span className="np-tb-sep" aria-hidden />

      <button
        className="np-winbtn"
        data-tip={t("最小化")}
        onClick={() => void getCurrentWindow().minimize()}
      >
        <AppIcon icon={Minus} size={DENSITY.iconSm} />
      </button>
      <button
        className="np-winbtn"
        data-tip={maximized ? t("还原") : t("最大化")}
        onClick={() => void getCurrentWindow().toggleMaximize()}
      >
        <AppIcon icon={maximized ? Copy : Square} size={DENSITY.iconSm} />
      </button>
      <button
        className="np-winbtn np-winbtn-close"
        data-tip={t("关闭窗口")}
        onClick={() => void getCurrentWindow().close()}
      >
        <AppIcon icon={X} size={DENSITY.iconSm} />
      </button>
      </div>
      </div>
    </header>
  );
}
