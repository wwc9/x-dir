// 诊断日志前端侧纯函数（lib/diag.ts，2026-12-29）：行格式须与 Rust
// diag::parse_fe_line 互逆（前端行解析失败的只降级不丢，但时间戳/级别/类别
// 就全靠文本猜了）；过滤 / 计数 / 文件名是诊断页与报告的直接数据面。
import { describe, expect, it } from "vitest";

import {
  DIAG_KEEP_OPTIONS,
  DIAG_LEVEL_RANK,
  describeError,
  diagCats,
  diagFileName,
  diagOneLine,
  filterDiag,
  fmtDiagBytes,
  fmtDiagClock,
  fmtDiagDay,
  formatDiagLine,
  tallyCloud,
  type DiagFilter,
} from "../diag";
import type { DiagLine, DiagLevelName, FileEntry } from "../ipc";

function line(seq: number, level: DiagLevelName, cat: string, msg: string): DiagLine {
  return { seq, ms: 1_700_000_000_000 + seq, level, src: "fe", cat, msg };
}

function entry(cloudState: FileEntry["attrs"]["cloudState"]): FileEntry {
  return {
    name: "x",
    path: "C:\\x",
    isDir: false,
    size: 0,
    mtimeMs: 0,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, cloudState, occupied: null, shared: false },
    py: null,
  };
}

const ALL: DiagFilter = { minLevel: "debug", cat: "", text: "" };

describe("diag 行格式（Rust parse_fe_line 的逆）", () => {
  it("四段空格分隔：时间戳 级别 类别 消息", () => {
    expect(formatDiagLine("I", "list", "load-done n=3", 1700000000000)).toBe(
      "1700000000000 I list load-done n=3",
    );
    // 消息为空：末尾仍带消息段分隔符，Rust 侧解析为空消息
    expect(formatDiagLine("M", "mark", "", 5)).toBe("5 M mark ");
  });

  it("换行折成 ⏎、控制字符剔除、超长截断", () => {
    expect(diagOneLine("a\r\nb\u0000c\u001b")).toBe("a ⏎ bc");
    const long = "x".repeat(3000);
    const out = diagOneLine(long);
    expect(out.length).toBe(2001);
    expect(out.endsWith("…")).toBe(true);
  });

  it("级别序：debug < info < warn < error < mark", () => {
    expect(DIAG_LEVEL_RANK.debug).toBeLessThan(DIAG_LEVEL_RANK.info);
    expect(DIAG_LEVEL_RANK.warn).toBeLessThan(DIAG_LEVEL_RANK.error);
    expect(DIAG_LEVEL_RANK.mark).toBeGreaterThan(DIAG_LEVEL_RANK.error);
  });
});

describe("diag 过滤与类别", () => {
  const lines = [
    line(1, "debug", "list", "page p=3 ok"),
    line(2, "info", "refresh", "tick reason=watcher"),
    line(3, "warn", "ipc", "fail listDir E_IO"),
    line(4, "error", "js", "TypeError: boom"),
    line(5, "mark", "mark", "=== USER MARK: 状态列消失 ==="),
    line(6, "info", "cloud", "cloudDir=1 roots=2"),
  ];

  it("最低级别筛选，mark 恒显示", () => {
    const info = filterDiag(lines, { ...ALL, minLevel: "info" });
    expect(info.map((l) => l.seq)).toEqual([2, 3, 4, 5, 6]);
    const warn = filterDiag(lines, { ...ALL, minLevel: "warn" });
    expect(warn.map((l) => l.seq)).toEqual([3, 4, 5]);
    expect(filterDiag(lines, ALL).length).toBe(6);
  });

  it("类别精确匹配；文本子串对类别与消息大小写不敏感", () => {
    expect(filterDiag(lines, { ...ALL, cat: "cloud" }).map((l) => l.seq)).toEqual([6]);
    expect(filterDiag(lines, { ...ALL, text: "LISTDIR" }).map((l) => l.seq)).toEqual([3]);
    expect(filterDiag(lines, { ...ALL, text: "refresh" }).map((l) => l.seq)).toEqual([2]);
    // 组合：级别 ∩ 类别 ∩ 文本
    expect(
      filterDiag(lines, { minLevel: "info", cat: "ipc", text: "e_io" }).map((l) => l.seq),
    ).toEqual([3]);
  });

  it("类别清单按出现次数降序，同数按字典序", () => {
    const more = lines.concat([line(7, "info", "refresh", "x"), line(8, "info", "abc", "y")]);
    expect(diagCats(more).map((c) => `${c.cat}:${c.n}`)).toEqual([
      "refresh:2",
      "abc:1",
      "cloud:1",
      "ipc:1",
      "js:1",
      "list:1",
      "mark:1",
    ]);
    expect(diagCats([])).toEqual([]);
  });
});

describe("diag 云态计数 / 时钟 / 文件名", () => {
  it("四桶计数与 Rust files::tally_cloud 同口径", () => {
    const es = [
      entry("cloudOnly"),
      entry("cloudOnly"),
      entry("local"),
      entry("pinned"),
      entry(null),
      entry(undefined),
      entry(null),
    ];
    // null / undefined / 缺省三形态都归 none（Rust 侧序列化恒 null）
    expect(tallyCloud(es)).toBe("co:2 lo:1 pi:1 none:3");
    expect(tallyCloud([])).toBe("co:0 lo:0 pi:0 none:0");
  });

  it("时钟与日期本地时间补零", () => {
    const ms = new Date(2026, 11, 29, 9, 5, 3, 7).getTime();
    expect(fmtDiagClock(ms)).toBe("09:05:03.007");
    expect(fmtDiagDay(ms)).toBe("12-29");
  });

  it("导出文件名 ASCII、年月日时分", () => {
    expect(diagFileName(new Date(2026, 11, 29, 9, 5).getTime())).toBe("X-Dir-diag-20261229-0905.txt");
  });
});

describe("diag 错误描述", () => {
  it("Error 取名字 + 消息 + 堆栈头（不含首行消息）；非 Error 兜底", () => {
    const e = new Error("boom");
    const d = describeError(e);
    expect(d.startsWith("Error: boom ⏎ ")).toBe(true);
    expect(d).toContain("diag.test.ts");
    expect(describeError("plain")).toBe("plain");
    expect(describeError({ code: "E_IO" })).toBe('{"code":"E_IO"}');
    expect(describeError(undefined)).toBe("undefined");
  });
});

describe("diag 保存期限 / 占用展示（2026-12-29）", () => {
  it("档位白名单含默认 7 且升序无重复", () => {
    expect(DIAG_KEEP_OPTIONS).toContain(7);
    const arr = [...DIAG_KEEP_OPTIONS];
    expect(arr.every((v, i) => i === 0 || v > arr[i - 1])).toBe(true);
    expect(new Set(arr).size).toBe(arr.length);
  });

  it("字节文本：B / KB / MB 分档与精度", () => {
    expect(fmtDiagBytes(0)).toBe("0 B");
    expect(fmtDiagBytes(1023)).toBe("1023 B");
    expect(fmtDiagBytes(1536)).toBe("1.5 KB");
    expect(fmtDiagBytes(20 * 1024)).toBe("20 KB");
    expect(fmtDiagBytes(3 * 1024 * 1024 + 200 * 1024)).toBe("3.2 MB");
    expect(fmtDiagBytes(200 * 1024 * 1024)).toBe("200 MB");
  });
});
