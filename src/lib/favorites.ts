/** 收藏夹多选与批量移动纯函数（2026-12-08 用户需求「划过/Ctrl 多选 + 批量
 *  拖拽到其他分组」）。selection = 可视序路径集合；块移动复用单行拖拽落位
 *  语义（2026-12-08 D3：行落位 = 插到目标行位并随目标分组，节头落位 =
 *  移入该分组），单行拖拽 = 单元素块的同款退化路径 */

export interface FavItem {
  name: string;
  path: string;
  group?: string;
}

/** 分组注册表重排（2026-12-12 用户需求「收藏夹分组之间能自己随意调整顺
 *  序」）：拖分组头到目标分组头前/后落位（before/after 由指针落点相对目标
 *  头中线决定，调用方传）；target null = 追加到末尾（拖到全部命名分组之后
 *  的兜底落位；未分组节固定最后、不在注册表内不参与）。src 不在注册表 /
 *  目标非法 / 源=目标时原样返回 */
export function favMoveGroup(
  groups: string[],
  src: string,
  target: string | null,
  before: boolean,
): string[] {
  if (!groups.includes(src)) return groups;
  const rest = groups.filter((g) => g !== src);
  if (target === null) {
    rest.push(src);
    return rest;
  }
  if (target === src) return groups;
  const to = rest.indexOf(target);
  if (to < 0) return groups;
  rest.splice(before ? to : to + 1, 0, src);
  return rest;
}

/** 路径比较键（收藏夹既有口径：路径大小写不敏感） */
const favKey = (p: string) => p.toLowerCase();

/** 划选：可视序（分节渲染后的平铺路径序）上 anchor → current 的闭区间集合。
 *  任一端点不在序中（折叠节内/已移除）返回空集 */
export function favRangeSelect(
  order: string[],
  anchor: string,
  current: string,
): Set<string> {
  const a = order.indexOf(anchor);
  const c = order.indexOf(current);
  if (a < 0 || c < 0) return new Set();
  const [lo, hi] = a <= c ? [a, c] : [c, a];
  return new Set(order.slice(lo, hi + 1));
}

/** 批量移动选中块：行落位 = 整块按相对序插到目标行位并随目标分组；
 *  节头落位 = 整块移入该分组（key = "" 即未分组；数组位随单行口径推到
 *  末尾，相对序不变）。选中块为空 / 目标行在块内时原样返回 */
export function favMoveBlock(
  favorites: FavItem[],
  selPaths: string[],
  target: { kind: "row" | "group"; key: string },
): FavItem[] {
  if (!selPaths.length) return favorites;
  const selKeys = new Set(selPaths.map(favKey));
  const block = favorites.filter((f) => selKeys.has(favKey(f.path)));
  if (!block.length) return favorites;
  if (target.kind === "row") {
    if (selKeys.has(favKey(target.key))) return favorites;
    const group = favorites.find((f) => favKey(f.path) === favKey(target.key))?.group;
    const rest = favorites.filter((f) => !selKeys.has(favKey(f.path)));
    const moved = block.map((f) => ({ ...f, group: group ?? undefined }));
    const to = rest.findIndex((f) => favKey(f.path) === favKey(target.key));
    if (to < 0) return [...rest, ...moved];
    return [...rest.slice(0, to), ...moved, ...rest.slice(to)];
  }
  const group = target.key === "" ? undefined : target.key;
  const rest = favorites.filter((f) => !selKeys.has(favKey(f.path)));
  return [...rest, ...block.map((f) => ({ ...f, group }))];
}
