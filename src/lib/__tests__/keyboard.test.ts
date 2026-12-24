// 快捷键总测（§7.2 / 设置面板「快捷键」页）：每条 scope=global 的快捷键
// 至少一条按键事件断言，并与 lib/shortcuts.ts 清单做双向对齐——清单里的
// id 漏测、或测试覆盖了清单外 id，都判失败，防清单与实现漂移。
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { GLOBAL_SHORTCUT_IDS } from "../shortcuts";
import { dfsPanes, mkPane, mkSplit } from "../layoutTree";
import { onGlobalKeyDown } from "../keyboard";
import { registerList } from "../listRegistry";
import { DENSITY } from "../tokens";
import type { FileEntry } from "../ipc";
import { useLayout } from "../../stores/layout";
import { usePanes } from "../../stores/panes";
import { useUi } from "../../stores/ui";
import { usePreview } from "../../stores/preview";
import { useSettings } from "../../stores/settings";
import { api } from "../ipc";

// stores/ui 含 Tauri/浏览器副作用（现挂灵动岛回执、此前是 OverlayToaster），
// node 环境不真开：以等价 zustand 替身覆盖 keyboard.ts 用到的面
// （menu/dialog/globalSearch/menuPage/swapFrom）
const uiFns = vi.hoisted(() => ({ closePaneConfirmed: vi.fn() }));
vi.mock("../../stores/ui", async () => {
  const { create } = await import("zustand");
  const useUi = create<{
    dialog: unknown;
    dialogResolve: ((v: unknown) => void) | null;
    menu: { items: unknown[]; x: number; y: number } | null;
    globalSearch: boolean;
    menuPage: boolean;
    calendarOpen: boolean;
    shortcutsOpen: boolean;
    swapFrom: string | null;
    zoomPaneId: string | null;
    typeAhead: { buf: string; hit: string | null } | null;
    palette: { x: number; y: number; tabId: string; sel: unknown[] } | null;
    closeMenu(): void;
    openGlobalSearch(): void;
    closeGlobalSearch(): void;
    openMenuPage(): void;
    closeMenuPage(): void;
    closeCalendar(): void;
    openShortcuts(): void;
    closeShortcuts(): void;
    cancelSwap(): void;
    beginSwap(paneId: string): void;
    closeZoomPane(): void;
    toggleZoomPane(paneId: string): void;
    firePaneFx(kind: string, ids: string[]): void;
    setTypeAhead(t: { buf: string; hit: string | null } | null): void;
    openPalette(pos: { x: number; y: number; tabId: string; sel: unknown[] }): void;
    toast(text: string, kind?: "info" | "error"): void;
  }>()((set) => ({
    dialog: null,
    dialogResolve: null,
    menu: null,
    globalSearch: false,
    menuPage: false,
    calendarOpen: false,
    shortcutsOpen: false,
    swapFrom: null,
    zoomPaneId: null,
    typeAhead: null,
    palette: null,
    closeMenu: () => set({ menu: null }),
    openGlobalSearch: () => set({ globalSearch: true, menuPage: false }),
    closeGlobalSearch: () => set({ globalSearch: false }),
    exitPages: () => set({ menuPage: false, globalSearch: false }),
    openMenuPage: () => set({ menuPage: true, globalSearch: false }),
    closeMenuPage: () => set({ menuPage: false }),
    closeCalendar: () => set({ calendarOpen: false }),
    openShortcuts: () => set({ shortcutsOpen: true }),
    closeShortcuts: () => set({ shortcutsOpen: false }),
    cancelSwap: () => set({ swapFrom: null }),
    beginSwap: (paneId) => set({ swapFrom: paneId }),
    closeZoomPane: () => set({ zoomPaneId: null }),
    toggleZoomPane: (paneId) =>
      set((s) => ({ zoomPaneId: s.zoomPaneId === paneId ? null : paneId })),
    firePaneFx: () => undefined,
    setTypeAhead: (t) => set({ typeAhead: t }),
    openPalette: (pos) => set({ palette: pos }),
    toast: () => undefined,
  }));
  return { useUi, closePaneConfirmed: uiFns.closePaneConfirmed };
});

// applyZoom 走 WebView2 原生缩放（node 无 window）：替身只留调用记录
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ setZoom: vi.fn(() => Promise.resolve()) }),
}));

// Tauri invoke 在 node 测试环境不可用：api 换成懒建 spy 替身（全部 resolve），
// 其余导出（DEFAULT_SETTINGS 等）保持原样；共享 Map 必须 vi.hoisted 承载。
const apiSpies = vi.hoisted(() => new Map<string, ReturnType<typeof vi.fn>>());
vi.mock("../ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../ipc")>();
  return {
    ...actual,
    api: new Proxy({}, {
      get(_t, prop: string) {
        if (!apiSpies.has(prop)) {
          apiSpies.set(prop, vi.fn(() => Promise.resolve(undefined)));
        }
        return apiSpies.get(prop);
      },
    }),
  };
});

// focusNearest / Alt+D / Ctrl+F 触及 DOM 与 rAF
vi.stubGlobal("document", {
  querySelector: vi.fn(() => null),
  querySelectorAll: vi.fn(() => []),
});
// type-ahead 计时器走浏览器惯例 window.setTimeout（@types/node 下裸 setTimeout
// 返回 Timeout 与 number 字段不符）：node 测试环境把 window 指回 globalThis 即可
vi.stubGlobal("window", globalThis);
vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
  cb(0);
  return 0;
});
// Ctrl+Shift+P 复制当前路径触及 navigator.clipboard（node 环境无剪贴板）
vi.stubGlobal("navigator", {
  clipboard: { writeText: vi.fn(() => Promise.resolve()) },
});

interface FireOpts {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
  /** 键盘自动重复（长按）标志：空格预览开关应忽略重复（2026-11-06 闪烁修复） */
  repeat?: boolean;
  target?: { tagName?: string; blur?(): void };
}

function fire(o: FireOpts): { prevented: boolean } {
  let prevented = false;
  onGlobalKeyDown({
    key: o.key,
    ctrlKey: o.ctrl ?? false,
    metaKey: o.meta ?? false,
    shiftKey: o.shift ?? false,
    altKey: o.alt ?? false,
    repeat: o.repeat ?? false,
    preventDefault: () => {
      prevented = true;
    },
    target: o.target ?? {},
  } as unknown as KeyboardEvent);
  return { prevented };
}

let tabId: string;
const h = {
  onArrow: vi.fn(),
  onNav: vi.fn(),
  onEnter: vi.fn(),
  onBackspace: vi.fn(),
  onDelete: vi.fn(),
  onRename: vi.fn(),
  onProperties: vi.fn(),
  onContextMenu: vi.fn(),
  onSelectAll: vi.fn(),
  onCopy: vi.fn(),
  onPaste: vi.fn(),
  onTransferToPane: vi.fn(),
  onRefresh: vi.fn(),
  onNewFolder: vi.fn(),
  builtinMenuItem: vi.fn(),
  getSnapshot: vi.fn((): { entries: FileEntry[]; selected: string[] } => ({
    entries: [],
    selected: [],
  })),
  revealEntry: vi.fn(),
};

/** 覆盖登记：与 GLOBAL_SHORTCUT_IDS 对齐（双向校验见末尾测试） */
const covered = new Set<string>();

const FILE_A: FileEntry = {
  path: "C:\\a.txt",
  name: "a.txt",
  isDir: false,
  size: 1,
  mtimeMs: 0,
  ctimeMs: 0,
  attrs: { hidden: false, system: false, readonly: false, shared: false },
  py: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  useUi.setState({
    dialog: null,
    dialogResolve: null,
    menu: null,
    globalSearch: false,
    shortcutsOpen: false,
    palette: null,
    swapFrom: null,
  });
  usePreview.setState({ queue: [], index: 0, windowCount: 0 });
  // 预览档复位为 window（2026-12-18 默认档）：独立窗用例基线，停靠/auto 行为由专测覆盖
  useSettings.setState({ pvMode: "window" });
  usePanes.setState({ tabs: {} });
  useLayout.getState().init(mkPane("C:\\"));
  const pane = dfsPanes(useLayout.getState().tree!)[0];
  tabId = pane.tabs[0].id;
  usePanes.getState().ensure(tabId, { viewMode: "details", sort: { key: "name", dir: "asc" } });
  usePanes.getState().navigate(tabId, "C:\\dir");
  registerList(tabId, h as never);
});

describe("全局守卫", () => {
  it("menu-close：右键菜单打开时 Esc 关闭菜单", () => {
    useUi.setState({ menu: { items: [], x: 0, y: 0 } });
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(useUi.getState().menu).toBeNull();
    covered.add("menu-close");
  });

  it("shortcuts-sheet：Ctrl+/ 呼出速查浮层，再按 / Esc 关闭；其余模态在场不呼出", () => {
    expect(fire({ key: "/", ctrl: true }).prevented).toBe(true);
    expect(useUi.getState().shortcutsOpen).toBe(true);
    // 再按 = 关闭（开关在模态守卫之前，浮层开着也能穿透）
    expect(fire({ key: "/", ctrl: true }).prevented).toBe(true);
    expect(useUi.getState().shortcutsOpen).toBe(false);
    fire({ key: "/", ctrl: true });
    expect(useUi.getState().shortcutsOpen).toBe(true);
    // 浮层开着时其余全局键被模态守卫拦下，不路由到背后列表
    expect(fire({ key: "t", ctrl: true }).prevented).toBe(false);
    expect(h.onNewFolder).not.toHaveBeenCalled();
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(useUi.getState().shortcutsOpen).toBe(false);
    // 对话框在场不呼出：浮层 z 落契约 90 档低于对话框，开在下面不可见
    useUi.setState({ dialog: { type: "alert", message: "x" } });
    expect(fire({ key: "/", ctrl: true }).prevented).toBe(false);
    expect(useUi.getState().shortcutsOpen).toBe(false);
    covered.add("shortcuts-sheet");
  });

  it("palette-open：Ctrl+K 呼出功能库面板（锚定活动窗格，携带选中条目）", () => {
    h.getSnapshot.mockReturnValueOnce({
      entries: [FILE_A],
      selected: ["C:\\a.txt"],
    });
    expect(fire({ key: "k", ctrl: true }).prevented).toBe(true);
    const pal = useUi.getState().palette;
    expect(pal).not.toBeNull();
    expect(pal!.tabId).toBe(tabId);
    expect(pal!.sel).toHaveLength(1);
    expect((pal!.sel[0] as FileEntry).path).toBe("C:\\a.txt");
    // 面板开着（palette 模态）时再按 Ctrl+K 被模态守卫拦截，不重复呼出
    expect(fire({ key: "k", ctrl: true }).prevented).toBe(false);
    expect(useUi.getState().palette).not.toBeNull();
    covered.add("palette-open");
  });

  it("menu-page-close：右键菜单页打开时 Esc 关闭；输入框内先失焦", () => {
    useUi.setState({ menuPage: true });
    const blur = vi.fn();
    // 输入框聚焦：第一次 Esc 只失焦，页面保持打开
    expect(fire({ key: "Escape", target: { tagName: "INPUT", blur } }).prevented).toBe(true);
    expect(blur).toHaveBeenCalledOnce();
    expect(useUi.getState().menuPage).toBe(true);
    // 其余全局快捷键在菜单页停用
    expect(fire({ key: "t", ctrl: true }).prevented).toBe(false);
    expect(h.onRefresh).not.toHaveBeenCalled();
    // 页面上叠着对话框（重置预设确认等）：Esc 归对话框（Blueprint），页面保持
    useUi.setState({ dialog: { type: "confirm", message: "x" } });
    expect(fire({ key: "Escape" }).prevented).toBe(false);
    expect(useUi.getState().menuPage).toBe(true);
    useUi.setState({ dialog: null });
    // 非输入焦点：Esc 关闭菜单页
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(useUi.getState().menuPage).toBe(false);
    covered.add("menu-page-close");
  });

  it("模态守卫：对话框打开时全部全局快捷键停用", () => {
    useUi.setState({ dialog: { type: "alert", message: "x" } });
    const before = dfsPanes(useLayout.getState().tree!)[0].tabs.length;
    const r = fire({ key: "t", ctrl: true });
    expect(r.prevented).toBe(false);
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs.length).toBe(before);
    expect(h.onRefresh).not.toHaveBeenCalled();
  });

  it("calendar-page-close：工作日历页输入框内先失焦，再按 Esc 关闭", () => {
    useUi.setState({ calendarOpen: true });
    const blur = vi.fn();
    // 输入框聚焦：第一次 Esc 只失焦，页面保持打开
    expect(fire({ key: "Escape", target: { tagName: "TEXTAREA", blur } }).prevented).toBe(true);
    expect(blur).toHaveBeenCalled();
    expect(useUi.getState().calendarOpen).toBe(true);
    // 页面上叠着对话框：Esc 归对话框，页面保持
    useUi.setState({ dialog: { type: "confirm", message: "x" } });
    expect(fire({ key: "Escape" }).prevented).toBe(false);
    expect(useUi.getState().calendarOpen).toBe(true);
    useUi.setState({ dialog: null });
    // 非输入焦点：Esc 关闭日历页
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(useUi.getState().calendarOpen).toBe(false);
    covered.add("calendar-page-close");
  });

  it("gsearch-page-close：全盘搜索页非输入焦点 Esc 关闭", () => {
    useUi.setState({ globalSearch: true });
    // 页面打开时全局快捷键停用
    expect(fire({ key: "t", ctrl: true }).prevented).toBe(false);
    expect(h.onRefresh).not.toHaveBeenCalled();
    // 非输入焦点：Esc 关闭页面
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(useUi.getState().globalSearch).toBe(false);
    covered.add("gsearch-page-close");
  });

  it("zoom：Ctrl+=/−/0 三档步进与重置", () => {
    useSettings.getState().update({ uiZoom: 1 });
    fire({ key: "=", ctrl: true });
    expect(useSettings.getState().uiZoom).toBe(1.1);
    fire({ key: "-", ctrl: true });
    expect(useSettings.getState().uiZoom).toBe(1);
    fire({ key: "0", ctrl: true });
    expect(useSettings.getState().uiZoom).toBe(1);
    covered.add("zoom");
  });

  it("input-blur：输入框聚焦时 Esc 仅失焦，其余键不路由", () => {
    const blur = vi.fn();
    expect(fire({ key: "Escape", target: { tagName: "INPUT", blur } }).prevented).toBe(false);
    expect(blur).toHaveBeenCalledOnce();
    // 非 Esc 键在输入框内不触发任何列表操作
    fire({ key: "F5", target: { tagName: "INPUT", blur } });
    expect(h.onRefresh).not.toHaveBeenCalled();
    covered.add("input-blur");
  });

  it("webview 加速键兜底：F5 / Ctrl+R / Ctrl+F / Ctrl+P 在早退分支也被拦截", () => {
    // 输入框聚焦：F5 不得漏给 WebView2（否则整页重载、内存态全丢），也不路由刷新
    expect(fire({ key: "F5", target: { tagName: "INPUT" } }).prevented).toBe(true);
    expect(h.onRefresh).not.toHaveBeenCalled();
    // 输入框聚焦的 Ctrl+F 同理（不弹 WebView2 查找栏，也不开窗格搜索）
    expect(fire({ key: "f", ctrl: true, target: { tagName: "INPUT" } }).prevented).toBe(true);
    expect(usePanes.getState().tabs[tabId]?.search ?? null).toBeNull();
    // 模态守卫内：Ctrl+R / Ctrl+P 拦截，绝不触发重载/打印
    useUi.setState({ dialog: { type: "alert", message: "x" } });
    expect(fire({ key: "r", ctrl: true }).prevented).toBe(true);
    expect(fire({ key: "p", ctrl: true }).prevented).toBe(true);
    useUi.setState({ dialog: null });
    // 列表态：同样只拦截不动作（刷新走 F5 分支，Ctrl+R 无应用语义；
    // F3 已释放给 Explorer 搜索框语义，2026-12-07 起只拦 WebView2 查找栏不动作）
    expect(fire({ key: "r", ctrl: true }).prevented).toBe(true);
    expect(fire({ key: "p", ctrl: true }).prevented).toBe(true);
    expect(fire({ key: "F3" }).prevented).toBe(true);
    expect(h.onRefresh).not.toHaveBeenCalled();
  });
});

describe("窗格与布局", () => {
  it("pane-focus-n：Ctrl+数字聚焦 DFS 序第 N 窗格", () => {
    useLayout.getState().split("horizontal");
    const panes = dfsPanes(useLayout.getState().tree!);
    expect(panes.length).toBe(2);
    fire({ key: "1", ctrl: true });
    expect(useLayout.getState().activePaneId).toBe(panes[0].id);
    fire({ key: "2", ctrl: true });
    expect(useLayout.getState().activePaneId).toBe(panes[1].id);
    covered.add("pane-focus-n");
  });

  it("pane-focus-dir：Alt+Shift+方向键调用最近窗格聚焦（无候选时保持原焦点）", () => {
    const before = useLayout.getState().activePaneId;
    expect(fire({ key: "ArrowRight", alt: true, shift: true }).prevented).toBe(true);
    expect(useLayout.getState().activePaneId).toBe(before);
    covered.add("pane-focus-dir");
  });

  it("nav-back-fwd：Alt+← / → 活动标签历史后退 / 前进（Windows 默认，无条件生效）", () => {
    usePanes.getState().navigate(tabId, "C:\\dir2");
    fire({ key: "ArrowLeft", alt: true });
    expect(usePanes.getState().currentPathOf(tabId)).toBe("C:\\dir");
    fire({ key: "ArrowRight", alt: true });
    expect(usePanes.getState().currentPathOf(tabId)).toBe("C:\\dir2");
    covered.add("nav-back-fwd");
  });

  it("pane-split：Ctrl+Alt+H / B 横向与纵向分裂（2026-12-24 移自 Ctrl+Shift+H/V）", () => {
    fire({ key: "H", ctrl: true, alt: true });
    expect(dfsPanes(useLayout.getState().tree!).length).toBe(2);
    fire({ key: "B", ctrl: true, alt: true });
    expect(dfsPanes(useLayout.getState().tree!).length).toBe(3);
    covered.add("pane-split");
  });

  it("pane-swap：Ctrl+Alt+S 进入交换选择模式，再按取消", () => {
    const active = useLayout.getState().activePaneId!;
    fire({ key: "s", ctrl: true, alt: true });
    expect(useUi.getState().swapFrom).toBe(active);
    // 再按同窗格 = 取消
    fire({ key: "s", ctrl: true, alt: true });
    expect(useUi.getState().swapFrom).toBeNull();
    covered.add("pane-swap");
  });

  it("pane-close：Ctrl+F4 触发活动窗格关闭确认", () => {
    const active = useLayout.getState().activePaneId!;
    fire({ key: "F4", ctrl: true });
    expect(uiFns.closePaneConfirmed).toHaveBeenCalledWith(active);
    covered.add("pane-close");
  });

  it("swap-cancel：交换窗格选择模式下 Esc 取消", () => {
    useUi.setState({ swapFrom: useLayout.getState().activePaneId });
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(useUi.getState().swapFrom).toBeNull();
    covered.add("swap-cancel");
  });

  it("pane-zoom-close：临时放大窗格时 Esc 还原", () => {
    useUi.setState({ zoomPaneId: useLayout.getState().activePaneId });
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(useUi.getState().zoomPaneId).toBeNull();
    // 无放大态时 Esc 不进该分支（继续走搜索/过滤/清选链）
    expect(fire({ key: "Escape" }).prevented).toBe(true); // 末段清选链接管
    covered.add("pane-zoom-close");
  });

  it("pane-zoom：Ctrl+Alt+Z 临时放大/还原活动窗格（再按还原；2026-12-24 移自 Ctrl+M）", () => {
    const active = useLayout.getState().activePaneId!;
    expect(useUi.getState().zoomPaneId).toBeNull();
    fire({ key: "z", ctrl: true, alt: true });
    expect(useUi.getState().zoomPaneId).toBe(active);
    // 再按同窗格 = 还原
    fire({ key: "z", ctrl: true, alt: true });
    expect(useUi.getState().zoomPaneId).toBeNull();
    covered.add("pane-zoom");
  });

  it("copy-to-pane / move-to-pane：Ctrl+Shift+C / X 传输到目标窗格", () => {
    fire({ key: "C", ctrl: true, shift: true });
    expect(h.onTransferToPane).toHaveBeenLastCalledWith(false);
    fire({ key: "X", ctrl: true, shift: true });
    expect(h.onTransferToPane).toHaveBeenLastCalledWith(true);
    covered.add("copy-to-pane");
    covered.add("move-to-pane");
  });
});

describe("标签页", () => {
  it("tab-new：Ctrl+T 新建标签并激活", () => {
    // 真实键盘事件语义：无 Shift 的字母键 e.key 为小写（Ctrl+T → "t"）
    fire({ key: "t", ctrl: true });
    const pane = dfsPanes(useLayout.getState().tree!)[0];
    expect(pane.tabs.length).toBe(2);
    expect(pane.activeTab).toBe(1);
    covered.add("tab-new");
  });

  it("tab-close：Ctrl+W 关闭当前标签（两标签时收回到 1 个）", () => {
    useLayout.getState().newTab(useLayout.getState().activePaneId!);
    fire({ key: "w", ctrl: true });
    const pane = dfsPanes(useLayout.getState().tree!)[0];
    expect(pane.tabs.length).toBe(1);
    expect(pane.activeTab).toBe(0);
    covered.add("tab-close");
  });

  it("tab-cycle：Ctrl+Tab 右移、Ctrl+Shift+Tab 左移（循环）", () => {
    useLayout.getState().newTab(useLayout.getState().activePaneId!);
    expect(dfsPanes(useLayout.getState().tree!)[0].activeTab).toBe(1);
    fire({ key: "Tab", ctrl: true });
    expect(dfsPanes(useLayout.getState().tree!)[0].activeTab).toBe(0);
    fire({ key: "Tab", ctrl: true, shift: true });
    expect(dfsPanes(useLayout.getState().tree!)[0].activeTab).toBe(1);
    covered.add("tab-cycle");
  });

  it("tab-reopen：Ctrl+Shift+T 恢复最近关闭的标签（逐次恢复，栈空不动）", () => {
    // 关两个标签（继承路径 newTab + 指定路径），Ctrl+W 各关一次
    useLayout.getState().newTab(useLayout.getState().activePaneId!, "C:\\one");
    useLayout.getState().newTab(useLayout.getState().activePaneId!, "C:\\two");
    fire({ key: "w", ctrl: true }); // 关 "C:\\two"
    fire({ key: "w", ctrl: true }); // 关 "C:\\one"
    const pane0 = () => dfsPanes(useLayout.getState().tree!)[0];
    expect(pane0().tabs.length).toBe(1);
    // 逐次恢复：栈顶（最近关闭的 "C:\\one"）先回来并激活
    fire({ key: "t", ctrl: true, shift: true });
    expect(pane0().tabs.length).toBe(2);
    expect(pane0().tabs[1].path).toBe("C:\\one");
    expect(pane0().activeTab).toBe(1);
    fire({ key: "t", ctrl: true, shift: true });
    expect(pane0().tabs.length).toBe(3);
    expect(pane0().tabs[2].path).toBe("C:\\two");
    // 栈空：按键不再动作（标签数不变），仍不落下穿到列表路由
    const n = pane0().tabs.length;
    expect(fire({ key: "t", ctrl: true, shift: true }).prevented).toBe(true);
    expect(pane0().tabs.length).toBe(n);
    covered.add("tab-reopen");
  });
});

describe("导航与视图", () => {
  it("addr-focus：Alt+D 聚焦活动窗格地址栏", () => {
    expect(fire({ key: "d", alt: true }).prevented).toBe(true);
    covered.add("addr-focus");
  });

  it("search-pane：Ctrl+F 打开窗格内递归搜索（置空串待输入）", () => {
    fire({ key: "f", ctrl: true });
    expect(usePanes.getState().tabs[tabId]?.search).toBe("");
    covered.add("search-pane");
  });

  it("view-filter：Ctrl+Shift+F 打开视图内过滤（空串待输入；Esc 分层退出）", () => {
    fire({ key: "f", ctrl: true, shift: true });
    expect(usePanes.getState().tabs[tabId]?.filter).toBe("");
    // 过滤词生效后 Esc：先关搜索/过滤，最后才清选择
    usePanes.getState().setFilter(tabId, "abc");
    usePanes.getState().setSelected(tabId, ["C:\\dir\\a.txt"], "C:\\dir\\a.txt");
    fire({ key: "Escape" });
    expect(usePanes.getState().tabs[tabId]?.filter).toBeNull();
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\dir\\a.txt"]);
    covered.add("view-filter");
  });

  it("nav-up：Backspace / Alt+↑ 上级目录（路由到列表处理器）", () => {
    fire({ key: "Backspace" });
    expect(h.onBackspace).toHaveBeenCalledOnce();
    fire({ key: "ArrowUp", alt: true });
    expect(h.onBackspace).toHaveBeenCalledTimes(2);
    covered.add("nav-up");
  });

  it("refresh：F5 / Ctrl+Shift+R 强制刷新活动窗格", () => {
    expect(fire({ key: "F5" }).prevented).toBe(true);
    expect(h.onRefresh).toHaveBeenCalledWith(true);
    // Ctrl+Shift+R 别名（2026-12-24 顶栏常用操作入 Ctrl+Shift 家族）
    expect(fire({ key: "r", ctrl: true, shift: true }).prevented).toBe(true);
    expect(h.onRefresh).toHaveBeenCalledTimes(2);
    covered.add("refresh");
  });

  it("copy-dir-path：Ctrl+Shift+P 复制活动窗格当前路径", async () => {
    const path = usePanes.getState().currentPathOf(tabId);
    expect(fire({ key: "p", ctrl: true, shift: true }).prevented).toBe(true);
    await Promise.resolve();
    const writeMock = navigator.clipboard.writeText as unknown as ReturnType<typeof vi.fn>;
    expect(writeMock.mock.calls[writeMock.mock.calls.length - 1]).toEqual([path]);
    covered.add("copy-dir-path");
  });

  it("toggle-hidden：Ctrl+Shift+H 经内置功能执行器切换显示隐藏文件", () => {
    // 执行器单源：键盘分支只负责路由，语义本体由 FileList 执行器承载——
    // 桩返回动作直接翻转 useSettings.showHidden 验证路由链路
    const before = useSettings.getState().showHidden;
    h.builtinMenuItem.mockReturnValueOnce({
      action: () =>
        useSettings.getState().update({ showHidden: !useSettings.getState().showHidden }),
    });
    expect(fire({ key: "h", ctrl: true, shift: true }).prevented).toBe(true);
    expect(h.builtinMenuItem).toHaveBeenCalledWith("toggleHidden", []);
    expect(useSettings.getState().showHidden).toBe(!before);
    covered.add("toggle-hidden");
  });

  it("view-mode：Ctrl+Shift+1/2/3 直选 详细信息 / 列表 / 缩略图", () => {
    expect(usePanes.getState().tabs[tabId]?.viewMode).toBe("details");
    fire({ key: "2", ctrl: true, shift: true });
    expect(usePanes.getState().tabs[tabId]?.viewMode).toBe("list");
    fire({ key: "3", ctrl: true, shift: true });
    expect(usePanes.getState().tabs[tabId]?.viewMode).toBe("grid");
    fire({ key: "1", ctrl: true, shift: true });
    expect(usePanes.getState().tabs[tabId]?.viewMode).toBe("details");
    covered.add("view-mode");
  });
});

describe("快速预览", () => {
  it("preview-toggle：Space 以选中文件开启独立预览窗（window 档默认）", () => {
    h.getSnapshot.mockReturnValue({
      entries: [FILE_A, { ...FILE_A, name: "b.txt", path: "C:\\b.txt" }],
      selected: ["C:\\b.txt"],
    });
    const pvOpen = api.pvOpen as unknown as Mock;
    expect(fire({ key: " " }).prevented).toBe(true);
    expect(pvOpen).toHaveBeenCalledTimes(1);
    const spec = pvOpen.mock.calls[0][0];
    expect(spec.queue.map((e: FileEntry) => e.name)).toEqual(["a.txt", "b.txt"]);
    expect(spec.selected).toEqual(["C:\\b.txt"]);
    // 空选不开（防误删链口径不变，2026-11-27 定案）
    h.getSnapshot.mockReturnValue({ entries: [FILE_A], selected: [] });
    fire({ key: " " });
    expect(pvOpen).toHaveBeenCalledTimes(1);
    covered.add("preview-toggle");
  });

  it("preview-toggle：多选按空格填入预览界面（多窗格，2026-12-18）", () => {
    const mk = (n: string) => ({ ...FILE_A, name: n, path: `C:\\${n}` });
    h.getSnapshot.mockReturnValue({
      entries: [FILE_A, mk("b.txt"), mk("c.txt"), mk("d.txt")],
      selected: ["C:\\a.txt", "C:\\c.txt", "C:\\d.txt"],
    });
    const pvOpen = api.pvOpen as unknown as Mock;
    expect(fire({ key: " " }).prevented).toBe(true);
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect((pvOpen.mock.calls[0][0] as { selected: string[] }).selected).toEqual([
      "C:\\a.txt",
      "C:\\c.txt",
      "C:\\d.txt",
    ]);
  });

  it("preview-cycle / preview-open-file / preview-close：预览开着时 ↑↓ 切换、Enter 打开、Esc 关闭", () => {
    usePreview.getState().openPreview([FILE_A, { ...FILE_A, name: "b.txt", path: "C:\\b.txt" }], 0);
    (api.openItem as unknown as Mock).mockClear();
    fire({ key: "ArrowDown" });
    expect(usePreview.getState().index).toBe(1);
    fire({ key: "ArrowUp" });
    expect(usePreview.getState().index).toBe(0);
    fire({ key: "Enter" });
    expect(api.openItem as unknown as Mock).toHaveBeenCalledWith("C:\\a.txt");
    fire({ key: "Escape" });
    expect(usePreview.getState().queue).toEqual([]);
    covered.add("preview-cycle");
    covered.add("preview-open-file");
    covered.add("preview-close");
  });

  it("长按空格（键盘自动重复）不反复新增预览窗——闪烁修复", () => {
    h.getSnapshot.mockReturnValue({
      entries: [FILE_A],
      selected: ["C:\\a.txt"],
    });
    const pvOpen = api.pvOpen as unknown as Mock;
    // 首次按下开启（独立预览窗）
    expect(fire({ key: " " }).prevented).toBe(true);
    expect(pvOpen).toHaveBeenCalledTimes(1);
    // 长按产生的自动重复 keydown（repeat: true）不得新增窗口 → 不闪烁连开
    for (let i = 0; i < 5; i++) {
      fire({ key: " ", repeat: true });
    }
    expect(pvOpen).toHaveBeenCalledTimes(1);
    // 松开后再按一下（非重复）：再开一窗（同文件由 Rust 侧 pv_open 去重聚焦，
    // 前端恒发建窗指令；window 模式 Space 无「关闭」语义）
    fire({ key: " " });
    expect(pvOpen).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 5; i++) {
      fire({ key: " ", repeat: true });
    }
    expect(pvOpen).toHaveBeenCalledTimes(2);
  });

  it("preview-search：预览开着时 Ctrl+F 唤起预览内查找条", () => {
    usePreview.getState().openPreview([FILE_A], 0);
    expect(usePreview.getState().searchOpen).toBe(false);
    expect(fire({ key: "f", ctrl: true }).prevented).toBe(true);
    expect(usePreview.getState().searchOpen).toBe(true);
    // 关闭预览时查找条一并复位
    usePreview.getState().close();
    expect(usePreview.getState().searchOpen).toBe(false);
    covered.add("preview-search");
  });

  it("pv-dock-space：auto/pane 档停靠栏路由；window 档有栏在场也不劫持 Space（2026-12-07/18）", () => {
    h.getSnapshot.mockReturnValue({ entries: [FILE_A], selected: ["C:\\a.txt"] });
    const pvOpen = api.pvOpen as unknown as Mock;
    const paneId = dfsPanes(useLayout.getState().tree!)[0].id;
    // 基准：window 档（默认）——停靠栏在场也不劫持 Space，仍建独立预览窗
    useLayout.getState().setPanePvDock(paneId, true);
    fire({ key: " " });
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect(dfsPanes(useLayout.getState().tree!)[0].pvDock).toBe(true);
    // ① auto 档 + 停靠栏在场：Space 切换关闭本窗格停靠栏，建窗让位
    useSettings.setState({ pvMode: "auto" });
    expect(fire({ key: " " }).prevented).toBe(true);
    expect(dfsPanes(useLayout.getState().tree!)[0].pvDock).toBe(false);
    expect(pvOpen).toHaveBeenCalledTimes(1);
    // ② 双窗格、他窗格停靠在场：Space 给活动窗格开停靠栏（各窗格独立）
    useLayout.getState().init(mkSplit("horizontal", [mkPane("C:\\"), mkPane("D:\\")]));
    const [p1, p2] = dfsPanes(useLayout.getState().tree!);
    registerList(p1.tabs[0].id, h as never);
    useLayout.getState().setPanePvDock(p2.id, true);
    useLayout.getState().setActive(p1.id);
    expect(fire({ key: " " }).prevented).toBe(true);
    const after = dfsPanes(useLayout.getState().tree!);
    expect(after[0].pvDock).toBe(true);
    expect(after[1].pvDock).toBe(true);
    // ③ auto 全部关闭：Space 回落建独立窗（2026-12-18 原浮层回落改独立窗）
    useLayout.getState().setPanePvDock(p1.id, false);
    useLayout.getState().setPanePvDock(p2.id, false);
    fire({ key: " " });
    expect(pvOpen).toHaveBeenCalledTimes(2);
    useSettings.setState({ pvMode: "window" });
  });

  it("openRouted：功能区「预览」同路由——window 档建独立窗；停靠路径开栏+置选不建窗", () => {
    const pvOpen = api.pvOpen as unknown as Mock;
    // ① window 档（默认）：经 pv_open 开预览界面（无选中信息回落 index 位单文件），浮层队列入不了
    const b = { ...FILE_A, name: "b.txt", path: "C:\\b.txt" };
    usePreview.getState().openRouted([FILE_A, b], 1);
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect(pvOpen.mock.calls[0][0].selected).toEqual(["C:\\b.txt"]);
    expect(usePreview.getState().queue).toEqual([]);
    // ② 停靠路径（auto 有栏）：开活动窗格停靠栏 + 目标条目置选（栏随选中显示）
    useSettings.setState({ pvMode: "auto" });
    useLayout.getState().setPanePvDock(dfsPanes(useLayout.getState().tree!)[0].id, true);
    usePreview.getState().openRouted([FILE_A, b], 1);
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect(usePreview.getState().queue).toEqual([]);
    expect(dfsPanes(useLayout.getState().tree!)[0].pvDock).toBe(true);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\b.txt"]);
    // ③ 空选（功能区「预览」可传 -1）：目标回绕末项，与浮层 wrap 口径一致
    usePanes.getState().setSelected(tabId, [], null);
    usePreview.getState().openRouted([FILE_A, b], -1);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\b.txt"]);
    useSettings.setState({ pvMode: "window" });
  });

  it("pvMode 三档：window 恒建窗（有栏不劫持）；pane 恒开栏；auto 有栏切栏无栏建窗", () => {
    h.getSnapshot.mockReturnValue({ entries: [FILE_A], selected: ["C:\\a.txt"] });
    const pvOpen = api.pvOpen as unknown as Mock;
    const paneId = dfsPanes(useLayout.getState().tree!)[0].id;
    // ① window 档：有栏在场，openRouted 与 Space 都建窗（不劫持）
    useLayout.getState().setPanePvDock(paneId, true);
    usePreview.getState().openRouted([FILE_A], 0);
    expect(pvOpen).toHaveBeenCalledTimes(1);
    fire({ key: " " });
    expect(pvOpen).toHaveBeenCalledTimes(2);
    // ② pane 档：无栏也开活动窗格栏 + 置选；Space 切换关闭
    useSettings.setState({ pvMode: "pane" });
    useLayout.getState().setPanePvDock(paneId, false);
    const b = { ...FILE_A, name: "b.txt", path: "C:\\b.txt" };
    usePreview.getState().openRouted([FILE_A, b], 1);
    expect(dfsPanes(useLayout.getState().tree!)[0].pvDock).toBe(true);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\b.txt"]);
    expect(usePreview.getState().queue).toEqual([]);
    fire({ key: " " });
    expect(dfsPanes(useLayout.getState().tree!)[0].pvDock).toBe(false);
    // ③ auto 档无栏：建独立窗（2026-12-18 原浮层回落改独立窗）
    useSettings.setState({ pvMode: "auto" });
    fire({ key: " " });
    expect(pvOpen).toHaveBeenCalledTimes(3);
    // 还原默认档，避免泄漏到其他用例
    useSettings.setState({ pvMode: "window" });
  });

  it("Esc 逐关独立预览窗：windowCount>0 拦截阶梯调 pv_close_topmost；=0 落回原阶梯（2026-12-18）", () => {
    const pvClose = api.pvClose as unknown as Mock;
    // 无存活窗：本分支不命中，Esc 落回列表级阶梯（清递归搜索/过滤/选择，
    // 该阶梯恒 preventDefault），绝不调 pv_close_topmost
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(pvClose).not.toHaveBeenCalled();
    // 存活窗在场：Esc 拦截并关创建序最新窗（LIFO 连续逐关由 Rust 注册表序保证）
    usePreview.setState({ windowCount: 2 });
    expect(fire({ key: "Escape" }).prevented).toBe(true);
    expect(pvClose).toHaveBeenCalledTimes(1);
    usePreview.setState({ windowCount: 0 });
  });

  it("Ctrl+W 关预览界面：windowCount>0 一铳关全不碰标签；=0 关标签照旧（2026-12-19）", () => {
    const pvClose = api.pvClose as unknown as Mock;
    // 无存活窗：Ctrl+W 落回关标签阶梯（2 标签收回 1），绝不调 pv_close
    useLayout.getState().newTab(useLayout.getState().activePaneId!);
    expect(fire({ key: "w", ctrl: true }).prevented).toBe(true);
    expect(pvClose).not.toHaveBeenCalled();
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs.length).toBe(1);
    // 预览界面存活：Ctrl+W 与 Esc 同义一铳关全（用户定案），关标签阶梯让位
    usePreview.setState({ windowCount: 1 });
    expect(fire({ key: "w", ctrl: true }).prevented).toBe(true);
    expect(pvClose).toHaveBeenCalledTimes(1);
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs.length).toBe(1);
    usePreview.setState({ windowCount: 0 });
  });

});

describe("列表选择", () => {
  it("sel-arrow：方向键移动选择，Shift 范围选", () => {
    fire({ key: "ArrowDown" });
    expect(h.onArrow).toHaveBeenCalledWith("down", false);
    fire({ key: "ArrowRight", shift: true });
    expect(h.onArrow).toHaveBeenCalledWith("right", true);
    fire({ key: "ArrowLeft" });
    expect(h.onArrow).toHaveBeenCalledWith("left", false);
    fire({ key: "ArrowUp" });
    expect(h.onArrow).toHaveBeenCalledWith("up", false);
    covered.add("sel-arrow");
  });

  it("sel-page：PgDn / PgUp 翻页移动", () => {
    fire({ key: "PageDown" });
    expect(h.onNav).toHaveBeenCalledWith("pagedown", false);
    fire({ key: "PageUp", shift: true });
    expect(h.onNav).toHaveBeenCalledWith("pageup", true);
    covered.add("sel-page");
  });

  it("sel-homeend：Home / End 跳首尾", () => {
    fire({ key: "Home" });
    expect(h.onNav).toHaveBeenCalledWith("home", false);
    fire({ key: "End", shift: true });
    expect(h.onNav).toHaveBeenCalledWith("end", true);
    covered.add("sel-homeend");
  });

  it("select-all：Ctrl+A 全选", () => {
    fire({ key: "a", ctrl: true });
    expect(h.onSelectAll).toHaveBeenCalledOnce();
    covered.add("select-all");
  });

  it("sel-clear：Esc 先关窗格内搜索；无搜索时清空选择", () => {
    usePanes.getState().setSearch(tabId, "abc");
    fire({ key: "Escape" });
    expect(usePanes.getState().tabs[tabId]?.search).toBeNull();
    // 搜索关闭同时已清空选择（setSearch 语义）
    usePanes.getState().setSelected(tabId, ["C:\\dir\\a.txt"], "C:\\dir\\a.txt");
    fire({ key: "Escape" });
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual([]);
    covered.add("sel-clear");
  });
});

describe("文件操作", () => {
  it("open：Enter 打开选中项", () => {
    fire({ key: "Enter" });
    expect(h.onEnter).toHaveBeenCalledOnce();
    covered.add("open");
  });

  it("rename：F2 就地重命名", () => {
    fire({ key: "F2" });
    expect(h.onRename).toHaveBeenCalledOnce();
    covered.add("rename");
  });

  it("delete / delete-permanent：Delete 回收站，Shift+Delete 永久删除", () => {
    fire({ key: "Delete" });
    expect(h.onDelete).toHaveBeenLastCalledWith(false);
    fire({ key: "Delete", shift: true });
    expect(h.onDelete).toHaveBeenLastCalledWith(true);
    covered.add("delete");
    covered.add("delete-permanent");
  });

  it("clipboard：Ctrl+C / X / V 复制 / 剪切 / 粘贴", () => {
    fire({ key: "c", ctrl: true });
    expect(h.onCopy).toHaveBeenLastCalledWith(false);
    fire({ key: "x", ctrl: true });
    expect(h.onCopy).toHaveBeenLastCalledWith(true);
    fire({ key: "v", ctrl: true });
    expect(h.onPaste).toHaveBeenCalledOnce();
    covered.add("clipboard");
  });

  it("text-copy：正文选区在场时 Ctrl+C / X 让路原生复制，不再劫持为文件复制（2026-11-23）", () => {
    // node 环境无 getSelection：手动挂替身模拟"预览/对话框中已选中文本"
    const sel = { type: "Range", isCollapsed: false, toString: () => "文本" };
    const gsel = vi.fn(() => sel);
    const prev = (globalThis as { getSelection?: unknown }).getSelection;
    (globalThis as { getSelection?: unknown }).getSelection = gsel;
    try {
      fire({ key: "c", ctrl: true });
      expect(h.onCopy).not.toHaveBeenCalled();
      fire({ key: "x", ctrl: true });
      expect(h.onCopy).not.toHaveBeenCalled();
      // Ctrl+Shift+C（传输到目标窗格）不在让路范围
      fire({ key: "C", ctrl: true, shift: true });
      expect(h.onTransferToPane).toHaveBeenLastCalledWith(false);
      // 折叠选区（Caret）恢复文件复制路由
      (sel as { type: string }).type = "Caret";
      (sel as { isCollapsed: boolean }).isCollapsed = true;
      fire({ key: "c", ctrl: true });
      expect(h.onCopy).toHaveBeenLastCalledWith(false);
    } finally {
      if (prev === undefined) delete (globalThis as { getSelection?: unknown }).getSelection;
      else (globalThis as { getSelection?: unknown }).getSelection = prev;
    }
  });

  it("new-folder：Ctrl+Shift+N 新建文件夹", () => {
    fire({ key: "n", ctrl: true, shift: true });
    expect(h.onNewFolder).toHaveBeenCalledOnce();
    covered.add("new-folder");
  });

  it("properties：Alt+Enter 打开属性", () => {
    expect(fire({ key: "Enter", alt: true }).prevented).toBe(true);
    expect(h.onProperties).toHaveBeenCalledOnce();
    covered.add("properties");
  });

  it("context-menu：Shift+F10 与 ContextMenu 键呼出右键菜单", () => {
    fire({ key: "F10", shift: true });
    expect(h.onContextMenu).toHaveBeenCalledOnce();
    fire({ key: "ContextMenu" });
    expect(h.onContextMenu).toHaveBeenCalledTimes(2);
    covered.add("context-menu");
  });

  it("undo：Ctrl+Z 弹出撤销栈并执行逆操作", async () => {
    const { useUndo } = await import("../undo");
    useUndo.getState().push({
      kind: "rename",
      ops: [{ from: "C:\\dir\\a.txt", to: "C:\\dir\\b.txt" }],
    });
    fire({ key: "z", ctrl: true });
    await Promise.resolve();
    expect(api.renameItem as unknown as Mock).toHaveBeenCalledWith("C:\\dir\\b.txt", "a.txt");
    expect(useUndo.getState().stack).toEqual([]);
    covered.add("undo");
  });

  it("redo：Ctrl+Y / Ctrl+Shift+Z 按原方向重做刚撤销的操作", async () => {
    const { useUndo } = await import("../undo");
    useUndo.getState().push({
      kind: "rename",
      ops: [{ from: "C:\\dir\\a.txt", to: "C:\\dir\\b.txt" }],
    });
    fire({ key: "z", ctrl: true });
    await Promise.resolve();
    (api.renameItem as unknown as Mock).mockClear();
    // Ctrl+Y：重做 = 改回新名
    fire({ key: "y", ctrl: true });
    await Promise.resolve();
    expect(api.renameItem as unknown as Mock).toHaveBeenCalledWith("C:\\dir\\a.txt", "b.txt");
    expect(useUndo.getState().redoStack).toEqual([]);
    expect(useUndo.getState().stack).toHaveLength(1);
    // Ctrl+Shift+Z 等效：再撤销后以 Shift 组合键重做
    fire({ key: "z", ctrl: true });
    await Promise.resolve();
    (api.renameItem as unknown as Mock).mockClear();
    fire({ key: "Z", ctrl: true, shift: true });
    await Promise.resolve();
    expect(api.renameItem as unknown as Mock).toHaveBeenCalledWith("C:\\dir\\a.txt", "b.txt");
    covered.add("redo");
  });
});

describe("首字母跳转（type-ahead）", () => {
  it("type-ahead：字符累积前缀匹配并选中，超时后重新累积", () => {
    vi.useFakeTimers();
    try {
      const entries = [
        { ...FILE_A, name: "a.txt", path: "C:\\dir\\a.txt" },
        { ...FILE_A, name: "ab.txt", path: "C:\\dir\\ab.txt" },
        { ...FILE_A, name: "b.md", path: "C:\\dir\\b.md" },
      ];
      h.getSnapshot.mockReturnValue({ entries, selected: [] });
      fire({ key: "a" });
      expect(h.revealEntry).toHaveBeenLastCalledWith("C:\\dir\\a.txt");
      // 输入缓冲与命中经 useUi.typeAhead 回显（列表角落定位 pill）；匹配集
      // 多于 1 个时带序位统计（a* 共 2 项，命中第 1 项）；2026-11-05 起 pill
      // 额外携带 needle/mode（行内高亮消费），断言改子集匹配
      expect(useUi.getState().typeAhead).toMatchObject({
        buf: "a",
        hit: "a.txt",
        pos: 1,
        total: 2,
      });
      fire({ key: "b" });
      expect(h.revealEntry).toHaveBeenLastCalledWith("C:\\dir\\ab.txt");
      expect(useUi.getState().typeAhead).toMatchObject({
        buf: "ab",
        hit: "ab.txt",
        pos: 1,
        total: 1,
      });
      // 停顿超时（跟随 DENSITY.typeAheadMs，调参时测试自适应）：缓冲清空，单字符重新匹配
      vi.advanceTimersByTime(DENSITY.typeAheadMs + 100);
      expect(useUi.getState().typeAhead).toBeNull();
      fire({ key: "b" });
      expect(h.revealEntry).toHaveBeenLastCalledWith("C:\\dir\\b.md");
      // 收尾再冲刷一次：模块级 taBuf/taMatch 跨用例存续，复位后交还干净状态
      vi.advanceTimersByTime(DENSITY.typeAheadMs + 100);
      covered.add("type-ahead");
    } finally {
      vi.useRealTimers();
    }
  });

  it("type-ahead：Tab 命中集循环 / Backspace 回删（2026-11-05 定案）", () => {
    vi.useFakeTimers();
    try {
      const entries = [
        { ...FILE_A, name: "a.txt", path: "C:\\dir\\a.txt" },
        { ...FILE_A, name: "ab.txt", path: "C:\\dir\\ab.txt" },
      ];
      h.getSnapshot.mockReturnValue({ entries, selected: [] });
      fire({ key: "a" });
      expect(h.revealEntry).toHaveBeenLastCalledWith("C:\\dir\\a.txt");
      // 模拟选中已随 reveal 前进到 a.txt：Tab 循环到下一个 a 前缀命中
      h.getSnapshot.mockReturnValue({ entries, selected: ["C:\\dir\\a.txt"] });
      fire({ key: "Tab" });
      expect(h.revealEntry).toHaveBeenLastCalledWith("C:\\dir\\ab.txt");
      expect(useUi.getState().typeAhead).toMatchObject({
        buf: "a",
        pos: 2,
        total: 2,
        needle: "a",
      });
      // Shift+Tab 回到上一个
      h.getSnapshot.mockReturnValue({ entries, selected: ["C:\\dir\\ab.txt"] });
      fire({ key: "Tab", shift: true });
      expect(h.revealEntry).toHaveBeenLastCalledWith("C:\\dir\\a.txt");
      // 续输 b（当前在 a.txt）→ "ab" 唯一命中；Backspace 回删到 "a"：当前项仍命中 → 驻留刷新统计
      h.getSnapshot.mockReturnValue({ entries, selected: ["C:\\dir\\a.txt"] });
      fire({ key: "b" });
      expect(useUi.getState().typeAhead).toMatchObject({ buf: "ab", pos: 1, total: 1 });
      // 回删到 "a"：mock 选中停在 a.txt（桩不随 reveal 前进），其仍命中 → 驻留
      fire({ key: "Backspace" });
      expect(h.revealEntry).toHaveBeenLastCalledWith("C:\\dir\\a.txt");
      expect(useUi.getState().typeAhead).toMatchObject({ buf: "a", pos: 1, total: 2 });
      // 再回删 → 缓冲空 → pill 清空，且本次不触发上级目录
      h.onBackspace.mockClear();
      fire({ key: "Backspace" });
      expect(useUi.getState().typeAhead).toBeNull();
      expect(h.onBackspace).not.toHaveBeenCalled();
      // pill 未激活时 Backspace 恢复上级目录语义
      fire({ key: "Backspace" });
      expect(h.onBackspace).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("清单对齐（lib/shortcuts.ts）", () => {
  it("scope=global 清单逐条有测试覆盖", () => {
    const missing = GLOBAL_SHORTCUT_IDS.filter((id) => !covered.has(id));
    expect(missing).toEqual([]);
  });

  it("测试覆盖不超出清单（防改名后残留孤儿覆盖）", () => {
    const extra = [...covered].filter((id) => !GLOBAL_SHORTCUT_IDS.includes(id));
    expect(extra).toEqual([]);
  });
});
