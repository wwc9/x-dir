// 选择记忆 selMemory 纯函数回归（2026-12-16 大目录内存护栏）：单目录路径数
// 上限不记忆 + 既有条目上限/空选清除语义锁定。rememberSel 无 store 依赖，
// 环境桩仅覆盖 panes.ts 模块链的 settings localStorage 触点（同 ui.zoom.test）
import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
});
vi.mock("../../lib/ipc", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../lib/ipc")>();
  return { ...orig, api: { ...orig.api, saveSettings: () => Promise.resolve() } };
});

import { rememberSel, SEL_MEMORY_MAX, SEL_MEMORY_PATHS_MAX } from "../panes";

const paths = (n: number, prefix = "C:\\d\\f") =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe("rememberSel（选择记忆）", () => {
  it("超单目录路径数上限：不记忆该目录（既有其它目录条目保留）", () => {
    const mem = rememberSel(
      { "C:\\old": { paths: ["C:\\old\\a"], anchor: "C:\\old\\a" } },
      "C:\\huge",
      paths(SEL_MEMORY_PATHS_MAX + 1),
      null,
    );
    expect(mem["C:\\huge"]).toBeUndefined();
    expect(mem["C:\\old"]).toBeDefined();
  });

  it("恰在上限：正常记忆", () => {
    const mem = rememberSel({}, "C:\\d", paths(SEL_MEMORY_PATHS_MAX), null);
    expect(mem["C:\\d"]?.paths).toHaveLength(SEL_MEMORY_PATHS_MAX);
  });

  it("空选 = 清除该目录记忆（超上限同径）", () => {
    const seeded = rememberSel({}, "C:\\d", ["C:\\d\\a"], "C:\\d\\a");
    expect(seeded["C:\\d"]).toBeDefined();
    const cleared = rememberSel(seeded, "C:\\d", [], null);
    expect(cleared["C:\\d"]).toBeUndefined();
    const overCleared = rememberSel(
      seeded,
      "C:\\d",
      paths(SEL_MEMORY_PATHS_MAX + 1),
      null,
    );
    expect(overCleared["C:\\d"]).toBeUndefined();
  });

  it("目录条目上限：超出丢最旧（既有语义锁定）", () => {
    let mem: ReturnType<typeof rememberSel> = {};
    for (let i = 0; i <= SEL_MEMORY_MAX; i++) {
      mem = rememberSel(mem, `C:\\d${i}`, [`C:\\d${i}\\a`], null);
    }
    expect(Object.keys(mem)).toHaveLength(SEL_MEMORY_MAX);
    expect(mem["C:\\d0"]).toBeUndefined(); // 最旧被丢
    expect(mem[`C:\\d${SEL_MEMORY_MAX}`]).toBeDefined();
  });
});
