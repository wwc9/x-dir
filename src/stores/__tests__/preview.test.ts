import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FileEntry } from "../../lib/ipc";
import { pickStartIndex, usePreview } from "../preview";

// openRouted 独立窗路径经 api.pvOpen 建窗（node 环境无 Tauri invoke，替身只留调用记录）
const pvOpen = vi.hoisted(() =>
  vi.fn((..._args: unknown[]) => Promise.resolve("pv-1")),
);
vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  return { ...actual, api: { ...actual.api, pvOpen } };
});

// useSettings 为真 store，但 load 触 Tauri：测试只 setState 所需切片
import { useSettings } from "../settings";

function fe(name: string): FileEntry {
  return {
    name,
    path: `C:\\dir\\${name}`,
    isDir: false,
    size: 10,
    mtimeMs: 0,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
  };
}

const FILES = ["a.png", "b.txt", "c.docx", "d.mp4"].map(fe);

describe("预览队列 store（Quick Look 模型）", () => {
  beforeEach(() => {
    usePreview.setState({ queue: [], index: 0, windowCount: 0 });
  });

  it("openPreview 设置队列与起始下标", () => {
    usePreview.getState().openPreview(FILES, 2);
    const s = usePreview.getState();
    expect(s.queue).toHaveLength(4);
    expect(s.index).toBe(2);
    expect(s.current()?.name).toBe("c.docx");
  });

  it("openPreview 空队列 no-op", () => {
    usePreview.getState().openPreview([], 0);
    expect(usePreview.getState().queue).toHaveLength(0);
  });

  it("next/prev 循环切换（到尾回头）", () => {
    usePreview.getState().openPreview(FILES, 0);
    usePreview.getState().next();
    expect(usePreview.getState().current()?.name).toBe("b.txt");
    usePreview.getState().openPreview(FILES, 3);
    usePreview.getState().next();
    expect(usePreview.getState().index).toBe(0);
    usePreview.getState().prev();
    expect(usePreview.getState().index).toBe(3);
  });

  it("goto 负数/越界折回", () => {
    usePreview.getState().openPreview(FILES, 0);
    usePreview.getState().goto(-1);
    expect(usePreview.getState().index).toBe(3);
    usePreview.getState().goto(99);
    expect(usePreview.getState().index).toBe(3);
  });

  it("close 清空队列释放引用", () => {
    usePreview.getState().openPreview(FILES, 1);
    usePreview.getState().close();
    const s = usePreview.getState();
    expect(s.queue).toHaveLength(0);
    expect(s.current()).toBeNull();
  });

  it("空队列上 next/prev no-op", () => {
    usePreview.getState().next();
    usePreview.getState().prev();
    expect(usePreview.getState().index).toBe(0);
  });
});

describe("pickStartIndex（Space 唤起起始下标）", () => {
  it("无选中 → -1（不开预览：空选回落首项配合 Delete 会误删第一项）", () => {
    expect(pickStartIndex(FILES, [])).toBe(-1);
  });

  it("选中的文件命中队列 → 从它开始（按路径匹配）", () => {
    expect(pickStartIndex(FILES, ["C:\\dir\\c.docx"])).toBe(2);
    expect(pickStartIndex(FILES, ["C:\\dir\\d.mp4"])).toBe(3);
  });

  it("选中路径不在队列（如选中的是文件夹）→ -1（不开预览）", () => {
    expect(pickStartIndex(FILES, ["C:\\other\\子文件夹"])).toBe(-1);
  });

  it("多选时取第一个命中", () => {
    expect(pickStartIndex(FILES, ["C:\\dir\\b.txt", "C:\\dir\\a.png"])).toBe(0);
    expect(pickStartIndex(FILES, ["C:\\zzz", "C:\\dir\\b.txt"])).toBe(1);
  });

  it("同名不同目录：按路径命中正确的那个（搜索结果回归）", () => {
    const dup = { ...fe("a.png"), path: "C:\\other\\a.png" };
    const files = [FILES[0], dup];
    expect(pickStartIndex(files, ["C:\\other\\a.png"])).toBe(1);
    expect(pickStartIndex(files, ["C:\\dir\\a.png"])).toBe(0);
  });
});

describe("openRouted 路由（2026-12-18 三档：window 默认 / pane / auto）", () => {
  beforeEach(() => {
    pvOpen.mockClear();
    usePreview.setState({ queue: [], index: 0, windowCount: 0 });
    useSettings.setState({ pvMode: "window", pvWindowGeom: null });
  });

  it("window 档：经 api.pvOpen 建独立窗（几何档透传 + 标题 = 文件名），浮层不入队", () => {
    useSettings.setState({ pvWindowGeom: { x: 10, y: 20, w: 880, h: 560 } });
    usePreview.getState().openRouted(FILES, 2);
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect(pvOpen.mock.calls[0][0]).toMatchObject({
      index: 2,
      title: "c.docx",
      geometry: { x: 10, y: 20, w: 880, h: 560 },
    });
    // 浮层队列不入：pv-* 窗是独立 WebView 自持快照，主窗 store 不持有
    expect(usePreview.getState().queue).toEqual([]);
  });

  it("window 档无几何档：geometry = null（Rust 880×560 居中兜底）；index 负数 wrap 末项", () => {
    usePreview.getState().openRouted(FILES, -1);
    const spec = pvOpen.mock.calls[0][0] as {
      geometry: unknown;
      index: number;
    };
    expect(spec.geometry).toBeNull();
    expect(spec.index).toBe(3);
  });

  it("setWindowCount 去重落库（同值不触发 set）", () => {
    usePreview.getState().setWindowCount(3);
    expect(usePreview.getState().windowCount).toBe(3);
    usePreview.getState().setWindowCount(3);
    expect(usePreview.getState().windowCount).toBe(3);
    usePreview.getState().setWindowCount(0);
    expect(usePreview.getState().windowCount).toBe(0);
  });
});

describe("openRouted 多选各开一窗（2026-12-18，上限 PV_MAX_WINDOWS=8）", () => {
  beforeEach(() => {
    pvOpen.mockClear();
    usePreview.setState({ queue: [], index: 0, windowCount: 0 });
    useSettings.setState({ pvMode: "window", pvWindowGeom: null });
  });

  it("3 个选中 → pvOpen 3 次，index 各对准自己的文件（队列序）", async () => {
    usePreview
      .getState()
      .openRouted(FILES, 0, ["C:\\dir\\a.png", "C:\\dir\\c.docx", "C:\\dir\\d.mp4"]);
    await new Promise((r) => setTimeout(r, 0)); // 顺序建窗走 async 循环，等微任务冲刷
    expect(pvOpen).toHaveBeenCalledTimes(3);
    expect(pvOpen.mock.calls.map((c) => (c[0] as { index: number }).index)).toEqual([0, 2, 3]);
    expect((pvOpen.mock.calls[0][0] as { title: string }).title).toBe("a.png");
    expect((pvOpen.mock.calls[2][0] as { title: string }).title).toBe("d.mp4");
  });

  it("选中含不在队列里的路径：只开命中的", async () => {
    usePreview
      .getState()
      .openRouted(FILES, 0, ["C:\\dir\\b.txt", "C:\\other\\ghost.bin"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect((pvOpen.mock.calls[0][0] as { title: string }).title).toBe("b.txt");
  });

  it("选中 12 个超上限：仅打开队列序前 8 个", async () => {
    const many = Array.from({ length: 12 }, (_, i) => fe(`f${i}.txt`));
    usePreview.getState().openRouted(many, 0, many.map((f) => f.path));
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(8);
    expect(pvOpen.mock.calls.map((c) => (c[0] as { index: number }).index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("单选/无 selectedPaths：单窗行为不变", async () => {
    usePreview.getState().openRouted(FILES, 2);
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(1);
    usePreview.getState().openRouted(FILES, 1, ["C:\\dir\\b.txt"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(2);
    expect((pvOpen.mock.calls[1][0] as { index: number }).index).toBe(1);
  });
});
