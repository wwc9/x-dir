import { describe, expect, it } from "vitest";

import { planPageCuts, planTableRowCuts, type BlockMetrics } from "../docxPaginate";

const para = (top: number, height = 40, heading = false): BlockMetrics => ({ top, height, heading });
// 等高 40px 的连续段落块
const run = (n: number): BlockMetrics[] => Array.from({ length: n }, (_, i) => para(i * 40));

describe("planPageCuts（docx 版面分页：贪心切页规划）", () => {
  it("一页放得下：只有起始下标 0", () => {
    expect(planPageCuts(run(5), 500)).toEqual([0]);
  });

  it("容量边界：恰好放得下的最后一块留在本页，下一块起新页", () => {
    // 容量 100：块 0、1 占 0–80 放得下；块 2 要到 120 放不下
    expect(planPageCuts(run(4), 100)).toEqual([0, 2]);
  });

  it("单块高过一页：独占一页（溢出显示），后续块从下页起", () => {
    expect(planPageCuts([para(0, 300), para(300), para(340)], 100)).toEqual([0, 1]);
  });

  it("页尾孤立标题让给下页", () => {
    // 块 0、1、标题 恰好填满 100；标题不该孤悬页尾
    expect(planPageCuts([para(0), para(40), para(70, 30, true)], 100)).toEqual([0, 2]);
  });

  it("标题是本页首块时不让（本页只有它）", () => {
    expect(planPageCuts([para(0, 30, true), para(30, 200)], 100)).toEqual([0, 1]);
  });

  it("空列表不崩", () => {
    expect(planPageCuts([], 100)).toEqual([0]);
  });
});

describe("planTableRowCuts（超高表格按行切片规划）", () => {
  const rows = (bottoms: number[], spanEnd?: number) =>
    bottoms.map((bottom, i) => ({
      top: i === 0 ? 0 : bottoms[i - 1],
      bottom,
      rowSpanEnd: spanEnd !== undefined && i === 1 ? spanEnd : i,
    }));

  it("整表放得下：不切", () => {
    expect(planTableRowCuts(rows([30, 60, 90]), 100)).toEqual([0]);
  });

  it("按容量切：片高 = 片内末行底边 − 首行顶边", () => {
    // 行底边 30/60/90/120/150，容量 100：第 4 行（底 120）放不下 → 在下标 3 处切
    expect(planTableRowCuts(rows([30, 60, 90, 120, 150]), 100)).toEqual([0, 3]);
  });

  it("rowspan 跨切点的行组不在中间切（宁该片超高）", () => {
    // 无锁时切在 [0,2,4]；第 2 行（下标 1）跨到第 4 行（下标 3）→ 下标 2、3 前都不能切
    expect(planTableRowCuts(rows([20, 40, 60, 80, 100]), 50)).toEqual([0, 2, 4]);
    expect(planTableRowCuts(rows([20, 40, 60, 80, 100], 3), 50)).toEqual([0, 4]);
  });
});
