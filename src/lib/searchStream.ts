// 搜索流式与展示纯函数：reqId 槽位分配、批次累积、结果排序、名称高亮、历史维护。
// 全部为纯函数（铁律：交互逻辑进 lib/ 并配单测），组件层只做状态持有。

import type { FileEntry, SearchBatchEvent } from "./ipc";
import { extOf, typeName } from "./fileIcons";

// ── reqId 分配（每次搜索唯一；发起新搜索前显式 cancel 旧 reqId）────

let reqCounter = 100; // 0 留给"无取消"调用
const paneSeq = new Map<string, number>();

/** 全盘搜索面板取号 */
export function nextGlobalSearchReq(): number {
  return ++reqCounter;
}

/** 窗格搜索取号（同窗格序号单调，配合显式取消实现"连打作废旧扫描"） */
export function nextPaneSearchReq(paneId: string): number {
  paneSeq.set(paneId, (paneSeq.get(paneId) ?? 0) + 1);
  return ++reqCounter;
}

// ── 流式累积 ───────────────────────────────────────────────────────

export interface StreamState {
  entries: FileEntry[];
  scanned: number;
  truncated: boolean;
}

export const EMPTY_STREAM: StreamState = { entries: [], scanned: 0, truncated: false };

/** 累积一批流式命中（reqId 不是当前活跃请求则丢弃）；终态响应到达后整体替换 */
export function applyBatch(state: StreamState, batch: SearchBatchEvent, activeReq: number | null): StreamState {
  if (activeReq === null || batch.reqId !== activeReq) return state;
  return {
    entries: state.entries.concat(batch.entries),
    scanned: batch.scanned,
    truncated: state.truncated,
  };
}

// ── 结果排序（客户端再排序；与 Rust 端一致的自然序语义）──────────

export type ResultSortKey = "name" | "path" | "mtime" | "size" | "type";

export type SortDir = "asc" | "desc";

export interface ResultSort {
  key: ResultSortKey;
  dir: SortDir;
}

const RESULT_SORT_KEYS: readonly ResultSortKey[] = ["name", "path", "mtime", "size", "type"];

/** 默认排序态（settings.gsearchSort 的缺省值与脏档回落） */
export const DEFAULT_RESULT_SORT: ResultSort = { key: "name", dir: "asc" };

/** 切到新列时的起步方向：名称 / 类型 / 位置 = 升序；修改时间 = 最新在前、
 *  大小 = 最大在前——这两列的用户意图几乎恒为倒序（Explorer 点「修改日期」
 *  首次即最新在前同款），首次点击直达，省一次反转 */
export function defaultSortDir(key: ResultSortKey): SortDir {
  return key === "mtime" || key === "size" ? "desc" : "asc";
}

/** 列头点击后的排序态：同列反向，异列切到该列的起步方向 */
export function nextSort(cur: ResultSort, key: ResultSortKey): ResultSort {
  if (cur.key === key) return { key, dir: cur.dir === "asc" ? "desc" : "asc" };
  return { key, dir: defaultSortDir(key) };
}

/** settings.json 载入守卫：非对象 / 键或方向非法 → 整档回落默认 */
export function sanitizeResultSort(raw: unknown): ResultSort {
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_RESULT_SORT };
  const { key, dir } = raw as { key?: unknown; dir?: unknown };
  if (typeof key !== "string" || !(RESULT_SORT_KEYS as readonly string[]).includes(key)) {
    return { ...DEFAULT_RESULT_SORT };
  }
  return { key: key as ResultSortKey, dir: dir === "desc" ? "desc" : "asc" };
}

// ── 后端真排序（2026-12-28 第三批）────────────────────────────────

export interface BackendSort {
  key: "size" | "mtime";
  dir: SortDir;
}

/** size/mtime = 需要后端真排序的键：索引通道对全部命中补元数据后按请求序排序
 *  再截断（否则前端只对「名称序前 N 条」再排，最大/最新不一定是全库的）。
 *  name/path/type 不下发——名称与类型派生的数据都在已加载批次内，客户端排序
 *  即为全序，避免无谓重查询 */
export function backendSortOf(sort: ResultSort): BackendSort | null {
  return sort.key === "size" || sort.key === "mtime"
    ? { key: sort.key, dir: sort.dir }
    : null;
}

/** 非数字段的比较器 = Intl.Collator("zh", accent)（模块级缓存，热路径零构造）：
 *  中文按拼音（对齐 StrCmpLogicalW 中文系统）；accent 档 = 大小写不敏感但区分
 *  变音符。实测 5000 条混排名称整体排序 5.5ms，比旧手写码点比较（10.8ms）快 */
const NAME_COLLATOR = new Intl.Collator("zh", { numeric: true, sensitivity: "accent" });
const ASCII_RE = /^[\x00-\x7F]/;

/** 一个非数字段：西文段恒在中文段前（资源管理器口径——注意 Intl zh 缺省把 Han
 *  排在 Latin 前，与资源管理器相反，不能裸用 collator 跨西文/中文比较）；
 *  同类段内交 collator（中文拼音 / 西文字母） */
function segCompare(sa: string, sb: string): number {
  const aa = ASCII_RE.test(sa);
  const ab = ASCII_RE.test(sb);
  if (aa !== ab) return aa ? -1 : 1;
  return NAME_COLLATOR.compare(sa, sb);
}

/** 自然排序（资源管理器 / StrCmpLogicalW 中文系统口径）：数字段按值比较；
 *  西文排在中文前；中文段内按拼音。旧实现非数字段按 Unicode 码点，中文系统里
 *  「参数配置」排在「报表汇总」前，与窗格列表 / Explorer 顺序分裂。
 *  已知残差：共享西文前缀后在「汉字 vs 西文字母」处分歧的两串（如 A报表 vs
 *  AB中文）按 collator 内部序（汉字在前），与资源管理器相反——段级分流已覆盖
 *  首字符与常见形态，此残差不再为它加逐字符状态机 */
export function naturalCompare(a: string, b: string): number {
  const ra = /(\d+)|(\D+)/g;
  const rb = /(\d+)|(\D+)/g;
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  let ma: RegExpExecArray | null;
  let mb: RegExpExecArray | null;
  let ia = 0;
  let ib = 0;
  while (ia < la.length && ib < lb.length && (ma = ra.exec(la)) && (mb = rb.exec(lb))) {
    ia = ma.index + ma[0].length;
    ib = mb.index + mb[0].length;
    if (ma[1] !== undefined && mb[1] !== undefined) {
      const diff = Number(ma[1]) - Number(mb[1]);
      if (diff !== 0) return diff;
    } else {
      const c = segCompare(ma[0], mb[0]);
      if (c !== 0) return c;
    }
  }
  return la.length - lb.length || (la < lb ? -1 : la > lb ? 1 : 0);
}

/** 类型列文本的缺省算法（渲染端未注入翻译函数时的回落）：中文源键 + 大写扩展名，
 *  与 GlobalSearch 行内渲染同式 */
function defaultTypeLabel(e: FileEntry): string {
  return typeName(e.name, e.isDir).replace("{ext}", extOf(e.name).toUpperCase());
}

/** 结果排序：文件夹恒在前（与列表语义一致），再按所选键与方向。
 *  大小 / 时间平局追加名称兜底（与窗格 Rust 比较器同口径），全部列的末位以
 *  路径收口——总序确定，同名同大小的条目不再依赖两套引擎各异的产出序。
 *  `typeLabel` = 类型列显示文本（渲染端经 t() 翻译的那一串）：类型排序的键
 *  就是用户看到的字——`TYPE_NAMES` 把几十个扩展名归为同一类型名（png / jpg /
 *  heic… 全是「图片文件」），按扩展名排会把同一类型打散夹在别的类型之间；
 *  同名类型内再按扩展名、名称细分 */
export function sortResults(
  entries: FileEntry[],
  key: ResultSortKey,
  dir: SortDir = "asc",
  typeLabel?: (e: FileEntry) => string,
): FileEntry[] {
  const sign = dir === "desc" ? -1 : 1;
  // 排序键预计算（decorate-sort）：类型名经翻译函数逐条算得，塞进比较器 =
  // N·logN 次词典查找与模板替换
  const byType = key === "type";
  const label = byType ? (typeLabel ?? defaultTypeLabel) : null;
  const keyed = entries.map((e) => ({
    e,
    type: label ? label(e) : "",
    ext: byType && !e.isDir ? extOf(e.name).toLowerCase() : "",
  }));
  keyed.sort((a, b) => {
    if (a.e.isDir !== b.e.isDir) return a.e.isDir ? -1 : 1;
    if (key === "path") return naturalCompare(a.e.path, b.e.path) * sign;
    let ord: number;
    switch (key) {
      case "mtime":
        ord = a.e.mtimeMs - b.e.mtimeMs || naturalCompare(a.e.name, b.e.name);
        break;
      case "size":
        ord = a.e.size - b.e.size || naturalCompare(a.e.name, b.e.name);
        break;
      case "type":
        ord =
          naturalCompare(a.type, b.type) ||
          naturalCompare(a.ext, b.ext) ||
          naturalCompare(a.e.name, b.e.name);
        break;
      default:
        ord = naturalCompare(a.e.name, b.e.name);
    }
    return (ord || naturalCompare(a.e.path, b.e.path)) * sign;
  });
  return keyed.map((k) => k.e);
}

// ── 焦点行 / Shift 锚点按路径解析 ─────────────────────────────────
// 结果列表会重排（点列头）与收窄（二次过滤），行下标随之失效；焦点与锚点按
// 路径存、渲染时解析成下标，才能保证「焦点行仍是同一个文件」（2026-12-28：
// 旧版按下标存，点列头重排后高亮与预览漂到别的文件上、Shift 范围选从错位
// 的锚点起算）。

/** 路径 → 当前行下标 */
export function pathIndexOf(entries: readonly FileEntry[]): Map<string, number> {
  const m = new Map<string, number>();
  entries.forEach((e, i) => m.set(e.path, i));
  return m;
}

/** 焦点行下标：显式焦点文件仍在列表 = 其下标；不在（被过滤隐藏 / 被新结果
 *  替换）= -1 无焦点行——Enter 不落到别的文件上；从未显式选中（null）= 默认首行 */
export function focusIndexOf(
  focusPath: string | null,
  pathIndex: ReadonlyMap<string, number>,
  count: number,
): number {
  if (focusPath === null) return count > 0 ? 0 : -1;
  return pathIndex.get(focusPath) ?? -1;
}

/** Shift 范围选择的锚点下标：锚点文件不在列表时回落焦点行，焦点行也无时回落
 *  目标行自身（范围退化为单行，不产生负下标切片） */
export function anchorIndexOf(
  anchorPath: string | null,
  focus: number,
  target: number,
  pathIndex: ReadonlyMap<string, number>,
): number {
  if (anchorPath !== null) {
    const i = pathIndex.get(anchorPath);
    if (i !== undefined) return i;
  }
  return focus >= 0 ? focus : target;
}

/** 范围选择的闭区间（升序） */
export function rangeOf(a: number, b: number): [number, number] {
  return a <= b ? [a, b] : [b, a];
}

// ── 遍历截断判定（补全入口的驱动条件）──────────────────────────────

/** 遍历通道截断：scan 引擎的 truncated =「扫描没做完」（400 万条目 / 30s 时限
 *  上限，并行目录顺序不定 → 同一查询随机漏目录，本机 458 万条时每轮必截断）；
 *  索引通道的 truncated 语义不同（命中超 2 万护栏，全卷已扫完）。前端据此在
 *  空态与状态条给「开启索引模式」补全入口 */
export function isTraversalTruncated(
  res: { engine: string; truncated: boolean } | null | undefined,
): boolean {
  return !!res && res.engine === "scan" && res.truncated;
}

// ── 名称高亮（子串词字面命中；拼音首字母词标记对应汉字区间）────────

export interface NamePart {
  text: string;
  hit: boolean;
}

/** 属性过滤词前缀（Rust matcher 同款：ext/size/dm 及长别名）——不参与名称高亮 */
const ATTR_TERM_RE = /^(?:ext|extension|size|filesize|dm|datemodified):/;

function isHanziChar(c: string): boolean {
  return /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(c);
}

/**
 * 拼音首字母命中 → 名称字符区间：term 在 py 串（`FileEntry.py`，Rust
 * `pinyin_initials` 产物）中的码位区间映射回名称下标。返回值为 **UTF-16
 * 码元下标**——与名称字面通道的 indexOf/marks 同口径；码点计数在返回前
 * 折算成码元（emoji/扩展区字符一字符记 2），否则含代理对的名称高亮错位
 * 并拆散代理对。对齐规则与 Rust 构建侧一致（每字符贡献：汉字 1 个首字母
 * / 非汉字取小写展开），命中即说明首字母通道匹配成立，可安全高亮。
 * 无对应返回 null。
 */
export function pinyinHighlightRange(
  name: string,
  py: string,
  term: string,
): [number, number] | null {
  if (!term || !py) return null;
  const at = py.indexOf(term);
  if (at < 0) return null;
  const termEnd = at + term.length;
  let pyIdx = 0;
  let start = -1;
  let end = -1;
  let cu = 0; // 码元下标（surrogate pair 记 2）
  for (const ch of name) {
    const contrib = isHanziChar(ch) ? 1 : ch.toLowerCase().length;
    const segEnd = pyIdx + contrib;
    if (segEnd > at && pyIdx < termEnd) {
      if (start < 0) start = cu;
      end = cu + ch.length;
    }
    pyIdx = segEnd;
    cu += ch.length;
  }
  return start >= 0 ? [start, end] : null;
}

/** 空白切词 + 双引号内不切（与 Rust split_ws_respect_quotes 同款；引号字符保留） */
function splitQueryTokens(query: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuote = false;
  for (const c of query) {
    if (c === '"') {
      inQuote = !inQuote;
      cur += c;
    } else if (/\s/.test(c) && !inQuote) {
      if (cur) out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * 按查询词切分名称用于高亮。与 Rust 端解析对齐：`!` 排除词与 ext:/size:/dm:
 * 属性词跳过；双引号短语剥壳后按字面子串高亮；通配符/路径词跳过。
 * `py` = `FileEntry.py`（拼音首字母串，可选）：子串未命中的词在其上做首字母
 * 匹配，命中则标记对应的汉字区间（与 Rust 首字母通道同语义）。
 * 返回交替的 hit 段；无命中返回整段原文。
 */
export function highlightParts(
  name: string,
  query: string,
  py?: string[] | null,
): NamePart[] {
  const terms = splitQueryTokens(query.toLowerCase()).flatMap((raw): string[] => {
    if (!raw || raw.startsWith("!") || ATTR_TERM_RE.test(raw)) return [];
    // 双引号短语 = 字面子串（引号内通配符也按字面）
    if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
      const inner = raw.slice(1, -1);
      return inner ? [inner] : [];
    }
    return /[*?\\/]/.test(raw) ? [] : [raw];
  });
  if (!terms.length) return [{ text: name, hit: false }];
  const lower = name.toLowerCase();
  // 每个字符标记是否被任一词覆盖
  const marks = new Array<boolean>(name.length).fill(false);
  for (const t of terms) {
    let literal = false;
    let from = 0;
    while (from <= lower.length - t.length) {
      const i = lower.indexOf(t, from);
      if (i < 0) break;
      literal = true;
      for (let k = i; k < i + t.length; k++) marks[k] = true;
      from = i + Math.max(1, t.length);
    }
    // 拼音首字母通道：字面未覆盖且 py 变体含该词 → 标记对应汉字区间
    //（多变体：2026-11-05 起随 Rust pinyin_initial_variants 下发，逐个试）
    if (!literal && py?.length) {
      for (const v of py) {
        const r = pinyinHighlightRange(name, v, t);
        if (r) {
          for (let k = r[0]; k < r[1]; k++) marks[k] = true;
          break;
        }
      }
    }
  }
  const parts: NamePart[] = [];
  let cur = "";
  let curHit = marks[0] ?? false;
  for (let i = 0; i < name.length; i++) {
    if (marks[i] === curHit) {
      cur += name[i];
    } else {
      if (cur) parts.push({ text: cur, hit: curHit });
      cur = name[i];
      curHit = marks[i];
    }
  }
  if (cur) parts.push({ text: cur, hit: curHit });
  return parts.length ? parts : [{ text: name, hit: false }];
}

// ── 搜索历史 ───────────────────────────────────────────────────────

export const SEARCH_HISTORY_CAP = 20;

/** 去重置顶 + 截断 */
export function pushSearchHistory(history: string[], query: string): string[] {
  const q = query.trim();
  if (!q) return history;
  return [q, ...history.filter((h) => h !== q)].slice(0, SEARCH_HISTORY_CAP);
}

// ── 常用类型预设（Everything Filters 同款场景）────────────────────

export interface GsTypePreset {
  key: string;
  label: string;
  /** `;` 分隔的扩展名表（空 = 不过滤） */
  exts: string;
}

/** 预设不走 IPC 新参数：组合成 ext: 属性词追加到查询（Rust matcher 两引擎同语义），
 *  历史记录/名称高亮仍用用户原始输入 */
export const GSEARCH_TYPE_PRESETS: GsTypePreset[] = [
  { key: "any", label: "常用类型", exts: "" },
  { key: "docs", label: "文档", exts: "pdf;doc;docx;dot;dotx;odt;ott;rtf;wps;txt;md;csv;tsv;xps" },
  { key: "sheets", label: "表格", exts: "xls;xlsx;xlsm;xlsb;xlt;xltx;ods;ots;csv;tsv;et" },
  { key: "slides", label: "演示", exts: "ppt;pptx;pptm;pot;potx;pps;ppsx;odp;otp" },
  { key: "images", label: "图片", exts: "png;jpg;jpeg;gif;webp;bmp;svg;ico;tif;tiff;heic;avif;psd;ai" },
  { key: "audio", label: "音频", exts: "mp3;wav;flac;m4a;aac;ogg;opus;wma;aiff;ape;mid" },
  { key: "video", label: "视频", exts: "mp4;mkv;avi;mov;wmv;flv;webm;mpg;mpeg;rm;rmvb;m2ts;3gp" },
  { key: "archives", label: "压缩包", exts: "zip;rar;7z;tar;gz;bz2;xz;zst;tgz;cab;iso" },
  { key: "apps", label: "程序", exts: "exe;msi;lnk;bat;cmd;ps1;dll;jar;apk" },
];

/** 类型选择选项（窗格搜索与全盘搜索共用）：all + files/dirs + 常用类型预设 */
export const SEARCH_TYPE_OPTIONS: { value: string; label: string; title?: string }[] = [
  { value: "all", label: "全部" },
  { value: "files", label: "文件" },
  { value: "dirs", label: "文件夹" },
  ...GSEARCH_TYPE_PRESETS.filter((p) => p.exts).map((p) => ({
    value: p.key,
    label: p.label,
    title: p.exts,
  })),
];

/** 用户查询 + 类型预设 → 发往后端的实际查询（预设不过滤时原样返回） */
export function composeTypeFilterQuery(query: string, presetKey: string): string {
  const q = query.trim();
  const preset = GSEARCH_TYPE_PRESETS.find((p) => p.key === presetKey);
  return preset && preset.exts ? `${q} ext:${preset.exts}` : q;
}

// ── 上限档 / 类型选择的持久化守卫（2026-12-28 第三批）──────────────

/** 结果数量上限档（settings.gsearchMax 合法档） */
export const GS_MAX_OPTIONS = [500, 2000, 5000];

/** settings 载入守卫：非法档回落 500 */
export function sanitizeGsMax(v: unknown): number {
  return (GS_MAX_OPTIONS as readonly number[]).includes(v as number) ? (v as number) : 500;
}

/** settings 载入守卫：类型键不在 SEARCH_TYPE_OPTIONS → 回落 all */
export function sanitizeGsType(v: unknown): string {
  return SEARCH_TYPE_OPTIONS.some((o) => o.value === v) ? (v as string) : "all";
}
