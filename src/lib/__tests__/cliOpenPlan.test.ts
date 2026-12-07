// CLI 打开编排纯函数（cliOpenPlan.ts）行为锁定：--select 父目录分组（同父合并
// 多选、跨父各一标签、保持首次出现顺序）与位置路径窗格分配（左/右、单窗格并入）。
import { describe, expect, it } from "vitest";

import { assignPaneTargets, groupByParent } from "../cliOpenPlan";

describe("groupByParent（--select → 标签计划）", () => {
  it("同父目录合并为一个标签多选", () => {
    const plans = groupByParent(["D:\\Photos\\a.jpg", "D:\\Photos\\b.jpg"]);
    expect(plans).toEqual([{ parent: "D:\\Photos", items: ["D:\\Photos\\a.jpg", "D:\\Photos\\b.jpg"] }]);
  });

  it("不同父目录各一标签，按首次出现顺序", () => {
    const plans = groupByParent([
      "D:\\Photos\\a.jpg",
      "D:\\Docs\\x.pdf",
      "D:\\Photos\\b.jpg",
      "E:\\mix\\c.png",
    ]);
    expect(plans.map((p) => p.parent)).toEqual(["D:\\Photos", "D:\\Docs", "E:\\mix"]);
    expect(plans[0].items).toEqual(["D:\\Photos\\a.jpg", "D:\\Photos\\b.jpg"]);
    expect(plans[1].items).toEqual(["D:\\Docs\\x.pdf"]);
  });

  it("无父目录的极端目标回落自身（盘根当作目录打开）", () => {
    const plans = groupByParent(["D:\\"]);
    expect(plans).toEqual([{ parent: "D:\\", items: ["D:\\"] }]);
  });

  it("空输入 = 空计划", () => {
    expect(groupByParent([])).toEqual([]);
  });
});

describe("assignPaneTargets（位置路径 → 窗格分配）", () => {
  it("第 1 个左窗格、第 2 个右窗格", () => {
    expect(assignPaneTargets(["C:\\a", "D:\\b"], ["left", "right"])).toEqual([
      { paneId: "left", path: "C:\\a" },
      { paneId: "right", path: "D:\\b" },
    ]);
  });

  it("单窗格布局：两个路径并入唯一窗格", () => {
    expect(assignPaneTargets(["C:\\a", "D:\\b"], ["only"])).toEqual([
      { paneId: "only", path: "C:\\a" },
      { paneId: "only", path: "D:\\b" },
    ]);
  });

  it("空窗格列表回落空串（调用方上游已挡空树）", () => {
    expect(assignPaneTargets(["C:\\a"], [])).toEqual([{ paneId: "", path: "C:\\a" }]);
  });
});
