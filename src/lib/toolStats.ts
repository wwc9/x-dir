// 工具使用统计（2026-12-03 用户需求「为工具增加一个统计功能，让用户了解自己
// 使用工具的情况」；指标与图表定案经用户四选：范围 = 工具箱 + 全局功能；指标 =
// 次数与 Top 排行 / 近 30 天每日趋势 / 分组占比与活跃度；图表 = 零依赖自绘；
// 入口 = 二级整页 + 顶栏「更多」菜单）。
//
// 数据本体 settings.json `toolStats` 由 Rust 端独有写权（config_cmds
// PATCH_OWNED_KEYS + `stats_bump` 读改写，前端 store 不持有——主窗/截图窗/
// 剪贴板监听线程多端写入都汇到同一 RMW 通道，见 src-tauri/src/stats.rs）。
// 前端本文件只做两件事：① 上报（bumpTool，fire-and-forget，失败静默）；
// ② 页面聚合纯函数（排行/趋势/占比/活跃度，配 vitest）。
//
// 口径：只记「成功完成」（job-done ok / api 成功回调），取消与失败不计；
// 聚合计数不存明细事件流，daily 按保留天数滚动裁剪，体积有界。

import { api, type ToolStatEntry, type ToolStats } from "./ipc";

export type StatGroup = "pdf" | "img" | "office" | "organize" | "tool" | "global";

export interface StatDef {
  /** 稳定统计键（settings.json 持久化，改名 = 旧数据悬空） */
  key: string;
  group: StatGroup;
  /** 中文源串（EN 词条同名收录；多数复用既有功能名词条） */
  label: string;
}

/** 分组 → 占比条/图例色（--np-tag-* 六色，与日历分类同 token 源，禁裸色值） */
export const GROUP_COLORS: Record<StatGroup, string> = {
  pdf: "var(--np-tag-blue)",
  img: "var(--np-tag-green)",
  office: "var(--np-tag-purple)",
  organize: "var(--np-tag-orange)",
  tool: "var(--np-tag-yellow)",
  global: "var(--np-tag-red)",
};

/** 统计键定义表（全量：任务引擎 27 模式 + 非任务工具 11 + 全局功能 4） */
export const STAT_DEFS: StatDef[] = [
  // ── PDF（任务引擎 pdf*）──
  { key: "pdfMerge", group: "pdf", label: "合并为 PDF" },
  { key: "pdfSplit", group: "pdf", label: "PDF 拆分" },
  { key: "pdfExtract", group: "pdf", label: "PDF 提取页" },
  { key: "pdfRemove", group: "pdf", label: "PDF 删除页" },
  { key: "pdfRotate", group: "pdf", label: "PDF 旋转" },
  { key: "pdfCompress", group: "pdf", label: "PDF 轻压缩" },
  { key: "pdfWatermark", group: "pdf", label: "PDF 加水印" },
  { key: "pdfInsertBlank", group: "pdf", label: "PDF 插入空白页" },
  { key: "pdfToPng", group: "pdf", label: "PDF 转图片" },
  { key: "pdfEncrypt", group: "pdf", label: "PDF 加密" },
  { key: "pdfDecrypt", group: "pdf", label: "PDF 解密" },
  // ── 图片处理（img*）──
  { key: "imgCompress", group: "img", label: "图片压缩" },
  { key: "imgWatermark", group: "img", label: "图片加水印" },
  { key: "imgConvert", group: "img", label: "图片格式转换" },
  { key: "imgResize", group: "img", label: "图片尺寸调整" },
  { key: "imgMontage", group: "img", label: "宫格拼图" },
  // ── 办公与表格 ──
  { key: "officeToPdf", group: "office", label: "转为 PDF" },
  { key: "officeClean", group: "office", label: "清理隐私属性" },
  { key: "officeToTxt", group: "office", label: "导出文本 TXT" },
  { key: "csvConvert", group: "office", label: "编码转换" },
  { key: "eolConvert", group: "office", label: "行尾转换" },
  { key: "csvMerge", group: "office", label: "CSV 合并" },
  { key: "xlsxMerge", group: "office", label: "Excel 合并" },
  { key: "xlsxSplit", group: "office", label: "Excel 拆分" },
  { key: "textMerge", group: "office", label: "文本合并" },
  { key: "exportList", group: "office", label: "导出文件清单" },
  // ── 整理（压缩解压 + 归类查重）──
  { key: "zip", group: "organize", label: "压缩" },
  { key: "extract", group: "organize", label: "解压" },
  { key: "organizeBy", group: "organize", label: "按规则归类" },
  { key: "findDuplicates", group: "organize", label: "查找重复文件" },
  { key: "findEmpty", group: "organize", label: "清理空文件/空文件夹" },
  { key: "dirSizes", group: "organize", label: "空间分析" },
  { key: "compareFolders", group: "organize", label: "文件夹比较" },
  // ── 工具 ──
  { key: "batchRename", group: "tool", label: "批量重命名" },
  { key: "hashCalc", group: "tool", label: "计算校验值" },
  { key: "hashVerify", group: "tool", label: "校验核对" },
  { key: "fileTouch", group: "tool", label: "修改时间与属性" },
  { key: "createLink", group: "tool", label: "创建链接" },
  { key: "fileSplit", group: "tool", label: "文件分割" },
  { key: "fileCombine", group: "tool", label: "文件合并" },
  // ── 全局功能 ──
  { key: "gsearch", group: "global", label: "全盘搜索" },
  { key: "shot", group: "global", label: "截图" },
  { key: "cliphist", group: "global", label: "剪贴板拾取" },
  { key: "preview", group: "global", label: "快速预览" },
];

const DEF_BY_KEY = new Map(STAT_DEFS.map((d) => [d.key, d]));

/** 统计键 → 定义（页面渲染标签/分组用；未知键返回 undefined） */
export function statDef(key: string): StatDef | undefined {
  return DEF_BY_KEY.get(key);
}

/** 任务引擎 JobMode → 统计键（copy/move/delete 不统计 = 文件操作定案范围外；
 *  pdfMerge 与「按文件夹合并」共用 pdfmerge 通道统一计 pdfMerge，
 *  extract 与「解压到…」共用 extract 通道统一计 extract） */
export const JOB_MODE_KEYS: Record<string, string> = {
  pdfmerge: "pdfMerge",
  pdfsplit: "pdfSplit",
  pdfextract: "pdfExtract",
  pdfremove: "pdfRemove",
  pdfrotate: "pdfRotate",
  pdfcompress: "pdfCompress",
  pdfwatermark: "pdfWatermark",
  pdfinsertblank: "pdfInsertBlank",
  pdfencrypt: "pdfEncrypt",
  pdfdecrypt: "pdfDecrypt",
  pdftopng: "pdfToPng",
  officetopdf: "officeToPdf",
  cleanmeta: "officeClean",
  officetotext: "officeToTxt",
  convertenc: "csvConvert",
  converteol: "eolConvert",
  split: "fileSplit",
  combine: "fileCombine",
  mergecsv: "csvMerge",
  mergetexts: "textMerge",
  mergexlsx: "xlsxMerge",
  xlsxsplits: "xlsxSplit",
  zip: "zip",
  extract: "extract",
  imgcompress: "imgCompress",
  imgwatermark: "imgWatermark",
  imgconvert: "imgConvert",
  imgresize: "imgResize",
  imgmontage: "imgMontage",
};



/** 本地时区日期键 "YYYY-MM-DD"（与 Rust 端 today_str 同格式） */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function dayShift(today: string, delta: number): string {
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(y!, m! - 1, d!);
  dt.setDate(dt.getDate() + delta);
  return dayKey(dt);
}

/** 上报一次成功完成（fire-and-forget：统计永不阻塞主流程、失败静默）。
 *  files/bytes = 本次处理文件数与字节数（成果量指标；分析类工具不传）。
 *  Rust 端按档内开关与保留天数裁决落盘，前端不做门控（口径单一来源在后端） */
export function bumpTool(key: string, files = 0, bytes = 0): void {
  api.statsBump(key, files, bytes).catch(() => undefined);
}

/** 累计总次数（全时段） */
export function totalBumps(s: ToolStats): number {
  let n = 0;
  for (const k of Object.keys(s.byTool)) n += normEntry(s.byTool[k]).c;
  return n;
}

/** 近 n 天（含今日）总次数 */
export function rangeTotal(s: ToolStats, n: number, today: string): number {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += s.daily[dayShift(today, -i)] ?? 0;
  return sum;
}

/** 近 n 天逐日序列（升序，含今日；无记录日补 0——趋势柱不断档） */
export function lastNDays(
  s: ToolStats,
  n: number,
  today: string,
): { day: string; count: number }[] {
  const out: { day: string; count: number }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const day = dayShift(today, -i);
    out.push({ day, count: s.daily[day] ?? 0 });
  }
  return out;
}

/** 活跃天数 = daily 窗口内有记录的天数（受保留天数窗口约束，页面文案注明） */
export function activeDays(s: ToolStats): number {
  return Object.keys(s.daily).length;
}

/** 连续使用天数：今天有记录自今天起算，否则自昨天起算（今天刚开始用不算断签），
 *  往回数连续非零日 */
export function streakDays(s: ToolStats, today: string): number {
  let start = s.daily[today] ? 0 : -1;
  let n = 0;
  while (s.daily[dayShift(today, start)] && n < 3650) {
    n++;
    start--;
  }
  return n;
}

/** 聚合结果 → 成果量指标（处理文件/字节总量 + 分工具明细，字节降序） */
/** 展示时间范围的有效天数：range 0 = 保留窗口内全部（keepDays 0 永久 →
 *  365 一年上限），range > 0 取 min(range, cap) */
export function rangeDaysOf(range: number, keepDays: number): number {
  const cap = keepDays > 0 ? Math.min(keepDays, 365) : 365;
  return range > 0 ? Math.min(range, cap) : cap;
}

/** 单工具条目归一（旧档 byTool 值为纯次数 number，v2 起为 {c,f,b}） */
export function normEntry(v: unknown): ToolStatEntry {
  if (typeof v === "number") return { c: v, f: 0, b: 0 };
  const o = (v ?? {}) as Partial<ToolStatEntry>;
  return { c: o.c ?? 0, f: o.f ?? 0, b: o.b ?? 0 };
}

export interface AggEntry {
  key: string;
  c: number;
  f: number;
  b: number;
}

/** 范围内按工具聚合 dailyTool（时间范围切换的数据源）：滚动窗口含今日，
 *  日期键为本地 YYYY-MM-DD 字符串，可直接字典序比较 */
export function aggDailyTool(
  s: ToolStats,
  days: number,
  today: string,
): AggEntry[] {
  const acc = new Map<string, AggEntry>();
  const start = dayShift(today, -(days - 1));
  for (const [day, tools] of Object.entries(s.dailyTool)) {
    if (day < start || day > today) continue;
    for (const [key, raw] of Object.entries(tools)) {
      const e = normEntry(raw);
      const cur = acc.get(key);
      if (cur) {
        cur.c += e.c;
        cur.f += e.f;
        cur.b += e.b;
      } else {
        acc.set(key, { key, ...e });
      }
    }
  }
  return [...acc.values()];
}

/** 聚合结果 → Top 排行（次数降序，同值按键稳定排序） */
export function topFromAgg(agg: AggEntry[], n: number): AggEntry[] {
  return agg
    .filter((a) => a.c > 0)
    .sort((a, b) => b.c - a.c || a.key.localeCompare(b.key))
    .slice(0, n);
}

export interface OutcomeTotals {
  files: number;
  bytes: number;
  /** 有文件处理记录的工具明细（按字节降序） */
  items: AggEntry[];
}

/** 聚合结果 → 成果量指标（处理文件/字节总量 + 分工具明细，字节降序） */
export function outcomeFromAgg(agg: AggEntry[]): OutcomeTotals {
  let files = 0;
  let bytes = 0;
  const items: AggEntry[] = [];
  for (const a of agg) {
    if (a.f <= 0 && a.b <= 0) continue;
    files += a.f;
    bytes += a.b;
    items.push(a);
  }
  items.sort((a, b) => b.b - a.b || b.f - a.f || a.key.localeCompare(b.key));
  return { files, bytes, items };
}

export interface GroupTotal {
  group: StatGroup;
  count: number;
  /** 占累计次数百分比（0-100，一位小数；总数 0 = 0） */
  pct: number;
}

/** 分组汇总（次数降序；分组名经 i18n 在渲染端翻译，此处只出 id 与数值） */
export function groupTotals(s: ToolStats): GroupTotal[] {
  const totals = new Map<StatGroup, number>();
  let all = 0;
  for (const def of STAT_DEFS) {
    const c = normEntry(s.byTool[def.key]).c;
    if (c <= 0) continue;
    totals.set(def.group, (totals.get(def.group) ?? 0) + c);
    all += c;
  }
  const out: GroupTotal[] = [];
  for (const [group, count] of totals) {
    out.push({ group, count, pct: all ? Math.round((count / all) * 1000) / 10 : 0 });
  }
  return out.sort((a, b) => b.count - a.count || a.group.localeCompare(b.group));
}

/** 最近使用距今天数（0 = 今天；纯函数，短语翻译在渲染端做：0→今天 / 1→昨天 /
 *  其余→「{n} 天前」，避免 lib 内嵌模板拼接） */
export function daysAgo(last: number, now: number): number | null {
  if (!last) return null;
  const days = Math.round(
    (new Date(dayKey(new Date(now))).getTime() -
      new Date(dayKey(new Date(last))).getTime()) /
      86_400_000,
  );
  return Math.max(0, days);
}

/* ── 使用动态热力图（GitHub 风格，2026-12-03 用户需求「加一个类似 github
   热力图的显示使用动态」；recharts 无日历热力图，格子网格自绘 + 纯函数算档）── */

export const HEAT_LEVELS = 4;

export interface HeatCell {
  date: string;
  count: number;
  /** 0 = 无使用；1-4 = 相对档位（accent 递进） */
  level: 0 | 1 | 2 | 3 | 4;
  /** 今天之后的未来占位格（渲染为透明） */
  future: boolean;
}

/** 档位阈值：分母下限 8——小数据期（max < 8）单日顶格全深，动态感尽失 */
function levelThresholds(max: number): number[] {
  const base = Math.max(max, 8);
  return [1, Math.ceil(base * 0.25), Math.ceil(base * 0.5), Math.ceil(base * 0.75)];
}

export function heatLevel(count: number, thresholds: number[]): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count >= thresholds[3]!) return 4;
  if (count >= thresholds[2]!) return 3;
  if (count >= thresholds[1]!) return 2;
  return 1;
}

/** 周列网格（列 = 周、行 = 周一..周日，末列为今天所在周；未来日期标 future）。
 *  days 取保留窗口（0 = 永久 → 365 上限，与 GitHub 一年视图同量级） */
export function heatGrid(
  daily: Record<string, number>,
  days: number,
  today: string,
): HeatCell[][] {
  const [ty, tm, td] = today.split("-").map(Number);
  const t = new Date(ty!, tm! - 1, td!);
  const dow = (t.getDay() + 6) % 7; // 0 = 周一
  const weeks = Math.ceil(days / 7);
  const max = Math.max(0, ...Object.keys(daily).map((k) => daily[k] ?? 0));
  const thresholds = levelThresholds(max);
  const grid: HeatCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: HeatCell[] = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(t);
      dt.setDate(t.getDate() - dow - (weeks - 1 - w) * 7 + d);
      const date = dayKey(dt);
      const count = daily[date] ?? 0;
      const future = dt > t;
      col.push({
        date,
        count,
        level: future ? 0 : heatLevel(count, thresholds),
        future,
      });
    }
    grid.push(col);
  }
  return grid;
}
