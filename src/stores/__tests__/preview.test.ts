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

// pvBus 的 emitTo/emit 在 node 无 Tauri：替身只留调用记录
const emitPvFill = vi.hoisted(() => vi.fn((..._a: unknown[]) => Promise.resolve()));
vi.mock("../../lib/pvBus", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/pvBus")>();
  return { ...actual, emitPvFill };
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

describe("openRouted 路由（2026-12-18 多窗格预览界面：window 默认 / pane / auto）", () => {
  beforeEach(() => {
    pvOpen.mockClear();
    emitPvFill.mockClear();
    (pvOpen as unknown as { mockResolvedValue: (v: string) => void }).mockResolvedValue("open");
    usePreview.setState({ queue: [], index: 0, windowCount: 0, lastFillQueue: null });
    useSettings.setState({ pvMode: "window", pvWindowGeom: null });
  });

  it("window 档单选：pvOpen 单例建窗（载荷 queue+selected；几何记忆 Rust 直读不经前端透传），浮层不入队", async () => {
    usePreview.getState().openRouted(FILES, 2);
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect(pvOpen.mock.calls[0][0]).toMatchObject({
      selected: [FILES[2].path],
    });
    // 几何档不经前端：载荷只有 queue/selected 两键（2026-12-19 所有权收归
    // Rust，store 副本经 save_settings 竞态顶掉磁盘新值实测复现）
    expect(Object.keys(pvOpen.mock.calls[0][0] as object).sort()).toEqual(["queue", "selected"]);
    expect((pvOpen.mock.calls[0][0] as { queue: unknown[] }).queue).toHaveLength(4);
    // 新建路径载荷走 pv_take_init：主窗不补发 pv-fill
    expect(emitPvFill).not.toHaveBeenCalled();
    // 浮层队列不入：预览界面是独立 WebView 自持快照，主窗 store 不持有
    expect(usePreview.getState().queue).toEqual([]);
  });

  it("已开窗聚焦（pvOpen 返回 focused）：主窗补发 pv-fill", async () => {
    (pvOpen as unknown as { mockResolvedValue: (v: string) => void }).mockResolvedValue("focused");
    usePreview.getState().openRouted(FILES, 1);
    await new Promise((r) => setTimeout(r, 0));
    expect(emitPvFill).toHaveBeenCalledTimes(1);
    expect(emitPvFill.mock.calls[0][1]).toEqual([FILES[1].path]);
  });

  it("连续空格免重传（2026-12-19 方案 5）：同快照引用 fill 走 sameQueue 只传命中集，换列表回退全量", async () => {
    (pvOpen as unknown as { mockResolvedValue: (v: string) => void }).mockResolvedValue("focused");
    // 首次：lastFillQueue 空 → 全量
    usePreview.getState().openRouted(FILES, 1);
    await new Promise((r) => setTimeout(r, 0));
    expect(emitPvFill.mock.calls[0][2]).toBe(false);
    // 同一快照数组再按空格：引用相等 → sameQueue = true（免传全量队列）
    usePreview.getState().openRouted(FILES, 2);
    await new Promise((r) => setTimeout(r, 0));
    expect(emitPvFill.mock.calls[1][2]).toBe(true);
    // 换列表（新数组引用）：回退全量
    const OTHER = [fe("x.txt")];
    usePreview.getState().openRouted(OTHER, 0);
    await new Promise((r) => setTimeout(r, 0));
    expect(emitPvFill.mock.calls[2][2]).toBe(false);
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

describe("openRouted 多选填充（2026-12-18 多窗格预览界面，上限 PV_MAX_PANES=9）", () => {
  beforeEach(() => {
    pvOpen.mockClear();
    emitPvFill.mockClear();
    usePreview.setState({ queue: [], index: 0, windowCount: 0 });
    useSettings.setState({ pvMode: "window", pvWindowGeom: null });
  });

  it("3 个选中 → pvOpen 1 次，selected = 3 路径（队列序）", async () => {
    usePreview
      .getState()
      .openRouted(FILES, 0, [FILES[0].path, FILES[2].path, FILES[3].path]);
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect((pvOpen.mock.calls[0][0] as { selected: string[] }).selected).toEqual([
      FILES[0].path,
      FILES[2].path,
      FILES[3].path,
    ]);
  });

  it("选中含不在队列里的路径：只开命中的", async () => {
    usePreview
      .getState()
      .openRouted(FILES, 0, [FILES[1].path, "C:/other/ghost.bin"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect((pvOpen.mock.calls[0][0] as { selected: string[] }).selected).toEqual([FILES[1].path]);
  });

  it("选中 12 个超上限：仅取队列序前 9 个", async () => {
    const many = Array.from({ length: 12 }, (_, i) => fe(`f${i}.txt`));
    usePreview.getState().openRouted(many, 0, many.map((f) => f.path));
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect((pvOpen.mock.calls[0][0] as { selected: string[] }).selected).toHaveLength(9);
  });

  it("单选/无 selectedPaths：单文件行为不变", async () => {
    usePreview.getState().openRouted(FILES, 2);
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(1);
    expect((pvOpen.mock.calls[0][0] as { selected: string[] }).selected).toEqual([FILES[2].path]);
    usePreview.getState().openRouted(FILES, 1, [FILES[1].path]);
    await new Promise((r) => setTimeout(r, 0));
    expect(pvOpen).toHaveBeenCalledTimes(2);
    expect((pvOpen.mock.calls[1][0] as { selected: string[] }).selected).toEqual([FILES[1].path]);
  });
});
