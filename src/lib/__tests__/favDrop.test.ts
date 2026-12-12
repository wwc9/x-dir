// 收藏夹外部拖放落点判定（2026-12-12 用户需求「从文件列表拖动到收藏夹，
// 支持直接拖动到收藏夹的具体分组；没有设置分组就直接拖」）：favDropTargetAt
// 纯 DOM 命中判定单测——elementFromPoint mock 掉，锁定四种落点语义。
import { afterEach, describe, expect, it, vi } from "vitest";

// oleDispatch 顶层 import tauri webview API（node 环境无 window，模块本身无
// 副作用，mock 掉即可安全 import）
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));

import { favDropTargetAt } from "../oleDispatch";

/** 假元素：closest(sel) 按 map 命中返回带 dataset 的桩（oleDispatch 只消费
 *  [data-favcard] 存在性与 [data-fav-sec] 的 dataset.favSec） */
function makeEl(map: Record<string, Record<string, string> | null>) {
  return {
    closest(sel: string) {
      const ds = map[sel];
      return ds ? { dataset: ds } : null;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("favDropTargetAt 收藏夹拖放落点", () => {
  it("不在收藏卡上 = undefined（落点交回窗格传输管线）", () => {
    vi.stubGlobal("document", {
      elementFromPoint: () => makeEl({ "[data-favcard]": null, "[data-fav-sec]": null }),
    });
    expect(favDropTargetAt(10, 10)).toBeUndefined();
  });

  it("命中命名分组节 = 返回分组名（收进该分组）", () => {
    vi.stubGlobal("document", {
      elementFromPoint: () =>
        makeEl({
          "[data-favcard]": {},
          "[data-fav-sec]": { favSec: "工作" },
        }),
    });
    expect(favDropTargetAt(10, 10)).toBe("工作");
  });

  it("收藏卡上但不在任何节（卡头/工具行空白区）= 未分组", () => {
    vi.stubGlobal("document", {
      elementFromPoint: () => makeEl({ "[data-favcard]": {}, "[data-fav-sec]": null }),
    });
    expect(favDropTargetAt(10, 10)).toBe("__ungrouped__");
  });

  it("节元素缺 data-fav-sec 值 = 未分组兜底", () => {
    vi.stubGlobal("document", {
      elementFromPoint: () => makeEl({ "[data-favcard]": {}, "[data-fav-sec]": {} }),
    });
    expect(favDropTargetAt(10, 10)).toBe("__ungrouped__");
  });
});
