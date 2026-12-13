// 窗格临时放大生命周期回归（2026-12-13 右键菜单遮挡修复配套）：①toggle 开/关
// 与再调还原；②打开任意整页（全盘搜索/定制/工作日历/使用统计/设置/exitPages）
// 即还原放大态——放大窗格 fixed z 80 铺满整窗，整页页面在其后不可见（层级
// 契约见 index.css np-pane-zoom 注释）。真实 ui store；环境桩同
// settings.cloudbak.test.ts（localStorage/window/document + tauri api 模块桩）
import { beforeEach, describe, expect, it, vi } from "vitest";

const getSettings = vi.hoisted(() =>
  vi.fn((): Promise<Record<string, unknown> | null> => Promise.resolve(null)),
);

vi.mock("../../lib/ipc", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../lib/ipc")>();
  return {
    ...orig,
    DEFAULT_SETTINGS: orig.DEFAULT_SETTINGS,
    api: {
      ...orig.api,
      saveSettings: () => Promise.resolve(),
      getSettings: getSettings as () => Promise<Record<string, unknown> | null>,
    },
  };
});

import { useUi } from "../../stores/ui";

// migrateLegacyPrefs（settings store 链）触碰 localStorage；applyTheme 触碰
// window.matchMedia/document：node 环境补桩（同 settings.cloudbak.test.ts）
vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
});
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ setZoom: () => Promise.resolve() }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    metadata: { label: "main" },
    setBackgroundColor: () => Promise.resolve(),
  }),
}));
vi.stubGlobal("window", {
  ...globalThis.window,
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  setTimeout: (fn: () => void) => {
    fn();
    return 0;
  },
  clearTimeout: () => undefined,
});
vi.stubGlobal("document", {
  ...globalThis.document,
  documentElement: {
    classList: { toggle: () => {}, contains: () => false },
    style: { setProperty: () => undefined, removeProperty: () => undefined },
    dataset: {},
  },
  body: { classList: { toggle: () => {}, contains: () => false } },
});

describe("窗格临时放大生命周期（ui.zoom）", () => {
  beforeEach(() => {
    useUi.setState({ ...useUi.getInitialState(), zoomPaneId: null });
  });

  it("toggleZoomPane：未放大 → 放大；同 id 再调 = 还原；换 id = 切换目标", () => {
    useUi.getState().toggleZoomPane("p1");
    expect(useUi.getState().zoomPaneId).toBe("p1");
    useUi.getState().toggleZoomPane("p1");
    expect(useUi.getState().zoomPaneId).toBeNull();
    useUi.getState().toggleZoomPane("p1");
    useUi.getState().toggleZoomPane("p2");
    expect(useUi.getState().zoomPaneId).toBe("p2");
  });

  it("closeZoomPane 直接还原", () => {
    useUi.getState().toggleZoomPane("p1");
    useUi.getState().closeZoomPane();
    expect(useUi.getState().zoomPaneId).toBeNull();
  });

  it("打开任意整页/设置即退出放大态（页面在 fixed 窗格之后，开页必须还原）", () => {
    const openers = [
      "openGlobalSearch",
      "openMenuPage",
      "openCalendar",
      "openStatsPage",
      "exitPages",
    ] as const;
    for (const open of openers) {
      useUi.setState({ zoomPaneId: "p1" });
      useUi.getState()[open]();
      expect(useUi.getState().zoomPaneId).toBeNull();
    }
    useUi.setState({ zoomPaneId: "p1" });
    useUi.getState().openSettings("appearance");
    expect(useUi.getState().zoomPaneId).toBeNull();
    expect(useUi.getState().settingsTab).toBe("appearance");
  });
});
