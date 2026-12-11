// revealInActivePane（lib/reveal.ts）行为锁定：全盘搜索与快速预览「打开所在文件夹」
// 共用的跨列表定位编排——① 所在目录已打开 = 直接 revealEntry；② 跨目录 = navigate
// → 选中先行（不依赖分页加载）→ 条目随分页到达后补滚动；③ 3s 未到放弃，保留选中。
// 真实 zustand store（layout/panes/history）+ 注册表替身列表 + fake timers。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mkPane } from "../layoutTree";
import { registerList, type ListHandlers } from "../listRegistry";
import { revealInActivePane } from "../reveal";
import type { FileEntry } from "../ipc";
import { useLayout } from "../../stores/layout";
import { usePanes } from "../../stores/panes";

// lib 计时器走浏览器惯例 window.*（@types/node 下裸计时器返回值不符）：
// node 测试环境把 window 指回 globalThis（keyboard.test.ts 同款口径）
vi.stubGlobal("window", globalThis);

function ent(path: string): FileEntry {
  return {
    path,
    name: path.split("\\").pop() ?? path,
    isDir: false,
    size: 1,
    mtimeMs: 0,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
  };
}

/** 只被 reveal 用到的两个面：条目快照 + 定位（revealEntry 与真实列表同语义：
 *  置选中 + 滚动，替身只记调用与置选中，滚动无法在 node 环境成立） */
function fakeList(tabId: string, entries: FileEntry[]) {
  const revealed: string[] = [];
  const h = {
    getSnapshot: () => ({ entries, selected: [] }),
    revealEntry: (p: string) => {
      revealed.push(p);
      usePanes.getState().setSelected(tabId, [p], p);
    },
  } as unknown as ListHandlers;
  return { h, revealed };
}

function seedTab(currentPath: string): string {
  const pane = mkPane(currentPath);
  const tabId = pane.tabs[0].id;
  useLayout.getState().init(pane);
  usePanes
    .getState()
    .ensure(tabId, { viewMode: "details", sort: { key: "name", dir: "asc" } });
  return tabId;
}

let dispose: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  usePanes.setState({ tabs: {} });
  useLayout.setState({ tree: null, activePaneId: null, paneTargets: {} });
});

afterEach(() => {
  dispose?.();
  dispose = null;
  vi.useRealTimers();
});

describe("revealInActivePane", () => {
  it("同目录：条目已在内存，直接选中定位，不产生轮询残留", () => {
    const tabId = seedTab("C:\\work");
    const { h, revealed } = fakeList(tabId, [ent("C:\\work\\a.txt")]);
    dispose = registerList(tabId, h);

    revealInActivePane(ent("C:\\work\\a.txt"));

    expect(revealed).toEqual(["C:\\work\\a.txt"]);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work\\a.txt"]);
    vi.advanceTimersByTime(3200);
    expect(revealed).toEqual(["C:\\work\\a.txt"]);
  });

  it("跨目录：navigate 后选中先行，条目到达补滚动定位", () => {
    const tabId = seedTab("C:\\other");
    const entries: FileEntry[] = [ent("C:\\work\\b.txt")];
    const { h, revealed } = fakeList(tabId, entries);
    dispose = registerList(tabId, h);

    revealInActivePane(ent("C:\\work\\a.txt"));

    // 导航已生效（layout 树为唯一事实源）
    expect(usePanes.getState().currentPathOf(tabId)).toBe("C:\\work");
    // 选中先行：不依赖分页加载
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work\\a.txt"]);
    expect(revealed).toEqual([]);

    entries.push(ent("C:\\work\\a.txt"));
    vi.advanceTimersByTime(80);
    expect(revealed).toEqual(["C:\\work\\a.txt"]);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work\\a.txt"]);
  });

  it("跨目录 3s 未到：放弃滚动定位，保留选中态", () => {
    const tabId = seedTab("C:\\other");
    const { h, revealed } = fakeList(tabId, [ent("C:\\work\\b.txt")]);
    dispose = registerList(tabId, h);

    revealInActivePane(ent("C:\\work\\a.txt"));

    vi.advanceTimersByTime(3200);
    expect(revealed).toEqual([]);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work\\a.txt"]);
  });
});
