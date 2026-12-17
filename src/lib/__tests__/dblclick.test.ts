import { describe, expect, it } from "vitest";
import {
  autoEditGraceMs,
  primeSysDoubleClickTime,
  shouldOpenOnDblClick,
  sysDoubleClickTime,
  type DblClickDecision,
} from "../dblclick";

const base: DblClickDecision = {
  targetInRename: false,
  editingPath: null,
  entryPath: "D:\\data\\folder",
  autoEditPath: null,
  autoEditAt: 0,
  now: 10_000,
};

describe("shouldOpenOnDblClick", () => {
  it("普通行双击 = 开项（无编辑态/无输入框命中）", () => {
    expect(shouldOpenOnDblClick(base)).toBe(true);
  });

  it("改名输入框内双击 = 选词不开项（手动改名，无自动标记）", () => {
    expect(
      shouldOpenOnDblClick({ ...base, targetInRename: true, editingPath: base.entryPath }),
    ).toBe(false);
  });

  it("自动改名刚启动（宽限窗内）= 双击第二下迟到派发，撤编辑并开项", () => {
    expect(
      shouldOpenOnDblClick({
        ...base,
        targetInRename: true, // 名字已被输入框替换，第二下落在输入框上
        editingPath: base.entryPath,
        autoEditPath: base.entryPath,
        autoEditAt: 9_900,
        now: 10_000,
      }),
    ).toBe(true);
  });

  it("自动改名标记过期（超宽限窗）= 不再开项（保留手动编辑态选词语义）", () => {
    expect(
      shouldOpenOnDblClick({
        ...base,
        targetInRename: true,
        editingPath: base.entryPath,
        autoEditPath: base.entryPath,
        autoEditAt: 9_000,
        now: 10_000,
      }),
    ).toBe(false);
  });

  it("宽限窗边界：恰好等于宽限窗仍开项，超出 1ms 关闭", () => {
    const grace = autoEditGraceMs();
    const inWindow = {
      ...base,
      editingPath: base.entryPath,
      autoEditPath: base.entryPath,
      autoEditAt: 0,
      now: grace,
    };
    expect(shouldOpenOnDblClick(inWindow)).toBe(true);
    expect(shouldOpenOnDblClick({ ...inWindow, now: grace + 1 })).toBe(false);
  });

  it("编辑态在另一行 = 本行照常开项（原行为）", () => {
    expect(shouldOpenOnDblClick({ ...base, editingPath: "D:\\data\\other.txt" })).toBe(true);
  });

  it("自动改名的行 ≠ 被双击行 = 不开项", () => {
    expect(
      shouldOpenOnDblClick({
        ...base,
        editingPath: "D:\\data\\other.txt",
        autoEditPath: "D:\\data\\other.txt",
        autoEditAt: 9_999,
      }),
    ).toBe(true); // 编辑态在另一行 → 与原「!editingThis」口径一致，开项
    expect(
      shouldOpenOnDblClick({
        ...base,
        targetInRename: true,
        editingPath: "D:\\data\\other.txt",
        autoEditPath: "D:\\data\\other.txt",
        autoEditAt: 9_999,
      }),
    ).toBe(false); // 但目标在输入框内仍不开
  });
});

describe("sysDoubleClickTime", () => {
  it("IPC 合法值采纳，离群值/拒绝保持兜底 500", async () => {
    expect(sysDoubleClickTime()).toBe(500);
    let resolve!: (ms: number) => void;
    const gate = new Promise<number>((r) => (resolve = r));
    primeSysDoubleClickTime(() => gate);
    resolve(700);
    await Promise.resolve();
    await Promise.resolve();
    expect(sysDoubleClickTime()).toBe(700);
    primeSysDoubleClickTime(() => Promise.resolve(9999));
    await Promise.resolve();
    await Promise.resolve();
    expect(sysDoubleClickTime()).toBe(700);
    primeSysDoubleClickTime(() => Promise.reject(new Error("x")));
    await Promise.resolve();
    await Promise.resolve();
    expect(sysDoubleClickTime()).toBe(700);
  });
});
