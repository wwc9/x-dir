import { create } from "zustand";

import { t } from "../lib/i18n";
import type { FileEntry } from "../lib/ipc";
import type { SettingsTabId } from "../components/SettingsPanel";
import type { UpdateCheck } from "../lib/update";
import { useLayout } from "./layout";
import { useIsland } from "./island";
import { useSettings } from "./settings";

export type DialogSpec =
  | { type: "backupManager" }
  | { type: "cloudBackupManager" }
  | {
      type: "confirm";
      title?: string;
      message: string;
      /** 语义级别：决定标题图标与确认按钮 intent（默认 info） */
      kind?: DialogKind;
      okText?: string;
      cancelText?: string;
      /** 可选「记住选择」勾选（2026-11-05）：勾选并按确定时触发——
       *  删除确认用它落盘关闭「删除前确认」，替代用户进设置手动关 */
      rememberLabel?: string;
      onRemember?: () => void;
    }
  | {
      type: "alert";
      title?: string;
      message: string;
      kind?: DialogKind;
      okText?: string;
    }
  | {
      type: "input";
      title: string;
      label?: string;
      initial?: string;
      okText?: string;
      /** 掩码显示（压缩包密码输入等） */
      mask?: boolean;
      validate?(v: string): string | null;
    }
  | {
      type: "conflict";
      /** 冲突项（checkConflicts 回执直传，顺序 = sources 顺序）：
       *  name 唯一键 / existingIsDir+existingSize 供逐项比对展示 */
      items: { name: string; existingIsDir: boolean; existingSize: number }[];
    }
  /** 任务失败项清单（灵动岛失败回执「查看详情」入口）：数据从 jobs store 读 */
  | { type: "jobFailures" }
  /** 属性：单选 entry / 多选聚合 entries（Explorer 口径，>1 项走聚合面板） */
  | { type: "properties"; entry?: FileEntry; entries?: FileEntry[]; freeBytes?: number }
  /** 批量重命名（右键"批量重命名"）：带选中项入场，解析出可执行改名清单 */
  | { type: "batchRename"; entries: FileEntry[] }
  /** 重复文件查找（右键"查找重复文件"）：对选中目录扫描 */
  | { type: "duplicates"; dir: string }
  /** 空间分析（右键"空间分析"）：目录体积树，可逐层钻取 */
  | { type: "dirsizes"; dir: string }
  /** 文件夹比较（右键"文件夹比较"）：选中恰好 2 个目录 */
  | { type: "compare"; a: string; b: string }
  /** 文件对比（2026-12-16 §3.3）：两个文本文件并排行级差异 */
  | { type: "fileDiff"; a: string; b: string }
  /** 图片处理五件套（右键「图片处理」组，2026-10-15）：带选中图片入场 */
  | { type: "imgCompress"; entries: FileEntry[] }
  | { type: "imgWatermark"; entries: FileEntry[] }
  | { type: "imgConvert"; entries: FileEntry[] }
  | { type: "imgResize"; entries: FileEntry[] }
  | { type: "imgMontage"; entries: FileEntry[] }
  /** 空文件/空文件夹清理（右键"清理空文件/空文件夹"，2026-10-17）：扫描后勾删 */
  | { type: "emptyScan"; dir: string }
  /** 批量新建文件夹（右键"批量新建文件夹"，2026-10-17）：名单/序号模板预演后创建 */
  | { type: "newFolders"; dir: string; existing: string[] }
  /** Excel 合并（右键"Excel 合并"，2026-10-17；2026-11-03 §4.9 清单化）：
   *  清单拖动定序 + 模式 + 输出名一次成形 */
  | { type: "xlsxMerge"; entries: FileEntry[] }
  /** Excel 拆分（2026-11-12）：按表/按行数/按列值/均分 N 份，表清单异步拉取 */
  | { type: "xlsxSplit"; entries: FileEntry[] }
  /** PDF 合并扩展（2026-10-22）：混列 PDF/图片 + 按文件夹分组 + 空白页凑偶数 */
  | { type: "pdfMerge"; variant: "files" | "folders"; entries: FileEntry[] }
  /** PDF 加水印（右键"PDF 加水印"，2026-10-22 参数化）：带选中 PDF 入场 */
  | { type: "pdfWatermark"; entries: FileEntry[] }
  /** 通用文件合并（2026-11-03 §4.9 对齐，取代裸输入框）：CSV / 文本 / zip 打包
   *  （图片转 PDF flavor 2026-11-11 随「图片合并转 PDF」下线移除） */
  | { type: "filesMerge"; flavor: "csv" | "text" | "zip"; entries: FileEntry[] }
  /** PDF 提取页/删除页（2026-11-03 §4.9 对齐）：页数回显 + 范围解析预演 */
  | { type: "pdfPages"; mode: "extract" | "remove"; entry: FileEntry }
  /** 解除占用（2026-11-01）：删除撞上占用失败的路径入场，可关句柄后按原语义重删 */
  | { type: "unlock"; items: string[]; permanent: boolean }
  /** 计算校验值（2026-11-09 功能库「工具」组）：带选中文件入场，算法可切换 */
  | { type: "hashCalc"; entries: FileEntry[] }
  /** 校验核对（选中一个 .md5/.sha256 等校验文件，逐项哈希比对） */
  | { type: "hashVerify"; path: string }
  /** 修改时间与属性（批量改修改/访问时间、只读/隐藏位） */
  | { type: "fileTouch"; entries: FileEntry[] }
  /** 文件分割（按大小切块 + .crc 清单） */
  | { type: "fileSplit"; entry: FileEntry }
  /** 导出文件清单参数面板（2026-11-10）：entries 空 = 空白处语境（导出整个
   *  文件夹），否则导出选中项；回执 ExportListingOptions 给 runExportListing */
  | { type: "exportListing"; entries: FileEntry[]; dir: string }
  /** PDF 拆分参数面板（2026-11-10 参数化）：按页数 N / 按书签层级 + 命名
   *  规则 + 子文件夹选项，回执 PdfSplitOptions 给 runPdfSplit */
  | { type: "pdfSplit"; entry: FileEntry; dir: string }
  /** PDF 插入空白页（2026-11-11）：12 种模式参数面板，回执给 insertBlankPages */
  | { type: "pdfInsertBlank"; entries: FileEntry[] }
  /** PDF 转图片（2026-11-11）：页范围/分辨率/口令/子文件夹，回执给 pdfToPngs */
  | { type: "pdfToPng"; entries: FileEntry[] }
  /** PDF AES-128 加密（2026-11-11）：口令 + 三权限位，回执给 encryptPdfs */
  | { type: "pdfEncrypt"; entries: FileEntry[] }
  /** PDF 解密（2026-11-11）：权限密码输入，回执给 decryptPdfs */
  | { type: "pdfDecrypt"; entries: FileEntry[] }
  /** 工作日历导出（2026-11-13）：三档范围（月度/年度/自定义日期区间）导出工作 Markdown */
  | { type: "worklogExport" }
  /** 定期任务模板编辑（2026-11-13 增强批）：presetDay = 格子右键带入的日期（预填每月 D 号） */
  | { type: "recurrenceEdit"; presetDay?: number; templateId?: string }
  /** 新建任务分类（2026-11-14 用户反馈）：条目卡/定期任务编辑的分类下拉即席创建，
   *  保存后 resolveDialog(新分类 id) 回传给调用方直接选中 */
  | { type: "categoryNew" };

/** 提示弹窗语义级别：info=主操作、warn=警示、danger=不可逆/错误 */
export type DialogKind = "info" | "warn" | "danger";

/** 窗格交换动效信号序号（模块级递增，nonce 防同窗格重复触发） */
let swapFxSeq = 0;

/** 标准确认弹窗（取消/确定，Esc 或点遮罩 = 取消）；rememberLabel/onRemember
 *  = 可选「以后不再确认」勾选（勾选并确定时触发，见 DialogSpec confirm） */
export function confirmDialog(opts: {
  title?: string;
  message: string;
  kind?: DialogKind;
  okText?: string;
  cancelText?: string;
  rememberLabel?: string;
  onRemember?: () => void;
}): Promise<boolean | null> {
  return useUi.getState().openDialog<boolean | null>({ type: "confirm", ...opts });
}

/** 标准提醒弹窗（仅一个确定按钮，用于阻断式提示） */
export function alertDialog(opts: {
  title?: string;
  message: string;
  kind?: DialogKind;
  okText?: string;
}): Promise<null> {
  return useUi.getState().openDialog<null>({ type: "alert", ...opts });
}

/** 关闭窗格确认（窗格关闭按钮与 Ctrl+F4 共用）：确认后关闭指定窗格。
 *  settings.confirmClosePane=false（弹窗内「以后不再确认」勾选写入，设置 →
 *  文件操作可恢复）时直接关闭（2026-11-17 用户定案与删除确认同模式） */
export function closePaneConfirmed(paneId: string): void {
  if (!useSettings.getState().confirmClosePane) {
    useLayout.getState().close(paneId);
    return;
  }
  void confirmDialog({
    title: t("关闭窗格"),
    message: t("确定关闭此窗格吗？其中的所有标签页将一并关闭。"),
    kind: "warn",
    okText: t("关闭"),
    rememberLabel: t("以后不再确认，直接关闭窗格（可在设置 → 文件操作中恢复）"),
    onRemember: () => useSettings.getState().update({ confirmClosePane: false }),
  }).then((ok) => {
    if (ok) useLayout.getState().close(paneId);
  });
}

export interface MenuItem {
  label?: string;
  sep?: boolean;
  disabled?: boolean;
  danger?: boolean;
  action?: () => void;
  sub?: MenuItem[];
}

/** 首字母跳转（type-ahead）回显：活动窗格列表角落的定位 pill */
export interface TypeAheadState {
  buf: string;
  /** 当前命中条目名（无命中为 null） */
  hit: string | null;
  /** 命中在匹配集中的序位（1 起，重复首字母循环时回显 "x/y"） */
  pos?: number;
  /** 匹配集总数 */
  total?: number;
  /** 生效匹配针与档位（2026-11-05）：行内命中高亮随 pill 存续（lib/typeAhead
   *  matchRangeOf 消费；Tab 循环 / Backspace 回删也在 pill 激活期生效） */
  needle?: string;
  mode?: "prefix" | "contains" | "pymid";
}

interface UiStore {
  dialog: DialogSpec | null;
  dialogResolve: ((v: unknown) => void) | null;
  menu: { items: MenuItem[]; x: number; y: number } | null;
  /** 功能库快速命令面板（方案 C 贴身轻浮窗，2026-11-11）：右键菜单「功能库…」
   *  唤起，吸附右键菜单锚位；tabId+sel = 右键现场（触发窗格标签 + 选中条目），
   *  执行时经 listRegistry.builtinMenuItem 随功能传入 */
  palette: { x: number; y: number; tabId: string; sel: FileEntry[] } | null;
  /** 快捷键速查浮层（2026-12-14 界面友好度批）：Ctrl+/ 呼出、Esc/点空白关闭；
   *  数据 = lib/shortcuts SHORTCUT_GROUPS 与设置 → 快捷键页同源。层级落
   *  浮层契约 90 档（与功能库面板同档），模态守卫互斥见 keyboard.ts */
  shortcutsOpen: boolean;
  /** 全盘搜索面板（Everything 式，Ctrl+Shift+F / 顶栏按钮唤起） */
  globalSearch: boolean;
  /** 设置浮窗（Dialog，2026-10-14 回归浮窗样式）：null = 关闭；非空 = 当前分类 id */
  settingsTab: SettingsTabId | null;
  /** 右键菜单独立页（占满顶栏以下内容区，顶栏指针钮唤起，Esc 返回） */
  menuPage: boolean;
  /** 工作日历整页（系统热键/顶栏按钮唤起，Esc 返回；2026-11-13 新功能） */
  calendarOpen: boolean;
  /** 工作日历「回到今天」请求计数（2026-12-09 用户需求「点击顶栏工作日历
   *  按钮 = 回到日历的今天单元格」）：openCalendar 每次自增，CalendarPage
   *  订阅变化执行 gotoToday——已开时再点顶栏钮/再按热键 = snap 回今天，
   *  不再关闭整页（关闭只走 Esc / 返回主界面） */
  calendarTodayReq: number;
  /** 工具使用统计整页（顶栏「更多」菜单唤起，Esc 返回；2026-12-03 新功能） */
  statsOpen: boolean;
  /** 关于浮窗（Dialog）：工具简介/开源地址/作者 + 更新检查（顶栏信息钮与启动检查共用） */
  aboutOpen: boolean;
  /** 首启合并弹窗（2026-11-25 欢迎引导；2026-12-08 与使用统计选择合并）：
   *  门闸 = settings.welcomeSeen 未看过 或 telemetryEnabled 未询问（升级
   *  用户只看紧凑「使用统计」卡）；设置 → 配置页可重开与改开关 */
  welcomeOpen: boolean;
  /** 更新检查结果：null = 尚未检查过；manifest 为 null = 双源都拉取失败 */
  updateCheck: UpdateCheck | null;
  /** 窗格交换选择模式：非空 = 该窗格已按下"交换"，等待点选目标窗格 */
  swapFrom: string | null;
  /** 单窗格临时放大（2026-12-08 用户需求「选择某个工作区暂时放大，放最顶层，
   *  Esc 关闭」）：非空 = 该窗格 DOM 浮升到最顶层铺满整窗（CSS fixed 提升，
   *  组件不重挂、列表状态全保）；Esc / 再点工具钮 / 双击标签条还原 */
  zoomPaneId: string | null;
  /** 窗格级动效信号（2026-12-08 用户需求「窗格之间的动效统一」）：一套动效
   *  语言覆盖全部跨窗格事件——kind = swap（交换：ids[0] 源/ids[1] 落点，双方
   *  内容淡入、落点另加 accent 描边脉冲）/ receive（接收：文件产出或标签
   *  落入目标目录，浏览该目录的窗格播淡入+脉冲）/ create（分裂新窗格入场）/
   *  close（2026-12-08 用户需求「挤压消失时增加消失动效」：被挤没的窗格退场，
   *  动画播毕由 LayoutView 延时提交 close）。nonce 递增防重复触发，动画时长
   *  后组件自行摘除 */
  paneFx: {
    ids: string[];
    kind: "swap" | "receive" | "create" | "close";
    nonce: number;
  } | null;
  firePaneFx(kind: "swap" | "receive" | "create" | "close", ids: string[]): void;
  /** 窗格指针拖拽交换会话（标签条空白处拖动发起，2026-12-08）：
   *  paneDragFrom = 拖拽源窗格（其标签条/本体贴半透明），paneDragOver =
   *  当前悬停的目标窗格（accent 描边指示）；up 落在目标 = 互换两窗格位置 */
  paneDragFrom: string | null;
  paneDragOver: string | null;
  /** 拖拽悬停目标格的落点边带（left/right/top/bottom = 移动插入该侧；null =
   *  内心 = 交换，2026-12-19 与预览窗格同语义） */
  paneDragSide: "left" | "right" | "top" | "bottom" | null;
  setPaneDrag(
      from: string | null,
      over?: string | null,
      side?: "left" | "right" | "top" | "bottom" | null,
    ): void;
  /** 窗格临时放大开/关（同 id 再调 = 还原） */
  toggleZoomPane(paneId: string): void;
  closeZoomPane(): void;
  /** 标签指针拖拽的跨窗格目标窗格 id（源窗格 onMove 写入，目标窗格
   *  标签条据此高亮——本地 state 跨实例不可见，2026-11-28 二轮修复死渲染） */
  tabDragCross: string | null;
  setTabDragCross(paneId: string | null): void;
  /** type-ahead 输入回显（lib/keyboard 维护；null = 无输入中缓冲） */
  typeAhead: TypeAheadState | null;
  setTypeAhead(t: TypeAheadState | null): void;
  openDialog<T>(spec: DialogSpec): Promise<T | null>;
  resolveDialog(v: unknown): void;
  openMenu(items: MenuItem[], x: number, y: number): void;
  closeMenu(): void;
  /** 唤起功能库面板（同时收起右键菜单——面板吸附其锚位） */
  openPalette(pos: { x: number; y: number; tabId: string; sel: FileEntry[] }): void;
  closePalette(): void;
  openShortcuts(): void;
  closeShortcuts(): void;
  openGlobalSearch(): void;
  closeGlobalSearch(): void;
  /** 退出全部整页（全盘搜索/定制互斥）：顶栏主界面类按钮先回主界面再执行动作 */
  exitPages(): void;
  openSettings(tab: SettingsTabId): void;
  closeSettings(): void;
  openMenuPage(): void;
  closeMenuPage(): void;
  openCalendar(): void;
  closeCalendar(): void;
  openStatsPage(): void;
  closeStatsPage(): void;
  openAbout(): void;
  closeAbout(): void;
  openWelcome(): void;
  closeWelcome(): void;
  setUpdateCheck(c: UpdateCheck): void;
  beginSwap(paneId: string): void;
  cancelSwap(): void;
  /** 提示播报（2026-10-15 并入灵动岛回执，独立 toast 窗口已移除）：
   *  error → fail 徽标驻留 6s（错误值得多看两眼），其余 → ok 徽标驻留 4s */
  toast(text: string, kind?: "info" | "error"): void;
}

export const useUi = create<UiStore>()((set, get) => ({
  dialog: null,
  dialogResolve: null,
  menu: null,
  palette: null,
  shortcutsOpen: false,
  globalSearch: false,
  settingsTab: null,
  menuPage: false,
  calendarOpen: false,
  calendarTodayReq: 0,
  statsOpen: false,











  aboutOpen: false,
  welcomeOpen: false,
  updateCheck: null,
  swapFrom: null,
  zoomPaneId: null,
  paneDragFrom: null,
  paneDragOver: null,
  paneDragSide: null,
  paneFx: null,
  tabDragCross: null,
  typeAhead: null,

  setPaneDrag(from, over = null, side = null) {
    set({ paneDragFrom: from, paneDragOver: from ? over : null, paneDragSide: from ? side ?? null : null });
  },

  firePaneFx(kind, ids) {
    if (!ids.length) return;
    set({ paneFx: { kind, ids, nonce: ++swapFxSeq } });
  },

  toggleZoomPane(paneId) {
    set((s) => ({ zoomPaneId: s.zoomPaneId === paneId ? null : paneId }));
  },

  closeZoomPane() {
    set({ zoomPaneId: null });
  },

  setTypeAhead(t) {
    set({ typeAhead: t });
  },

  openDialog<T>(spec: DialogSpec): Promise<T | null> {
    return new Promise((resolve) => {
      // 已有弹窗在开：旧 Promise 立即以"取消"收场（Esc 语义）——
      // 直接覆盖会让上一个 await 永久悬挂，第一次操作静默丢失
      const prev = get().dialogResolve;
      set({ dialog: spec, dialogResolve: resolve as (v: unknown) => void });
      prev?.(null);
    });
  },

  resolveDialog(v: unknown) {
    const r = get().dialogResolve;
    set({ dialog: null, dialogResolve: null });
    r?.(v);
  },

  openMenu(items, x, y) {
    // 全部条目被能力位/条件过滤后为空：不开菜单（否则会弹一个空浮层）
    if (!items.length) return;
    set({ menu: { items, x, y } });
  },

  closeMenu() {
    set({ menu: null });
  },

  openPalette(pos) {
    // 面板吸附右键菜单锚位：开面板即收菜单（方案 C——菜单原位让给面板）
    set({ palette: pos, menu: null });
  },

  closePalette() {
    set({ palette: null });
  },

  openShortcuts() {
    set({ shortcutsOpen: true });
  },

  closeShortcuts() {
    set({ shortcutsOpen: false });
  },

  openGlobalSearch() {
    // 整页互斥（2026-10-16 定案）：打开全盘搜索即退出其余整页；zoomPaneId
    // 一并还原（2026-12-13：放大窗格 fixed z 80 盖住整页页面，开页必须退出
    // 放大态，否则页面在窗格后不可见）
    set({
      globalSearch: true,
      menuPage: false,
      calendarOpen: false,
      statsOpen: false,
      zoomPaneId: null,
    });
  },

  closeGlobalSearch() {
    set({ globalSearch: false });
  },

  /** 退出全部整页（全盘搜索/定制/工作日历/使用统计互斥）：顶栏主界面类按钮先回主界面再执行动作 */
  exitPages() {
    set({
      menuPage: false,
      globalSearch: false,
      calendarOpen: false,
      statsOpen: false,
      zoomPaneId: null,
    });
  },

  openSettings(tab) {
    // 开设置浮窗同样退出放大态（同 openGlobalSearch 的层级契约注释）
    set({ settingsTab: tab, zoomPaneId: null });
  },

  closeSettings() {
    set({ settingsTab: null });
  },

  openMenuPage() {
    // 整页互斥：打开定制即退出其余整页（zoomPaneId 开页即还原，同上）
    set({
      menuPage: true,
      globalSearch: false,
      calendarOpen: false,
      statsOpen: false,
      zoomPaneId: null,
    });
  },

  closeMenuPage() {
    set({ menuPage: false });
  },

  openCalendar() {
    // 整页互斥：打开工作日历即退出全盘搜索/定制页；回到今天请求计数自增——
    // 打开落位与已开时 snap 共用同一通道（2026-12-09 用户定案「打开并回到今天」）
    set({
      calendarOpen: true,
      globalSearch: false,
      menuPage: false,
      statsOpen: false,
      zoomPaneId: null,
      calendarTodayReq: get().calendarTodayReq + 1,
    });
  },

  closeCalendar() {
    set({ calendarOpen: false });
  },

  openStatsPage() {
    // 整页互斥：打开使用统计即退出其余整页
    set({
      statsOpen: true,
      globalSearch: false,
      menuPage: false,
      calendarOpen: false,
      zoomPaneId: null,
    });
  },

  closeStatsPage() {
    set({ statsOpen: false });
  },

  openAbout() {
    set({ aboutOpen: true });
  },

  closeAbout() {
    set({ aboutOpen: false });
  },

  openWelcome() {
    set({ welcomeOpen: true });
  },

  closeWelcome() {
    set({ welcomeOpen: false });
  },

  setUpdateCheck(c) {
    set({ updateCheck: c });
  },

  beginSwap(paneId) {
    set({ swapFrom: paneId });
    // 提示由灵动岛「交换窗格」模式通道承担（优先级高于回执，无需再播报）
  },

  cancelSwap() {
    set({ swapFrom: null });
  },
    setTabDragCross(paneId) {
      set({ tabDragCross: paneId });
    },

  toast(text, kind = "info") {
    if (kind === "error") {
      useIsland.getState().pushReceipt("fail", text, { dwellMs: 6_000 });
    } else {
      useIsland.getState().pushReceipt("ok", text);
    }
  },
}));
