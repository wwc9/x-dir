import { describe, expect, it } from "vitest";

import {
  SHELF_MAX,
  shelfAdd,
  shelfCtrlToggle,
  shelfEmptySel,
  shelfEntryIsDir,
  shelfPruneSel,
  shelfRemove,
  shelfRemoveMany,
  shelfSelectAll,
  shelfSelectOnly,
  shelfSelectedPaths,
  shelfShiftRange,
} from "../shelf";

describe("shelfAdd", () => {
  it("空列表追加：保序收录", () => {
    const r = shelfAdd([], ["E:\\a\\b.txt", "E:\\a\\c"]);
    expect(r).toEqual({ items: ["E:\\a\\b.txt", "E:\\a\\c"], added: 2, skipped: 0 });
  });

  it("去重：Windows 路径大小写不敏感", () => {
    const r = shelfAdd(["E:\\a\\b.txt"], ["e:\\A\\B.TXT", "E:\\a\\c"]);
    expect(r.items).toEqual(["E:\\a\\b.txt", "E:\\a\\c"]);
    expect(r.added).toBe(1);
    expect(r.skipped).toBe(1);
  });

  it("批量内自带重复也只收录一次", () => {
    const r = shelfAdd([], ["E:\\x", "E:\\x", "e:\\X"]);
    expect(r.items).toEqual(["E:\\x"]);
    expect(r.added).toBe(1);
    expect(r.skipped).toBe(2);
  });

  it("超上限的新路径整条忽略（保留先入项），skipped 计数", () => {
    const full = Array.from({ length: SHELF_MAX }, (_, i) => `E:\\f${i}`);
    const r = shelfAdd(full, ["E:\\new1", "E:\\new2"]);
    expect(r.items).toHaveLength(SHELF_MAX);
    expect(r.added).toBe(0);
    expect(r.skipped).toBe(2);
  });

  it("恰好填满：部分收录，剩余忽略", () => {
    const r = shelfAdd(["E:\\old"], ["E:\\n1", "E:\\n2"], 2);
    expect(r.items).toEqual(["E:\\old", "E:\\n1"]);
    expect(r.added).toBe(1);
    expect(r.skipped).toBe(1);
  });

  it("空串路径忽略", () => {
    const r = shelfAdd([], [""]);
    expect(r.items).toEqual([]);
    expect(r.skipped).toBe(1);
  });
});

describe("shelfRemove", () => {
  it("大小写不敏感移除，未命中原样返回", () => {
    const items = ["E:\\a\\b.txt", "E:\\a\\c"];
    expect(shelfRemove(items, "e:\\A\\B.txt")).toEqual(["E:\\a\\c"]);
    expect(shelfRemove(items, "E:\\nope")).toEqual(items);
  });
});

describe("shelfRemoveMany", () => {
  it("批量移除：大小写不敏感，一次过滤保序", () => {
    const items = ["E:\\a\\b.txt", "E:\\a\\c", "E:\\a\\d"];
    expect(shelfRemoveMany(items, ["e:\\A\\C", "E:\\a\\d"])).toEqual(["E:\\a\\b.txt"]);
  });

  it("未命中的路径不影响其余条目；空批量原样返回同引用", () => {
    const items = ["E:\\a\\b.txt", "E:\\a\\c"];
    expect(shelfRemoveMany(items, ["E:\\nope"])).toEqual(items);
    expect(shelfRemoveMany(items, [])).toBe(items);
  });
});

describe("多选模型（Explorer 口径）", () => {
  const items = ["E:\\a", "E:\\b", "E:\\c", "E:\\d"];
  const keyOf = (i: number) => items[i].toLowerCase();

  it("shelfSelectOnly：单选并重置 anchor", () => {
    const s = shelfSelectOnly(keyOf(2));
    expect([...s.keys]).toEqual(["e:\\c"]);
    expect(s.anchor).toBe("e:\\c");
  });

  it("shelfCtrlToggle：未选中追加（anchor 随动），已选中移除（anchor 保持）", () => {
    let s = shelfSelectOnly(keyOf(1));
    s = shelfCtrlToggle(s, keyOf(3));
    expect([...s.keys]).toEqual(["e:\\b", "e:\\d"]);
    expect(s.anchor).toBe("e:\\d");
    s = shelfCtrlToggle(s, keyOf(1));
    expect([...s.keys]).toEqual(["e:\\d"]);
    expect(s.anchor).toBe("e:\\d");
  });

  it("shelfShiftRange：anchor → 目标区间全纳入（含反向），anchor 不动", () => {
    const s = shelfSelectOnly(keyOf(1));
    const s2 = shelfShiftRange(s, items, keyOf(3));
    expect([...s2.keys].sort()).toEqual(["e:\\b", "e:\\c", "e:\\d"]);
    expect(s2.anchor).toBe("e:\\b");
    // 反向：anchor 在后、点击在前，区间整段纳入（Set 迭代序无关，排序后比对）
    const s3 = shelfShiftRange(shelfSelectOnly(keyOf(3)), items, keyOf(0));
    expect([...s3.keys].sort()).toEqual(["e:\\a", "e:\\b", "e:\\c", "e:\\d"]);
    expect(s3.anchor).toBe("e:\\d");
  });

  it("shelfShiftRange：anchor 失联（不在列表）时连选区间退化为该条，既有选中保留", () => {
    const s = { keys: new Set(["e:\\gone"]), anchor: "e:\\gone" };
    expect([...shelfShiftRange(s, items, keyOf(1)).keys]).toEqual(["e:\\gone", "e:\\b"]);
  });

  it("shelfSelectAll：全量纳入，anchor 落尾条", () => {
    const s = shelfSelectAll(items);
    expect(s.keys.size).toBe(4);
    expect(s.anchor).toBe("e:\\d");
    expect(shelfSelectAll([])).toEqual(shelfEmptySel);
  });

  it("shelfPruneSel：条目变动后剔除失效键；anchor 失联一并清；无变化返回同引用", () => {
    let s = shelfSelectAll(items);
    const after = shelfPruneSel(s, ["E:\\a", "E:\\d"]);
    expect([...after.keys]).toEqual(["e:\\a", "e:\\d"]);
    expect(after.anchor).toBe("e:\\d");
    // anchor 条目也被移除 → anchor 清空，选中保留
    const after2 = shelfPruneSel(after, ["E:\\a"]);
    expect([...after2.keys]).toEqual(["e:\\a"]);
    expect(after2.anchor).toBeNull();
    // 无变化：同引用跳出
    s = shelfSelectOnly(keyOf(0));
    expect(shelfPruneSel(s, items)).toBe(s);
  });

  it("shelfSelectedPaths：选中键还原为原始路径，保持暂存列表顺序", () => {
    const s = { keys: new Set(["e:\\d", "e:\\a"]), anchor: null };
    expect(shelfSelectedPaths(items, s)).toEqual(["E:\\a", "E:\\d"]);
    expect(shelfSelectedPaths(items, shelfEmptySel)).toEqual([]);
  });
});

describe("shelfEntryIsDir", () => {
  it("无扩展名路径推断为文件夹", () => {
    expect(shelfEntryIsDir("E:\\Code\\x-dir")).toBe(true);
    expect(shelfEntryIsDir("E:\\Code\\x-dir\\")).toBe(true);
  });

  it("带扩展名（含 dotfile）推断为文件", () => {
    expect(shelfEntryIsDir("E:\\a\\README.md")).toBe(false);
    expect(shelfEntryIsDir("E:\\a\\.gitignore")).toBe(false);
  });
});
