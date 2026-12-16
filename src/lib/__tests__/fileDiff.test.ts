// 文件对比对齐纯函数（lib/fileDiff）：same/mod/add/del 四态、行号、空文件、
// 多删多增配对余量、无尾换行
import { describe, expect, it } from "vitest";

import { buildDiffRows } from "../fileDiff";

describe("buildDiffRows", () => {
  it("全同文本 = 逐行 same，两侧行号一致", () => {
    const rows = buildDiffRows("a\nb\nc\n", "a\nb\nc\n");
    expect(rows.map((r) => r.type)).toEqual(["same", "same", "same"]);
    expect(rows[2].aNo).toBe(3);
    expect(rows[2].bNo).toBe(3);
  });

  it("单行改动 = 相邻删增配成 mod（行号各侧真实）", () => {
    const rows = buildDiffRows("a\nb\nc\n", "a\nx\nc\n");
    expect(rows.map((r) => r.type)).toEqual(["same", "mod", "same"]);
    expect(rows[1].left).toBe("b");
    expect(rows[1].right).toBe("x");
    expect(rows[1].aNo).toBe(2);
    expect(rows[1].bNo).toBe(2);
  });

  it("纯删除 = del 行（右侧无行号）", () => {
    const rows = buildDiffRows("a\nb\nc\n", "a\nc\n");
    expect(rows.map((r) => r.type)).toEqual(["same", "del", "same"]);
    expect(rows[1].left).toBe("b");
    expect(rows[1].right).toBeUndefined();
    expect(rows[1].bNo).toBeUndefined();
    expect(rows[2].bNo).toBe(2);
  });

  it("纯新增 = add 行（左侧无行号）", () => {
    const rows = buildDiffRows("a\nc\n", "a\nb\nc\n");
    expect(rows.map((r) => r.type)).toEqual(["same", "add", "same"]);
    expect(rows[1].right).toBe("b");
    expect(rows[1].aNo).toBeUndefined();
    expect(rows[2].aNo).toBe(2);
  });

  it("空文件对多行文本 = 全 add；反向全 del", () => {
    expect(buildDiffRows("", "a\nb\n").map((r) => r.type)).toEqual(["add", "add"]);
    expect(buildDiffRows("a\nb\n", "").map((r) => r.type)).toEqual(["del", "del"]);
    expect(buildDiffRows("", "")).toEqual([]);
  });

  it("多删多增：配对成 mod，余量按 del/add 补齐", () => {
    // 删 2 行、增 3 行：前 2 对成 mod，末 1 行 add
    const rows = buildDiffRows("a\nd1\nd2\nz\n", "a\nn1\nn2\nn3\nz\n");
    const types = rows.map((r) => r.type);
    expect(types).toEqual(["same", "mod", "mod", "add", "same"]);
    expect(rows[3].right).toBe("n3");
    expect(rows[3].bNo).toBe(4);
  });

  it("无尾换行的最后一行不产生幻影空行", () => {
    const rows = buildDiffRows("a\nend", "a\nend2");
    expect(rows.map((r) => r.type)).toEqual(["same", "mod"]);
    expect(rows[1].left).toBe("end");
    expect(rows[1].right).toBe("end2");
  });
});
