// CLI 打开指令的纯编排（docs/cli-interface.md §3，配 vitest 锁定口径）：
// --select 目标按父目录分组——同父目录一个标签多选、不同父目录各一标签，按
// 首次出现顺序；位置路径按 DFS 窗格序落位（第 1 个 = 左，第 2 个 = 右，单窗格
// 布局并入唯一窗格）。无 IO 无 store 访问，cliBridge 消费。
import { parentPath } from "./path";

export interface CliTabPlan {
  parent: string;
  items: string[];
}

/** 选中目标 → 标签计划（父目录唯一化，保持输入顺序） */
export function groupByParent(paths: string[]): CliTabPlan[] {
  const plans: CliTabPlan[] = [];
  const byParent = new Map<string, CliTabPlan>();
  for (const p of paths) {
    // 盘根等无父目录的极端目标回落自身（当作要打开的目录）
    const parent = parentPath(p) ?? p;
    let g = byParent.get(parent);
    if (!g) {
      g = { parent, items: [] };
      byParent.set(parent, g);
      plans.push(g);
    }
    g.items.push(p);
  }
  return plans;
}

/** 位置路径 → 窗格分配（§3.1：第 1 个左、第 2 个右；窗格数不足并入最后一个） */
export function assignPaneTargets(
  paths: string[],
  paneIds: string[],
): { paneId: string; path: string }[] {
  const fallback = paneIds[paneIds.length - 1] ?? "";
  return paths.map((path, i) => ({
    paneId: paneIds[i] ?? fallback,
    path,
  }));
}
