// lib/toolStats.ts 纯函数锁定：dayKey/趋势序列/连续天数/Top 排行/分组占比/
// 相对天数。上报（bumpTool）与 Rust 端写入见 stats.rs 的 cargo test。
import { describe, expect, it } from "vitest";

import {
  activeDays,
  dayKey,
  daysAgo,
  groupTotals,
  JOB_MODE_KEYS,
  lastNDays,
  rangeTotal,
  streakDays,
  STAT_DEFS,
  topTools,
  totalBumps,
  type ToolStats,
} from "../toolStats";

const st = (over: Partial<ToolStats>): ToolStats => ({
  v: 1,
  firstDay: "2026-12-01",
  byTool: {},
  lastUsed: {},
  daily: {},
  ...over,
});

describe("dayKey / daysAgo", () => {
  it("dayKey 本地时区零填充", () => {
    expect(dayKey(new Date(2026, 11, 3))).toBe("2026-12-03");
    expect(dayKey(new Date(2026, 0, 7))).toBe("2026-01-07");
  });

  it("daysAgo 跨自然日按日历日计（非 24h 差）", () => {
    const now = new Date(2026, 11, 3, 23, 0).getTime();
    expect(daysAgo(new Date(2026, 11, 3, 0, 30).getTime(), now)).toBe(0);
    expect(daysAgo(new Date(2026, 11, 2, 23, 0).getTime(), now)).toBe(1);
    expect(daysAgo(new Date(2026, 10, 20, 12, 0).getTime(), now)).toBe(13);
    expect(daysAgo(0, now)).toBeNull();
  });
});

describe("趋势与活跃度", () => {
  it("rangeTotal 只累加窗口内日期", () => {
    const s = st({ daily: { "2026-12-03": 3, "2026-12-02": 2, "2026-11-20": 9 } });
    expect(rangeTotal(s, 30, "2026-12-03")).toBe(14);
    expect(rangeTotal(s, 1, "2026-12-03")).toBe(3);
  });

  it("lastNDays 升序含今日，缺日补 0", () => {
    const s = st({ daily: { "2026-12-03": 4, "2026-12-01": 1 } });
    const seq = lastNDays(s, 3, "2026-12-03");
    expect(seq).toEqual([
      { day: "2026-12-01", count: 1 },
      { day: "2026-12-02", count: 0 },
      { day: "2026-12-03", count: 4 },
    ]);
  });

  it("activeDays = daily 有记录的天数", () => {
    const s = st({ daily: { "2026-12-03": 1, "2026-12-01": 1, "2026-11-01": 5 } });
    expect(activeDays(s)).toBe(3);
  });

  it("streakDays：今天有记录自今天起算，无记录自昨天起算（刚开始用不断签）", () => {
    const withToday = st({
      daily: { "2026-12-03": 1, "2026-12-02": 1, "2026-12-01": 1, "2026-11-29": 2 },
    });
    expect(streakDays(withToday, "2026-12-03")).toBe(3);
    const noToday = st({ daily: { "2026-12-02": 1, "2026-12-01": 1 } });
    expect(streakDays(noToday, "2026-12-03")).toBe(2);
    const broken = st({ daily: { "2026-12-01": 1 } });
    expect(streakDays(broken, "2026-12-03")).toBe(0);
  });
});

describe("Top 排行与分组占比", () => {
  it("totalBumps 求和；topTools 次数降序并携带分组与标签，未知键过滤", () => {
    const s = st({
      byTool: { pdfMerge: 12, imgCompress: 20, legacyKey: 5, zip: 12 },
      lastUsed: { pdfMerge: 100 },
    });
    expect(totalBumps(s)).toBe(49);
    const top = topTools(s, 10);
    expect(top.map((t) => t.key)).toEqual(["imgCompress", "pdfMerge", "zip"]);
    expect(top[0]).toMatchObject({ group: "img", label: "图片压缩", count: 20, last: 0 });
    expect(top[1]).toMatchObject({ last: 100 });
    expect(top.map((t) => t.key)).not.toContain("legacyKey");
  });

  it("topTools 截断 Top n，同次数按键名稳定排序", () => {
    const s = st({ byTool: { zip: 12, pdfMerge: 12, imgCompress: 3 } });
    const top = topTools(s, 2);
    expect(top.map((t) => t.key)).toEqual(["pdfMerge", "zip"]);
  });

  it("groupTotals 汇总占比（一位小数），零数据出空表", () => {
    const s = st({ byTool: { pdfMerge: 30, pdfSplit: 10, imgCompress: 40, gsearch: 20 } });
    const g = groupTotals(s);
    expect(g).toEqual([
      { group: "img", count: 40, pct: 40 },
      { group: "pdf", count: 40, pct: 40 },
      { group: "global", count: 20, pct: 20 },
    ]);
    expect(groupTotals(st({}))).toEqual([]);
  });
});

describe("定义表一致性", () => {
  it("统计键无重复；JobMode 映射键全部在定义表内", () => {
    const keys = new Set(STAT_DEFS.map((d) => d.key));
    expect(keys.size).toBe(STAT_DEFS.length);
    for (const k of Object.values(JOB_MODE_KEYS)) expect(keys.has(k)).toBe(true);
  });
});
