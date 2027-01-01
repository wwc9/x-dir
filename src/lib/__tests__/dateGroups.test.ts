// lib/dateGroups（2027-01-01 日期分组）显示模型锁定：组头合成行在桶界插入、
// 无时间桶不产组头、折叠整组隐藏（组头保留）、占位行补齐未加载区间、行带
// 分块（details 一带一行 / list·grid 多格一带且组头打断分块）、条目序号定位
// 二分命中所在带。分桶与排序本体在 Rust 端（fs/sort.rs date_group_of 锁定），
// 这里只锁显示层——桶号一律用常量直接构造，不重算日期。
import { describe, expect, it } from "vitest";

import {
  bandIndexOf,
  buildBands,
  buildDispRows,
  knownDirKey,
  type DispBand,
  type DispRow,
} from "../dateGroups";
import { DG_NONE, type DateGroupKey, type FileEntry } from "../ipc";

function ent(name: string): FileEntry {
  return {
    path: `C:\\d\\${name}`,
    name,
    isDir: false,
    size: 1,
    mtimeMs: 1000,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
  };
}

/** 已加载条目模型：idx → 条目（缺页区间 = undefined，与 entryAt 同形） */
function accessorOf(entries: Record<number, FileEntry>) {
  return (i: number) => entries[i];
}

const G = (n: number) => n as DateGroupKey;

describe("buildDispRows", () => {
  it("桶界插组头、无时间桶不产组头、组内行连续", () => {
    const entries: Record<number, FileEntry> = {
      0: ent("today.txt"),
      1: ent("today2.txt"),
      2: ent("yesterday.txt"),
      3: ent("old.txt"),
    };
    // 桶号与条目位次逐条对齐（Rust DirPage.groups 同形）
    const groups: DateGroupKey[] = [0, 0, 1, DG_NONE];
    const rows = buildDispRows(4, groups, accessorOf(entries));
    expect(rows).toEqual([
      { kind: "hdr", g: 0 },
      { kind: "row", idx: 0, entry: entries[0] },
      { kind: "row", idx: 1, entry: entries[1] },
      { kind: "hdr", g: 1 },
      { kind: "row", idx: 2, entry: entries[2] },
      // 无时间桶：行保留、不产组头
      { kind: "row", idx: 3, entry: entries[3] },
    ] satisfies DispRow[]);
  });

  it("未加载占位行补齐 total，组头只在已加载条目处触发", () => {
    const entries: Record<number, FileEntry> = {
      0: ent("a.txt"),
      4: ent("b.txt"), // idx 1..3 = 未加载页区间
    };
    const rows = buildDispRows(5, [0, 0, 1, 1, 1], accessorOf(entries));
    expect(rows).toEqual([
      { kind: "hdr", g: 0 },
      { kind: "row", idx: 0, entry: entries[0] },
      { kind: "row", idx: 1, entry: undefined },
      { kind: "row", idx: 2, entry: undefined },
      { kind: "row", idx: 3, entry: undefined },
      { kind: "hdr", g: 1 },
      { kind: "row", idx: 4, entry: entries[4] },
    ] satisfies DispRow[]);
  });

  it("跳页加载的位次错位不误判：entryAt 按位次取数", () => {
    // 页 0（idx 0-1）+ 页 1（idx 2-3）只有页 0 在档：idx 2-3 = 占位
    const entries: Record<number, FileEntry> = {
      0: ent("p0a"),
      1: ent("p0b"),
    };
    const rows = buildDispRows(4, [2, 2, 3, 3], accessorOf(entries));
    expect(rows).toEqual([
      { kind: "hdr", g: 2 },
      { kind: "row", idx: 0, entry: entries[0] },
      { kind: "row", idx: 1, entry: entries[1] },
      { kind: "row", idx: 2, entry: undefined },
      { kind: "row", idx: 3, entry: undefined },
    ] satisfies DispRow[]);
  });

  it("折叠组整组隐藏（组头保留），后续组照常成组", () => {
    const entries: Record<number, FileEntry> = {
      0: ent("t.txt"),
      1: ent("y1.txt"),
      2: ent("y2.txt"),
      3: ent("w.txt"),
    };
    const rows = buildDispRows(
      4,
      [0, 1, 1, 3],
      accessorOf(entries),
      new Set<DateGroupKey>([G(1)]),
    );
    expect(rows).toEqual([
      { kind: "hdr", g: 0 },
      { kind: "row", idx: 0, entry: entries[0] },
      { kind: "hdr", g: 1 },
      { kind: "hdr", g: 3 },
      { kind: "row", idx: 3, entry: entries[3] },
    ] satisfies DispRow[]);
  });

  it("未启用分组（groups 缺席）= 纯行序列无组头（乐观新建合成行同径）", () => {
    const entries: Record<number, FileEntry> = { 0: ent("a"), 1: ent("b") };
    expect(buildDispRows(2, undefined, accessorOf(entries))).toEqual([
      { kind: "row", idx: 0, entry: entries[0] },
      { kind: "row", idx: 1, entry: entries[1] },
    ] satisfies DispRow[]);
    // groups 比 total 短（合成行超出）= 超出段按无时间处理
    const rows = buildDispRows(3, [0], accessorOf(entries));
    expect(rows).toEqual([
      { kind: "hdr", g: 0 },
      { kind: "row", idx: 0, entry: entries[0] },
      { kind: "row", idx: 1, entry: entries[1] },
      { kind: "row", idx: 2, entry: undefined },
    ] satisfies DispRow[]);
  });
});

describe("buildBands", () => {
  it("details（perRow=1）一带一行，组头独占一带", () => {
    const entries: Record<number, FileEntry> = { 0: ent("a"), 1: ent("b") };
    const rows = buildDispRows(2, [0, 1], accessorOf(entries));
    const bands = buildBands(rows, 1);
    expect(bands.map((b) => b.kind)).toEqual(["hdr", "row", "hdr", "row"]);
    expect(bands.every((b) => (b.kind === "row" ? b.rows.length === 1 : true))).toBe(true);
  });

  it("list/grid 多格一带，末带可短、组头打断分块", () => {
    const entries: Record<number, FileEntry> = Object.fromEntries(
      [0, 1, 2, 3, 4].map((i) => [i, ent(`f${i}`)]),
    );
    const rows = buildDispRows(5, [0, 0, 0, 1, 1], accessorOf(entries));
    const bands = buildBands(rows, 3);
    // [hdr0][a b c][hdr1][d e]
    expect(bands).toHaveLength(4);
    expect(bands[0].kind).toBe("hdr");
    expect(bands[1].kind).toBe("row");
    expect(bands[1].kind === "row" && bands[1].rows.map((r) => r.idx)).toEqual([0, 1, 2]);
    expect(bands[2].kind).toBe("hdr");
    expect(bands[3].kind).toBe("row");
    expect(bands[3].kind === "row" && bands[3].rows.map((r) => r.idx)).toEqual([3, 4]);
  });
});

describe("bandIndexOf", () => {
  it("二分命中条目所在带；折叠区间回落前一带；越界回落末带", () => {
    const entries: Record<number, FileEntry> = Object.fromEntries(
      [0, 1, 2, 3, 4, 5].map((i) => [i, ent(`f${i}`)]),
    );
    const rows = buildDispRows(6, [0, 0, 0, 1, 1, 1], accessorOf(entries));
    const bands: DispBand[] = buildBands(rows, 3);
    // [hdr0][0 1 2][hdr1][3 4 5]
    expect(bandIndexOf(bands, 0)).toBe(1);
    expect(bandIndexOf(bands, 2)).toBe(1);
    expect(bandIndexOf(bands, 3)).toBe(3);
    expect(bandIndexOf(bands, 5)).toBe(3);
    expect(bandIndexOf(bands, 99)).toBe(3);
    // 折叠组 1：组内条目带消失 → 回落到组 0 的行带（调用方先展开再滚）
    const rowsC = buildDispRows(6, [0, 0, 0, 1, 1, 1], accessorOf(entries), new Set([G(1)]));
    const bandsC = buildBands(rowsC, 3);
    expect(bandIndexOf(bandsC, 4)).toBe(1);
  });
});

describe("knownDirKey", () => {
  it("正斜杠归一 + 小写 + 去尾分隔符（Rust known_kind_of 同口径）", () => {
    expect(knownDirKey("C:\\Users\\PRIME\\Downloads")).toBe(
      knownDirKey("c:/users/prime/downloads/"),
    );
    expect(knownDirKey("C:\\Downloads\\")).toBe("c:\\downloads");
  });
});
