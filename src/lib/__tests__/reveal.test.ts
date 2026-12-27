// revealInActivePane（lib/reveal.ts）行为锁定：全盘搜索与快速预览「打开所在文件夹」
// 共用的跨列表定位编排——① 所在目录已打开 = 直接 revealEntry；② 跨目录 = navigate
// → 选中先行（不依赖分页加载）→ 条目随分页到达后补滚动；③ 3s 未到放弃，保留选中。
// 真实 zustand store（layout/panes/history）+ 注册表替身列表 + fake timers。
// pickRevealTabIds = 压缩/解压任务收尾窗格定位（revealJobOutputs）的落点选取纯函数。
// upRevealInTab / ascendToInTab / upRevealTarget = 上行锚定（2026-12-22 用户需求
// 「回到上一级时上一级文件夹要在视图中展示出来」）：导航后出发文件夹置选滚动。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mkPane } from "../layoutTree";
import { registerList, type ListHandlers } from "../listRegistry";
import {
  ascendToInTab,
  pickRevealTabIds,
  revealInActivePane,
  upRevealInTab,
  upRevealTarget,
} from "../reveal";
import type { FileEntry } from "../ipc";
import { useLayout } from "../../stores/layout";
import { usePanes } from "../../stores/panes";
import { useSettings } from "../../stores/settings";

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

  it("跨目录：navigate 后选中先行，列表就绪即下发定位（恰一次）", () => {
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

    // 列表就绪的第一个轮询拍即下发（2026-12-27：不再等条目进已加载页——
    // 目标是否已加载由列表自己判定，未加载则查序号翻页）
    vi.advanceTimersByTime(80);
    expect(revealed).toEqual(["C:\\work\\a.txt"]);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work\\a.txt"]);
    // 受理即收：之后不再重复下发（防列表侧重复查序号 / 重复滚动）
    entries.push(ent("C:\\work\\a.txt"));
    vi.advanceTimersByTime(3200);
    expect(revealed).toEqual(["C:\\work\\a.txt"]);
  });

  it("跨目录目标不在已加载页（大目录靠后条目）：同样下发定位，不再 3s 静默放弃", () => {
    const tabId = seedTab("C:\\other");
    const { h, revealed } = fakeList(tabId, [ent("C:\\work\\b.txt")]);
    dispose = registerList(tabId, h);

    revealInActivePane(ent("C:\\work\\a.txt"));

    // 旧口径：条目始终不在已加载页 → 3s 后放弃滚动、选中态空挂（定位丢失）。
    // 新口径：定位请求交给列表，列表向后端查分页序号、滚到目标页，条目到达后
    // 复置选中并居中——编排层只需下发一次
    vi.advanceTimersByTime(3200);
    expect(revealed).toEqual(["C:\\work\\a.txt"]);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work\\a.txt"]);
  });
});

describe("pickRevealTabIds（压缩/解压收尾窗格定位落点选取）", () => {
  const tabs = [
    { id: "t1", path: "C:\\Data\\Out" },
    { id: "t2", path: "c:\\data\\out\\" }, // normKey：大小写 + 尾反斜杠归一同键
    { id: "t3", path: "D:\\其他" },
    { id: "t4", path: null }, // 本机/无路径标签不参与
  ];

  it("正在浏览目标目录的窗格全部入选（大小写/尾反斜杠归一）", () => {
    expect(pickRevealTabIds(tabs, "C:\\DATA\\Out", "t3")).toEqual(["t1", "t2"]);
  });

  it("没有窗格浏览目标目录 → 活动窗格导航过去", () => {
    expect(pickRevealTabIds(tabs, "E:\\别处", "t3")).toEqual(["t3"]);
  });

  it("无浏览窗格且无活动窗格 → 空落点（不定位）", () => {
    expect(pickRevealTabIds(tabs, "E:\\别处", null)).toEqual([]);
  });

  it("空目标目录不定位", () => {
    expect(pickRevealTabIds(tabs, "", "t3")).toEqual([]);
  });
});

describe("upRevealTarget（面包屑/地址栏上行锚点选取纯函数）", () => {
  it("直接父级 → 锚定出发路径本身", () => {
    expect(upRevealTarget("D:\\a\\b", "D:\\a")).toBe("D:\\a\\b");
  });

  it("隔级祖先 → 目标的直接子文件夹（原路径那一段）", () => {
    expect(upRevealTarget("D:\\a\\b\\c", "D:\\a")).toBe("D:\\a\\b");
    expect(upRevealTarget("D:\\a\\b\\c", "D:\\")).toBe("D:\\a");
  });

  it("大小写 / 尾反斜杠两态归一命中", () => {
    expect(upRevealTarget("D:\\A\\B", "d:\\a")).toBe("D:\\A\\B");
    expect(upRevealTarget("D:\\a\\b", "D:\\A\\")).toBe("D:\\a\\b");
  });

  it("非祖先（无关目录 / 更深层级 / 原地 / 换盘 / 根）→ null 不锚定", () => {
    expect(upRevealTarget("D:\\a\\b", "D:\\other")).toBeNull();
    expect(upRevealTarget("D:\\a", "D:\\a\\b\\c")).toBeNull();
    expect(upRevealTarget("D:\\a", "D:\\a")).toBeNull();
    expect(upRevealTarget("E:\\a", "D:\\")).toBeNull();
    expect(upRevealTarget("E:\\", "D:\\")).toBeNull();
  });
});

describe("upRevealInTab（返回上一级锚定出发文件夹，2026-12-22 用户需求）", () => {
  it("上行成功：置选出发文件夹，条目随分页到达补滚动定位", () => {
    const tabId = seedTab("C:\\work");
    const entries: FileEntry[] = [];
    const { h, revealed } = fakeList(tabId, entries);
    dispose = registerList(tabId, h);

    upRevealInTab(tabId);

    // navigate 把 "C:" 归一为盘符根 "C:\"
    expect(usePanes.getState().currentPathOf(tabId)).toBe("C:\\");
    // 选中先行：视图锚点 = 刚离开的文件夹，不依赖分页加载
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work"]);
    expect(revealed).toEqual([]);
    entries.push(ent("C:\\work"));
    vi.advanceTimersByTime(80);
    expect(revealed).toEqual(["C:\\work"]);
  });

  it("上行覆盖父目录的记忆选中恢复：锚点恒 = 出发文件夹", () => {
    useSettings.setState({ rememberSelection: true });
    const tabId = seedTab("C:\\work");
    // 从 C:\work 带选中离开（写入选择记忆）后再深入子目录
    usePanes.getState().setSelected(tabId, ["C:\\work\\a.txt"], "C:\\work\\a.txt");
    usePanes.getState().navigate(tabId, "C:\\work\\sub");
    const { h, revealed } = fakeList(tabId, [ent("C:\\work"), ent("C:\\work\\sub")]);
    dispose = registerList(tabId, h);

    upRevealInTab(tabId);

    // navigate 先恢复记忆选中，随即被出发文件夹覆盖（Explorer 同款）
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work\\sub"]);
    vi.advanceTimersByTime(80);
    expect(revealed).toEqual(["C:\\work\\sub"]);
  });

  it("盘符根无上级：上行未发生，导航与选中均不动", () => {
    const tabId = seedTab("E:\\");
    const { h, revealed } = fakeList(tabId, [ent("E:\\x.txt")]);
    dispose = registerList(tabId, h);
    usePanes.getState().setSelected(tabId, ["E:\\x.txt"], "E:\\x.txt");

    upRevealInTab(tabId);

    expect(usePanes.getState().currentPathOf(tabId)).toBe("E:\\");
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["E:\\x.txt"]);
    vi.advanceTimersByTime(3200);
    expect(revealed).toEqual([]);
  });
});

describe("ascendToInTab（面包屑/地址栏上行导航收口）", () => {
  it("上行到祖先：navigate + 锚定原路径上目标的直接子文件夹", () => {
    const tabId = seedTab("C:\\work\\deep");
    const entries: FileEntry[] = [];
    const { h, revealed } = fakeList(tabId, entries);
    dispose = registerList(tabId, h);

    // 面包屑盘符段 target 形态 = "C:\"（crumbSegs 带尾反斜杠）
    ascendToInTab(tabId, "C:\\work\\deep", "C:\\");

    expect(usePanes.getState().currentPathOf(tabId)).toBe("C:\\");
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["C:\\work"]);
    entries.push(ent("C:\\work"));
    vi.advanceTimersByTime(80);
    expect(revealed).toEqual(["C:\\work"]);
  });

  it("下行/无关导航：纯导航不锚定", () => {
    const tabId = seedTab("C:\\work");
    const { h, revealed } = fakeList(tabId, []);
    dispose = registerList(tabId, h);

    ascendToInTab(tabId, "C:\\work", "D:\\别处");

    expect(usePanes.getState().currentPathOf(tabId)).toBe("D:\\别处");
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual([]);
    vi.advanceTimersByTime(3200);
    expect(revealed).toEqual([]);
  });
});
