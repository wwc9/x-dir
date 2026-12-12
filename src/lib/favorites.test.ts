// 收藏夹多选/批量移动纯函数行为锁定（lib/favorites.ts）
import { describe, expect, it } from "vitest";

import { favMoveBlock, favMoveGroup, favRangeSelect, type FavItem } from "./favorites";

const fav = (path: string, group?: string): FavItem => ({ name: path, path, group });

describe("favRangeSelect", () => {
  const order = ["a", "b", "c", "d", "e"];

  it("正向区间闭集合", () => {
    expect(favRangeSelect(order, "a", "c")).toEqual(new Set(["a", "b", "c"]));
  });
  it("反向区间等价", () => {
    expect(favRangeSelect(order, "d", "b")).toEqual(new Set(["b", "c", "d"]));
  });
  it("端点缺失返回空集", () => {
    expect(favRangeSelect(order, "a", "x")).toEqual(new Set());
    expect(favRangeSelect(order, "x", "a")).toEqual(new Set());
  });
  it("同端点 = 单元素", () => {
    expect(favRangeSelect(order, "c", "c")).toEqual(new Set(["c"]));
  });
});

describe("favMoveBlock", () => {
  const favs = [fav("a"), fav("b", "G"), fav("c"), fav("d", "G"), fav("e")];

  it("行落位：整块按相对序插到目标位并随目标分组", () => {
    const next = favMoveBlock(favs, ["d", "c"], { kind: "row", key: "a" });
    expect(next.map((f) => f.path)).toEqual(["c", "d", "a", "b", "e"]);
    expect(next[0].group).toBeUndefined(); // c 随目标 a 归未分组
    expect(next[1].group).toBeUndefined(); // d 同块同分组（原 G 被清除）
  });
  it("目标行在选中块内 = 原样返回", () => {
    expect(favMoveBlock(favs, ["c", "d"], { kind: "row", key: "c" })).toBe(favs);
  });
  it("行落位目标行已不存在 = 块推到末尾", () => {
    const next = favMoveBlock(favs, ["c"], { kind: "row", key: "zz" });
    expect(next.map((f) => f.path)).toEqual(["a", "b", "d", "e", "c"]);
  });
  it("节头落位：整块移入分组，推到末尾相对序不变", () => {
    const next = favMoveBlock(favs, ["a", "e"], { kind: "group", key: "G" });
    expect(next.map((f) => f.path)).toEqual(["b", "c", "d", "a", "e"]);
    expect(next[3].group).toBe("G");
    expect(next[4].group).toBe("G");
  });
  it("节头落位 key 空 = 移回未分组", () => {
    const next = favMoveBlock(favs, ["b"], { kind: "group", key: "" });
    expect(next[next.length - 1].path).toBe("b");
    expect(next[next.length - 1].group).toBeUndefined();
  });
  it("空选择原样返回", () => {
    expect(favMoveBlock(favs, [], { kind: "group", key: "G" })).toBe(favs);
  });
  it("路径比较大小写不敏感", () => {
    const next = favMoveBlock(favs, ["C"], { kind: "group", key: "G" });
    expect(next.some((f) => f.path === "c" && f.group === "G")).toBe(true);
  });
});

describe("favMoveGroup", () => {
  const groups = ["工作", "项目", "媒体"];

  it("插到目标分组之前", () => {
    expect(favMoveGroup(groups, "媒体", "工作", true)).toEqual([
      "媒体",
      "工作",
      "项目",
    ]);
  });
  it("插到目标分组之后", () => {
    expect(favMoveGroup(groups, "工作", "项目", false)).toEqual([
      "项目",
      "工作",
      "媒体",
    ]);
  });
  it("target null = 追加到末尾", () => {
    expect(favMoveGroup(groups, "工作", null, false)).toEqual([
      "项目",
      "媒体",
      "工作",
    ]);
  });
  it("源=目标 / 目标不在注册表 = 原样返回", () => {
    expect(favMoveGroup(groups, "工作", "工作", true)).toBe(groups);
    expect(favMoveGroup(groups, "工作", "不存在", true)).toBe(groups);
  });
});
