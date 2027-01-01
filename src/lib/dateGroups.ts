// 日期分组显示模型（2027-01-01 用户需求「下载文件夹要按照默认资源管理那样
// 按照日期分组展示」）：分桶与排序在 Rust 端完成（fs/sort.rs date_group_of，
// 铁律 3：排序/过滤全在 Rust 端分页下发），本模块只做三件纯展示层的事——
// ① 组头合成行：把「已加载条目 + 未加载占位」展开成带组头的显示行序列
// ② 组头文案：桶号 → 本地化标签（算法镜像会漂移，标签映射不会——与
//    TYPE_GROUPS 跨语言镜像不同，这里 Rust 下发的是桶号不是文案）
// ③ 下载文件夹判定：get_known_folder("downloads") 归一键比对（Explorer
//    同款默认分组只作用在下载文件夹；显式开关是标签级偏好，见 stores/panes）

import { DG_NONE, type DateGroupKey, type FileEntry } from "./ipc";
import { normKey } from "./path";
import { t } from "./i18n";

/** 显示行：组头（不占条目索引）或条目行（idx = entries 数组位置；entry 缺席 =
 *  未加载占位行，渲染空格并与既有补页机制协同） */
export interface HdrDispRow {
  kind: "hdr";
  g: DateGroupKey;
}
export interface EntDispRow {
  kind: "row";
  idx: number;
  entry?: FileEntry;
}
export type DispRow = HdrDispRow | EntDispRow;

/** 虚拟行带：组头独占一带（全宽）；条目/占位行按视图每行格数分块，末带可短。
 *  details 视图 perRow = 1（一带一行）；list/grid 多格一带，组头把分块打断 */
export type DispBand =
  | { kind: "hdr"; g: DateGroupKey; first: number }
  | { kind: "row"; first: number; rows: EntDispRow[] };

/** 条目序号 → 桶号（groups 与 entries 逐条对齐；缺席（未启用分组 / 乐观新建
 *  合成行超出 groups 长度）= 无时间，不产组头不参与分组） */
function bucketOf(groups: DateGroupKey[] | undefined, i: number): DateGroupKey {
  return groups?.[i] ?? DG_NONE;
}

/** 展开「总数 + 桶号 + 条目取数」为带组头的显示行序列：桶号变化处插组头
 *  （无时间桶不插、不可折叠）；未加载区间按占位行补齐到 total——虚拟器行数
 *  与补页窗口计算和旧「算术行模型」等价，滚动补页行为不变。取数走 entryAt
 *  （跳页加载时 entries 数组按页拼接的位置 ≠ 条目真实位次，必须按位次取）。
 *  `collapsed` = 已折叠桶集合（组头保留、组内条目与占位行整体隐藏，重展开
 *  后占位行随显示序列复原、补页机制自动接续） */
export function buildDispRows(
  total: number,
  groups: DateGroupKey[] | undefined,
  entryAt: (i: number) => FileEntry | undefined,
  collapsed?: ReadonlySet<DateGroupKey>,
): DispRow[] {
  const out: DispRow[] = [];
  let cur: DateGroupKey | null = null;
  for (let i = 0; i < total; i++) {
    const entry = entryAt(i);
    const g = bucketOf(groups, i);
    if (entry && g !== cur) {
      if (g !== DG_NONE) out.push({ kind: "hdr", g });
      cur = g;
    }
    if (collapsed?.has(g)) continue;
    out.push({ kind: "row", idx: i, entry });
  }
  return out;
}

/** 显示行 → 虚拟行带（组头打断分块）：details（perRow=1）一带一行 */
export function buildBands(rows: DispRow[], perRow: number): DispBand[] {
  const bands: DispBand[] = [];
  let buf: EntDispRow[] = [];
  const flush = () => {
    for (let i = 0; i < buf.length; i += perRow) {
      const chunk = buf.slice(i, i + perRow);
      bands.push({ kind: "row", first: chunk[0].idx, rows: chunk });
    }
    buf = [];
  };
  for (const r of rows) {
    if (r.kind === "hdr") {
      flush();
      bands.push({ kind: "hdr", g: r.g, first: -1 });
    } else {
      buf.push(r);
    }
  }
  flush();
  return bands;
}

/** 条目序号 → 所在行带序号（定位滚动用；显示行序列覆盖 [0, total) 连续
 *  区间，命中带必存在；越界回落末带，目标带不存在（其组被折叠）= 回落到
 *  前一可见行带——调用方先展开目标组再滚）。组头带夹在行带之间、键不单调，
 *  二分不成立，自尾向前线性回扫（仅在定位事件触发，10 万带单次 <1ms） */
export function bandIndexOf(bands: DispBand[], entryIdx: number): number {
  for (let i = bands.length - 1; i >= 0; i--) {
    const b = bands[i];
    if (b.kind === "row" && b.first <= entryIdx) return i;
  }
  return 0;
}

/** 桶号 → 本地化组头文案（无时间桶不渲染组头，此分支仅为完整性） */
export function groupLabel(g: DateGroupKey): string {
  switch (g) {
    case 0:
      return t("今天");
    case 1:
      return t("昨天");
    case 2:
      return t("本周早些时候");
    case 3:
      return t("上周");
    case 4:
      return t("本月早些时候");
    case 5:
      return t("上月");
    case 6:
      return t("很早以前");
    default:
      return "";
  }
}

/* ── 下载文件夹判定（Explorer 口径：默认分组只作用下载文件夹）──────────
   get_known_folder("downloads") 由 stores/panes.resolveDownloads 启动解析一次
   （OneDrive 重定向也正确），归一键（正斜杠归一 + 小写 + 去尾分隔符，Rust
   known_kind_of 同口径）比对当前路径；键存在 panes store（zustand 通知订阅者
   解析到达后重渲染）。 */

/** 归一键（known_kind_of 同口径）：正斜杠归反斜杠 + 小写 + 去尾分隔符 */
export function knownDirKey(path: string): string {
  return normKey(path.replace(/\//g, "\\"));
}

/** 当前路径是否下载文件夹（key = panes.downloadsKey；null = 尚未解析完成
 *  = false、"" = 解析失败永不命中） */
export function isDownloadsPath(path: string, key: string | null): boolean {
  if (!key) return false;
  return knownDirKey(path) === key;
}
