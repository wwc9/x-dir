// 同窗格粘贴副本（2026-12-27 用户定案「在同一窗格中复制粘贴文件生成副本时，不需要再弹出
// 选择，像 Windows 资源管理器一样，默认直接生成一个副本，加序号增量」）：transfer 分流单测。
// ipc 模块替换为 spy（Tauri invoke node 不可用），ui store 替身避开 Blueprint DOM 并拦截冲突框。
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

const apiSpies = vi.hoisted(() => new Map<string, ReturnType<typeof vi.fn>>());
const uiSpies = vi.hoisted(() => ({ openDialog: vi.fn(), toast: vi.fn() }));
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
vi.mock("../../stores/ui", async () => {
  const { create } = await import("zustand");
  const useUi = create<{
    toast(text: string, kind?: "info" | "error"): void;
    openDialog<T>(opts: unknown): Promise<T | null>;
  }>()(() => ({
    toast: uiSpies.toast,
    openDialog: uiSpies.openDialog as never,
  }));
  return { useUi };
});

import { splitSameDir, transfer } from "../operations";
import { api } from "../ipc";
import { useJobs } from "../../stores/jobs";
import { useSettings } from "../../stores/settings";

vi.stubGlobal("window", globalThis);

const spy = (name: string) => (api as unknown as Record<string, Mock>)[name];
const calls = (name: string) => spy(name).mock.calls.map((c) => JSON.parse(JSON.stringify(c)));
const register = vi.fn();
useJobs.setState({ register: register as never });

beforeEach(() => {
  vi.clearAllMocks();
  apiSpies.forEach((fn) => fn.mockResolvedValue(undefined));
  spy("checkConflicts").mockResolvedValue([]);
  spy("copyItems").mockResolvedValue({ jobId: 1 });
  spy("moveItems").mockResolvedValue({ jobId: 2 });
  useSettings.setState({ nativeFileOps: false, overwriteToRecycleBin: false, lang: "zh" });
});

describe("splitSameDir（同窗格分流）", () => {
  it("源在目标目录 → sameDir；其余 → others（大小写不敏感、忽略尾随反斜杠）", () => {
    const r = splitSameDir(
      ["C:\\d\\a.txt", "c:\\D\\sub", "C:\\other\\x.txt"],
      "c:\\d\\",
    );
    expect(r.sameDir).toEqual(["C:\\d\\a.txt", "c:\\D\\sub"]);
    expect(r.others).toEqual(["C:\\other\\x.txt"]);
  });
  it("盘符根：C:\\a.txt 粘贴回 C:\\ 属同窗格", () => {
    const r = splitSameDir(["C:\\a.txt", "D:\\b.txt"], "C:\\");
    expect(r.sameDir).toEqual(["C:\\a.txt"]);
    expect(r.others).toEqual(["D:\\b.txt"]);
  });
});

describe("transfer：同窗格粘贴副本", () => {
  it("复制：不预检、不弹冲突框，直接以 copyRename 入队（内置引擎）", async () => {
    const ok = await transfer(["C:\\d\\a.txt", "C:\\d\\sub"], "C:\\d", "copy");
    expect(ok).toBe(true);
    expect(spy("checkConflicts")).not.toHaveBeenCalled();
    expect(uiSpies.openDialog).not.toHaveBeenCalled();
    expect(calls("copyItems")).toEqual([
      [["C:\\d\\a.txt", "C:\\d\\sub"], "C:\\d", "copyRename", false, false],
    ]);
    expect(register).toHaveBeenCalledWith(1, "copy", "C:\\d", ["C:\\d", "C:\\d"], expect.any(Function));
  });

  it("英文界面：策略带 :en 后缀（落 `名 - Copy`）", async () => {
    useSettings.setState({ lang: "en" });
    await transfer(["C:\\d\\a.txt"], "C:\\d", "copy");
    expect(calls("copyItems")[0][2]).toBe("copyRename:en");
  });

  it("开启系统原生引擎时，同窗格副本仍走内置引擎（零弹框、落点名确定）", async () => {
    useSettings.setState({ nativeFileOps: true });
    await transfer(["C:\\d\\a.txt"], "C:\\d", "copy");
    expect(calls("copyItems")).toEqual([[["C:\\d\\a.txt"], "C:\\d", "copyRename", false, false]]);
  });

  it("剪切后粘回同窗格：无事可做，不入队、不弹框，按已处理返回", async () => {
    const ok = await transfer(["C:\\d\\a.txt"], "C:\\d", "move");
    expect(ok).toBe(true);
    expect(spy("moveItems")).not.toHaveBeenCalled();
    expect(spy("checkConflicts")).not.toHaveBeenCalled();
    expect(uiSpies.openDialog).not.toHaveBeenCalled();
  });

  it("暂存区混贴：同窗格项走 copyRename，跨目录项照常预检后入队", async () => {
    await transfer(["C:\\d\\a.txt", "C:\\other\\x.txt"], "C:\\d", "copy");
    expect(calls("checkConflicts")).toEqual([[["C:\\other\\x.txt"], "C:\\d"]]);
    expect(calls("copyItems")).toEqual([
      [["C:\\d\\a.txt"], "C:\\d", "copyRename", false, false],
      [["C:\\other\\x.txt"], "C:\\d", "skip", false, false],
    ]);
  });

  it("跨目录复制行为不变：先预检再按默认策略入队", async () => {
    await transfer(["C:\\other\\x.txt"], "C:\\d", "copy");
    expect(calls("checkConflicts")).toEqual([[["C:\\other\\x.txt"], "C:\\d"]]);
    expect(calls("copyItems")).toEqual([[["C:\\other\\x.txt"], "C:\\d", "skip", false, false]]);
  });
});
