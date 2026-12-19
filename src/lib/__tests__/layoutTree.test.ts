import { describe, expect, it } from "vitest";

import {
  applyPreset,
  closePane,
  clampRatio,
  crossPoints,
  dfsPanes,
  expandAxisSegs,
  mergeAxisSegs,
  movePaneBeside,
  mkPane,
  mkSplit,
  mkTab,
  nodeRects,
  dividerSegments,
  moveTab,
  paneIds,
  reorderTab,
  mergedLinePos,
  mergedSegments,
  applyMergedDrag,
  sepShift,
  squeezeVictims,
  setPaneColWidths,
  setPanePvDock,
  setPanePvDockW,
  setRatio,
  setSizes,
  splitPane,
  squeezeVictimIndex,
  swapPanes,
  treeDividers,
  updatePane,
  type LayoutNode,
  type SplitNode,
  type PaneNode,
  type Preset,
} from "../layoutTree";
import { THIS_PC } from "../ipc";

describe("swapPanes", () => {
  it("互换 tabs/activeTab，窗格 id 与几何位置不动", () => {
    let tree: LayoutNode = applyPreset(mkPane("C:\\"), "1x2");
    const [a, b] = dfsPanes(tree);
    tree = updatePane(tree, a.id, (p) => ({
      ...p,
      tabs: [mkTab("C:\\left-1"), mkTab("C:\\left-2")],
      activeTab: 1,
    }));
    tree = updatePane(tree, b.id, (p) => ({
      ...p,
      tabs: [mkTab("E:\\right")],
      activeTab: 0,
    }));
    const before = dfsPanes(tree);

    const next = swapPanes(tree, a.id, b.id);

    const after = dfsPanes(next);
    expect(after.map((p) => p.id)).toEqual(before.map((p) => p.id)); // id 与位置不动
    expect(after[0].tabs.map((t) => t.path)).toEqual(["E:\\right"]); // 内容互换
    expect(after[1].tabs.map((t) => t.path)).toEqual(["C:\\left-1", "C:\\left-2"]);
    expect(after[1].activeTab).toBe(1); // 激活态随 tabs 一起走
    expect(tree.type !== "pane" && before[0].tabs[0].path === "C:\\left-1").toBe(true); // 原树不被修改
  });

  it("同 id / 窗格不存在时返回原树", () => {
    const tree = applyPreset(mkPane("C:\\"), "1x2");
    const [a] = dfsPanes(tree);
    expect(swapPanes(tree, a.id, a.id)).toBe(tree);
    expect(swapPanes(tree, a.id, "pane-nope")).toBe(tree);
  });

  it("停靠预览栏随窗格内容交换（2026-12-12 用户需求：窗格拖到其他位置预览跟着走）", () => {
    let tree: LayoutNode = applyPreset(mkPane("C:\\"), "1x2");
    const [a, b] = dfsPanes(tree);
    tree = updatePane(tree, a.id, (p) => ({ ...p, pvDock: true, pvDockW: 420 }));
    tree = updatePane(tree, b.id, (p) => ({ ...p, tabs: [mkTab("E:\right")] }));
    const next = swapPanes(tree, a.id, b.id);
    const after = dfsPanes(next);
    // 内容到 b 位，停靠栏开关与宽度跟着到 b 位；a 位回落未开启
    expect(after[1].pvDock).toBe(true);
    expect(after[1].pvDockW).toBe(420);
    expect(after[0].pvDock).toBeUndefined();
    expect(after[0].pvDockW).toBeUndefined();
  });

  it("双窗格都开着停靠栏 = 两条停靠栏各自随内容对调", () => {
    let tree: LayoutNode = applyPreset(mkPane("C:\\"), "1x2");
    const [a, b] = dfsPanes(tree);
    tree = updatePane(tree, a.id, (p) => ({ ...p, pvDock: true, pvDockW: 300 }));
    tree = updatePane(tree, b.id, (p) => ({ ...p, pvDock: true, pvDockW: 480 }));
    const after = dfsPanes(swapPanes(tree, a.id, b.id));
    expect(after[0].pvDock).toBe(true);
    expect(after[0].pvDockW).toBe(480);
    expect(after[1].pvDock).toBe(true);
    expect(after[1].pvDockW).toBe(300);
  });
});

describe("splitPane", () => {
  it("叶原位替换为 split，新窗格继承路径，原树不被修改", () => {
    const tree = mkPane("C:\\Work");
    const snapshot = JSON.stringify(tree);
    const next = splitPane(tree, tree.id, "horizontal");

    expect(tree.type).toBe("pane");
    expect(JSON.stringify(tree)).toBe(snapshot);
    expect(next.type).toBe("split");
    const panes = dfsPanes(next);
    expect(panes).toHaveLength(2);
    expect(panes[0].tabs[0].path).toBe("C:\\Work");
    expect(panes[1].tabs[0].path).toBe("C:\\Work");
  });

  it("嵌套窗格分裂后总数正确", () => {
    const tree = applyPreset(mkPane("C:\\"), "2x2");
    const target = dfsPanes(tree)[1];
    const next = splitPane(tree, target.id, "vertical");
    expect(dfsPanes(next)).toHaveLength(5);
  });
});

describe("closePane", () => {
  it("移除窗格且树折叠", () => {
    let tree: LayoutNode = applyPreset(mkPane("C:\\a"), "1x2");
    expect(dfsPanes(tree)).toHaveLength(2);
    tree = closePane(tree, dfsPanes(tree)[0].id);
    expect(tree.type).toBe("pane");
    expect(dfsPanes(tree)).toHaveLength(1);
  });

  it("深层折叠：split 只剩一个子时上提", () => {
    let tree: LayoutNode = applyPreset(mkPane("C:\\"), "2x2");
    const panes = dfsPanes(tree);
    tree = closePane(tree, panes[0].id);
    tree = closePane(tree, dfsPanes(tree)[0].id);
    expect(dfsPanes(tree)).toHaveLength(2);
  });

  it("根唯一窗格时关闭为无操作", () => {
    const tree = mkPane("C:\\");
    const next = closePane(tree, tree.id);
    expect(next).toBe(tree);
  });
});

describe("ratio / sizes", () => {
  it("ratio 钳制 0.15~0.85", () => {
    expect(clampRatio(0.01)).toBe(0.15);
    expect(clampRatio(0.99)).toBe(0.85);
    expect(clampRatio(0.5)).toBe(0.5);
  });

  it("squeezeVictimIndex：分割线拖到极限的被挤压邻居选取（2026-12-08）", () => {
    // 约定同渲染：sepIndex i 的分割线位于 children[i-1] 与 children[i] 之间
    //（i ∈ 1..k-1）；delta 正 = 分割线右/下移 → 挤 children[i]，负 = 挤 children[i-1]
    expect(squeezeVictimIndex(3, 1, 5)).toBe(1);
    expect(squeezeVictimIndex(3, 1, -5)).toBe(0);
    expect(squeezeVictimIndex(3, 2, 5)).toBe(2);
    expect(squeezeVictimIndex(3, 2, -5)).toBe(1);
    // 越界防御：首道分割线（i=0 不存在于 UI）左移无左邻
    expect(squeezeVictimIndex(3, 0, -5)).toBeNull();
    expect(squeezeVictimIndex(2, 1, 5)).toBe(1);
    expect(squeezeVictimIndex(2, 1, -5)).toBe(0);
    // 无位移 / 单孩子组
    expect(squeezeVictimIndex(3, 1, 0)).toBeNull();
    expect(squeezeVictimIndex(1, 0, 5)).toBeNull();
  });

  it("setRatio / setSizes 只命中目标 split", () => {
    const tree = applyPreset(mkPane("C:\\"), "2x2");
    const root = tree as Extract<LayoutNode, { type: "split" }>;

    const next = setRatio(tree, root.id, 0.9);
    expect((next as Extract<LayoutNode, { type: "split" }>).ratio).toBe(0.85);

    const next2 = setSizes(tree, root.id, [70, 30]);
    expect(
      (next2 as Extract<LayoutNode, { type: "split" }>).sizes,
    ).toEqual([70, 30]);
  });

  it("行主序：setSizes 只命中所在行组，不跨行", () => {
    const tree = applyPreset(mkPane("C:\\"), "2x2");
    const root = tree as Extract<LayoutNode, { type: "split" }>;
    const [row0] = root.children as unknown as [
      { id: string },
      { id: string; sizes?: number[] },
    ];
    const next = setSizes(tree, row0.id, [70, 30]);
    const nRoot = next as Extract<LayoutNode, { type: "split" }>;
    const [n0, n1] = nRoot.children as unknown as [
      { sizes?: number[] },
      { sizes?: number[] },
    ];
    expect(n0.sizes).toEqual([70, 30]);
    expect(n1.sizes).toBeUndefined(); // 另一行不受影响
  });
});

describe("applyPreset（行主序便签网格）", () => {
  it("2x2：根纵向两行，每行横向两格", () => {
    const tree = applyPreset(mkPane("C:\\"), "2x2");
    expect(tree.type).toBe("split");
    expect((tree as Extract<LayoutNode, { type: "split" }>).dir).toBe(
      "vertical",
    );
    expect(dfsPanes(tree)).toHaveLength(4);
  });

  it("按 DFS 序复用现有路径，不足补“此电脑”", () => {
    let tree: LayoutNode = mkPane("C:\\A1");
    tree = splitPane(tree, dfsPanes(tree)[0].id, "horizontal");
    tree = splitPane(tree, dfsPanes(tree)[1].id, "horizontal");
    const seeded = updatePane(tree, dfsPanes(tree)[0].id, (p) => ({
      ...p,
      tabs: p.tabs.map((t) => ({ ...t, path: "C:\\A1" })),
    }));
    const next = applyPreset(seeded, "2x2");
    const panes = dfsPanes(next);
    expect(panes).toHaveLength(4);
    expect(panes[0].tabs[0].path).toBe("C:\\A1");
    expect(panes[3].tabs[0].path).toBe(THIS_PC);
  });

  it("混合预设 1+2：上 1 格 + 下 2 格", () => {
    const tree = applyPreset(mkPane("C:\\"), "1+2");
    expect(tree.type).toBe("split");
    expect((tree as Extract<LayoutNode, { type: "split" }>).dir).toBe(
      "vertical",
    );
    const rows = (tree as Extract<LayoutNode, { type: "split" }>)
      .children as unknown as [LayoutNode, LayoutNode];
    expect(dfsPanes(rows[0])).toHaveLength(1);
    expect(dfsPanes(rows[1])).toHaveLength(2);
  });

  it("混合预设 2+1：上 2 格 + 下 1 格", () => {
    const tree = applyPreset(mkPane("C:\\"), "2+1");
    const rows = (tree as Extract<LayoutNode, { type: "split" }>)
      .children as unknown as [LayoutNode, LayoutNode];
    expect(dfsPanes(rows[0])).toHaveLength(2);
    expect(dfsPanes(rows[1])).toHaveLength(1);
  });

  it("三联预设 3x1 / 1x3", () => {
    expect(dfsPanes(applyPreset(mkPane("C:\\"), "3x1"))).toHaveLength(3);
    expect(dfsPanes(applyPreset(mkPane("C:\\"), "1x3"))).toHaveLength(3);
  });

  it("2x3 预设共 6 格且 id 唯一", () => {
    const next = applyPreset(mkPane("C:\\"), "2x3");
    expect(dfsPanes(next)).toHaveLength(6);
    expect(paneIds(next).length).toBe(6);
  });

  it("六宫格·横 3x2：根纵向三行，每行两格", () => {
    const tree = applyPreset(mkPane("C:\\"), "3x2");
    const root = tree as Extract<LayoutNode, { type: "split" }>;
    expect(root.dir).toBe("vertical");
    expect(root.children).toHaveLength(3);
    expect(root.children.map((r) => dfsPanes(r).length)).toEqual([2, 2, 2]);
  });

  it("顶栏 + 双侧栏 1+3：上 1 行 + 下 3 栏，根占比 1:3", () => {
    const tree = applyPreset(mkPane("C:\\"), "1+3");
    const root = tree as Extract<LayoutNode, { type: "split" }>;
    expect(root.dir).toBe("vertical");
    expect(root.children.map((r) => dfsPanes(r).length)).toEqual([1, 3]);
    expect(root.sizes![0]).toBeCloseTo(25, 5);
    expect(root.sizes![1]).toBeCloseTo(75, 5);
  });

  it("左侧栏 1|2 / 右侧栏 2|1：根横向，权重归一化为百分比", () => {
    const left = applyPreset(mkPane("C:\\"), "1|2");
    const lRoot = left as Extract<LayoutNode, { type: "split" }>;
    expect(lRoot.dir).toBe("horizontal");
    expect(lRoot.children.map((c) => dfsPanes(c).length)).toEqual([1, 2]);
    expect(lRoot.sizes![0]).toBeCloseTo(100 / 3, 5);
    expect(lRoot.sizes![1]).toBeCloseTo(200 / 3, 5);

    const right = applyPreset(mkPane("C:\\"), "2|1");
    const rRoot = right as Extract<LayoutNode, { type: "split" }>;
    expect(rRoot.dir).toBe("horizontal");
    expect(rRoot.children.map((c) => dfsPanes(c).length)).toEqual([2, 1]);
    expect(rRoot.sizes![0]).toBeCloseTo(200 / 3, 5);
    expect(rRoot.sizes![1]).toBeCloseTo(100 / 3, 5);
  });

  it("便当 bento-t / bento-l：结构同 2+1、1|2 但根均分（无 sizes）", () => {
    const top = applyPreset(mkPane("C:\\"), "bento-t");
    const tRoot = top as Extract<LayoutNode, { type: "split" }>;
    expect(tRoot.dir).toBe("vertical");
    expect(tRoot.children.map((r) => dfsPanes(r).length)).toEqual([2, 1]);
    expect(tRoot.sizes).toBeUndefined();

    const side = applyPreset(mkPane("C:\\"), "bento-l");
    const sRoot = side as Extract<LayoutNode, { type: "split" }>;
    expect(sRoot.dir).toBe("horizontal");
    expect(sRoot.children.map((c) => dfsPanes(c).length)).toEqual([1, 2]);
    expect(sRoot.sizes).toBeUndefined();
  });

  it("全部 16 种预设均可构建且窗格数正确", () => {
    const counts: Record<Preset, number> = {
      "1x1": 1,
      "1x2": 2,
      "2x1": 2,
      "1x3": 3,
      "3x1": 3,
      "2x2": 4,
      "2x3": 6,
      "3x2": 6,
      "3x3": 9,
      "1+2": 3,
      "2+1": 3,
      "1+3": 4,
      "1|2": 3,
      "2|1": 3,
      "bento-t": 3,
      "bento-l": 3,
    };
    for (const [p, n] of Object.entries(counts)) {
      expect(dfsPanes(applyPreset(mkPane("C:\\"), p as Preset))).toHaveLength(n);
    }
  });
});

describe("treeDividers（缩略图描线几何）", () => {
  const split = (n: LayoutNode) => n as Extract<LayoutNode, { type: "split" }>;

  it("单格无线段；两栏 1x2 有一条垂直中线（x.5 对齐）", () => {
    expect(treeDividers(mkPane("C:\\"), 24)).toEqual([]);
    const lines = treeDividers(applyPreset(mkPane("C:\\"), "1x2"), 24);
    // 内区 [1, 23]，切口相对内区 = round(22/2) = 11，线画在 1 + 11 + 0.5
    expect(lines).toEqual([[12.5, 1, 12.5, 23]]);
  });

  it("四宫格 2x2：十字形 = 上行、下行两条竖线段 + 一条横线，共线于中线", () => {
    const lines = treeDividers(applyPreset(mkPane("C:\\"), "2x2"), 24);
    const verticals = lines.filter(([x1, , x2]) => x1 === x2);
    const horizontals = lines.filter(([x1, , x2]) => x1 !== x2);
    // 竖分发生在每行内部：两行各一条线段，x 共线于 12.5
    expect(verticals).toEqual([
      [12.5, 1, 12.5, 12],
      [12.5, 13, 12.5, 23],
    ]);
    expect(horizontals).toEqual([[1, 12.5, 23, 12.5]]);
  });

  it("按 sizes 还原真实比例（1+2 顶栏占 1/3）", () => {
    const tree = applyPreset(mkPane("C:\\"), "1+2");
    expect(split(tree).sizes).toBeDefined();
    const lines = treeDividers(tree, 24);
    const [hLine] = lines.filter(([x1, , x2]) => x1 !== x2);
    // 切口 = 1 + round(22 × 1/3) = 8，线画在 8.5
    expect(hLine[1]).toBe(8.5);
  });

  it("任意树 / 任意尺寸：横切轴半整数对齐，延伸轴整数且都在内区", () => {
    for (const p of [
      "1x1", "2x1", "1x2", "3x1", "1x3", "2x2", "2x3", "3x2", "3x3",
      "1+2", "2+1", "1+3", "1|2", "2|1", "bento-t", "bento-l",
    ] as Preset[]) {
      for (const size of [18, 24, 28, 64]) {
        for (const [x1, y1, x2, y2] of treeDividers(applyPreset(mkPane("C:\\"), p), size)) {
          const inRange = (v: number) => v >= 1 && v <= size - 1;
          if (x1 === x2) {
            // 垂直线：x 半整数，y 整数端点
            expect(x1 % 1).toBe(0.5);
            expect(Number.isInteger(y1)).toBe(true);
            expect(Number.isInteger(y2)).toBe(true);
            expect(y1).toBeLessThan(y2);
          } else {
            expect(y1 % 1).toBe(0.5);
            expect(Number.isInteger(x1)).toBe(true);
            expect(Number.isInteger(x2)).toBe(true);
            expect(x1).toBeLessThan(x2);
          }
          for (const v of [x1, y1, x2, y2]) expect(inRange(v)).toBe(true);
        }
      }
    }
  });

  it("极小尺寸不产生越界线段（钳制兜底）", () => {
    const lines = treeDividers(applyPreset(mkPane("C:\\"), "3x3"), 8);
    for (const [x1, y1, x2, y2] of lines) {
      expect(x1).toBeGreaterThanOrEqual(1);
      expect(x2).toBeLessThanOrEqual(7);
      expect(y1).toBeGreaterThanOrEqual(1);
      expect(y2).toBeLessThanOrEqual(7);
    }
  });
});

describe("updatePane", () => {
  it("不可变更新", () => {
    const tree = applyPreset(mkPane("C:\\"), "2x2");
    const target = dfsPanes(tree)[2];
    const next = updatePane(tree, target.id, (p) => ({
      ...p,
      tabs: [...p.tabs, { id: "t9", path: "D:\\" }],
    }));
    expect(dfsPanes(tree).find((p) => p.id === target.id)!.tabs).toHaveLength(1);
    expect(dfsPanes(next).find((p) => p.id === target.id)!.tabs).toHaveLength(2);
  });
});

describe("moveTab（V2 标签跨窗格拖动）", () => {
  function seed(): { tree: LayoutNode; from: PaneNode; to: PaneNode } {
    const tree = applyPreset(mkPane("C:\\"), "1x2");
    const [from, to] = dfsPanes(tree);
    // from 窗格三个标签
    return {
      tree: updatePane(tree, from.id, (p) => ({
        ...p,
        tabs: [mkTab("C:\\a"), mkTab("C:\\b"), mkTab("C:\\c")],
        activeTab: 2,
      })),
      from,
      to,
    };
  }

  it("移动中间标签：源表移除、目标表追加并激活", () => {
    const { tree, from, to } = seed();
    const moving = dfsPanes(tree).find((p) => p.id === from.id)!.tabs[1];
    const next = moveTab(tree, from.id, 1, to.id);
    const src = dfsPanes(next).find((p) => p.id === from.id)!;
    const dst = dfsPanes(next).find((p) => p.id === to.id)!;
    expect(src.tabs.map((t) => t.path)).toEqual(["C:\\a", "C:\\c"]);
    expect(src.activeTab).toBe(1); // 钳制到有效范围
    expect(dst.tabs).toHaveLength(2);
    expect(dst.tabs[1].id).toBe(moving.id); // 标签 id 不变（历史栈随之带走）
    expect(dst.activeTab).toBe(1);
  });

  it("移动激活标签后源激活索引钳制", () => {
    const { tree, from, to } = seed(); // activeTab = 2
    const next = moveTab(tree, from.id, 2, to.id);
    const src = dfsPanes(next).find((p) => p.id === from.id)!;
    expect(src.tabs).toHaveLength(2);
    expect(src.activeTab).toBe(1);
  });

  it("移动激活标签左侧的标签：原活动标签保持激活（索引同步减一，2026-11-19 回归）", () => {
    // [a, b, c] 激活 b(1)，把 a(0) 拖走：b 左移到 0，活动焦点必须还是 b——
    // 旧实现只做上界钳制得 min(1,1)=1，活动焦点跳到右侧相邻标签 c
    const { tree: t0, from, to } = seed();
    const tree = updatePane(t0, from.id, (p) => ({ ...p, activeTab: 1 }));
    const next = moveTab(tree, from.id, 0, to.id);
    const src = dfsPanes(next).find((p) => p.id === from.id)!;
    expect(src.tabs.map((t) => t.path)).toEqual(["C:\\b", "C:\\c"]);
    expect(src.activeTab).toBe(0); // b（原索引 1 − 1）
  });

  it("移动激活标签右侧的标签：活动索引不动", () => {
    const { tree, from, to } = seed(); // activeTab = 2 (c)
    const next = moveTab(tree, from.id, 0, to.id); // 拖走 a
    const src = dfsPanes(next).find((p) => p.id === from.id)!;
    expect(src.activeTab).toBe(1); // c（原索引 2 − 1）
  });

  it("同窗格 / 源仅剩一个标签 / 越界索引 均为无操作", () => {
    const { tree, from, to } = seed();
    expect(moveTab(tree, from.id, 0, from.id)).toBe(tree);
    expect(moveTab(tree, to.id, 0, to.id)).toBe(tree); // 目标单标签窗格
    expect(moveTab(tree, from.id, 9, to.id)).toBe(tree); // 越界
    const single = mkPane("C:\\solo");
    expect(moveTab(single, single.id, 0, to.id)).toBe(single);
  });
});

describe("setPaneColWidths（窗格级列宽）", () => {
  it("只改目标窗格，其余窗格保持无 colWidths（独立不联动）", () => {
    const tree = applyPreset(mkPane("C:\\"), "1x2");
    const [a] = dfsPanes(tree);
    const cols = { name: 300, status: 1, mtime: 140, type: 120, size: 90, loc: 180 };
    const next = setPaneColWidths(tree, a.id, cols);
    const [na, nb] = dfsPanes(next);
    expect(na.colWidths).toEqual(cols);
    expect(nb.colWidths).toBeUndefined();
    expect(dfsPanes(tree)[0].colWidths).toBeUndefined(); // 原树不可变
  });

  it("窗格不存在时原引用返回", () => {
    const tree = mkPane("C:\\");
    expect(
      setPaneColWidths(tree, "nope", { name: 1, status: 1, mtime: 1, type: 1, size: 1, loc: 1 }),
    ).toBe(tree);
  });
});

describe("setPanePvDock（窗格级预览停靠栏开关，2026-12-07）", () => {
  it("只改目标窗格，其余窗格保持无 pvDock（独立不联动）；原树不可变", () => {
    const tree = applyPreset(mkPane("C:\\"), "1x2");
    const [a] = dfsPanes(tree);
    const next = setPanePvDock(tree, a.id, true);
    const [na, nb] = dfsPanes(next);
    expect(na.pvDock).toBe(true);
    expect(nb.pvDock).toBeUndefined();
    expect(dfsPanes(tree)[0].pvDock).toBeUndefined(); // 原树不被修改
  });

  it("开/关往返与同值写入：同值返回原窗格引用（不触发多余重渲染）", () => {
    const tree = mkPane("C:\\");
    const a = dfsPanes(tree)[0];
    const opened = setPanePvDock(tree, a.id, true);
    expect(dfsPanes(opened)[0].pvDock).toBe(true);
    const same = setPanePvDock(opened, a.id, true);
    expect(dfsPanes(same)[0]).toBe(dfsPanes(opened)[0]);
    const closed = setPanePvDock(opened, a.id, false);
    expect(dfsPanes(closed)[0].pvDock).toBe(false); // 显式 false 落盘（非删除键）
  });

  it("窗格不存在时原引用返回", () => {
    const tree = mkPane("C:\\");
    expect(setPanePvDock(tree, "nope", true)).toBe(tree);
  });
});

describe("setPanePvDockW（窗格级预览停靠栏宽，2026-12-07）", () => {
  it("只改目标窗格，其余窗格保持无 pvDockW（每窗格独立）；原树不可变", () => {
    const tree = applyPreset(mkPane("C:\\"), "1x2");
    const [a] = dfsPanes(tree);
    const next = setPanePvDockW(tree, a.id, 420);
    const [na, nb] = dfsPanes(next);
    expect(na.pvDockW).toBe(420);
    expect(nb.pvDockW).toBeUndefined();
    expect(dfsPanes(tree)[0].pvDockW).toBeUndefined(); // 原树不被修改
  });

  it("覆写与同值写入：同值返回原窗格引用", () => {
    const tree = mkPane("C:\\");
    const a = dfsPanes(tree)[0];
    const w1 = setPanePvDockW(tree, a.id, 300);
    expect(dfsPanes(w1)[0].pvDockW).toBe(300);
    const w2 = setPanePvDockW(w1, a.id, 480); // 拖拽覆写
    expect(dfsPanes(w2)[0].pvDockW).toBe(480);
    const same = setPanePvDockW(w2, a.id, 480);
    expect(dfsPanes(same)[0]).toBe(dfsPanes(w2)[0]);
  });

  it("窗格不存在时原引用返回", () => {
    const tree = mkPane("C:\\");
    expect(setPanePvDockW(tree, "nope", 300)).toBe(tree);
  });
});


describe("reorderTab（窗格内标签指针拖拽重排，2026-11-27）", () => {
  function seed3() {
    const tree = mkPane("C:\\");
    const pane = dfsPanes(tree)[0];
    return updatePane(tree, pane.id, (p) => ({
      ...p,
      tabs: [mkTab("C:\a"), mkTab("C:\b"), mkTab("C:\c")],
      activeTab: 0,
    }));
  }
  const names = (t: LayoutNode, paneId: string) =>
    dfsPanes(t).find((p) => p.id === paneId)!.tabs.map((x) => x.path);

  it("后往前移：拔出插入，其余相对顺序不变", () => {
    const tree = seed3();
    const id = dfsPanes(tree)[0].id;
    const next = reorderTab(tree, id, 2, 0);
    expect(names(next, id)).toEqual(["C:\c", "C:\a", "C:\b"]);
  });

  it("往前往后移：插入位语义（拔出后索引回落）", () => {
    const tree = seed3();
    const id = dfsPanes(tree)[0].id;
    const next = reorderTab(tree, id, 0, 2);
    expect(names(next, id)).toEqual(["C:\b", "C:\c", "C:\a"]);
  });

  it("拖动活动标签：激活随其落位", () => {
    const tree = seed3();
    const id = dfsPanes(tree)[0].id;
    const next = reorderTab(tree, id, 0, 2);
    expect(dfsPanes(next).find((p) => p.id === id)!.activeTab).toBe(2);
  });

  it("拖动非活动标签：原活动焦点索引按拔出/插入偏移修正不漂移", () => {
    let tree = seed3();
    const id = dfsPanes(tree)[0].id;
    tree = updatePane(tree, id, (p) => ({ ...p, activeTab: 1 }));
    // 把 0 拖到 2：活动标签(1)在拔出位右侧且插入位越过它 → 左移一位
    const next = reorderTab(tree, id, 0, 2);
    expect(dfsPanes(next).find((p) => p.id === id)!.activeTab).toBe(0);
    // 把 2 拖到 0：活动标签(1)在插入位及右侧 → 右移一位
    const next2 = reorderTab(tree, id, 2, 0);
    expect(dfsPanes(next2).find((p) => p.id === id)!.activeTab).toBe(2);
  });

  it("同位 / 越界钳制 / 单标签：返回原树", () => {
    const tree = seed3();
    const id = dfsPanes(tree)[0].id;
    expect(reorderTab(tree, id, 1, 1)).toBe(tree);
    // 越界钳制到末位（有效重排）
    const moved = reorderTab(tree, id, 0, 99);
    expect(names(moved, id)).toEqual(["C:\b", "C:\c", "C:\a"]);
    const single = mkPane("C:\\x");
    expect(reorderTab(single, dfsPanes(single)[0].id, 0, 0)).toBe(single);
  });
});

describe("mergeAxisSegs（主窗角把手·共线段合并）", () => {
  it("同位重叠段合并为一条最大跨度段，members 保输入下标", () => {
    const segs = [
      { pos: 100, from: 0, to: 300 },
      { pos: 100, from: 300, to: 600 },
    ];
    const merged = mergeAxisSegs(segs);
    expect(merged).toHaveLength(1);
    expect(merged[0].seg).toEqual({ pos: 100, from: 0, to: 600 });
    expect(merged[0].members).toEqual([0, 1]);
  });

  it("外扩后半宽重叠的隔带段（实测几何，沟槽带隔开）合并为整线", () => {
    // 相邻两行的竖分隔段隔着 6px 横分隔带（300→306），实测段不重叠：
    // 按正交带半厚 +0.25 外扩后（padOf = 6/2 + 0.25 = 3.25）合为整线
    const raw = [
      { pos: 100, from: 0, to: 300 },
      { pos: 100, from: 306, to: 600 },
    ];
    expect(mergeAxisSegs(raw)).toHaveLength(2);
    const expanded = expandAxisSegs(raw, 6 / 2 + 0.25);
    const merged = mergeAxisSegs(expanded);
    expect(merged).toHaveLength(1);
    expect(merged[0].seg.from).toBeLessThan(0);
    expect(merged[0].seg.to).toBeGreaterThan(600);
    expect(merged[0].members).toEqual([0, 1]);
  });

  it("亚像素位差（<0.5px）算共线；大间隙不合并且保持 pos 升序", () => {
    const jitter = mergeAxisSegs([
      { pos: 100.3, from: 0, to: 300 },
      { pos: 100.6, from: 300, to: 600 },
    ]);
    expect(jitter).toHaveLength(1);
    const merged = mergeAxisSegs([
      { pos: 200, from: 0, to: 100 },
      { pos: 100, from: 0, to: 100 },
      { pos: 100, from: 400, to: 500 },
    ]);
    expect(merged.map((m) => m.seg.pos)).toEqual([100, 100, 200]);
    expect(merged[0].members).toEqual([1]);
    expect(merged[1].members).toEqual([2]);
    expect(merged[2].members).toEqual([0]);
  });

  it("expandAxisSegs：from/to 对称外扩、pos 不动", () => {
    expect(expandAxisSegs([{ pos: 100, from: 10, to: 20 }], 3)).toEqual([
      { pos: 100, from: 7, to: 23 },
    ]);
  });
});

describe("crossPoints（主窗角把手·十字交点）", () => {
  const vs = [
    { pos: 100, from: 0, to: 300 },
    { pos: 100, from: 306, to: 600 },
    { pos: 250, from: 0, to: 600 },
  ];
  const hs = [{ pos: 300, from: 0, to: 600 }];

  it("竖段跨度覆盖横线位且横段跨度覆盖竖线位才产出交点", () => {
    const pts = crossPoints(vs, hs);
    // v0 在横线上方止步（to=300 边界相触容差内命中）；v1 起点 306 在横线下
    // 方（306 > 300.5）不命中；v3 全高命中
    expect(pts).toEqual([
      { x: 100, y: 300, vi: 0, hi: 0 },
      { x: 250, y: 300, vi: 2, hi: 0 },
    ]);
  });

  it("竖线位不在横段跨度内不产出", () => {
    const pts = crossPoints(vs, [{ pos: 300, from: 110, to: 600 }]);
    expect(pts.map((p) => p.vi)).toEqual([2]);
  });
});

describe("sepShift（主窗角拖·单轴位移钳制）", () => {
  it("两侧占比一步转移：累积占比移到目标位", () => {
    expect(sepShift([50, 50], 1, 30)).toEqual([30, 70]);
    expect(sepShift([25, 50, 25], 2, 85)).toEqual([60, 15]);
  });

  it("每格 ≥ 8% 地板钳制：越过地板的请求钳到地板即停", () => {
    expect(sepShift([50, 50], 1, 2)).toEqual([8, 92]);
    expect(sepShift([50, 50], 1, 98)).toEqual([92, 8]);
    // 三格中缝：前格 8% 地板比累积和地板（16%）先触墙
    expect(sepShift([30, 40, 30], 2, 12)).toEqual([8, 62]);
  });

  it("sepIndex 非法（0 / 越界）返回 null", () => {
    expect(sepShift([50, 50], 0, 30)).toBeNull();
    expect(sepShift([50, 50], 2, 30)).toBeNull();
    expect(sepShift([], 1, 30)).toBeNull();
  });
});

describe("nodeRects / dividerSegments 末段补齐（2026-12-19 修复）", () => {
  // 两格纵排 + gutter 6：avail = 194，两段各 97，网格铺满 200 无空带
  const twoRows = mkSplit("vertical", [mkPane("C:\a"), mkPane("C:\b")]);

  it("末格 = 总跨度 − 已铺排量，与首格同尺寸铺满到底", () => {
    const rects = nodeRects(twoRows, 100, 200, 6);
    const [a, b] = dfsPanes(twoRows).map((p) => rects.get(p.id)!);
    expect(a.h).toBe(97);
    expect(b.h).toBe(97);
    expect(b.y + b.h).toBe(200); // 底缘无空隙带
    expect(b.y).toBe(a.y + a.h + 6); // 段间 gutter
  });

  it("dividerSegments 末段同源：线位居空隙中线、两函数几何一致", () => {
    const segs = dividerSegments(twoRows, 100, 200, 6);
    expect(segs).toHaveLength(1);
    expect(segs[0].dir).toBe("h");
    expect(segs[0].pos).toBe(100); // 97 + gutter/2
    // 横线 from/to = 竖向跨度无关的横向全线（0..rw），与格几何同源
    expect(segs[0].from).toBe(0);
    expect(segs[0].to).toBe(100);
  });

  it("三段横排：末列补齐到右缘（旧公式恒短 (k−1)*gutter）", () => {
    const three = mkSplit("horizontal", [mkPane("C:\a"), mkPane("C:\b"), mkPane("C:\c")]);
    const rects = nodeRects(three, 306, 100, 6);
    const cols = dfsPanes(three).map((p) => rects.get(p.id)!);
    // avail = 306 − 12 = 294，各 98；x = 0 / 104 / 208，末列右缘 = 306
    expect(cols.map((c) => Math.round(c.w))).toEqual([98, 98, 98]);
    expect(cols[2].x + cols[2].w).toBe(306);
  });

  it("gutter 0：末段公式与等分一致（回归保护）", () => {
    const rects = nodeRects(twoRows, 100, 200, 0);
    const [a, b] = dfsPanes(twoRows).map((p) => rects.get(p.id)!);
    expect(a.h).toBe(100);
    expect(b.h).toBe(100);
    expect(b.y + b.h).toBe(200);
  });
});

describe("applyMergedDrag 不可行态放行（2026-12-19 修复）", () => {
  it("窗小于最小格合计（lo > hi）时跟随指针，不再瞬移到 hi 极端", () => {
    // 网格高 216（两行各 ~105 < 最小格 150，不可行态）：下拖 +25 应随动而非
    // 跳到 hi 极端（旧公式实测从 104.8 反向跳到 59.6 后冻结）
    const tree = mkSplit("vertical", [mkPane("C:\a"), mkPane("C:\b")]);
    const segs = mergedSegments(tree, 400, 216, 6);
    const h = segs.find((x) => x.dir === "h")!;
    const pos0 = h.pos;
    const moved = applyMergedDrag(tree, h, pos0 + 25);
    const after = mergedSegments(moved, 400, 216, 6).find((x) => x.dir === "h")!;
    expect(Math.abs(after.pos - (pos0 + 25))).toBeLessThanOrEqual(1);
    // 可行态回归保护：越界请求仍被钳到墙位
    const tree2 = mkSplit("vertical", [mkPane("C:\a"), mkPane("C:\b")]);
    const segs2 = mergedSegments(tree2, 400, 600, 6);
    const h2 = segs2.find((x) => x.dir === "h")!;
    const moved2 = applyMergedDrag(tree2, h2, -500);
    const after2 = mergedSegments(moved2, 400, 600, 6).find((x) => x.dir === "h")!;
    expect(after2.pos).toBeGreaterThanOrEqual(150 - 1);
  });
});

describe("squeezeVictims posOverride / mergedLinePos（2026-12-19 拖拽修复）", () => {
  it("线已随指针移动后：posOverride = 当前线位才命中 victim，旧 seg.pos 恒空", () => {
    const tree = mkSplit("vertical", [mkPane("C:\a"), mkPane("C:\b")]);
    const segs0 = mergedSegments(tree, 400, 600, 6);
    const h0 = segs0.find((x) => x.dir === "h")!;
    const stale = mergedSegments(tree, 400, 600, 6).find((x) => x.dir === "h")!;
    const moved = applyMergedDrag(tree, h0, 200);
    // 树里线已到 200；用旧 seg.pos（~297）查 = 恒空（回归：臂展永不触发的根因）
    expect(squeezeVictims(moved, stale, 1, 400, 600, 6, stale.pos)).toEqual([]);
    // 用实际线位 200 查 = 命中上格（底缘贴线）
    const hits = squeezeVictims(moved, stale, 1, 400, 600, 6, 200);
    expect(hits).toHaveLength(1);
    expect(hits[0].span).toBe(197);
  });

  it("mergedLinePos：按 dir + 首归属取实际线位（钳制后）", () => {
    const tree = mkSplit("vertical", [mkPane("C:\a"), mkPane("C:\b")]);
    const segs0 = mergedSegments(tree, 400, 600, 6);
    const h = segs0.find((x) => x.dir === "h")!;
    expect(mergedLinePos(tree, "h", h.owners, 400, 600, 6)).toBe(h.pos);
    // 拖到墙外 → 钳回墙位，mergedLinePos 反映实际位置
    const moved = applyMergedDrag(tree, h, -500);
    const p = mergedLinePos(moved, "h", h.owners, 400, 600, 6);
    expect(p).toBeGreaterThanOrEqual(150 - 1);
    expect(p).toBeLessThanOrEqual(450 + 1);
  });
});

describe("movePaneBeside（预览窗格拖到目标四边 = 移动插入该侧）", () => {
  // 用户举例场景：第一行 [A,B] + 下格 C → 把 C 拖到 A 左侧 → 一行三格并列
  const bento = mkSplit("vertical", [
    mkSplit("horizontal", [mkPane("C:\A"), mkPane("C:\B")]),
    mkPane("C:\C"),
  ]);
  const names = (t: LayoutNode) => dfsPanes(t).map((p) => (p.tabs[0]?.path ?? "").slice(-1));

  it("用户场景：下格拖到上格左侧 → 一行三格并列 [C,A,B]", () => {
    const [a, , c] = dfsPanes(bento);
    const moved = movePaneBeside(bento, c.id, a.id, "left");
    expect(dumpShape(moved)).toBe("horizontal[](P:C,P:A,P:B)");
    expect(names(moved)).toEqual(["C", "A", "B"]);
  });

  it("同向父组内插入：右侧插到邻位、份额按比例让出", () => {
    const pair = mkSplit("horizontal", [mkPane("C:\A"), mkPane("C:\B")]);
    const b = dfsPanes(pair).find((p) => (p.tabs[0]?.path ?? "").endsWith("B"))!;
    const x = mkPane("C:\X");
    const moved = movePaneBeside(mkSplit("horizontal", [pair, x]), x.id, b.id, "right");
    // X 移除后剩 horizontal[A,B]，X 插到 B 右侧 → [A,B,X]
    expect(names(moved)).toEqual(["A", "B", "X"]);
    const sizes = (moved as SplitNode).sizes!.map((v) => Math.round(v * 10) / 10);
    expect(sizes[0]).toBeCloseTo(100 / 3, 0);
    expect(sizes[2]).toBeCloseTo(100 / 3, 0);
  });

  it("方向不同且目标父组仍有多格 → 新 split 包住目标格（上侧）", () => {
    // horizontal[A,B,C]：把 A 拖到 B 上侧 → B 的父组 horizontal ≠ top 纵轴
    // → 包成 vertical[A,B]，C 保持在外层：horizontal[vertical[A,B],C]
    const tree = mkSplit("horizontal", [
      mkPane("C:\A"),
      mkPane("C:\B"),
      mkPane("C:\C"),
    ]);
    const a = dfsPanes(tree).find((p) => (p.tabs[0]?.path ?? "").endsWith("A"))!;
    const b = dfsPanes(tree).find((p) => (p.tabs[0]?.path ?? "").endsWith("B"))!;
    const moved = movePaneBeside(tree, a.id, b.id, "top");
    expect(dumpShape(moved)).toBe("horizontal[](vertical[](P:A,P:B),P:C)");
  });

  it("方向不同 + 移除后单子组折叠 → 并入外层（上侧）", () => {
    // horizontal[A,B]：把 A 拖到 B 上侧 → A 移除后 horizontal 单子组折叠，
    // B 升为根单格 → 包成 vertical[A,B]
    const pair = mkSplit("horizontal", [mkPane("C:\A"), mkPane("C:\B")]);
    const a = dfsPanes(pair).find((p) => (p.tabs[0]?.path ?? "").endsWith("A"))!;
    const moved = movePaneBeside(pair, a.id, dfsPanes(pair).find((p) => (p.tabs[0]?.path ?? "").endsWith("B"))!.id, "top");
    expect(dumpShape(moved)).toBe("vertical[](P:A,P:B)");
  });

  it("拖拽格 id 与标签全保留（内容跟格走）", () => {
    const pair = mkSplit("horizontal", [mkPane("C:\A"), mkPane("C:\B")]);
    const x = mkPane("C:\X");
    const tree = mkSplit("horizontal", [pair, x]);
    const a = dfsPanes(tree).find((p) => (p.tabs[0]?.path ?? "").endsWith("A"))!;
    const moved = movePaneBeside(tree, x.id, a.id, "top");
    const xPane = dfsPanes(moved).find((p) => (p.tabs[0]?.path ?? "").endsWith("X"))!;
    expect(xPane.id).toBe(x.id);
    expect(xPane.tabs).toBe(x.tabs);
  });

  it("同格 / 拖拽格不存在 → 原树返回", () => {
    const [a] = dfsPanes(bento);
    expect(movePaneBeside(bento, a.id, a.id, "left")).toBe(bento);
    expect(movePaneBeside(bento, "nope", a.id, "left")).toBe(bento);
  });
});

function dumpShape(n: LayoutNode): string {
  return n.type === "pane"
    ? "P:" + (n.tabs[0]?.path ?? "").slice(-1)
    : n.dir + "[](" + n.children.map(dumpShape) + ")";
}
