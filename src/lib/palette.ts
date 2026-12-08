// 功能库快速命令面板（方案 C 贴身轻浮窗，2026-11-11）纯逻辑：默认高频清单 /
// 搜索过滤 / 右键现场可用性判定 / 视口内吸附定位。渲染层在
// components/CommandPalette.tsx；执行走 listRegistry.builtinMenuItem（与右键
// 菜单同一执行器，闭包持有触发窗格列表上下文）。
import type { FileEntry } from "./ipc";
import { shelfEntryIsDir } from "./shelf";
import {
  BUILTIN_FNS,
  builtinByKey,
  entryVisible,
  type BuiltinFn,
} from "./menuCommands";

/** 默认高频清单（query 为空时按此序置顶展示，2026-11-11 方案 C 定稿 12 项；
 *  其余功能按注册表序跟排，搜索即达全库） */
export const PALETTE_QUICK_KEYS = [
  "hashCalc",
  "zipHere",
  "findDuplicates",
  "pdfMerge",
  "copyPath",
  "batchRename",
  "moveToPane",
  "openTerminal",
  "fileTouch",
  "xlsxMerge",
  "exportList",
  "pdfToPng",
] as const;

const QUICK_SET: Set<string> = new Set(PALETTE_QUICK_KEYS as readonly string[]);

export interface PaletteItem {
  /** 内置功能项（注册表）；收藏夹条目项时为空（走 fav 字段） */
  fn?: BuiltinFn;
  /** 收藏夹条目项（2026-12-08 用户需求「增强方案 C3」）：面板可搜可跳转；
   *  group = 收藏分组名（D3） */
  fav?: { name: string; path: string; isDir: boolean; group?: string };
  /** 右键现场（选中条目/空白）下是否可执行；false = 置灰不可选 */
  available: boolean;
  /** 搜索针（名称+说明+分组拼接小写）：默认注册表原文；i18n 语言非中文时
   *  调用方以译名重建（CommandPalette 用 t() 重组），保证英文可搜；
   *  收藏项无译名问题（原名即针），重建时原样保留 */
  search: string;
}

/** 当前面下功能是否可用：有选中 = supportsSel 能力位 + 注册表条件（对象/
 *  数量/扩展名）；空白右键 = 仅 supportsBlank 能力位（条件恒过，同右键菜单
 *  entryVisible 的 blank 口径） */
export function paletteAvailable(fn: BuiltinFn, sel: FileEntry[]): boolean {
  if (sel.length) return fn.supportsSel && entryVisible(fn.cond, "sel", sel);
  return fn.supportsBlank && entryVisible(fn.cond, "blank", null);
}

/** 功能相关度分（2026-11-19 用户需求「可用置顶之外再按功能相关度排序」）：
 *  越高 = 与当前右键现场越相关。仅对**可用项**计分（不可用项恒 0，沉底块
 *  保持注册表原序不跳动）。分量：
 *  - +2 作用于当前所选（supportsSel 且有选中）——操作对象就是这些文件
 *  - +1 对象类型贴合（target file/dir；可用性已保证纯文件/纯文件夹场景）
 *  - +3 扩展名专精（cond.exts 非空；可用性已保证全命中所选扩展名——
 *    右键 PDF 时 PDF 工具族排到通用功能之前的主信号）
 *  - +1 高频清单成员（同级内保 2026-11-11 高频 12 项置顶语义不打散）
 *  空白现场：可用项全部 +1（supportsBlank）+ 高频项 +1 → 高频序保持，
 *  其余按注册表原序（同分稳定序）。 */
export function paletteRelevance(fn: BuiltinFn, sel: FileEntry[]): number {
  let s = 0;
  const cond = fn.cond;
  if (sel.length) {
    if (fn.supportsSel) s += 2;
    if (cond.target === "file" || cond.target === "dir") s += 1;
    if ((cond.exts ?? "").trim()) s += 3;
  } else if (fn.supportsBlank) {
    s += 1;
  }
  if (QUICK_SET.has(fn.key)) s += 1;
  return s;
}

/** 面板全库清单：可用项稳定置顶 + 不可用项沉底（2026-11-12 用户定案），
 *  两块内部按功能相关度降序（2026-11-19 用户需求，见 paletteRelevance），
 *  同分按登记原序（显式 order 决胜，不依赖引擎稳定序）；功能库入口自身
 *  （builtin:palette，同日入库）与窗格工具（supportsSel/Blank 双 false，仅
 *  工具栏可用）不入面板——前者是面板自己的唤起入口（自列无意义），后者
 *  执行器不在 listRegistry，右键语境无执行路径 */
export function paletteItems(
  sel: FileEntry[],
  favorites: { name: string; path: string; group?: string }[] = [],
): PaletteItem[] {
  const quick = PALETTE_QUICK_KEYS.map((k) => builtinByKey(k)).filter(
    (f): f is BuiltinFn => !!f,
  );
  const rest = BUILTIN_FNS.filter(
    (f) =>
      f.key !== "palette" &&
      !QUICK_SET.has(f.key) &&
      (f.supportsSel || f.supportsBlank),
  );
  const builtins: (PaletteItem & { order: number; rel: number })[] = [...quick, ...rest].map(
    (fn, order) => {
      const available = paletteAvailable(fn, sel);
      return {
        fn,
        available,
        search: `${fn.label}${fn.desc}${fn.group}`.toLowerCase(),
        order,
        rel: available ? paletteRelevance(fn, sel) : 0,
      };
    },
  );
  // 收藏夹条目（2026-12-08 增强方案 C3）：恒可用，排全部内置功能之后
  //（面板主语言是功能搜索，收藏是补充跳转域；按收藏清单原序）
  const favs: (PaletteItem & { order: number; rel: number })[] = favorites.map((f, i) => ({
    fav: {
      name: f.name,
      path: f.path,
      isDir: shelfEntryIsDir(f.path),
      group: f.group,
    },
    available: true,
    search: `${f.name}${f.path}${f.group ?? ""}收藏夹favorites`.toLowerCase(),
    order: builtins.length + i,
    rel: 0,
  }));
  return [...builtins, ...favs]
    .sort(
      (a, b) =>
        Number(b.available) - Number(a.available) ||
        b.rel - a.rel ||
        a.order - b.order,
    )
    .map(({ fn, fav, available, search }) => ({ fn, fav, available, search }));
}

/** 搜索过滤：search 针小写包含，query 按空格拆多词 AND（每词都须命中，
 *  「pdf 合并」→ 命中「合并为 PDF」）；空 query 原样返回 */
export function filterPalette(items: PaletteItem[], query: string): PaletteItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const terms = q.split(/\s+/);
  return items.filter((it) => terms.every((t) => it.search.includes(t)));
}

/** 面板吸附定位钳制：默认贴触发点（右键菜单锚位）原样落下；四周溢出视口
 *  时回推，保底 EDGE 边距（右键菜单 clampMenuPos 同款口径、实测尺寸版） */
export function clampPalettePos(
  x: number,
  y: number,
  w: number,
  h: number,
  vw: number,
  vh: number,
): { x: number; y: number } {
  const EDGE = 8;
  const cx = Math.min(Math.max(x, EDGE), Math.max(EDGE, vw - w - EDGE));
  const cy = y + h <= vh - EDGE ? y : Math.max(EDGE, vh - h - EDGE);
  return { x: cx, y: cy };
}
