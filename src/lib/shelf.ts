// 暂存区（侧边栏下半）纯函数：路径去重 + 容量上限 + 展示类型推断。
// 状态本体在 settings.staging（跨会话保留），本模块不持有状态。

/** 暂存区容量上限：防病态拖入拖垮 settings.json 与渲染 */
export const SHELF_MAX = 200;

export interface ShelfAddResult {
  /** 去重 + 截断后的完整列表（直接回写 settings.staging） */
  items: string[];
  /** 本次实际新增条数 */
  added: number;
  /** 因重复或超限被忽略的条数 */
  skipped: number;
}

/** 追加暂存：按 Windows 路径语义大小写不敏感去重；超出上限的新路径整条忽略
 *  （保留先入的，语义可预期——"暂存区满了"比"悄悄挤掉旧项"不易丢文件） */
export function shelfAdd(
  current: string[],
  paths: string[],
  max: number = SHELF_MAX,
): ShelfAddResult {
  const key = (p: string) => p.toLowerCase();
  const seen = new Set(current.map(key));
  const items = [...current];
  let added = 0;
  let skipped = 0;
  for (const p of paths) {
    if (!p || seen.has(key(p))) {
      skipped++;
      continue;
    }
    if (items.length >= max) {
      skipped++;
      continue;
    }
    seen.add(key(p));
    items.push(p);
    added++;
  }
  return { items, added, skipped };
}

/** 移除单条（大小写不敏感匹配；未命中原样返回） */
export function shelfRemove(current: string[], path: string): string[] {
  const k = path.toLowerCase();
  return current.filter((x) => x.toLowerCase() !== k);
}

/** 批量移除（大小写不敏感；一次过滤成一次 staging 回写，未命中不报错） */
export function shelfRemoveMany(current: string[], paths: string[]): string[] {
  if (!paths.length) return current;
  const kill = new Set(paths.map((p) => p.toLowerCase()));
  return current.filter((x) => !kill.has(x.toLowerCase()));
}

/** 暂存区多选状态（2026-12-07 用户需求「暂存区要支持多选」）：选中集合用
 *  小写键（与列表 key 同构，路径大小写漂移免疫）；anchor = Shift 连选锚点。
 *  状态本体在组件（展开卡/飞出面板各自持有，两者不同时挂载），本模块只出纯函数 */
export interface ShelfSel {
  keys: ReadonlySet<string>;
  anchor: string | null;
}

export const shelfEmptySel: ShelfSel = { keys: new Set(), anchor: null };

/** 条目变动（移出/清空/外部拖入）后修剪选中集：返回同引用表示无变化，
 *  调用方可据此跳过 setState；anchor 失联（条目已不在）一并清掉 */
export function shelfPruneSel(sel: ShelfSel, items: string[]): ShelfSel {
  const live = new Set(items.map((p) => p.toLowerCase()));
  const keys = [...sel.keys].filter((k) => live.has(k));
  const anchorOk = sel.anchor != null && live.has(sel.anchor);
  if (keys.length === sel.keys.size && anchorOk) return sel;
  return { keys: new Set(keys), anchor: anchorOk ? sel.anchor : null };
}

/** 单选（plain 点击/右键落在未选中行）：选中集收缩到该条，anchor 重置到此 */
export function shelfSelectOnly(key: string): ShelfSel {
  return { keys: new Set([key]), anchor: key };
}

/** Ctrl 点选切换：未选中 → 追加（anchor 随之）；已选中 → 移除（anchor 保持，
 *  与 Explorer 一致——连选锚点不因 Ctrl 减选漂移） */
export function shelfCtrlToggle(sel: ShelfSel, key: string): ShelfSel {
  const keys = new Set(sel.keys);
  if (keys.has(key)) {
    keys.delete(key);
    return { keys, anchor: sel.anchor };
  }
  keys.add(key);
  return { keys, anchor: key };
}

/** Shift 连选：anchor → 该条索引区间全部纳入，区间外既有选中保持，anchor
 *  不动；无 anchor（或已失联）时连选区间退化为该条（既有选中仍保留——
 *  失效键由 shelfPruneSel 在条目变动时统一修剪，本函数不管删） */
export function shelfShiftRange(sel: ShelfSel, items: string[], key: string): ShelfSel {
  const to = items.findIndex((p) => p.toLowerCase() === key);
  if (to < 0) return sel;
  const from = sel.anchor != null ? items.findIndex((p) => p.toLowerCase() === sel.anchor) : to;
  const start = Math.min(from < 0 ? to : from, to);
  const end = Math.max(from < 0 ? to : from, to);
  const keys = new Set(sel.keys);
  for (let i = start; i <= end; i++) {
    keys.add(items[i].toLowerCase());
  }
  return { keys, anchor: sel.anchor };
}

/** 全选（右键菜单项）：anchor 落尾条，其后 Shift 点击从尾部连选 */
export function shelfSelectAll(items: string[]): ShelfSel {
  return {
    keys: new Set(items.map((p) => p.toLowerCase())),
    anchor: items.length ? items[items.length - 1].toLowerCase() : null,
  };
}

/** 选中集 → 原始路径（保持暂存列表顺序，拖出载荷同序） */
export function shelfSelectedPaths(items: string[], sel: ShelfSel): string[] {
  return items.filter((p) => sel.keys.has(p.toLowerCase()));
}

/** 暂存行展示类型推断：拖放载荷只带路径，无 isDir——按"无扩展名（含无点
 *  dotfile 除外）≈ 文件夹"启发；仅影响图标，不影响拖出/移除行为 */
export function shelfEntryIsDir(path: string): boolean {
  const name = path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return !name.includes(".");
}
