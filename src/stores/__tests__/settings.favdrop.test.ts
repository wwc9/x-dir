// 收藏夹拖入分组（2026-12-12 用户需求「从文件列表拖动到收藏夹，支持直接
// 拖动到收藏夹的具体分组」）：addFavorite 第三参 group 落库单测——拖到命名
// 分组节时条目带 group，普通拖入/无参调用保持未分组。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../lib/ipc")>();
  return {
    ...orig,
    api: { ...orig.api, saveSettings: () => Promise.resolve(), getSettings: () => Promise.resolve(null) },
  };
});

import { useSettings } from "../../stores/settings";

// load() 末尾的主题/缩放应用触碰 window/document：node 环境补桩（与
// settings.guard.test.ts 同口径）；update() 的落盘防抖用 window 定时器——
// 桩用全局真定时器（用例不等写盘，防抖窗悬置无碍）
vi.stubGlobal("window", {
  clearTimeout: (t: number) => clearTimeout(t),
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
});
vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
});

beforeEach(() => {
  useSettings.setState({ favorites: [], loaded: true });
});

describe("addFavorite 拖入分组", () => {
  it("带 group = 条目落入指定分组", () => {
    useSettings.getState().addFavorite("E:\\a\\docs", undefined, "工作");
    const fav = useSettings.getState().favorites[0];
    expect(fav.path).toBe("E:\\a\\docs");
    expect(fav.group).toBe("工作");
  });

  it("不带 group = 未分组（旧行为不变）", () => {
    useSettings.getState().addFavorite("E:\\a\\media");
    expect(useSettings.getState().favorites[0].group).toBeUndefined();
  });

  it("空串 group 归一为未分组（落点解析兜底口径）", () => {
    useSettings.getState().addFavorite("E:\\a\\x", undefined, "");
    expect(useSettings.getState().favorites[0].group).toBeUndefined();
  });

  it("同名路径重复拖入 = 置顶去重且携带新分组", () => {
    useSettings.getState().addFavorite("E:\\a\\docs");
    useSettings.getState().addFavorite("E:\\a\\docs", undefined, "项目");
    const favs = useSettings.getState().favorites;
    expect(favs.length).toBe(1);
    expect(favs[0].group).toBe("项目");
  });
});
