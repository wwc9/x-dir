import { describe, expect, it } from "vitest";

import { PV_MAX_PANES, planFill } from "./previewLayout";

describe("预览界面填充计划 planFill", () => {
  const panes = (...paths: string[]) => paths;

  it("命中已在格：聚焦该格不重复开（fresh 为空不扩格）", () => {
    const plan = planFill(panes("a.png", "b.txt"), ["b.txt"], 0);
    expect(plan.focusPath).toBe("b.txt");
    expect(plan.preset).toBeNull();
    expect(plan.assignments).toEqual(["a.png", "b.txt"]);
    expect(plan.truncated).toBe(0);
  });

  it("新文件优先填空格", () => {
    const plan = planFill(panes("a.png", "", "c.md"), ["z.zip"], 0);
    expect(plan.preset).toBeNull();
    expect(plan.assignments).toEqual(["a.png", "z.zip", "c.md"]);
    expect(plan.focusPath).toBeNull();
  });

  it("空格耗尽：从活动格起顺延替换现有内容", () => {
    const plan = planFill(panes("a.png", "b.txt", "c.md"), ["x.x", "y.y"], 1);
    expect(plan.preset).toBeNull();
    // 活动格 index=1 起替换：b.txt→x.x、c.md→y.y，a.png 保留
    expect(plan.assignments).toEqual(["a.png", "x.x", "y.y"]);
  });

  it("命中超当前格数：扩格到能容纳的预设并按命中填满", () => {
    const plan = planFill(panes("a.png", "b.txt"), ["x.x", "y.y", "z.z"], 0);
    expect(plan.preset).toBe("1x3");
    expect(plan.targetCount).toBe(3);
    expect(plan.assignments).toEqual(["x.x", "y.y", "z.z"]);
  });

  it("扩格档位映射：5 命中 → 2x3（6 格，余格留空）", () => {
    const plan = planFill(panes("a.png"), ["1", "2", "3", "4", "5"], 0);
    expect(plan.preset).toBe("2x3");
    expect(plan.targetCount).toBe(6);
    expect(plan.assignments).toEqual(["1", "2", "3", "4", "5", ""]);
  });

  it("超 9 截断：12 命中只留前 9 个（3x3）+ truncated 计数", () => {
    const hits = Array.from({ length: 12 }, (_, i) => `f${i}`);
    const plan = planFill(panes(), hits, 0);
    expect(plan.preset).toBe("3x3");
    expect(plan.assignments).toEqual(hits.slice(0, 9));
    expect(plan.truncated).toBe(3);
    expect(plan.assignments.length).toBe(PV_MAX_PANES);
  });

  it("命中数少于格数：布局保持不缩格", () => {
    const plan = planFill(panes("a.png", "b.txt", "c.md", "d.md"), ["x.x"], 0);
    expect(plan.preset).toBeNull();
    expect(plan.assignments).toEqual(["x.x", "b.txt", "c.md", "d.md"]);
  });
});
