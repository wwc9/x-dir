import { create } from "zustand";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";


import { api, DEFAULT_SETTINGS, THIS_PC, type GlassBg, type MenuEntry, type Settings, type SettingsSavePayload, type TagColor } from "../lib/ipc";

/** 任务分类可用色（2026-11-18 自 SettingsPanel 提升单源：设置规则调色板与日历页分类管理共用） */
/** 玻璃背景图案选项（2026-11-18 收敛为极光基座+自定义图片，设置 → 外观 → 毛玻璃；
 *  2026-12-19 用户需求「再绘制一套类似极光的这种主题」：暮霞 afterglow 因
 *  「和极光太接近」当日否决，比选 v5 静奢系改回灌鼠尾草 sage（绿色系
 *  水彩晕染，色相差最大）；旧档值（含已删 afterglow）经 GLASS_BG_KEYS
 *  守卫回落极光 */
export const GLASS_BGS: { key: GlassBg; label: string }[] = [
  { key: "aurora", label: "极光（默认）" },
  { key: "sage", label: "鼠尾草" },
  { key: "custom", label: "自定义图片" },
];
const GLASS_BG_KEYS = GLASS_BGS.map((x) => x.key);

export const TAG_COLORS: { key: TagColor; label: string }[] = [
  { key: "red", label: "红" },
  { key: "orange", label: "橙" },
  { key: "yellow", label: "黄" },
  { key: "green", label: "绿" },
  { key: "blue", label: "蓝" },
  { key: "purple", label: "紫" },
];
import { ACCENT_PRESETS, DEFAULT_ACCENT_ID, resolveAccent } from "../lib/accent";
import { GLASS_TUNE_PRESETS, resolveTune } from "../lib/glassTune";
import { CANVAS_RGB, glassEffective, resolveSkin, SKIN_CLASS, type Skin } from "../lib/skin";
import { buildFontStack, isDefaultFontFace, sanitizeFontFace } from "../lib/fonts";
import {
  clampGsPreviewW,
  clampPvDockW,
  sanitizeColWidths,
  sanitizeGsColWidths,
} from "../lib/columns";
import { sanitizeGsMax, sanitizeGsType, sanitizeResultSort } from "../lib/searchStream";
import { sanitizeDialogPrefs } from "../lib/dialogPrefs";
import { DIAG_KEEP_OPTIONS } from "../lib/diag";
import { fileNameOf } from "../lib/path";
import { shelfAdd, shelfRemove, shelfRemoveMany } from "../lib/shelf";
import {
  builtinToolbarEntry,
  defaultMenuEntries,
  seedGroupDateEntry,
  defaultToolbarEntries,
  ensureFixedEntries,
  ensureToolbarAddr,
  MENU_SEED_VERSION,
  PDF_MENU_SEED_VERSION,
  seedPaletteEntry,
  seedPdfEntries,
  seedSysMenuEntry,
  stripCustomEntries,
} from "../lib/menuCommands";
import { zoomClamp } from "../lib/zoom";
import { PERF_PRESET, type PerfTier } from "../lib/perf";

interface SettingsStore extends Settings {
  loaded: boolean;
  load(): Promise<void>;
  update(p: Partial<Settings>): void;
  /** 性能模式定案应用（2026-11-17 性能 tab）：按解析出的档位写入联动设置项
   *  （与 perfApplied 不同才写，幂等）；组件层只传解析结果 */
  applyPerfMode(resolved: PerfTier): void;
  /** group = 目标分组（2026-12-12 用户需求「从文件列表拖动到收藏夹，支持直接拖到具体分组」；undefined = 未分组；拖到命名分组节时分组必在注册表，无需另改 favGroups） */
  addFavorite(path: string, name?: string, group?: string): void;
  removeFavorite(path: string): void;
  /** 全局置顶（2026-12-08）：路径已在置顶清单则整批移除，否则整批追加
   *  （尾部追加、上限 PINNED_CAP，路径小写去重）；落盘即时冲刷并返回
   *  save_settings 回执——Rust list_dir 的置顶排序读 save_settings 返回前
   *  刷新的进程内缓存，调用方等回执后再软刷新才能拿到新序（防抖窗内的
   *  刷新或与冲刷并发的刷新都读到旧序，2026-12-17 时序修复） */
  togglePinned(paths: string[]): Promise<void>;
  setTagged(path: string, color: Settings["colorTags"][string] | null): void;
  /** 暂存区：追加（去重 + 上限截断），返回实际新增数（0 = 全部重复或已满） */
  addShelf(paths: string[]): number;
  removeShelf(path: string): void;
  /** 暂存区：批量移出（多选删除/多选拖出 move 结算共用，一次 staging 回写） */
  removeShelfMany(paths: string[]): void;
  clearShelf(): void;
}

/** settings.json 落盘防抖定时器：连续 update（recentFolders 随每次导航触发）
 *  只落最后一次；页面卸载前冲刷，窗口期内退出不丢末次改动 */
let saveTimer: number | undefined;

/** 全局置顶清单上限（2026-12-08）：超出截断最旧的置顶（尾部追加口径） */
const PINNED_CAP = 200;

function toPlain(s: SettingsStore): SettingsSavePayload {  return {
    theme: s.theme,
    skin: s.skin,
    lang: s.lang,
    terminal: s.terminal,
    showHidden: s.showHidden,
    defaultView: s.defaultView,
    defaultSort: s.defaultSort,
    stagingMode: s.stagingMode,
    dialogPrefs: s.dialogPrefs,
    workspaceOrder: s.workspaceOrder,
    activeScheme: s.activeScheme,
    confirmDelete: s.confirmDelete,
    confirmClosePane: s.confirmClosePane,
    showFolderSize: s.showFolderSize,
    perfMode: s.perfMode,
    perfTier: s.perfTier,
    perfApplied: s.perfApplied,
    fxGlass: s.fxGlass,
    fxAnim: s.fxAnim,
    windowGlass: s.windowGlass,
    glassBg: s.glassBg,
    glassBgCustom: s.glassBgCustom,
    glassBgVeil: s.glassBgVeil,
    glassBlur: s.glassBlur,
    glassFrost: s.glassFrost,
    glassPopBlur: s.glassPopBlur,
    glassPopFrost: s.glassPopFrost,
    glassTune: s.glassTune,
    autostart: s.autostart,
    backupMaxKeep: s.backupMaxKeep,
    autoBackupEnabled: s.autoBackupEnabled,
    autoBackupMinutes: s.autoBackupMinutes,
    webDavEnabled: s.webDavEnabled,
    webDavUrl: s.webDavUrl,
    webDavUser: s.webDavUser,
    webDavDir: s.webDavDir,
    cloudAutoBackupEnabled: s.cloudAutoBackupEnabled,
    cloudAutoBackupMinutes: s.cloudAutoBackupMinutes,
    toolbarEntries: s.toolbarEntries,
    restoreLastSession: s.restoreLastSession,
    favorites: s.favorites,
    favGroups: s.favGroups,
    customCommands: s.customCommands,
    menuEntries: s.menuEntries,
    menuSeedV: s.menuSeedV,
    renameSchemes: s.renameSchemes,
    menuedLeftWidth: s.menuedLeftWidth,
    statusTextVisible: s.statusTextVisible,
    realIcons: s.realIcons,
    overlayBadges: s.overlayBadges,
    nativeFileOps: s.nativeFileOps,
    overwriteToRecycleBin: s.overwriteToRecycleBin,
    calShowDone: s.calShowDone,
    colorTags: s.colorTags,
    colorRules: s.colorRules,
    uiZoom: s.uiZoom,
    fontUi: s.fontUi,
    fontFace: s.fontFace,
    pinnedFiles: s.pinnedFiles,
    schemeStripVisible: s.schemeStripVisible,
    sidebarWidth: s.sidebarWidth,
    favVisible: s.favVisible,
    shelfVisible: s.shelfVisible,
    sideSplitRatio: s.sideSplitRatio,
    colWidths: s.colWidths,
    gsearchColWidths: s.gsearchColWidths,
    gsearchSort: s.gsearchSort,
    gsearchMax: s.gsearchMax,
    gsearchType: s.gsearchType,
    gsearchPreview: s.gsearchPreview,
    gsearchPreviewWidth: s.gsearchPreviewWidth,
    pvDockWidth: s.pvDockWidth,
    pvMode: s.pvMode,
    pvModeWindowMigrated: s.pvModeWindowMigrated,
    pvFollowSelection: s.pvFollowSelection,
    pvAlwaysOnTop: s.pvAlwaysOnTop,
    // pvWindowGeom/pvWindowLayout 不在落盘 payload（2026-12-19 所有权收归
    // Rust）：预览窗 pv_save_geometry/pv_save_layout 直写，store 陈旧副本经
    // save_settings 竞态顶掉磁盘新值实测复现（报成功即丢）；store 字段保留
    // 仅供读取（布局形状复原）
    navTreeWidth: s.navTreeWidth,
    navTreeVisible: s.navTreeVisible,
    navTreeExpanded: s.navTreeExpanded,
    recentFolders: s.recentFolders,
    recentFiles: s.recentFiles,
    recentSearches: s.recentSearches,
    extractDestDir: s.extractDestDir,
    rememberSelection: s.rememberSelection,
    staging: s.staging,
    nameIndex: s.nameIndex,
    shotEnabled: s.shotEnabled,
    shotCrosshair: s.shotCrosshair,
    shotHotkey: s.shotHotkey,
    cliphistEnabled: s.cliphistEnabled,
    cliphistHotkey: s.cliphistHotkey,
    cliphistDirectPaste: s.cliphistDirectPaste,
    cliphistCapacity: s.cliphistCapacity,
    cliphistKeepDays: s.cliphistKeepDays,
    cliphistExcludeApps: s.cliphistExcludeApps,
    cliphistRichText: s.cliphistRichText,
    cliphistWinW: s.cliphistWinW,
    cliphistWinH: s.cliphistWinH,
    gsearchHotkey: s.gsearchHotkey,
    pvSheetRowMode: s.pvSheetRowMode,
    calendarEnabled: s.calendarEnabled,
    calendarHotkey: s.calendarHotkey,
    calendarShowLunar: s.calendarShowLunar,
    calendarCategories: s.calendarCategories,
    calendarColorBy: s.calendarColorBy,
    calendarRecurrence: s.calendarRecurrence,
    calendarCollapsedCats: s.calendarCollapsedCats,
    shotShadowW: s.shotShadowW,
    shotBorderW: s.shotBorderW,
    shotBorderColor: s.shotBorderColor,
    uiRadius: s.uiRadius,
    uiGap: s.uiGap,
    accent: s.accent,
    welcomeSeen: s.welcomeSeen,
    // 工具统计的开关/保留天数是普通设置（主窗设置 UI 持有）；数据本体
    // toolStats 不在 toPlain——Rust 端独有写权，save_settings 经补丁键保磁盘值
    toolStatsEnabled: s.toolStatsEnabled,
    toolStatsKeepDays: s.toolStatsKeepDays,
    toolStatsRange: s.toolStatsRange,
    diagKeepDays: s.diagKeepDays,
    telemetryEnabled: s.telemetryEnabled,
  };
}

/** 收藏夹整表清洗（2026-12-08 审计 P1）：非数组/缺 path/非串 path 的脏档过滤 */
function sanitizeFavorites(v: unknown): Array<{ name: string; path: string; group?: string }> {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (x): x is { name: string; path: string; group?: string } =>
      !!x &&
      typeof x === "object" &&
      typeof (x as { path?: unknown }).path === "string" &&
      typeof (x as { name?: unknown }).name === "string",
  );
}
/** 数值钳制（2026-12-08 审计守卫批）：非有限数回落默认；int = 取整 */
function clampNum(v: unknown, lo: number, hi: number, dflt: number, int = false): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : dflt;
  const c = Math.min(hi, Math.max(lo, n));
  return int ? Math.round(c) : c;
}
/** 旧版 UI 偏好散落 localStorage（2026-10-12 集中化进 settings.json）：
 *  仅当存档缺字段时一次性播种，随后清除旧键 */
function migrateLegacyPrefs(target: Settings, saved: Partial<Settings>) {
  const ls = (k: string) => localStorage.getItem(k);
  const num = (k: string) => {
    const n = Number(ls(k));
    return Number.isFinite(n) ? n : undefined;
  };
  if (saved.sidebarWidth === undefined) {
    const w = num("np.sidebar.width.v3");
    if (w !== undefined && w >= 140 && w <= 340) target.sidebarWidth = w;
  }
  // 旧键 np.sidebar.collapsed（窄条折叠模式）已随 2026-12-08 侧栏开关 +
  // 两卡各自折叠的定案退役：仅清残留 localStorage，不再迁移进任何字段
  if (saved.colWidths === undefined) {
    try {
      const raw = ls("x-dir.colw");
      if (raw) target.colWidths = sanitizeColWidths(JSON.parse(raw));
    } catch {
      /* 保留默认 */
    }
  }
  if (saved.navTreeWidth === undefined) {
    const w = num("np.navtree.width.v1");
    if (w !== undefined && w >= 160 && w <= 360) target.navTreeWidth = w;
  }
  if (saved.navTreeVisible === undefined) {
    target.navTreeVisible = ls("np.navtree.visible.v1") !== "0";
  }
  if (saved.navTreeExpanded === undefined) {
    try {
      const raw = ls("np.navtree.expanded.v1");
      const arr = raw ? JSON.parse(raw) : null;
      if (Array.isArray(arr)) {
        target.navTreeExpanded = arr.filter((x) => typeof x === "string");
      }
    } catch {
      target.navTreeExpanded = [THIS_PC];
    }
  }
  for (const k of [
    "np.sidebar.width.v3",
    "np.sidebar.collapsed",
    "x-dir.colw",
    "np.navtree.width.v1",
    "np.navtree.visible.v1",
    "np.navtree.expanded.v1",
  ]) {
    localStorage.removeItem(k);
  }
}

/** 原生窗缘底色当前值（RGB 0xRRGGBB）：渐变动画的插值基准，初始 = 浅色画布 */
let borderCur = 0xe9ecf1;
let borderFadeTimer: number | null = null;

/** 画布色当前值（RGB 0xRRGGBB，原生窗缘/窗口底色取值源）：随主题与界面风格
 *  取 lib/skin.CANVAS_RGB（与 index.css --np-bg 同值，由 skin.test.ts 校验） */
function canvasRgb(dark: boolean): number {
  const skin = resolveSkin(useSettings.getState().skin);
  return CANVAS_RGB[skin][dark ? "dark" : "light"];
}
const canvasCss = (rgb: number): string => `#${rgb.toString(16).padStart(6, "0")}`;

const toColorref = (rgb: number): number =>
  ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff);

/** 原生窗缘底色（顶缘 1px 非客户区 + DWM 窗框，WebView 之外）与画布同色，
 *  取当前 DOM 主题类计算（COLORREF = 0x00BBGGRR；#e9ecf1 / #161616 与
 *  index.css --np-bg 同值（2026-11-11 深色画布参考 zcode 方案改 #161616）；
 *  Rust 侧默认浅色，深色由本函数同步） */
function syncBorderColor() {
  if (borderFadeTimer !== null) {
    clearInterval(borderFadeTimer);
    borderFadeTimer = null;
  }
  const canvas = canvasRgb(document.documentElement.classList.contains("dark"));
  borderCur = canvas;
  api.setBorderColor(toColorref(canvas)).catch(() => undefined);
}

/** 原生窗缘色随揭示时长平行渐变（约 8 步插值 + ease-in-out，与圆形揭示同
 *  时长同缓动）：边框是整窗一色，圆形揭示是径向动画，二值翻色无论放起点
 *  （领先成"先变黑"）还是终点（滞后成割裂）都会与页面脱节，平行渐变让
 *  边框与页面同步过渡。borderCur 全程跟踪插值，新切换以当前值为起点 */
function fadeBorderColor(target: number, duration: number) {
  const from = borderCur;
  if (from === target) return;
  if (borderFadeTimer !== null) clearInterval(borderFadeTimer);
  const fr = (from >> 16) & 0xff;
  const fg = (from >> 8) & 0xff;
  const fb = from & 0xff;
  const tr = (target >> 16) & 0xff;
  const tg = (target >> 8) & 0xff;
  const tb = target & 0xff;
  const t0 = Date.now();
  const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  borderFadeTimer = window.setInterval(() => {
    const p = Math.min(1, (Date.now() - t0) / duration);
    const k = ease(p);
    borderCur =
      (Math.round(fr + (tr - fr) * k) << 16) |
      (Math.round(fg + (tg - fg) * k) << 8) |
      Math.round(fb + (tb - fb) * k);
    api.setBorderColor(toColorref(borderCur)).catch(() => undefined);
    if (p >= 1 && borderFadeTimer !== null) {
      clearInterval(borderFadeTimer);
      borderFadeTimer = null;
    }
  }, 55);
}

/** 主题圆形扩散在飞标记：揭示期间原生边色由 fadeBorderColor 接管渐变，
 *  applyTheme 不再即时写（避免与渐变互相覆盖）；直切路径（无 VT/减少动效）
 *  不置位，仍走 syncBorderColor 瞬切 */
let themeFxInFlight = false;

/** 性能模式视觉降级根类（2026-11-17 性能 tab）：nofx-glass = 浮层毛玻璃实底
 *  （backdrop-filter 是弱 GPU/远程会话最大帧耗源）；nofx-anim = 装饰性进场
 *  过渡直切。功能性指示（进度条扫动等）不受影响 */
export function applyPerfFx(fxGlass: boolean, fxAnim: boolean) {
  document.documentElement.classList.toggle("nofx-glass", !fxGlass);
  document.documentElement.classList.toggle("nofx-anim", !fxAnim);
}

/** JS 侧装饰性动效闸（2026-12-10 动效整体优化 P2，ui-standards §4.12）：
 *  fxAnim 总闸 + 系统减弱动效同口径——与 CSS 双守卫（html.nofx-anim /
 *  prefers-reduced-motion）等价的 JS 问询，JS 驱动的动画（日历跳月伺服/
 *  统计计数上卷）开跑前统一调用，false = 直取终值不走动画 */
export function fxMotionOk(): boolean {
  if (!useSettings.getState().fxAnim) return false;
  return !(
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** 窗口毛玻璃（2026-11-17 外观 tab 定案 = 渐变底 + 窗格霜玻璃，纯 CSS）：
 *  根类 glasswin 下画布换柔和渐变、面板卡片换「霜」玻璃半透明底并挂
 *  backdrop-filter 实时模糊渐变底——模糊在 WebView 内完成（backdrop-filter
 *  只采样页内内容，渐变在页内所以有效），不依赖 OS 合成器、远程会话友好 */
export function applyWindowGlass(
  mode: Settings["windowGlass"],
  skin: Skin = resolveSkin(useSettings.getState().skin),
) {
  // 与界面风格皮肤互斥（lib/skin.glassEffective）：皮肤在位时不挂根类
  document.documentElement.classList.toggle("glasswin", glassEffective(mode, resolveSkin(skin)));
}

/** 界面风格皮肤下发（2026-12-26）：根类挂 html + body 双锚点（同 .dark）——
 *  皮肤 token 覆写块在 body 直声明压过 html 继承（:root 内联的 --np-radius-pane
 *  等），单锚点则 body 之下拿不到皮肤值；default = 摘除全部皮肤类 */
export function applySkin(skin: Skin) {
  const key = resolveSkin(skin);
  const on = key === "default" ? "" : SKIN_CLASS[key];
  for (const cls of Object.values(SKIN_CLASS)) {
    document.documentElement.classList.toggle(cls, cls === on);
    document.body.classList.toggle(cls, cls === on);
  }
}

/** 玻璃背景图案应用（2026-11-18）：html 挂 data-glassbg（CSS 按 attr 切
 *  --np-bg 图案块）；custom 模式经 asset 协议把用户图片转可展示 URL 写入
 *  --glassbg-img，蒙版浓度写 --glassbg-veil（CSS 画布背景合成层消费——body
 *  与顶缘盖板成对规则，见 index.css glassbg 段 custom 块）。
 *  asset 协议 scope = **（tauri.conf.json），生产/开发均可达 */
export function applyGlassBg(bg: GlassBg, custom: string, veil: number) {
  const root = document.documentElement;
  root.dataset.glassbg = bg;
  root.style.setProperty("--glassbg-veil", String(veil / 100));
  if (bg === "custom" && custom) {
    try {
      root.style.setProperty(
        "--glassbg-img",
        `url("${convertFileSrc(custom)}")`,
      );
    } catch {
      root.style.removeProperty("--glassbg-img");
    }
  } else {
    root.style.removeProperty("--glassbg-img");
  }
}

/** 玻璃参数下发（2026-11-19 外观 tab 可调 = 模糊强度/霜面浓度/弹层模糊/
 *  弹层浓度四参数，主界面卡片与二级弹窗解耦）：html 内联写四 token——
 *  --np-glass-blur（卡片模糊）/ --np-glass-alpha（卡片霜面 alpha）/
 *  --np-glass-pop-blur（弹窗直接随，强霜浮层按 0.55 比例联动，8px 下限）/
 *  --np-glass-pop-alpha（强霜面直接随，弹窗染色渐变按原比例缩放）。
 *  可读性锚点不随：surface-2/蒙版/窗缘盖板固定。四 token 仅 html.glasswin
 *  作用域消费，非毛玻璃模式无效 */
export function applyGlassParams(
  blur: number,
  frost: number,
  popBlur: number,
  popFrost: number,
) {
  const root = document.documentElement;
  root.style.setProperty("--np-glass-blur", `${blur}px`);
  root.style.setProperty("--np-glass-alpha", String(frost / 100));
  root.style.setProperty("--np-glass-pop-blur", `${popBlur}px`);
  root.style.setProperty("--np-glass-pop-alpha", String(popFrost / 100));
}

export function applyTheme(theme: Settings["theme"]) {
  const dark =
    theme === "dark" ||
    (theme === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  // Blueprint 深色主题经由 bp6-dark 类生效
  document.documentElement.classList.toggle("bp6-dark", dark);
  // 双锚点（2026-11-05 加固）：html 与 body 同时挂类。token 块选择器 `.dark`
  // 匹配任意元素，body 自身成为 token/Blueprint 暗色类的第二挂载点——即使
  // 异机上 html→body 的变量继承链被环境破坏（扩展注入重置样式/驱动异常），
  // body 之下整棵应用树仍能解析到暗色 token；正常环境两条链同值幂等
  document.body.classList.toggle("dark", dark);
  document.body.classList.toggle("bp6-dark", dark);
  // 窗口原生底色随主题 = 画布色（2026-11-06）：拖拽调宽等高频重排的长帧里
  // WebView 合成器来不及绘制的新区域会露出窗口底色（默认黑——用户实测
  // 侧栏拖宽时右缘黑条）；钉成画布色后即使露底也与界面同色不可见。
  // ?. 防御：guard 测试桩的 getCurrentWindow 不含本方法
  getCurrentWindow()
    .setBackgroundColor?.(canvasCss(canvasRgb(dark)))
    .catch(() => undefined);
  if (!themeFxInFlight) syncBorderColor();
}

/** 界面缩放走 WebView2 原生 ZoomFactor（与浏览器缩放同源）。
 *  同步下发 --np-ui-zoom（缩放倒数补偿变量）：设置浮窗等固定 px 外框按
 *  1/zoom 取值，缩放只作用于内容——外框占窗比例恒定（2026-12-07 用户需求
 *  「设置界面与主窗口界面的比例保持一致：内部缩放、外框尺寸比例不缩放」） */
export function applyZoom(zoom: number) {
  const z = zoomClamp(zoom);
  getCurrentWebview()
    .setZoom(z)
    .catch(() => undefined);
  if (typeof document !== "undefined") {
    document.documentElement.style.setProperty("--np-ui-zoom", String(z));
  }
}

/** 界面度量（2026-11-03 统一规范）：面板统一圆角与组件间隔都以 :root 内联
 *  覆写 CSS token（style 属性优先级高于 index.css 的 :root 规则），全部
 *  引用点（窗格/侧栏/导航树/Dialog/分隔条/画布留白…）即时跟随，无需重渲染 */
export function applyMetrics(radius: number, gap: number) {
  const root = document.documentElement.style;
  root.setProperty("--np-radius-pane", `${radius}px`);
  root.setProperty("--np-gutter", `${gap}px`);
}

/** 字号档（2026-12-08 用户需求「只放大字体」）：设置 → 外观「字体大小」
 *  自定义输入的合法域与默认值；DEFAULT/13 与 index.css --np-font-ui 基准
 *  calc 系数同源，改默认必须两处同改 */
export const FONT_UI = { min: 11, max: 18, def: 13 } as const;

/** 配置备份保留上限档（2026-12-09 用户需求「默认 20 份，可以在设置中修改」）：
 *  设置 → 配置「备份保留上限」自定义输入的合法域与默认值；Rust 端
 *  config_backup::max_keep_pref 读档钳制 1–100 同口径，改边界必须两处同改 */
export const BACKUP_KEEP = { min: 1, max: 100, def: 20 } as const;

/** 字号下发（只放大字体，不放大窗口）：--np-font-scale = 值/13，index.css
 *  的 --np-font-ui/--np-font-sm 两档字号 token 经 calc 联动，行高/控件高等
 *  密度度量不随；def 档移除覆写回落 CSS 字面量（首帧无跳变同 applyMetrics 口径） */
export function applyFontScale(fontUi: number) {
  const root = document.documentElement.style;
  if (fontUi === FONT_UI.def) root.removeProperty("--np-font-scale");
  else root.setProperty("--np-font-scale", String(fontUi / FONT_UI.def));
}

/** 字体族下发（2026-12-14 界面友好度批，外观 tab；同日增强为系统已装字体
 *  全量可选）：内联写 --np-font-face-user，index.css body 的 font-family 走
 *  var() 回退链消费，全界面文字（含 Blueprint 控件，皆继承 body）联动；
 *  default = 移除覆盖回落回退链字面量（首帧无跳变，同 applyAccent 口径）。
 *  值 = 家族名（fonts.buildFontStack 构栈：雅黑 CJK 兜底 + 系统兜底） */
export function applyFontFace(fontFace: string) {
  const root = document.documentElement.style;
  if (isDefaultFontFace(fontFace)) root.removeProperty("--np-font-face-user");
  else root.setProperty("--np-font-face-user", buildFontStack(fontFace));
}

/** 强调色预设下发（2026-11-25 外观 tab）：内联写 --np-accent-user（浅色块
 *  消费）/ --np-accent-user-dark（深色块消费）两个用户变量——index.css 的
 *  --np-accent 走 var() 回退链，--np-sel/--np-glass-hover 已改 accent 派生，
 *  换色全链联动；default = 移除覆盖回到回退链字面量 */
export function applyAccent(id: string) {
  const preset = resolveAccent(id);
  const root = document.documentElement.style;
  if (preset.id === DEFAULT_ACCENT_ID) {
    root.removeProperty("--np-accent-user");
    root.removeProperty("--np-accent-user-dark");
  } else {
    root.setProperty("--np-accent-user", preset.light);
    root.setProperty("--np-accent-user-dark", preset.dark);
  }
}

/** 主题圆形揭示时长（ms，2026-10-21 由 450 放缓）：页面揭示动画与原生边色
 *  渐变共用同一常量保证同步，调速只改这里 */
const THEME_FX_MS = 650;

/** 主题圆形扩散特效（2026-10-15 定案）：View Transitions 从触发点圆形揭示
 *  新主题；浏览器不支持 / 用户偏好减少动效时直接切换。
 *  origin = 触发点视口坐标，缺省从屏幕中心扩散。 */
export function setThemeWithFx(
  theme: Settings["theme"],
  origin?: { x: number; y: number },
): void {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => {
      ready: Promise<void>;
      finished?: Promise<void>;
    };
  };
  const reduce =
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  const apply = () => useSettings.getState().update({ theme });
  // 性能模式关动效（fxAnim=false）与系统减弱动效同口径：直切
  if (!doc.startViewTransition || reduce || !useSettings.getState().fxAnim) {
    apply();
    return;
  }
  const vt = doc.startViewTransition(apply);
  // 原生边色与揭示平行渐变（applyTheme 内被 themeFxInFlight 抑制即时写）：
  // 二值翻色无论在起点（边框领先，"先变黑"）还是终点（边框滞后，割裂）
  // 都与径向揭示脱节；渐变结束再以 syncBorderColor 落精确终值兜底
  if (vt.finished) {
    themeFxInFlight = true;
    const dark =
      theme === "dark" ||
      (theme === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    fadeBorderColor(canvasRgb(dark), THEME_FX_MS);
    void vt.finished
      .catch(() => undefined)
      .then(() => {
        themeFxInFlight = false;
        syncBorderColor();
      });
  }
  const o = origin ?? { x: innerWidth / 2, y: innerHeight / 2 };
  vt.ready
    .then(() => {
      const r = Math.hypot(
        Math.max(o.x, innerWidth - o.x),
        Math.max(o.y, innerHeight - o.y),
      );
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${o.x}px ${o.y}px)`,
            `circle(${r}px at ${o.x}px ${o.y}px)`,
          ],
        },
        {
          duration: THEME_FX_MS,
          easing: "ease-in-out",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    })
    .catch(() => undefined);
}

export const useSettings = create<SettingsStore>()((set, get) => ({
  ...DEFAULT_SETTINGS,
  loaded: false,

  async load() {
    // 后端在 settings.json 缺失/损坏时返回 null（IPC 契约），以默认值兜底
    let saved: Partial<Settings> | null = null;
    try {
      saved = await api.getSettings();
    } catch {
      // 首次启动无配置文件
    }
    const merged: Settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
    // 列宽补全/钳制：旧 settings.json 缺新列键（如 name）时补默认，防 undefinedpx 进 CSS 变量
    merged.colWidths = sanitizeColWidths(merged.colWidths);
    merged.gsearchColWidths = sanitizeGsColWidths(merged.gsearchColWidths);
    merged.gsearchSort = sanitizeResultSort(merged.gsearchSort);
    merged.gsearchMax = sanitizeGsMax(merged.gsearchMax);
    merged.gsearchType = sanitizeGsType(merged.gsearchType);
    merged.gsearchPreviewWidth = clampGsPreviewW(merged.gsearchPreviewWidth);
    merged.pvDockWidth = clampPvDockW(merged.pvDockWidth);
    // 边栏上下分割比例：脏数据/越界回落默认（布局方案卡占比，钳 0.2–0.8）
    merged.sideSplitRatio =
      typeof merged.sideSplitRatio === "number" && Number.isFinite(merged.sideSplitRatio)
        ? Math.min(0.8, Math.max(0.2, merged.sideSplitRatio))
        : DEFAULT_SETTINGS.sideSplitRatio;
    // 收藏分组注册表（2026-12-08 方案 D3）：非数组/非串条目清洗
    merged.favGroups = Array.isArray(merged.favGroups)
      ? merged.favGroups.filter((x): x is string => typeof x === "string" && !!x.trim())
      : [];
    // 收藏夹/暂存卡独立显隐（2026-12-08 用户需求「开关是独立的」）：非布尔脏档回落默认
    if (typeof merged.favVisible !== "boolean")
      merged.favVisible = DEFAULT_SETTINGS.favVisible;
    if (typeof merged.shelfVisible !== "boolean")
      merged.shelfVisible = DEFAULT_SETTINGS.shelfVisible;
    // 界面度量钳制：圆角 0–24 / 间隔 0–24（0 = 窗格贴合，分隔条热区悬跨
    // 缝隙仍可拖拽，设置滑杆两档同口径）；脏数据（非有限数/越界）回落默认
    const clampMetric = (v: number | undefined, lo: number, hi: number, dflt: number) =>
      typeof v === "number" && Number.isFinite(v)
        ? Math.min(hi, Math.max(lo, Math.round(v)))
        : dflt;
    merged.uiRadius = clampMetric(merged.uiRadius, 0, 24, DEFAULT_SETTINGS.uiRadius);
    merged.uiGap = clampMetric(merged.uiGap, 0, 24, DEFAULT_SETTINGS.uiGap);
    // 正文字号（2026-12-08「只放大字体」）：11–18px，脏数据/越界回落默认 13
    merged.fontUi = clampMetric(merged.fontUi, FONT_UI.min, FONT_UI.max, FONT_UI.def);
    // 全局置顶（2026-12-08）：非数组/含非串条目整表清洗，路径小写去重
    merged.pinnedFiles = Array.isArray(merged.pinnedFiles)
      ? [
          ...new Map(
            merged.pinnedFiles
              .filter((x): x is string => typeof x === "string")
              .map((p) => [p.toLowerCase(), p] as const),
          ).values(),
        ]
      : [];
    // 布局方案条带开合（2026-12-08）：非布尔脏档回落默认开
    if (typeof merged.schemeStripVisible !== "boolean")
      merged.schemeStripVisible = DEFAULT_SETTINGS.schemeStripVisible;
    // 窗口毛玻璃档位脏值回落关（旧档未知串/OS 方案旧枚举 mica/acrylic 同回落）
    if (merged.windowGlass !== "off" && merged.windowGlass !== "on")
      merged.windowGlass = "off";
    // 玻璃背景图案白名单回落极光；自定义图片路径须为字符串；蒙版 0-60
    merged.glassBg = GLASS_BG_KEYS.includes(merged.glassBg)
      ? merged.glassBg
      : "aurora";
    merged.glassBgCustom =
      typeof merged.glassBgCustom === "string" ? merged.glassBgCustom : "";
    merged.glassBgVeil = clampMetric(merged.glassBgVeil, 0, 60, DEFAULT_SETTINGS.glassBgVeil);
    // 玻璃参数钳制（2026-11-19 参数化）：模糊 0-48 / 霜面 20-80 / 弹层模糊
    // 0-64 / 弹层浓度 40-95（霜面下限 40 保浮层可读性下限，脏数据回落默认）
    merged.glassBlur = clampMetric(merged.glassBlur, 0, 48, DEFAULT_SETTINGS.glassBlur);
    merged.glassFrost = clampMetric(merged.glassFrost, 20, 80, DEFAULT_SETTINGS.glassFrost);
    merged.glassPopBlur = clampMetric(merged.glassPopBlur, 0, 64, DEFAULT_SETTINGS.glassPopBlur);
    merged.glassPopFrost = clampMetric(merged.glassPopFrost, 40, 95, DEFAULT_SETTINGS.glassPopFrost);
    // 每图案玻璃参数迁移（2026-12-19 每主题参数自动适应）：旧档缺键时
    // aurora/custom 用旧顶层四字段 seed（用户已调值原样保留 = 现状不变），
    // sage 用内置推荐档（旧档 afterglow 键被自然丢弃）；已有记忆档逐项
    // 清洗钳制（seed 兜同域回落）
    const legacyTune = {
      blur: merged.glassBlur,
      frost: merged.glassFrost,
      popBlur: merged.glassPopBlur,
      popFrost: merged.glassPopFrost,
    };
    const savedTune = saved?.glassTune;
    merged.glassTune = {
      aurora: resolveTune(savedTune?.aurora, legacyTune),
      sage: resolveTune(savedTune?.sage, GLASS_TUNE_PRESETS.sage),
      custom: resolveTune(savedTune?.custom, legacyTune),
    };
    // 图标视图已删除（2026-10-13）：旧档存过 icons 时回落详细信息
    if ((merged.defaultView as string) === "icons") merged.defaultView = "details";
    // 截图十字辅助线（2026-11-11）：脏数据（非布尔，旧档缺键由 DEFAULT 兜底）
    if (typeof merged.shotCrosshair !== "boolean") merged.shotCrosshair = true;
    // 工作日历（2026-11-13）：布尔/非空热键串/布尔三键脏数据回落默认
    if (typeof merged.calendarEnabled !== "boolean") merged.calendarEnabled = true;
    if (typeof merged.calendarShowLunar !== "boolean") merged.calendarShowLunar = true;
    if (typeof merged.calendarHotkey !== "string" || !merged.calendarHotkey)
      merged.calendarHotkey = DEFAULT_SETTINGS.calendarHotkey;
    // 布局方案边栏宽度（2026-11-25 用户反馈 136 标题折两行）：旧默认 136
    // 一次性上调为 168（用户拖过其他宽度视为偏好保留）；越界脏值回落新默认
    if (merged.sidebarWidth === 136 || !(merged.sidebarWidth >= 168 && merged.sidebarWidth <= 340))
      merged.sidebarWidth = DEFAULT_SETTINGS.sidebarWidth;
    // 全盘搜索呼出热键（2026-11-25）：非空热键串脏数据回落默认
    if (typeof merged.gsearchHotkey !== "string" || !merged.gsearchHotkey)
      merged.gsearchHotkey = DEFAULT_SETTINGS.gsearchHotkey;
    // 表格预览行高三档（2026-11-25 持久化）：旧档缺键由 DEFAULT 兜底，
    // 手改档/枚举漂移脏值回落默认换行
    if (
      merged.pvSheetRowMode !== "single" &&
      merged.pvSheetRowMode !== "wrap" &&
      merged.pvSheetRowMode !== "relaxed"
    )
      merged.pvSheetRowMode = DEFAULT_SETTINGS.pvSheetRowMode;
    // 预览模式三档（2026-12-18 定案「改造为独立窗口」：window 独立窗口为
    // 默认，删全局共享档）：旧档缺键由 DEFAULT 兜底，脏档（含旧 global 档
    // 枚举漂移）回落默认 window
    if (
      merged.pvMode !== "window" &&
      merged.pvMode !== "pane" &&
      merged.pvMode !== "auto"
    )
      merged.pvMode = DEFAULT_SETTINGS.pvMode;
    // 一次性迁移（2026-12-18 独立窗口成为预览默认）：flag 用全新键
    // pvModeWindowMigrated——2026-12-12 旧 flag pvWindowMigrated 可能为 true
    // 残留在用户磁盘配置，复用会使迁移不触发。首次加载强制翻到 window（含
    // 旧 global/pane/auto 用户，本次用户产品决策「改造为独立窗口」），落盘
    // 后不再迁移；此后用户明确改回任一档永久保留
    if (merged.pvModeWindowMigrated !== true) {
      merged.pvMode = "window";
      merged.pvModeWindowMigrated = true;
    }
    // 预览独立窗几何（已退役 2026-12-19 同心圆环模型：Rust 不再读写，键可
    // 能残留旧档）：脏档归一为 null（字段仅存量兼容）
    if (
      !merged.pvWindowGeom ||
      typeof merged.pvWindowGeom !== "object" ||
      ![
        merged.pvWindowGeom.x,
        merged.pvWindowGeom.y,
        merged.pvWindowGeom.w,
        merged.pvWindowGeom.h,
      ].every((n) => typeof n === "number" && Number.isFinite(n))
    )
      merged.pvWindowGeom = null;
    // 预览界面布局形状（pv_save_layout 直写，2026-12-18 多窗格预览界面）：
    // 树根 type 非法回落「未记录」（形状复原走空 2x2）
    const layout = merged.pvWindowLayout as { type?: unknown } | null | undefined;
    if (!layout || typeof layout !== "object" || (layout.type !== "pane" && layout.type !== "split"))
      merged.pvWindowLayout = null;
    // 强调色预设（2026-11-25）：未知 id（手改档/旧版枚举漂移）回落默认
    if (
      typeof merged.accent !== "string" ||
      !ACCENT_PRESETS.some((p) => p.id === merged.accent)
    )
      merged.accent = DEFAULT_ACCENT_ID;
    // 字体族（2026-12-14）：旧预设 id 迁移为家族名，空/非法回落系统默认
    merged.fontFace = sanitizeFontFace(merged.fontFace);
    // 欢迎引导（2026-11-25）：非布尔脏档回落「未看过」
    if (typeof merged.welcomeSeen !== "boolean") merged.welcomeSeen = false;
    // 工具使用统计（2026-12-03）：开关脏档回落开；保留天数取白名单档（0 = 永久）
    if (typeof merged.toolStatsEnabled !== "boolean")
      merged.toolStatsEnabled = DEFAULT_SETTINGS.toolStatsEnabled;
    if (![90, 180, 365, 0].includes(merged.toolStatsKeepDays))
      merged.toolStatsKeepDays = DEFAULT_SETTINGS.toolStatsKeepDays;
    // 展示时间范围白名单（0 = 窗口内全部）
    if (![30, 90, 180, 0].includes(merged.toolStatsRange))
      merged.toolStatsRange = DEFAULT_SETTINGS.toolStatsRange;
    // 诊断日志保存期限（2026-12-29）：取档位白名单，脏档回落默认 7 天
    if (!(DIAG_KEEP_OPTIONS as readonly number[]).includes(merged.diagKeepDays))
      merged.diagKeepDays = DEFAULT_SETTINGS.diagKeepDays;
    // 使用量遥测（2026-12-08）：三态清洗——仅 true/false 合法，脏档/缺键回落
    // null = 未询问（首启对话框重问；Rust 端 null 视为关闭零网络请求）
    merged.telemetryEnabled =
      merged.telemetryEnabled === true || merged.telemetryEnabled === false
        ? merged.telemetryEnabled
        : null;
    // 分类/着色维度/定期模板（2026-11-13 增强批）：脏档回落默认
    if (!Array.isArray(merged.calendarCategories)) merged.calendarCategories = DEFAULT_SETTINGS.calendarCategories;
    if (merged.calendarColorBy !== "category") merged.calendarColorBy = "status";
    if (!Array.isArray(merged.calendarRecurrence)) merged.calendarRecurrence = [];
    if (!Array.isArray(merged.calendarCollapsedCats)) merged.calendarCollapsedCats = [];
    // 右键菜单迁移：旧档缺 menuEntries 字段时生成出厂布局（用户刻意清空的
    // 空数组不被重置）。命令模板功能已下线（2026-10-14）：引用自定义命令的
    // 条目一律剔除——模板数据（customCommands）留档但不再渲染/可编辑
    if (saved?.menuEntries === undefined) merged.menuEntries = defaultMenuEntries();
    merged.menuEntries = stripCustomEntries(merged.menuEntries ?? []);
    // 「图片合并转 PDF」下线清理（2026-11-11 用户定案：能力由「合并为 PDF」
    // 单选覆盖）：注册表已无此键，存量菜单/工具栏条目剔除（渲染端本会跳过
    // 未知键，此处清掉防编辑器残留死行——同命令模板下线的 stripCustomEntries 口径）
    const stripOffline = (es: MenuEntry[]) => es.filter((en) => en.id !== "builtin:imgToPdf");
    merged.menuEntries = stripOffline(merged.menuEntries ?? []);
    merged.toolbarEntries = stripOffline(merged.toolbarEntries ?? []);
    // 基础固定功能归一化（2026-10-15）：任何旧档/导入档都保证七项基础功能常驻
    merged.menuEntries = ensureFixedEntries(merged.menuEntries ?? []);
    // 导出文件清单升级迁移（2026-11-10）：启用时机 sel → both——空白处右键
    // 整树递归导出随本版新增，存量条目停留在 sel 则新能力永远不可见；
    // 渲染端 supportsBlank 已开，此处仅翻启用时机
    merged.menuEntries = (merged.menuEntries ?? []).map((en) =>
      en.kind === "builtin" && en.id === "builtin:exportList" && en.area === "sel"
        ? { ...en, area: "both" as const }
        : en,
    );
    // 菜单功能入驻迁移（版本化补种，menuSeedV 门闸一次性送达）：
    // v2 = PDF 功能族（2026-11-11）——仅对已有自定义布局的存量档补种；
    // 2026-11-12 出厂默认收编用户现用方案后出厂布局不再自带 PDF 组，
    // 新装档（saved.menuEntries 缺失 → 走 defaultMenuEntries）不再补种。
    // v3 = 功能库入口（builtin:palette）尾段补种（2026-11-12）。
    // v4 = 更多系统选项（builtin:sysMenu）尾段补种（2026-11-25，2026-11-12
    // 出厂默认二次收编——现用方案含 sysMenu）。
    // v5 = 按日期分组（builtin:groupByDate）尾段补种（2027-01-01）。
    // 补种过后编辑器里删减的条目重启不回填（尊重自定义，区别于固定项）。
    // 旧档仅存上午的布尔标记 pdfMenuSeeded=true 时视为 v1（九件已送达）
    const legacySeeded = (saved as { pdfMenuSeeded?: unknown } | null)?.pdfMenuSeeded === true;
    const seedV =
      typeof merged.menuSeedV === "number" && merged.menuSeedV >= 0
        ? merged.menuSeedV
        : legacySeeded
          ? 1
          : 0;
    if (seedV < MENU_SEED_VERSION) {
      if (seedV < PDF_MENU_SEED_VERSION && saved?.menuEntries !== undefined) {
        merged.menuEntries = seedPdfEntries(merged.menuEntries ?? []);
      }
      merged.menuEntries = seedPaletteEntry(merged.menuEntries ?? []);
      merged.menuEntries = seedSysMenuEntry(merged.menuEntries ?? []);
      merged.menuEntries = seedGroupDateEntry(merged.menuEntries ?? []);
      merged.menuSeedV = MENU_SEED_VERSION;
    }
    // 窗格工具栏迁移（2026-10-15）：旧 paneTools（key 表）→ toolbarEntries（MenuEntry）；
    // 缺失时用出厂布局（全部内置功能均可入工具栏，未知 key 由渲染端按注册表过滤）
    if ((saved as { toolbarEntries?: unknown } | null)?.toolbarEntries === undefined) {
      const legacy = (saved as { paneTools?: unknown } | null)?.paneTools;
      merged.toolbarEntries = Array.isArray(legacy)
        ? (legacy as string[]).map((k) => builtinToolbarEntry(k))
        : defaultToolbarEntries();
    }
    // 地址框固定常驻（不可移除、可排序）：任何来源的配置都保证存在
    merged.toolbarEntries = ensureToolbarAddr(merged.toolbarEntries ?? []);
    // 暂存区：旧档缺字段发空数组；脏数据（非字符串项）过滤
    // 批量重命名方案：旧档缺字段发空数组；脏数据（缺 name/ops）过滤
    merged.extractDestDir = typeof merged.extractDestDir === "string" && merged.extractDestDir
      ? merged.extractDestDir
      : null;
    // 「启用菜单」栏宽一次性迁移（2026-11-09 上限 480→720 / 默认 520）：旧档
    // 等于旧上限 480 的值几乎都是「拖到头仍嫌窄」，提为新默认 520；其余存值
    // （含刻意拖窄的）不动，用户仍可在新上限内自由拖拽
    merged.menuedLeftWidth = merged.menuedLeftWidth === 480 ? 520 : merged.menuedLeftWidth;
    // 对话框参数记忆（2026-11-09）：仅收 string/number/boolean 值的对象表，
    // 脏值（嵌套对象/数组/null）整键剔除，防坏档污染对话框初始态
    merged.dialogPrefs = sanitizeDialogPrefs(merged.dialogPrefs);
    merged.renameSchemes = Array.isArray(merged.renameSchemes)
      ? merged.renameSchemes.filter((sc) => !!sc && typeof sc.name === "string" && Array.isArray(sc.ops))
      : [];
    merged.staging = Array.isArray(merged.staging)
      ? merged.staging.filter((x): x is string => typeof x === "string")
      : [];
    // 最近文件/文件夹路径表（CLI 查询数据源）：非数组/含非串条目的脏档整表
    // 清洗——recordRecentFile 的 cur.filter 等消费方按纯串数组工作
    const sanitizePathList = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    merged.recentFiles = sanitizePathList(merged.recentFiles);
    merged.recentFolders = sanitizePathList(merged.recentFolders);
    merged.recentSearches = sanitizePathList(merged.recentSearches);
    // 收藏夹（2026-12-08 审计 P1）：脏档（null/非数组）会让 Sidebar 的
    // .map/.filter 抛错白屏主窗——整表清洗
    merged.favorites = sanitizeFavorites(merged.favorites);
    // 全盘搜索名称索引开关（2026-12-08 审计 P1）：脏档让 IndexMode 的
    // s.nameIndex.enabled 渲染期抛错——对象形状守卫
    merged.nameIndex =
      merged.nameIndex && typeof merged.nameIndex === "object" && !Array.isArray(merged.nameIndex)
        ? { enabled: merged.nameIndex.enabled === true }
        : { enabled: false };
    // 导航树（2026-12-08 审计 P2）：宽/可见/展开表脏档守卫
    merged.navTreeWidth =
      typeof merged.navTreeWidth === "number" && Number.isFinite(merged.navTreeWidth)
        ? Math.min(720, Math.max(160, merged.navTreeWidth))
        : DEFAULT_SETTINGS.navTreeWidth;
    if (typeof merged.navTreeVisible !== "boolean") merged.navTreeVisible = DEFAULT_SETTINGS.navTreeVisible;
    if (!Array.isArray(merged.navTreeExpanded)) merged.navTreeExpanded = [];
    // 暂存区模式枚举（2026-12-08 审计 P2）：错值让两态切换钮全灭
    if (merged.stagingMode !== "copy") merged.stagingMode = "move";
    // 枚举字段白名单（2026-12-08 审计 P2）：错值回落默认，防静默持久化
    if (!["system", "light", "dark"].includes(merged.theme)) merged.theme = DEFAULT_SETTINGS.theme;
    if (!["zh", "en"].includes(merged.lang)) merged.lang = DEFAULT_SETTINGS.lang;
    if (!["powershell", "cmd"].includes(merged.terminal)) merged.terminal = DEFAULT_SETTINGS.terminal;
    if (!["auto", "high", "low"].includes(merged.perfMode)) merged.perfMode = DEFAULT_SETTINGS.perfMode;
    if (!["high", "low"].includes(merged.perfTier)) merged.perfTier = DEFAULT_SETTINGS.perfTier;
    if (merged.perfApplied !== "high" && merged.perfApplied !== "low") merged.perfApplied = null;
    // 缩放（2026-12-08 审计 P2）：load 期钳制，脏档不再经 toPlain 回写盘
    merged.uiZoom = zoomClamp(merged.uiZoom);
    // 截图描边参数（2026-12-08 审计 P2）：NaN/脏串直入画布绘制防护
    merged.shotShadowW = clampNum(merged.shotShadowW, 0, 24, DEFAULT_SETTINGS.shotShadowW);
    merged.shotBorderW = clampNum(merged.shotBorderW, 0, 24, DEFAULT_SETTINGS.shotBorderW);
    if (typeof merged.shotBorderColor !== "string" || !merged.shotBorderColor) {
      merged.shotBorderColor = DEFAULT_SETTINGS.shotBorderColor;
    }
    // 剪贴板容量/保留天数（2026-12-08 审计 P2）：整数钳制（Rust 端 configure
    // 另有 50–10000 钳制，前端存值不再携带脏档）
    merged.cliphistCapacity = clampNum(merged.cliphistCapacity, 50, 10000, DEFAULT_SETTINGS.cliphistCapacity, true);
    merged.cliphistKeepDays = clampNum(merged.cliphistKeepDays, 0, 3650, DEFAULT_SETTINGS.cliphistKeepDays, true);
    // 配置备份保留上限（2026-12-09）：整数钳制 1–100（Rust 端备份时同口径读档钳制）
    merged.backupMaxKeep = clampNum(merged.backupMaxKeep, BACKUP_KEEP.min, BACKUP_KEEP.max, BACKUP_KEEP.def, true);
    // 本地自动备份（2026-12-12）：开关布尔钳制；间隔整数钳 3–1440 分钟
    //（默认 180 = 3 小时；最小 3 分钟，最大 24 小时）
    if (typeof merged.autoBackupEnabled !== "boolean") merged.autoBackupEnabled = false;
    merged.autoBackupMinutes = clampNum(merged.autoBackupMinutes, 3, 1440, 180, true);
    // WebDAV 云端备份（2026-12-12）：开关布尔钳制；url/dir 空串回落默认
    //（密码不在 settings.json——config/cloud-dav.secret 单独存储）
    if (typeof merged.webDavEnabled !== "boolean") merged.webDavEnabled = false;
    if (typeof merged.webDavUrl !== "string" || !merged.webDavUrl.trim())
      merged.webDavUrl = DEFAULT_SETTINGS.webDavUrl;
    if (typeof merged.webDavUser !== "string") merged.webDavUser = "";
    if (typeof merged.webDavDir !== "string" || !merged.webDavDir.trim())
      merged.webDavDir = DEFAULT_SETTINGS.webDavDir;
    // 云端自动备份（2026-12-13）：开关布尔钳制；间隔整数钳 3–1440 分钟
    //（与本地自动备份同口径；Rust 调度线程读档同口径钳制）
    if (typeof merged.cloudAutoBackupEnabled !== "boolean") merged.cloudAutoBackupEnabled = false;
    merged.cloudAutoBackupMinutes = clampNum(merged.cloudAutoBackupMinutes, 3, 1440, 180, true);
    // 预览界面跟随选中（2026-12-19 跟随模式）：布尔钳制（默认关）
    if (typeof merged.pvFollowSelection !== "boolean")
      merged.pvFollowSelection = DEFAULT_SETTINGS.pvFollowSelection;
    // 预览界面默认置顶记忆（2026-12-19 改定案：取消置顶跨会话保留）：布尔钳制
    if (typeof merged.pvAlwaysOnTop !== "boolean")
      merged.pvAlwaysOnTop = DEFAULT_SETTINGS.pvAlwaysOnTop;
    // 旧档迁移：folderSizePlaceholder（横线占位开关）→ showFolderSize 同布尔折算
    const legacySaved = saved as { folderSizePlaceholder?: unknown } | null;
    if (saved?.showFolderSize === undefined && legacySaved?.folderSizePlaceholder !== undefined) {
      merged.showFolderSize = legacySaved.folderSizePlaceholder === true;
    }
    migrateLegacyPrefs(merged, saved ?? {});
    // 界面风格皮肤（2026-12-26）：脏档/旧档缺键回落出厂风格
    merged.skin = resolveSkin(merged.skin);
    set({ ...merged, loaded: true });
    applyTheme(get().theme);
    applySkin(get().skin);
    applyZoom(get().uiZoom);
    applyMetrics(get().uiRadius, get().uiGap);
    applyFontScale(get().fontUi);
    applyFontFace(get().fontFace);
    applyPerfFx(get().fxGlass, get().fxAnim);
    applyWindowGlass(get().windowGlass, get().skin);
    applyGlassBg(
      get().glassBg,
      get().glassBgCustom,
      get().glassBgVeil,
    );
    applyGlassParams(
      get().glassBlur,
      get().glassFrost,
      get().glassPopBlur,
      get().glassPopFrost,
    );
    applyAccent(get().accent);
  },

  update(input) {
    // 未完成 load 前仅内存生效、不写盘（2026-10-22 修复）：启动早期（会话恢复
    // 等）的 update 会把未加载的默认态（menuEntries/toolbarEntries 为空数组）
    // 写盘覆盖用户方案，下一次 load 固化——表现为重启后菜单/工具栏方案"丢失"。
    // load() 自身走 set 直写不经此处；load 完成后（loaded=true）恢复落盘
    // 每主题参数联动（2026-12-19 用户需求「切换主题自动适应主题相应参数」）：
    // ① 切图案 = 回填目标图案的参数组到顶层镜像四字段（首次用内置推荐档，
    //   调过的用该图案记忆档）；② 滑杆调参 = 写穿当前图案记忆档。顶层
    //   glassBlur 等四字段保持「当前生效值」镜像口径——applyGlassParams、
    //   剪贴板浮窗等消费点只读镜像，无感本机制
    const p: Partial<Settings> = { ...input };
    if (p.glassBg !== undefined && p.glassBg !== get().glassBg) {
      const tune = get().glassTune[p.glassBg] ?? GLASS_TUNE_PRESETS[p.glassBg];
      p.glassBlur = tune.blur;
      p.glassFrost = tune.frost;
      p.glassPopBlur = tune.popBlur;
      p.glassPopFrost = tune.popFrost;
    } else if (
      p.glassBlur !== undefined ||
      p.glassFrost !== undefined ||
      p.glassPopBlur !== undefined ||
      p.glassPopFrost !== undefined
    ) {
      const bg = get().glassBg;
      const cur = get().glassTune[bg];
      p.glassTune = {
        ...get().glassTune,
        [bg]: {
          blur: p.glassBlur ?? cur.blur,
          frost: p.glassFrost ?? cur.frost,
          popBlur: p.glassPopBlur ?? cur.popBlur,
          popFrost: p.glassPopFrost ?? cur.popFrost,
        },
      };
    }
    set(p);
    if (!get().loaded) return;
    if (p.windowGlass !== undefined) applyWindowGlass(get().windowGlass, get().skin);
    if (p.skin !== undefined) {
      applySkin(get().skin);
      // 皮肤与毛玻璃互斥：切换后重算根类（设置值不动）
      applyWindowGlass(get().windowGlass, get().skin);
    }
    if (
      p.glassBg !== undefined ||
      p.glassBgCustom !== undefined ||
      p.glassBgVeil !== undefined
    )
      applyGlassBg(
        get().glassBg,
        get().glassBgCustom,
        get().glassBgVeil,
      );
    if (
      p.glassBlur !== undefined ||
      p.glassFrost !== undefined ||
      p.glassPopBlur !== undefined ||
      p.glassPopFrost !== undefined
    )
      applyGlassParams(
        get().glassBlur,
        get().glassFrost,
        get().glassPopBlur,
        get().glassPopFrost,
      );
    if (p.theme) applyTheme(p.theme);
    if (p.uiZoom !== undefined) applyZoom(p.uiZoom);
    if (p.fontUi !== undefined) applyFontScale(p.fontUi);
    if (p.fontFace !== undefined) applyFontFace(p.fontFace);
    if (p.uiRadius !== undefined || p.uiGap !== undefined)
      applyMetrics(get().uiRadius, get().uiGap);
    if (p.accent !== undefined) applyAccent(p.accent);
    if (p.fxGlass !== undefined || p.fxAnim !== undefined)
      applyPerfFx(get().fxGlass, get().fxAnim);
    // 落盘合并 800ms 防抖（2026-11-01 审查修复）：recentFolders 随每次目录
    // 导航 update——旧实现逐次全量序列化 settings.json（含菜单/工具栏布局
    // 可达上百 KB）+ 整店订阅组件（SettingsPanel）逐次重渲染；UI 态仍即时
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = undefined;
      api.saveSettings(toPlain(get())).catch(() => undefined);
    }, 800);
  },

  addFavorite(path, name, group) {
    // 头部插入（2026-12-08 用户反馈「拖放不是实时展示」——尾部追加的新条目
    // 沉在长列表底不可见）：新收藏置顶立即可见
    const favs = get().favorites.filter((f) => f.path !== path);
    get().update({
      favorites: [
        { name: name ?? fileNameOf(path), path, group: group || undefined },
        ...favs,
      ],
    });
  },

  removeFavorite(path) {
    get().update({ favorites: get().favorites.filter((f) => f.path !== path) });
  },

  togglePinned(paths) {
    if (!paths.length) return Promise.resolve();
    const cur = get().pinnedFiles;
    const lowerSet = new Set(cur.map((p) => p.toLowerCase()));
    const allPinned = paths.every((p) => lowerSet.has(p.toLowerCase()));
    let next: string[];
    if (allPinned) {
      const drop = new Set(paths.map((p) => p.toLowerCase()));
      next = cur.filter((p) => !drop.has(p.toLowerCase()));
    } else {
      const add = paths.filter((p) => !lowerSet.has(p.toLowerCase()));
      // 尾部追加 + 上限截断（保最新置顶；PINNED_CAP 与 ipc.ts 注释同值口径）
      next = [...cur, ...add].slice(-PINNED_CAP);
    }
    get().update({ pinnedFiles: next });
    // 即时冲刷（绕过 800ms 防抖）并返回回执：Rust save_settings 返回前刷新
    // 置顶缓存，调用方等回执后再软刷新 = list_dir 必读到新序（时序契约见
    // ipc.ts pinnedFiles 注释；2026-12-17 前冲刷不等待回执，两条 IPC 并发
    // 时 list_dir 可能先到读到旧缓存）
    return settlePendingSave();
  },

  setTagged(path, color) {
    const colorTags = { ...get().colorTags };
    if (color) {
      colorTags[path] = color;
    } else {
      delete colorTags[path];
    }
    get().update({ colorTags });
  },

  addShelf(paths) {
    if (!paths.length) return 0;
    const r = shelfAdd(get().staging, paths);
    if (r.added) get().update({ staging: r.items });
    return r.added;
  },

  removeShelf(path) {
    get().update({ staging: shelfRemove(get().staging, path) });
  },

  removeShelfMany(paths) {
    if (!paths.length) return;
    get().update({ staging: shelfRemoveMany(get().staging, paths) });
  },

  clearShelf() {
    get().update({ staging: [] });
  },

  applyPerfMode(resolved) {
    // 幂等守卫移除（2026-11-18 用户定案「档位点击切换相应设置项」）：每次
    // 点击都重新应用预设——否则手动改过预设内设置项后，同档再点不生效
    const preset = PERF_PRESET[resolved];
    // 预设写盘（update 走防抖合并）；perfApplied 记账防重复应用
    get().update({ ...(preset as Partial<Settings>), perfApplied: resolved });
  },
}));

/** 冲刷/丢弃防抖窗内的待写盘批量（配置导出/导入前置，2026-11-26 审计修复）：
 *  导出取冲刷口径——export_config 读磁盘，不先落盘则 800ms 窗口内的最新改动
 *  不进导出包；导入取丢弃口径（cancel=true）——导入整体覆盖，挂起的旧态写盘
 *  必须作废，防其落在「导入已覆盖磁盘、load 未读到」的窗口内把导入整体回滚。
 *  无挂起批量时立即返回 */
export function settlePendingSave(cancel = false): Promise<void> {
  if (saveTimer === undefined) return Promise.resolve();
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  if (cancel) return Promise.resolve();
  return api.saveSettings(toPlain(useSettings.getState())).catch(() => undefined);
}

// 卸载前冲刷未落盘的防抖批量（同截图偏好 flushPrefs 口径）：防抖窗内关窗
// 不丢末次改动（recentFolders 等）。window 守卫 = vitest 的 node 环境无 window
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    void settlePendingSave();
  });
}
