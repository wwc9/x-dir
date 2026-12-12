import { describe, expect, it } from "vitest";

import { movePinned } from "../pinnedOrder";

describe("movePinned", () => {
  const arr = ["C:\\a.txt", "D:\\b.txt", "E:\\c.txt", "F:\\d.txt"];

  it("上移：插到目标行之前", () => {
    expect(movePinned(arr, "F:\\d.txt", "D:\\b.txt", true)).toEqual([
      "C:\\a.txt",
      "F:\\d.txt",
      "D:\\b.txt",
      "E:\\c.txt",
    ]);
  });

  it("下移：插到目标行之后", () => {
    expect(movePinned(arr, "C:\\a.txt", "D:\\b.txt", false)).toEqual([
      "D:\\b.txt",
      "C:\\a.txt",
      "E:\\c.txt",
      "F:\\d.txt",
    ]);
  });

  it("路径大小写不敏感", () => {
    // src=C:\a.txt（0 位）移到 E:\c.txt 之前 → [b, a, c, d]
    expect(movePinned(arr, "c:\\A.TXT", "e:\\C.txt", true)).toEqual([
      "D:\\b.txt",
      "C:\\a.txt",
      "E:\\c.txt",
      "F:\\d.txt",
    ]);
  });

  it("target null = 移到末尾", () => {
    expect(movePinned(arr, "C:\\a.txt", null, true)).toEqual([
      "D:\\b.txt",
      "E:\\c.txt",
      "F:\\d.txt",
      "C:\\a.txt",
    ]);
  });

  it("src 不在数组 / 目标不在数组 = 原样返回", () => {
    expect(movePinned(arr, "X:\\x.txt", "D:\\b.txt", true)).toBe(arr);
    expect(movePinned(arr, "C:\\a.txt", "X:\\x.txt", true)).toBe(arr);
  });
});
