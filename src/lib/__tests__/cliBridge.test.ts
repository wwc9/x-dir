// CLI 桥执行面测试（2026-12-07 审查补口）：此前 cliArgs/cliOpenPlan 纯函数有测，
// applyCliOpen/answerQuery/事件接线零覆盖。本文件以真实 store（layout/panes/
// settings/preview）+ mock ipc 与 ui 驱动，锁定：fid 去重与 ack、missing 跳过
// 与合并提示、goto/select/locate/set-selection 各模式落点、--json schema 信封。
// 生产时序里 FileList 挂载时 panes.ensure 补 TabUi（React uSES 同步渲染，
// applyCliOpen 的后续 setSelected 因此能落上）；node 无挂载，以布局树订阅在新
// 标签出现时等价 ensure，还原该时序。
import { beforeEach, describe, expect, it, vi } from "vitest";

// tauri event listen 桩：捕获 cli-open / cli-query 处理器供接线测试直驱
const listen = vi.hoisted(() =>
  vi.fn(async (ev: string, h: (e: { payload: unknown }) => void) => {
    handlers.set(ev, h as never);
    return () => handlers.delete(ev);
  }),
);
const handlers = new Map<string, (e: { payload: never }) => void>();
const apiFns = vi.hoisted(() => ({
  cliTakeOpen: vi.fn(() => Promise.resolve(null)),
  cliOpenAck: vi.fn((_fid: number) => Promise.resolve(true)),
  cliQueryReply: vi.fn((_id: string, _data: unknown) => Promise.resolve(true)),
  statsBump: vi.fn(() => Promise.resolve()),
  saveSettings: vi.fn(() => Promise.resolve()),
  getSettings: vi.fn(() => Promise.resolve(null)),
  pvOpen: vi.fn(() => Promise.resolve("pv-1")),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("../../lib/ipc", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../lib/ipc")>();
  return { ...orig, api: { ...orig.api, ...apiFns } };
});
// stores/ui 含 Tauri/浏览器副作用，node 环境以 zustand 替身只留 toast 面
vi.mock("../../stores/ui", async () => {
  const { create } = await import("zustand");
  const toast = vi.fn();
  const useUi = create<{ toast: (t: string, k?: string) => void }>(() => ({
    toast,
  }));
  return { useUi, confirmDialog: vi.fn(), closePaneConfirmed: vi.fn() };
});

// node 环境补桩：reveal 轮询不真起定时器；settings 落盘防抖同步空转
vi.stubGlobal("window", {
  ...globalThis.window,
  setInterval: () => 0,
  clearInterval: () => undefined,
  setTimeout: (fn: () => void) => {
    fn();
    return 0;
  },
  clearTimeout: () => undefined,
});

import { applyCliOpen, initCliBridge } from "../cliBridge";
import { THIS_PC } from "../ipc";
import { dfsPanes, mkPane, mkSplit } from "../layoutTree";
import { registerList } from "../listRegistry";
import { useLayout } from "../../stores/layout";
import { usePanes } from "../../stores/panes";
import { useSettings } from "../../stores/settings";
import { usePreview } from "../../stores/preview";
import { useUi } from "../../stores/ui";
import type { CliQueryReplyData, CliQueryRequest } from "../ipc";

// 等价 FileList 挂载时序：任何新标签出现即 ensure（panes.navigate/setSelected
// 对无 TabUi 的标签是 no-op——patch 缺席即跳过）
useLayout.subscribe((s) => {
  if (!s.tree) return;
  for (const pn of dfsPanes(s.tree)) {
    for (const tb of pn.tabs) {
      usePanes.getState().ensure(tb.id, { viewMode: "details", sort: { key: "name", dir: "asc" } });
    }
  }
});

const tgt = (path: string, isDir = false, missing = false) => ({ path, isDir, missing });

function initLayout(paths: string[]): void {
  const panes = paths.map((p) => mkPane(p));
  const tree = panes.length === 1 ? panes[0] : mkSplit("horizontal", panes);
  useLayout.getState().init(tree);
}

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  usePanes.setState({ tabs: {} });
  usePreview.setState({ queue: [], index: 0, searchOpen: false });
  useSettings.setState({ pvMode: "auto", recentFiles: [], recentFolders: [] });
});

describe("applyCliOpen（§3.1/§3.3 打开指令应用）", () => {
  it("位置路径：单窗格单路径落唯一窗格新标签；双路径按左右窗格分配", () => {
    initLayout(["D:\\A"]);
    const [p1] = dfsPanes(useLayout.getState().tree!).map((p) => p.id);
    applyCliOpen({ goto: null, locate: null, select: null, setSelection: null, paths: [tgt("D:\\B", true)] });
    const pane = dfsPanes(useLayout.getState().tree!).find((p) => p.id === p1)!;
    expect(pane.tabs.map((t) => t.path)).toEqual(["D:\\A", "D:\\B"]);

    initLayout(["D:\\A", "D:\\B"]);
    applyCliOpen({ goto: null, locate: null, select: null, setSelection: null, paths: [tgt("D:\\C", true), tgt("D:\\D", true)] });
    const panes = dfsPanes(useLayout.getState().tree!);
    expect(panes[0].tabs[panes[0].tabs.length - 1]?.path).toBe("D:\\C");
    expect(panes[1].tabs[panes[1].tabs.length - 1]?.path).toBe("D:\\D");
  });

  it("missing 目标：合并一条 toast 提示并跳过打开（不静默丢弃也不开空标签）", () => {
    initLayout(["D:\\A"]);
    applyCliOpen({
      goto: null,
      locate: null,
      select: null,
      setSelection: null,
      paths: [tgt("D:\\gone1", true, true), tgt("D:\\gone2", true, true)],
    });
    expect(useUi.getState().toast).toHaveBeenCalledTimes(1);
    expect(useUi.getState().toast).toHaveBeenCalledWith(
      expect.stringContaining("D:\\gone1"),
      "error",
    );
    // 两个 missing 都不产生新标签
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs.length).toBe(1);
  });

  it("--goto：焦点标签导航到目录；非目录报错不导航", () => {
    initLayout(["D:\\A"]);
    const tabId = useLayout.getState().activeTabId()!;
    applyCliOpen({ goto: tgt("D:\\B", true), locate: null, select: null, setSelection: null, paths: [] });
    expect(usePanes.getState().tabs[tabId]?.history[usePanes.getState().tabs[tabId]?.history.length - 1]).toBe("D:\\B");

    applyCliOpen({ goto: tgt("D:\\file.txt", false), locate: null, select: null, setSelection: null, paths: [] });
    expect(useUi.getState().toast).toHaveBeenCalledWith(expect.stringContaining("D:\\file.txt"), "error");
    // 导航被拒绝：路径仍是 D:\B
    expect(usePanes.getState().tabs[tabId]?.history[usePanes.getState().tabs[tabId]?.history.length - 1]).toBe("D:\\B");
  });

  it("--select 文件目标：新标签到所在目录并置选（所在目录取反斜杠父目录）", () => {
    initLayout(["D:\\A"]);
    applyCliOpen({ goto: null, locate: null, setSelection: null, paths: null, select: [tgt("D:\\Photos\\a.jpg")] });
    const pane = dfsPanes(useLayout.getState().tree!)[0];
    expect(pane.tabs[pane.tabs.length - 1]?.path).toBe("D:\\Photos");
    const newTabId = pane.tabs[pane.tabs.length - 1]!.id;
    expect(usePanes.getState().tabs[newTabId]?.selected).toEqual(["D:\\Photos\\a.jpg"]);
  });

  it("--locate 目录目标：当前标签直接进入该目录（不新开标签）", () => {
    initLayout(["D:\\A"]);
    const tabId = useLayout.getState().activeTabId()!;
    const before = dfsPanes(useLayout.getState().tree!)[0].tabs.length;
    applyCliOpen({ goto: null, locate: [tgt("D:\\B", true)], select: null, setSelection: null, paths: null });
    expect(usePanes.getState().tabs[tabId]?.history[usePanes.getState().tabs[tabId]?.history.length - 1]).toBe("D:\\B");
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs.length).toBe(before);
  });

  it("--set-selection：按名称匹配清单条目取条目路径（大小写不敏感）；未命中且父目录=当前目录时直接采用", () => {
    initLayout(["D:\\Photos"]);
    const tabId = useLayout.getState().activeTabId()!;
    const unreg = registerList(tabId, {
      getSnapshot: () => ({
        entries: [
          { path: "D:\\Photos\\a.jpg", name: "a.jpg", isDir: false },
          { path: "D:\\Photos\\B.PNG", name: "B.PNG", isDir: false },
        ],
        selected: [],
      }),
    } as never);
    applyCliOpen({
      goto: null,
      locate: null,
      select: null,
      paths: null,
      setSelection: [tgt("a.jpg"), tgt("b.png"), tgt("D:\\Photos\\c.txt")],
    });
    // b.png 与 B.PNG 大小写不敏感命中（Windows FS 口径）取清单路径；c.txt 清单
    // 未含但父目录=当前目录 → 直接采用；真正未命中的（none）才有未找到提示
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual([
      "D:\\Photos\\a.jpg",
      "D:\\Photos\\B.PNG",
      "D:\\Photos\\c.txt",
    ]);
    unreg();
  });

  it("--set-selection：全部未命中 = 逐条未找到提示，不动选中", () => {
    initLayout(["D:\\Photos"]);
    const tabId = useLayout.getState().activeTabId()!;
    usePanes.getState().setSelected(tabId, ["D:\\Photos\\keep.txt"], "D:\\Photos\\keep.txt");
    applyCliOpen({
      goto: null,
      locate: null,
      select: null,
      paths: null,
      setSelection: [tgt("nope1.txt"), tgt("nope2.txt")],
    });
    expect(useUi.getState().toast).toHaveBeenCalledTimes(2);
    // 选中集不被清空
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["D:\\Photos\\keep.txt"]);
  });
});

describe("initCliBridge 接线（fid 去重 / ack / 拉取兜底）", () => {
  it("cli-open 事件：应用后按 fid ack；同 fid 重放（事件+拉取兜底双达）只应用一次", async () => {
    initLayout(["D:\\A"]);
    const un = await initCliBridge();
    const open = handlers.get("cli-open")!;
    open({ payload: { fid: 7, goto: null, locate: null, select: null, setSelection: null, paths: [tgt("D:\\B", true)] } } as never);
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs[dfsPanes(useLayout.getState().tree!)[0].tabs.length - 1]?.path).toBe("D:\\B");
    expect(apiFns.cliOpenAck).toHaveBeenCalledWith(7);

    // 同 fid 重放：不产生第二个标签、不二次 ack
    open({ payload: { fid: 7, goto: null, locate: null, select: null, setSelection: null, paths: [tgt("D:\\B", true)] } } as never);
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs.length).toBe(2);
    expect(apiFns.cliOpenAck).toHaveBeenCalledTimes(1);
    un();
  });

  it("cli_take_open 拉取兜底：启动窗口期暂存的热转发在就绪后应用一次", async () => {
    initLayout(["D:\\A"]);
    // mock 的 cliTakeOpen 返回类型推断为字面 null，载荷整体 as never 断言
    apiFns.cliTakeOpen.mockResolvedValueOnce({
      fid: 3,
      goto: null,
      locate: null,
      select: null,
      setSelection: null,
      paths: [tgt("D:\\C", true)],
    } as never);
    const un = await initCliBridge();
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs[dfsPanes(useLayout.getState().tree!)[0].tabs.length - 1]?.path).toBe("D:\\C");
    // 拉取路已消费（Rust take 即清除）：随后同 fid 事件重放被去重，不再开标签
    handlers.get("cli-open")!({ payload: { fid: 3, goto: null, locate: null, select: null, setSelection: null, paths: [tgt("D:\\C", true)] } } as never);
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs.length).toBe(2);
    un();
  });

  it("cli_take_open 无指令（裸启动）：不应用任何打开指令", async () => {
    initLayout(["D:\\A"]);
    const un = await initCliBridge();
    expect(dfsPanes(useLayout.getState().tree!)[0].tabs.length).toBe(1);
    expect(apiFns.cliOpenAck).not.toHaveBeenCalled();
    un();
  });
});

const qreq = (o: Partial<CliQueryRequest>): CliQueryRequest => ({
  id: "q1",
  selection: false,
  cwd: false,
  recentFiles: null,
  recentFolders: null,
  openDirs: false,
  json: false,
  ...o,
});

describe("cli-query 应答（§3.4 查询面）", () => {
  it("--json：schema 信封 xdir.query/1 + 全窗格快照 + activePane", async () => {
    initLayout(["D:\\A", "D:\\B"]);
    const leftTab = dfsPanes(useLayout.getState().tree!)[0].tabs[0].id;
    usePanes.getState().setSelected(leftTab, ["D:\\A\\x.txt"], "D:\\A\\x.txt");
    const un = await initCliBridge();
    handlers.get("cli-query")!({ payload: qreq({ json: true }) } as never);
    await vi.waitFor(() => expect(apiFns.cliQueryReply).toHaveBeenCalledTimes(1));
    const data = apiFns.cliQueryReply.mock.calls[0][1] as CliQueryReplyData;
    expect(data.snapshot?.schema).toBe("xdir.query/1");
    expect(data.snapshot?.panes.length).toBe(2);
    expect(data.snapshot?.panes[0].tabs[0].selected).toEqual(["D:\\A\\x.txt"]);
    expect(data.snapshot?.panes[0].tabs[0].path).toBe("D:\\A");
    expect(data.snapshot?.activePane).toBe(data.snapshot?.panes[0].id);
    un();
  });

  it("selection/cwd 行输出口径 + recentFiles 数量裁剪", async () => {
    initLayout(["D:\\A"]);
    const tabId = useLayout.getState().activeTabId()!;
    usePanes.getState().setSelected(tabId, ["D:\\A\\1.txt", "D:\\A\\2.txt"], "D:\\A\\2.txt");
    useSettings.setState({ recentFiles: ["E:\\1", "E:\\2", "E:\\3"] });
    const un = await initCliBridge();
    handlers.get("cli-query")!({
      payload: qreq({ selection: true, cwd: true, recentFiles: 2 }),
    } as never);
    await vi.waitFor(() => expect(apiFns.cliQueryReply).toHaveBeenCalledTimes(1));
    const data = apiFns.cliQueryReply.mock.calls[0][1] as CliQueryReplyData;
    expect(data.selection).toEqual(["D:\\A\\1.txt", "D:\\A\\2.txt"]);
    expect(data.cwd).toBe("D:\\A");
    expect(data.recentFiles).toEqual(["E:\\1", "E:\\2"]);
    un();
  });

  it("recentFolders：虚拟位置（此电脑）先剔除再截断（2026-12-09 用户实测反馈）", async () => {
    initLayout(["D:\\A"]);
    // 哨兵占头部：截断必须在过滤之后，N 条配额不被虚拟位置挤占
    useSettings.setState({
      recentFolders: [THIS_PC, "E:\\Job\\省投材料", "E:\\Job", "E:\\xdir-demo", "E:\\"],
    });
    const un = await initCliBridge();
    handlers.get("cli-query")!({ payload: qreq({ recentFolders: 3 }) } as never);
    await vi.waitFor(() => expect(apiFns.cliQueryReply).toHaveBeenCalledTimes(1));
    const data = apiFns.cliQueryReply.mock.calls[0][1] as CliQueryReplyData;
    expect(data.recentFolders).toEqual(["E:\\Job\\省投材料", "E:\\Job", "E:\\xdir-demo"]);
    un();
  });

  it("quicker-context：按请求字段回焦点窗格活动标签的位置/选中项（Quicker 协议 §3，平铺契约）", async () => {
    initLayout(["D:\\项目"]);
    const tabId = useLayout.getState().activeTabId()!;
    usePanes.getState().setSelected(tabId, ["D:\\项目\\设计.md"], "D:\\项目\\设计.md");
    const un = await initCliBridge();
    handlers.get("cli-query")!({
      payload: qreq({ kind: "quicker-context", fields: ["location", "selection"] }),
    } as never);
    await vi.waitFor(() => expect(apiFns.cliQueryReply).toHaveBeenCalledTimes(1));
    const data = apiFns.cliQueryReply.mock.calls[0][1] as CliQueryReplyData;
    expect(data.location).toEqual({ kind: "fileSystem", path: "D:\\项目" });
    expect(data.selection).toEqual(["D:\\项目\\设计.md"]);
    un();
  });

  it("quicker-views：每窗格一项（活动标签 id/位置 + focusedPane 标记，协议 §5）", async () => {
    initLayout(["D:\A", THIS_PC]);
    const panes = dfsPanes(useLayout.getState().tree!);
    usePanes.getState().setSelected(panes[0].tabs[0].id, ["D:\\A\\1.txt"], "D:\\A\\1.txt");
    const un = await initCliBridge();
    handlers.get("cli-query")!({
      payload: qreq({ kind: "quicker-views" }),
    } as never);
    await vi.waitFor(() => expect(apiFns.cliQueryReply).toHaveBeenCalledTimes(1));
    const data = apiFns.cliQueryReply.mock.calls[0][1] as CliQueryReplyData;
    expect(data.items?.length).toBe(2);
    // 焦点窗格（DFS 首位）= fileSystem 位置 + 选中集在 context 侧；views 项带标签 id
    expect(data.items?.[0]).toEqual({
      paneId: panes[0].id,
      tabId: panes[0].tabs[0].id,
      location: { kind: "fileSystem", path: "D:\A" },
      activeTab: true,
      focusedPane: true,
    });
    // 第二窗格在「此电脑」页 = virtual 标签；非焦点窗格 focusedPane=false
    expect(data.items?.[1]).toEqual({
      paneId: panes[1].id,
      tabId: panes[1].tabs[0].id,
      location: { kind: "virtual", label: "此电脑" },
      activeTab: true,
      focusedPane: false,
    });
    un();
  });

  it("quicker-context：虚拟位置（此电脑）回 virtual 标签；空选区回空数组；只回请求字段", async () => {
    initLayout([THIS_PC]);
    const un = await initCliBridge();
    handlers.get("cli-query")!({
      payload: qreq({ kind: "quicker-context", fields: ["location", "selection"] }),
    } as never);
    await vi.waitFor(() => expect(apiFns.cliQueryReply).toHaveBeenCalledTimes(1));
    const data = apiFns.cliQueryReply.mock.calls[0][1] as CliQueryReplyData;
    expect(data.location).toEqual({ kind: "virtual", label: "此电脑" });
    expect(data.selection).toEqual([]);
    // 仅请求 location：不携带 selection 键
    apiFns.cliQueryReply.mockClear();
    handlers.get("cli-query")!({
      payload: qreq({ kind: "quicker-context", fields: ["location"] }),
    } as never);
    await vi.waitFor(() => expect(apiFns.cliQueryReply).toHaveBeenCalledTimes(1));
    const only = apiFns.cliQueryReply.mock.calls[0][1] as CliQueryReplyData;
    expect(only.location).toEqual({ kind: "virtual", label: "此电脑" });
    expect(only.selection).toBeUndefined();
    un();
  });
});

describe("openRouted 停靠路由（预览模式三档）", () => {
  const files = (paths: string[]) =>
    paths.map((p) => ({ path: p, name: p.split("\\").pop()!, isDir: false }));

  it("pane 档：目标已在选中集 = 不动选中（多选不坍缩、anchor 不改写）", () => {
    initLayout(["D:\\A"]);
    useSettings.setState({ pvMode: "pane" });
    const tabId = useLayout.getState().activeTabId()!;
    usePanes.getState().setSelected(tabId, ["D:\\A\\a.jpg", "D:\\A\\b.jpg"], "D:\\A\\a.jpg");
    usePreview.getState().openRouted(files(["D:\\A\\a.jpg", "D:\\A\\b.jpg"]) as never, 0);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["D:\\A\\a.jpg", "D:\\A\\b.jpg"]);
    // 栏已开
    expect(dfsPanes(useLayout.getState().tree!)[0].pvDock).toBe(true);
  });

  it("pane 档空选：wrap 末项置选（功能区「预览」路径保持原行为）", () => {
    initLayout(["D:\\A"]);
    useSettings.setState({ pvMode: "pane" });
    const tabId = useLayout.getState().activeTabId()!;
    usePreview.getState().openRouted(files(["D:\\A\\a.jpg", "D:\\A\\b.jpg"]) as never, -1);
    expect(usePanes.getState().tabs[tabId]?.selected).toEqual(["D:\\A\\b.jpg"]);
  });

  it("auto 档无栏在场：走独立窗不开栏（2026-12-18 删浮层档，auto 回落改独立窗）", () => {
    initLayout(["D:\\A"]);
    useSettings.setState({ pvMode: "auto" });
    usePreview.getState().openRouted(files(["D:\\A\\a.jpg"]) as never, 0);
    expect(dfsPanes(useLayout.getState().tree!)[0].pvDock ?? false).toBe(false);
    expect(apiFns.pvOpen).toHaveBeenCalledTimes(1);
  });
});
