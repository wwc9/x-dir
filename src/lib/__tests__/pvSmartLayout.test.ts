// 智能布局纯函数回归（2026-12-19 用户需求「不留空窗格；窗格四角/四边可拖
// 拽调整尺寸邻居同步缩放；窗格数量根据预览内容确定 1-9 任意组合」）：布局
// 树操作铁律（AGENTS.md §2）——全部几何在 layoutTree.ts 纯函数层，本文件锁定
import { describe, expect, it } from "vitest";

import {
  applyEdgeDrag,
  applyMergedCornerDrag,
  applyMergedDrag,
  closePane,
  cornerIntersections,
  dfsPanes,
  dividerSegments,
  equalizeMerged,
  inheritPaneIds,
  mergedSegRange,
  mkPane,
  mkSplit,
  mergedCorners,
  mergedSegments,
  nodeRects,
  paneRects,
  smartTree,
  squeezeVictims,
  subtreeMinSpan,
  PV_PANE_MIN_H,
  PV_PANE_MIN_W,
  type LayoutNode,
} from "../layoutTree";

describe("smartTree（智能排列 canonical 树）", () => {
  const count = (n: number, wide: boolean) => dfsPanes(smartTree(n, wide, mkPane)).length;

  it("格数恒等于 n（1-9 任意组合，两朝向）——永无空窗格的不变式", () => {
    for (let n = 1; n <= 9; n++) {
      expect(count(n, true)).toBe(n);
      expect(count(n, false)).toBe(n);
    }
  });

  it("n 钳进 1-9 域", () => {
    expect(count(0, true)).toBe(1);
    expect(count(15, true)).toBe(9);
    expect(count(-3, false)).toBe(1);
  });

  it("经典档形：9 格横窗 = 三列并排、每列竖分 3 格", () => {
    const t9 = smartTree(9, true, mkPane);
    expect(dfsPanes(t9).length).toBe(9);
    if (t9.type === "split") {
      expect(t9.dir).toBe("horizontal");
      expect(t9.children.every((c) => c.type === "split" && c.children.length === 3)).toBe(true);
    }
  });

  it("5 格横竖两版形态不同（横窗行分割；竖窗列分割）", () => {
    const wide = smartTree(5, true, mkPane);
    const tall = smartTree(5, false, mkPane);
    expect(wide.type).toBe("split");
    expect(tall.type).toBe("split");
    if (wide.type === "split" && tall.type === "split") {
      expect(wide.dir).toBe("vertical");
      expect(tall.dir).toBe("horizontal");
    }
  });
});

describe("paneRects / nodeRects（密铺几何）", () => {
  it("窗格矩形零重叠零空隙：面积和 = 全窗", () => {
    const tree = smartTree(5, true, mkPane);
    const W = 1200;
    const H = 800;
    const rects = [...paneRects(tree, W, H).values()];
    const area = rects.reduce((a, r) => a + r.w * r.h, 0);
    expect(Math.round(area)).toBe(W * H);
  });

  it("5 格横窗上 2 下 3：上行 2 格各半宽 500、下行 3 格高 250", () => {
    const rects = [...paneRects(smartTree(5, true, mkPane), 1000, 500).values()];
    const tops = rects.filter((r) => r.y === 0);
    const bottoms = rects.filter((r) => r.y === 250);
    expect(tops.length).toBe(2);
    expect(bottoms.length).toBe(3);
    expect(bottoms.every((r) => Math.round(r.h) === 250)).toBe(true);
    expect(Math.round(tops[0].w)).toBe(500);
  });

  it("nodeRects 含 split 节点（拖拽热区需要 split 自身跨度）：2x2 = 3 个 split", () => {
    const all = nodeRects(smartTree(4, true, mkPane), 800, 600);
    const splits = [...all.keys()].filter((id) => id.startsWith("split-"));
    expect(splits.length).toBe(3);
  });
});

describe("mergedSegments（共线合并多主段线）", () => {
  it("2 格恰 1 条竖线（单归属）", () => {
    const segs = mergedSegments(smartTree(2, true, mkPane), 1000, 800);
    expect(segs.length).toBe(1);
    expect(segs[0].dir).toBe("v");
    expect(segs[0].owners.length).toBe(1);
    expect(segs[0].owners[0].total).toBe(1000);
  });

  it("2x2：1 竖线 + 1 合并横线（两行横段共线合并、双归属）；3x3：2 竖 + 2 合并横（各三归属）", () => {
    const t4 = smartTree(4, true, mkPane);
    const segs4 = mergedSegments(t4, 1000, 800);
    const v4 = segs4.filter((s) => s.dir === "v");
    const h4 = segs4.filter((s) => s.dir === "h");
    expect(v4.length).toBe(1);
    expect(h4.length).toBe(1);
    expect(h4[0].owners.length).toBe(2);
    expect(mergedCorners(t4, 1000, 800).length).toBe(1);

    const t9 = smartTree(9, true, mkPane);
    const segs9 = mergedSegments(t9, 1200, 900);
    expect(segs9.filter((s) => s.dir === "v").length).toBe(2);
    const h9 = segs9.filter((s) => s.dir === "h");
    expect(h9.length).toBe(2);
    expect(h9.every((s) => s.owners.length === 3)).toBe(true);
    expect(mergedCorners(t9, 1200, 900).length).toBe(4);
  });

  it("原始段与交点口径（保留供对照）：dividerSegments/cornerIntersections", () => {
    expect(dividerSegments(smartTree(2, true, mkPane), 1000, 800).length).toBe(1);
    expect(cornerIntersections(smartTree(4, true, mkPane), 1000, 800).length).toBe(2);
  });
});

describe("applyMergedDrag（线拖多归属同步缩放）", () => {
  const mergedRootV = (tree: LayoutNode, w: number, h: number) =>
    mergedSegments(tree, w, h).find((s) => s.dir === "v")!;

  it("2 格竖线：一侧增大另一侧等量减小，总量守恒 + 百分比写回", () => {
    const tree = smartTree(2, true, mkPane);
    const next = applyMergedDrag(tree, mergedRootV(tree, 1000, 800), 700);
    const rects = [...paneRects(next, 1000, 800).values()];
    expect(Math.round(rects[0].w)).toBe(700);
    expect(Math.round(rects[1].w)).toBe(1000 - 700);
    const split = next as unknown as { sizes?: number[] };
    expect(Math.round(split.sizes![0])).toBe(70);
  });

  it("钳制：拖到极限不小于最小格宽（邻居不缩破下限）", () => {
    const tree = smartTree(2, true, mkPane);
    const next = applyMergedDrag(tree, mergedRootV(tree, 1000, 800), 10);
    const rects = [...paneRects(next, 1000, 800).values()];
    expect(rects[0].w).toBeGreaterThanOrEqual(PV_PANE_MIN_W - 1);
    expect(rects[1].w).toBeGreaterThanOrEqual(PV_PANE_MIN_W - 1);
  });

  it("2x2 拖合并竖线：四个窗格左右列同步缩放，行高不变（最小格钳制内）", () => {
    const tree = smartTree(4, true, mkPane);
    const next = applyMergedDrag(tree, mergedRootV(tree, 1000, 800), 700);
    const rects = [...paneRects(next, 1000, 800).values()];
    expect(rects.every((r) => Math.round(r.h) === 400)).toBe(true);
    expect(rects.filter((r) => Math.round(r.w) === 700).length).toBe(2);
    expect(rects.filter((r) => Math.round(r.w) === 300).length).toBe(2);
  });

  it("3x3 拖合并横线：三行的该线全部随动（多归属联动）", () => {
    const tree = smartTree(9, true, mkPane);
    const h = mergedSegments(tree, 1200, 900).find((s) => s.dir === "h")!;
    expect(h.owners.length).toBe(3);
    const next = applyMergedDrag(tree, h, 200);
    const rects = [...paneRects(next, 1200, 900).values()];
    const rows = new Set(rects.map((r) => Math.round(r.y)));
    // 三行上缘 = 0 / 200 / 650（行高 200、500、550...按剩余高度分配）
    expect(rows.size).toBe(3);
    expect(rows.has(200)).toBe(true);
    // 密铺不变式
    expect(Math.round(rects.reduce((a, r) => a + r.w * r.h, 0))).toBe(1200 * 900);
  });

  it("subtreeMinSpan：叶 = 固定最小；2x2 根下限 = 两列（两行）最小和", () => {
    const leafPane = mkPane("");
    expect(subtreeMinSpan(leafPane, "x", 1000, 800)).toBe(PV_PANE_MIN_W);
    expect(subtreeMinSpan(leafPane, "y", 1000, 800)).toBe(PV_PANE_MIN_H);
    const t4 = smartTree(4, true, mkPane);
    expect(subtreeMinSpan(t4, "x", 1000, 800)).toBe(PV_PANE_MIN_W * 2);
    expect(subtreeMinSpan(t4, "y", 1000, 800)).toBe(PV_PANE_MIN_H * 2);
  });
});

describe("applyMergedCornerDrag（角拖两线随动）", () => {
  it("2x2 唯一交点拖 (700,500)：四格同时改写，密铺不变式保持", () => {
    const tree = smartTree(4, true, mkPane);
    const corner = mergedCorners(tree, 1000, 800)[0];
    expect(corner.x).toBe(500);
    expect(corner.y).toBe(400);
    const next = applyMergedCornerDrag(tree, corner.v, corner.h, 700, 500);
    const rects = [...paneRects(next, 1000, 800).values()];
    expect(rects.filter((r) => Math.round(r.w) === 700).length).toBe(2);
    expect(rects.filter((r) => Math.round(r.w) === 300).length).toBe(2);
    expect(rects.filter((r) => Math.round(r.h) === 500).length).toBe(2);
    expect(rects.filter((r) => Math.round(r.h) === 300).length).toBe(2);
    expect(Math.round(rects.reduce((a, r) => a + r.w * r.h, 0))).toBe(1000 * 800);
  });
});

describe("equalizeMerged（双击线均分）", () => {
  it("拖歪后双击复位：2x2 双归属横线均分两行", () => {
    const tree = smartTree(4, true, mkPane);
    const v = mergedSegments(tree, 1000, 800).find((s) => s.dir === "v")!;
    const dragged = applyEdgeDrag(tree, v.owners[0].splitId, v.owners[0].index, 300, 1000, 0, 0);
    const fixed = equalizeMerged(dragged, v);
    const rects = [...paneRects(fixed, 1000, 800).values()];
    expect(rects.every((r) => Math.round(r.w) === 500)).toBe(true);
  });
});

describe("squeezeVictims / mergedSegRange（拖到极限挤压消失，2026-12-19 用户需求「挤压消失的逻辑也要和文件窗格一致」）", () => {
  it("2 格竖线：正向拖左格被挤压、反向拖右格被挤压，span = 沿轴当前跨度", () => {
    const tree = smartTree(2, true, mkPane);
    const seg = mergedSegments(tree, 1000, 800).find((s) => s.dir === "v")!;
    const ids = dfsPanes(tree).map((p) => p.id);
    expect(squeezeVictims(tree, seg, 1, 1000, 800)).toEqual([{ id: ids[0], span: 500 }]);
    expect(squeezeVictims(tree, seg, -1, 1000, 800)).toEqual([{ id: ids[1], span: 500 }]);
    // 无位移方向入参不存在第三态：sign 仅 ±1（调用方保证），非贴线叶必排除
    expect(squeezeVictims(tree, seg, 1, 1000, 800).length).toBe(1);
  });

  it("3×3 合并横线（三归属）：正向拖 = 顶行三格一并被挤压（整行语义）、反向拖 = 中行三格", () => {
    const tree = smartTree(9, true, mkPane);
    const seg = mergedSegments(tree, 1200, 900).find((s) => s.dir === "h")!;
    expect(seg.owners.length).toBe(3);
    const down = squeezeVictims(tree, seg, 1, 1200, 900);
    expect(down.length).toBe(3);
    // h 线沿轴 = 纵向：span = 行高 300（三列同高）
    expect(down.every((v) => Math.round(v.span) === 300)).toBe(true);
    const rects = paneRects(tree, 1200, 900);
    const midIds = [...rects.entries()]
      .filter(([, r]) => Math.round(r.y) === 300)
      .map(([id]) => id)
      .sort();
    const up = squeezeVictims(tree, seg, -1, 1200, 900).map((v) => v.id).sort();
    expect(up).toEqual(midIds);
    // 顶行与中行无交集
    expect(up.some((id) => down.some((v) => v.id === id))).toBe(false);
  });

  it("gutter 空隙下线位居空隙中线：贴线叶命中、非相邻叶排除", () => {
    const tree = smartTree(2, true, mkPane);
    const seg = mergedSegments(tree, 1000, 800, 6).find((s) => s.dir === "v")!;
    const ids = dfsPanes(tree).map((p) => p.id);
    expect(squeezeVictims(tree, seg, 1, 1000, 800, 6).map((v) => v.id)).toEqual([ids[0]]);
    expect(squeezeVictims(tree, seg, -1, 1000, 800, 6).map((v) => v.id)).toEqual([ids[1]]);
  });

  it("mergedSegRange = 全部归属钳区间的交集（贴墙位）", () => {
    const two = mergedSegments(smartTree(2, true, mkPane), 1000, 800).find(
      (s) => s.dir === "v",
    )!;
    // 均分 500/500：左钳到最小格宽、右对称 → [220, 780]
    expect(mergedSegRange(two)).toEqual({ lo: PV_PANE_MIN_W, hi: 1000 - PV_PANE_MIN_W });
    const nine = mergedSegments(smartTree(9, true, mkPane), 1200, 900).find(
      (s) => s.dir === "h",
    )!;
    // 首条横线（y=300）三归属各自 [150, 600]：上侧行高 300 最小 150、下侧
    // 两行 600 最小和 300 → 交集同域（钳区间沿轴天然不对称）
    expect(mergedSegRange(nine)).toEqual({ lo: PV_PANE_MIN_H, hi: 600 });
  });

  it("挤压提交链路：整行受害格 closePane 逐格折叠 → 3×2，密铺不变式保持", () => {
    const tree = smartTree(9, true, mkPane);
    const seg = mergedSegments(tree, 1200, 900).find((s) => s.dir === "h")!;
    const victims = squeezeVictims(tree, seg, 1, 1200, 900).map((v) => v.id);
    let next = tree;
    for (const id of victims) next = closePane(next, id);
    expect(dfsPanes(next).length).toBe(6);
    const rects = [...paneRects(next, 1200, 900).values()];
    expect(Math.round(rects.reduce((a, r) => a + r.w * r.h, 0))).toBe(1200 * 900);
  });
});

describe("inheritPaneIds（追加填充 id 继承，2026-12-19 连续空格方案 2）", () => {
  it("按路径继承旧格 id：React key 不变 → 已显示格不重挂；新格保留新 id", () => {
    // 旧 [a.txt | b.txt] → 新三格（+c.txt）：a/b 路径继承旧 id，新路径用新 id
    const old = mkSplit("horizontal", [mkPane("C:\\a.txt"), mkPane("C:\\b.txt")]);
    const [oldA, oldB] = dfsPanes(old).map((p) => p.id);
    const oldIdsByPath = new Map(dfsPanes(old).map((p) => [p.tabs[0].path, p.id]));
    const next = inheritPaneIds(
      mkSplit("horizontal", [mkPane("C:\\a.txt"), mkPane("C:\\b.txt"), mkPane("C:\\c.txt")]),
      oldIdsByPath,
    );
    const panes = dfsPanes(next);
    expect(panes.map((p) => p.id)).toContain(oldA);
    expect(panes.map((p) => p.id)).toContain(oldB);
    const newOnes = panes.filter((p) => p.id !== oldA && p.id !== oldB);
    expect(newOnes.length).toBe(1);
    // id 全局唯一
    expect(new Set(panes.map((p) => p.id)).size).toBe(3);
  });

  it("旧树同路径多格退化场景：继承 id 只落第一处，后者保留新 id（不撞车）", () => {
    // 旧树两个格同路径（cycle 可构造的退化态）
    const samePath = "C:\same.txt";
    const old = mkSplit("horizontal", [
      { ...mkPane(samePath) },
      { ...mkPane(samePath) },
    ]);
    const ids = dfsPanes(old).map((p) => p.id);
    const idsByPath = new Map([[samePath, ids[0]]]);
    const next = inheritPaneIds(mkSplit("horizontal", [{ ...mkPane(samePath) }, { ...mkPane(samePath) }]), idsByPath);
    const nextIds = dfsPanes(next).map((p) => p.id);
    expect(nextIds[0]).toBe(ids[0]);
    expect(nextIds[1]).not.toBe(ids[0]);
    expect(new Set(nextIds).size).toBe(2);
  });
});
