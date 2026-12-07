// lib/toolStats.ts 纯函数锁定：dayKey/趋势序列/连续天数/Top 排行/分组占比/
// 相对天数。上报（bumpTool）与 Rust 端写入见 stats.rs 的 cargo test。
import { describe, expect, it } from "vitest";

import {
  activeDays,
  aggDailyTool,
  dayKey,
  daysAgo,
  groupTotals,
  heatGrid,
  heatLevel,
  JOB_MODE_KEYS,
  lastNDays,
  normEntry,
  outcomeFromAgg,
  rangeDaysOf,
  rangeTotal,
  streakDays,
  STAT_DEFS,
  topFromAgg,
  totalBumps,
} from "../toolStats";
import type { ToolStats } from "../ipc";

const st = (over: Partial<ToolStats>): ToolStats => ({
  v: 2,
  firstDay: "2026-12-01",
  byTool: {},
  lastUsed: {},
  daily: {},
  dailyTool: {},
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
  it("totalBumps 求和（兼容旧档 number 条目经 normEntry 归一）", () => {
    const s = st({
      byTool: {
        pdfMerge: { c: 12, f: 0, b: 0 },
        imgCompress: { c: 20, f: 0, b: 0 },
        legacyKey: { c: 5, f: 0, b: 0 },
        zip: { c: 12, f: 0, b: 0 },
      },
    });
    expect(totalBumps(s)).toBe(49);
    // 旧档兼容口径单独锁定：纯次数 number 归一为条目
    expect(normEntry(5)).toEqual({ c: 5, f: 0, b: 0 });
  });

  it("groupTotals 汇总占比（一位小数），零数据出空表", () => {
    const s = st({
      byTool: {
        pdfMerge: { c: 30, f: 0, b: 0 }, pdfSplit: { c: 10, f: 0, b: 0 },
        imgCompress: { c: 40, f: 0, b: 0 }, gsearch: { c: 20, f: 0, b: 0 },
      },
    });
    const g = groupTotals(s);
    expect(g).toEqual([
      { group: "img", count: 40, pct: 40 },
      { group: "pdf", count: 40, pct: 40 },
      { group: "global", count: 20, pct: 20 },
    ]);
    expect(groupTotals(st({}))).toEqual([]);
  });
});

describe("时间范围与按工具聚合", () => {
  it("rangeDaysOf：0 = 保留窗口（上限 365），显式档取小", () => {
    expect(rangeDaysOf(0, 180)).toBe(180);
    expect(rangeDaysOf(0, 0)).toBe(365);
    expect(rangeDaysOf(30, 180)).toBe(30);
    expect(rangeDaysOf(365, 90)).toBe(90);
  });

  it("aggDailyTool：窗口外日期不计，同工具跨日累加", () => {
    const s = st({
      dailyTool: {
        "2026-12-01": { pdfMerge: { c: 3, f: 12, b: 4096 } },
        "2026-12-03": { pdfMerge: { c: 2, f: 4, b: 1024 }, zip: { c: 1, f: 1, b: 8 } },
        "2026-11-20": { pdfMerge: { c: 99, f: 99, b: 99 } }, // 窗口外
      },
    });
    const agg = aggDailyTool(s, 5, "2026-12-03");
    const pdf = agg.find((a) => a.key === "pdfMerge")!;
    expect(pdf).toMatchObject({ c: 5, f: 16, b: 5120 });
    expect(agg.find((a) => a.key === "zip")).toMatchObject({ c: 1, f: 1, b: 8 });
  });

  it("topFromAgg：零次过滤、次数降序、截断", () => {
    const agg = [
      { key: "zip", c: 3, f: 0, b: 0 },
      { key: "pdfMerge", c: 9, f: 0, b: 0 },
      { key: "shot", c: 0, f: 0, b: 0 },
      { key: "imgCompress", c: 9, f: 0, b: 0 },
    ];
    expect(topFromAgg(agg, 10).map((a) => a.key)).toEqual(["imgCompress", "pdfMerge", "zip"]);
    expect(topFromAgg(agg, 2)).toHaveLength(2);
  });

  it("outcomeFromAgg：零处理量工具不入明细，字节降序，总量正确", () => {
    const agg = [
      { key: "imgCompress", c: 64, f: 64, b: 1_200_000 },
      { key: "pdfMerge", c: 86, f: 3200, b: 300_000 },
      { key: "gsearch", c: 128, f: 0, b: 0 },
    ];
    const o = outcomeFromAgg(agg);
    expect(o.files).toBe(3264);
    expect(o.bytes).toBe(1_500_000);
    expect(o.items.map((a) => a.key)).toEqual(["imgCompress", "pdfMerge"]);
  });

  it("outcomeFromAgg：剪贴板拾取为活动量（f/b=0）不入处理成果（2026-12-07 用户反馈口径病）", () => {
    const agg = [
      { key: "cliphist", c: 92, f: 0, b: 0 },
      { key: "preview", c: 25, f: 0, b: 0 },
    ];
    const o = outcomeFromAgg(agg);
    expect(o.files).toBe(0);
    expect(o.bytes).toBe(0);
    expect(o.items).toEqual([]);
  });
});

describe("定义表一致性", () => {
  it("统计键无重复；JobMode 映射键全部在定义表内", () => {
    const keys = new Set(STAT_DEFS.map((d) => d.key));
    expect(keys.size).toBe(STAT_DEFS.length);
    for (const k of Object.values(JOB_MODE_KEYS)) expect(keys.has(k)).toBe(true);
  });
});

describe("使用动态热力图（heatGrid / heatLevel）", () => {
  it("网格按周列铺开，末列为今天所在周且未来格标 future", () => {
    // 2026-12-03 是周四（dow=3）：本周列 = 周一 11-30 .. 周日 12-06，其中 05/06 为 future
    const grid = heatGrid({ "2026-12-03": 6, "2026-12-01": 2 }, 14, "2026-12-03");
    expect(grid.length).toBe(2);
    expect(grid.length * grid[0]!.length).toBe(14);
    const last = grid[grid.length - 1]!;
    expect(last[0]!.date).toBe("2026-11-30"); // 周一
    expect(last[3]!.date).toBe("2026-12-03"); // 今天
    expect(last[3]!.future).toBe(false);
    expect(last[4]!.future).toBe(true);
    expect(last[6]!.future).toBe(true);
  });

  it("档位阈值分母下限 8：小数据期不单日顶格", () => {
    // max=6 → base=8 → 阈值 [1,2,4,6]：6 次落 level4？6 >= 6 → level4。
    // 修正：base=8 时 0.75 档 = 6，max=6 恰好顶格；用 max=5 验证 5 < 6 只到 level3
    const t = [1, 2, 4, 6];
    expect(heatLevel(0, t)).toBe(0);
    expect(heatLevel(1, t)).toBe(1);
    expect(heatLevel(3, t)).toBe(2);
    expect(heatLevel(5, t)).toBe(3);
    expect(heatLevel(6, t)).toBe(4);
  });

  it("大分母四分位档位", () => {
    const grid = heatGrid(
      { "2026-12-01": 1, "2026-12-02": 10, "2026-12-03": 40 },
      7,
      "2026-12-03",
    );
    const col = grid[grid.length - 1]!;
    expect(col[0]!.date).toBe("2026-11-30");
    expect(col[0]!.level).toBe(0); // 周一无记录
    expect(col[1]!.level).toBe(1); // 12-01 = 1 次
    expect(col[2]!.level).toBe(2); // 12-02 = 10 次（≥ 25% 分位 10 → 第 2 档）
    expect(col[3]!.level).toBe(4); // 12-03 = 40 次
    expect(col[4]!.future).toBe(true);
  });

});
