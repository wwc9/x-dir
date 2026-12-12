// 置顶顺序纯函数（2026-12-12 用户需求「文件置顶后，能自己随意调整置顶文件
// 间的顺序」）：settings.pinnedFiles 数组序 = 置顶组显示序（Rust build_page
// 按数组位次排序，见 fs/sort.rs）。拖拽落位语义同收藏夹行落位：插到目标
// 置顶行位（before/after 由指针落点相对目标行中线决定），路径比较大小写
// 不敏感（Windows FS 口径，与 togglePinned 同键）

/** 路径比较键（置顶既有口径：小写归一） */
const pinKey = (p: string) => p.toLowerCase();

/**
 * 重排置顶数组：把 src 移到 target 之前/之后。
 * @param target 目标置顶路径；null = 移到末尾（拖到置顶组外的兜底落位）
 * @returns 新数组（原序其余项保持）；src 不在数组 / target 非法时原样返回
 */
export function movePinned(
  pinned: string[],
  src: string,
  target: string | null,
  before: boolean,
): string[] {
  const from = pinned.findIndex((p) => pinKey(p) === pinKey(src));
  if (from < 0) return pinned;
  const rest = [...pinned];
  const [moved] = rest.splice(from, 1);
  if (target === null) {
    rest.push(moved);
    return rest;
  }
  const to = rest.findIndex((p) => pinKey(p) === pinKey(target));
  if (to < 0) return pinned;
  rest.splice(before ? to : to + 1, 0, moved);
  return rest;
}
