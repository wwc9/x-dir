// 云端自动备份设置（2026-12-13 用户需求「云端备份也要支持设置自动备份和间
// 隔时间」）：load 期脏档钳制——开关非布尔回落 false、间隔整数钳 3–1440、
// 缺档回落默认 180（Rust 调度线程 cloud_auto_backup_pref_at 同口径双保险）。
// getSettings 按用例投喂不同存档；saveSettings 桩拦截防真写盘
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

import { useSettings } from "../../stores/settings";

// migrateLegacyPrefs 触碰 localStorage；load() 末尾 applyTheme/applyMetrics
// 触碰 window.matchMedia/document：node 环境补桩（同 settings.guard.test.ts）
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

describe("云端自动备份设置钳制（settings.cloudbak）", () => {
  beforeEach(() => {
    getSettings.mockReset();
    getSettings.mockImplementation(() => Promise.resolve(null));
    useSettings.setState({ ...useSettings.getInitialState(), loaded: false });
  });

  it("缺档：默认关闭 + 间隔 180 分钟（3 小时）", async () => {
    await useSettings.getState().load();
    expect(useSettings.getState().cloudAutoBackupEnabled).toBe(false);
    expect(useSettings.getState().cloudAutoBackupMinutes).toBe(180);
  });

  it("脏档：开关非布尔回落 false，间隔低于下限钳 3、超上限钳 1440、非数字回落 180", async () => {
    getSettings.mockImplementation(() =>
      Promise.resolve({
        cloudAutoBackupEnabled: "yes",
        cloudAutoBackupMinutes: 1,
      }),
    );
    await useSettings.getState().load();
    expect(useSettings.getState().cloudAutoBackupEnabled).toBe(false);
    expect(useSettings.getState().cloudAutoBackupMinutes).toBe(3);

    useSettings.setState({ ...useSettings.getInitialState(), loaded: false });
    getSettings.mockImplementation(() =>
      Promise.resolve({
        cloudAutoBackupEnabled: true,
        cloudAutoBackupMinutes: 99999,
      }),
    );
    await useSettings.getState().load();
    expect(useSettings.getState().cloudAutoBackupEnabled).toBe(true);
    expect(useSettings.getState().cloudAutoBackupMinutes).toBe(1440);

    useSettings.setState({ ...useSettings.getInitialState(), loaded: false });
    getSettings.mockImplementation(() =>
      Promise.resolve({ cloudAutoBackupMinutes: "forty-five" }),
    );
    await useSettings.getState().load();
    expect(useSettings.getState().cloudAutoBackupMinutes).toBe(180);
  });
});
