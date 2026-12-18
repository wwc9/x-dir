// 多窗格预览界面填充计划（2026-12-18 用户需求「预览窗口做成多窗格模式，
// 多选按空格各开窗格，超过窗格数自动扩格」）：纯函数层——输入当前窗格数与
// 命中文件路径集，输出目标预设/逐格分配/聚焦格，PvWindowApp 据此驱动
// layoutTree 建树。窗格上限 9（3x3 满配，镜像前端 PV_MAX_PANES）。
import type { Preset } from "./layoutTree";

/** 预览窗格上限（3x3 满配；超出截断 + toast） */
export const PV_MAX_PANES = 9;

/** 目标格数 → 最接近预设（用户定案映射：1→1x1、2→左右两栏、3→1x3 三列、
 *  4→2x2 四宫格、5-6→2x3、7-9→3x3） */
const PRESET_BY_COUNT: Record<number, Preset> = {
  1: "1x1",
  2: "1x2",
  3: "1x3",
  4: "2x2",
  5: "2x3",
  6: "2x3",
  7: "3x3",
  8: "3x3",
  9: "3x3",
};

/** 预设容量（窗格数）——扩格时目标格数 = 预设容量而非命中数（余格留空） */
const PRESET_CAPACITY: Record<string, number> = {
  "1x1": 1,
  "1x2": 2,
  "1x3": 3,
  "2x2": 4,
  "2x3": 6,
  "3x3": 9,
};

/** 填充计划：preset 非空 = 需要重建布局（扩格/缩格）；assignments = 逐格
 *  分配（paneIndex 按 DFS 序，空串 = 留空格）；focusPath = 命中文件已在某
 *  格 → 聚焦该格不重复开；truncated = 超 9 截断数（调用方 toast） */
export interface FillPlan {
  preset: Preset | null;
  targetCount: number;
  assignments: string[];
  focusPath: string | null;
  truncated: number;
}

/** 填充计划（纯函数）：panePaths = 当前各窗格文件路径（DFS 序，空串=空格）；
 *  hitPaths = 选中命中集（队列序）。语义：命中已在某格 = 聚焦不重复开；
 *  新文件优先填空格、空格不足再从活动格起替换现有内容；命中数 > 当前格数
 *  自动扩格（切最接近预设），命中数远小于格数不缩格（布局保持）；上限
 *  PV_MAX_PANES 截断 */
export function planFill(panePaths: string[], hitPaths: string[], activeIndex = 0): FillPlan {
  const hits = hitPaths.slice(0, PV_MAX_PANES);
  const truncated = hitPaths.length - hits.length;
  const shown = new Set(panePaths.filter(Boolean));
  const focusPath = hits.find((p) => shown.has(p)) ?? null;
  const fresh = hits.filter((p) => !shown.has(p));

  // 扩格仅当命中数放不进当前格数（塞不下才动布局；空格/替换可容纳时布局
  // 保持——命中数少于格数不缩格）；目标格数 = 预设容量（余格留空）
  const grow = hits.length > panePaths.length;
  let preset: Preset | null = null;
  let targetCount = panePaths.length;
  if (grow) {
    preset = PRESET_BY_COUNT[hits.length] ?? "3x3";
    targetCount = PRESET_CAPACITY[preset];
  }

  // 逐格分配：布局保持 → 现有内容保留 + 新文件填空格、空格耗尽后从活动格
  // 起顺延替换；扩格 → 新树 DFS 序按命中集填充（余格留空）
  const assignments: string[] = new Array(Math.max(targetCount, panePaths.length)).fill("");
  if (grow) {
    hits.forEach((p, i) => (assignments[i] = p));
  } else {
    panePaths.forEach((p, i) => (assignments[i] = p));
    const emptyIdx: number[] = [];
    for (let i = 0; i < assignments.length; i++) if (!assignments[i]) emptyIdx.push(i);
    let cursor = activeIndex;
    for (const p of fresh) {
      const slot = emptyIdx.length ? emptyIdx.shift()! : cursor;
      assignments[slot] = p;
      cursor = (slot + 1) % assignments.length;
    }
  }
  return { preset, targetCount, assignments, focusPath, truncated };
}

/** 命中集扩格时的目标格数（纯函数，供测试与 PvWindowApp 对账） */
export function paneCountFor(hits: number): number {
  return Math.min(PV_MAX_PANES, hits);
}
