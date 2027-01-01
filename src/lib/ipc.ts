// 与 Rust 结构体一一对应的 IPC 类型与封装（serde rename_all = "camelCase"）
import type { RenameOp } from "./batchRename";
import type { SheetRowMode } from "./sheetGrid";
import type { GlassTune } from "./glassTune";
import { GLASS_TUNE_PRESETS } from "./glassTune";
import type { Skin } from "./skin";
import type { ResultSort } from "./searchStream";
import { invoke } from "@tauri-apps/api/core";
import { diagLog } from "./diag";

export const THIS_PC = "::{ThisPC}";
/** 回收站虚拟页哨兵路径（2026-11-25）：不经 list_dir，走 recyclebin_* 命令族 */
export const RECYCLE_BIN = "::{RecycleBin}";

/** 回收站条目（Rust recyclebin::RecycleEntry 镜像）：$I 元数据直读 */
export interface RecycleEntry {
  /** 原文件名（展示名） */
  name: string;
  /** 原完整路径（还原目标 / 原位置列展示） */
  origPath: string;
  /** $I 元数据文件路径 */
  iPath: string;
  /** $R 数据本体路径（本条目的「路径」标识） */
  rPath: string;
  isDir: boolean;
  /** 原字节数 */
  size: number;
  /** 删除时刻（Unix ms） */
  deletedMs: number;
}

/** 还原/清空结果：成功数 + 逐项失败（人话 message） */
export interface RecycleOpResult {
  ok: number;
  failed: { path: string; message: string }[];
}

export type SortKey = "name" | "size" | "mtime" | "type";
export interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}
export type ViewMode = "list" | "details" | "grid";
/** 冲突策略：copyRename / copyRename:en = 同窗格粘贴副本（`名 - 副本` / `名 - 副本 (2)`，
 *  冒号后缀选界面语言；不预检不弹框，见 lib/operations.ts 的 transfer） */
export type Policy = "overwrite" | "skip" | "rename" | "copyRename" | "copyRename:en";
/** V2 颜色标记键（与 index.css --np-tag-* token 一一对应） */
export type TagColor = "red" | "orange" | "yellow" | "green" | "blue" | "purple";

/** 云文件占位状态（Rust fs/entry.rs CloudState 镜像，2026-12-10 OneDrive
 *  同步状态列）：cloudOnly = 仅在线云占位（读取才水合）；local = 占位已
 *  水合本地可用；pinned = 始终保留在此设备（用户离线保存/固定）。普通
 *  文件 = null */
export type CloudFileState = "cloudOnly" | "local" | "pinned";

export interface FileAttrs {
  hidden: boolean;
  system: boolean;
  readonly: boolean;
  cloudState?: CloudFileState | null;
  /** 占用锁定（Rust fs/cloud.rs enrich_occupied_locks 镜像，2026-12-11 坚果云
   *  Explorer 同款黄锁）：true = 被他进程占用（Excel/Word 等持拒绝写删共享
   *  句柄）；false = 无占用；null = 探测失败未知（不渲染）。仅云根目录分页
   *  探测，普通目录恒 null */
  occupied?: boolean | null;
  /** 局域网共享（Rust fs/cloud.rs enrich_shared_marks 镜像，2026-12-11「一劳
   *  永逸包」2a）：System.IsShared（SMB 共享文件夹 = true）。仅目录下发 */
  shared: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
  /** 创建时间（§7.3 属性对话框）；文件系统不支持时为 0 */
  ctimeMs: number;
  attrs: FileAttrs;
  /** 拼音首字母匹配变体（首字母跳转用；多音字全读音首字母组合、首选在前，
   *  与 Rust pinyin_initial_variants 同源；不含汉字为 null，前端回落名称前缀匹配） */
  py: string[] | null;
}

/** shell overlay 角标处理器（Rust fs/overlay.rs OverlayHandlerBadge 镜像，
 *  2026-12-11「挨个问」通道）：每家同步盘/加密软件按 shell 扩展协议注册的
 *  角标处理器，id = 注册表键名；png = 32×32 角标图（提取失败 null） */
export interface OverlayHandlerBadge {
  id: string;
  png: string | null;
}

/** 同步根全局状态（Rust commands/drives.rs SyncRootStatus 镜像，2026-12-11
 *  「一劳永逸包」4，Win11 面包屑「同步已完成」同源通道）：label = 提供商
 *  本地化文案（如「同步已完成」）；icon = 状态图标 data URL（非 file://
 *  资源或读取失败 = null，仅文案） */
export interface SyncRootStatus {
  label: string;
  icon: string | null;
}

/** 状态列角色（Rust fs/overlay.rs classify_state_role 镜像，按处理器图标
 *  资源名分类）：replace = 同步中瞬态（替换基础状态图标）；append = 附加
 *  修饰（锁定/待处理等，与基础图标并排）；skip = 与基础状态重复（不下发，
 *  前端不会见到） */
export type OverlayStateRole = "replace" | "append" | "skip";

export interface OverlayStateBadge {
  id: string;
  role: OverlayStateRole;
}

/** 逐路径角标询问结果：overlay = 首个认领处理器 id（图标角标用，无人认领
 *  = null）；states = 非 Skip 认领的状态徽章（状态列组合渲染用） */
export interface OverlayBadge {
  path: string;
  overlay: string | null;
  states: OverlayStateBadge[];
}

/** 日期分组桶号（Rust fs/sort.rs date_group_of 镜像，2027-01-01）：桶序 =
 *  显示序（新 → 旧），组头文案映射见 lib/dateGroups.ts；255 = 无时间沉底 */
export type DateGroupKey = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 255;
export const DG_NONE: DateGroupKey = 255;

export interface DirPage {
  total: number;
  entries: FileEntry[];
  /** 日期分组桶（与 entries 逐条对齐；未启用分组 = 缺席，照旧渲染）
   *  （Rust fs/sort.rs DirPage.groups 镜像） */
  groups?: DateGroupKey[];
}

/** 配置备份条目（config_backup.rs::BackupMeta 镜像，2026-12-09 设置页备份清单） */
export interface ConfigBackupInfo {
  /** 备份目录名（恢复命令的定位键） */
  name: string;
  /** upgrade = 升级自动 / manual = 手动 / prerestore = 恢复前安全快照 /
   *  auto = 本地定时自动（2026-12-12） */
  kind: "upgrade" | "manual" | "prerestore" | "auto";
  /** 升级备份的旧版本（其余类别 null） */
  fromVersion: string | null;
  /** 备份时的新版本 / 当前版本 */
  toVersion: string | null;
  /** 内嵌时间戳原串 YYYYMMDD-HHMMSS（排序键） */
  stamp: string;
  /** 展示串 YYYY-MM-DD HH:MM:SS */
  stampText: string;
  /** 备份目录总字节数 */
  bytes: number;
  /** 备份内文件总数 */
  files: number;
}

/** WebDAV 云端备份凭据状态（2026-12-12）：密码永不回明文，只回有无 */
export interface CloudBackupStatus {
  hasPassword: boolean;
}

export interface SearchResult {
  entries: FileEntry[];
  truncated: boolean;
  /** 实际遍历的条目数（状态条"已扫描"展示；索引通道无此语义恒 0） */
  scanned: number;
  /** 搜索耗时（毫秒，窗格状态条展示） */
  elapsedMs: number;
  /** 服务引擎："index"（NTFS 索引）| "scan"（实时遍历） */
  engine: "index" | "scan";
}

/** 全盘搜索结果（index = NTFS 索引通道；scan = 实时遍历兜底） */
export interface GlobalSearchResult {
  entries: FileEntry[];
  truncated: boolean;
  /** 实际扫描的条目数 */
  scanned: number;
  elapsedMs: number;
  engine: "index" | "scan";
  /** engine = "scan" 且索引模式已开启时的回退原因（守护未运行/索引过期等） */
  fallbackReason: string | null;
}

/** search-batch 事件载荷：遍历命中的流式批次（前端按 reqId 累积渲染） */
export interface SearchBatchEvent {
  reqId: number;
  entries: FileEntry[];
  scanned: number;
}

/** 快速预览：文本直读结果（Rust 端 BOM→UTF-8→GB18030 探测） */
export interface PreviewTextResult {
  content: string;
  truncated: boolean;
  /** "UTF-8" | "UTF-16LE" | "UTF-16BE" | "GB18030" | "binary" */
  encoding: string;
  /** 前 8KB 含 NUL，按二进制处理（回落元信息卡） */
  binary: boolean;
}

/** 表格合并单元格：0 基锚点 + 跨度（xlsx/xlsm/ods 解析，其余格式为空数组） */
export interface SheetMerge {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

/** 结构化文档块（2026-10-18）：docx/pptx/odt/odp/rtf/eml/msg 富预览单元 */
export interface OfficeBlock {
  /** "heading" | "para" | "list" | "table" | "kv" | "note" */
  kind: string;
  /** 标题级别(1-6) / 列表缩进层级 */
  level: number;
  text: string;
  /** 仅 kv：标签（主题/发件人/附件…） */
  label: string;
  /** 仅 table：行×格 */
  rows: string[][];
}

/** 快速预览：office 文本抽取的一节（docx=正文/第 N 页；pptx=幻灯片 N；表格=工作表名） */
export interface OfficeSection {
  title: string;
  text: string;
  truncated: boolean;
  merges: SheetMerge[];
  /** 结构化块（非空时前端按块渲染，空则回退纯文本 pre） */
  blocks?: OfficeBlock[];
}

export interface OfficeTextResult {
  kind: "docx" | "slides" | "sheet" | "epub" | "email";
  sections: OfficeSection[];
  truncated: boolean;
  /** epub 封面（PNG data URL）；其余类型为 null */
  cover?: string | null;
}

/** doc/ppt COM 转 PDF 预览回执（pdfPath 经 asset protocol 直读） */
export interface DocPdfPreview {
  pdfPath: string;
  cached: boolean;
}

/** 仓库版本清单（update.json；Rust 侧 PowerShell 双源直取，见 commands/update.rs） */
export interface UpdateManifestDto {
  version: string;
  pubDate: string | null;
  notes: string[];
  /** 版本简介一句话（空串 = 清单未提供，关于浮窗不渲染简介行） */
  summary: string;
  /** 命中的拉取源："Gitee" | "GitHub" */
  source: string;
}

/** fetch_update_manifest 回执：manifest 为 null 时 errors 为逐源失败原因 */
export interface UpdateFetchResult {
  manifest: UpdateManifestDto | null;
  errors: string[];
}

/** 快速预览：压缩包内条目（不解压，仅清单） */
export interface ArchiveEntry {
  name: string;
  size: number;
  isDir: boolean;
}

export interface ArchiveListing {
  total: number;
  entries: ArchiveEntry[];
  /** 条目数超 500 截断，total 仍为真实总数 */
  truncated: boolean;
}

/** 搜索结果类型过滤 */
export type SearchTypeFilter = "all" | "files" | "dirs";

/** 索引模式状态回执（index_status）：daemon.json 配置的卷 + 各卷建索引回执 */
export interface IndexStatus {
  daemonAlive: boolean;
  enabled: boolean;
  /** daemon.json 启用的卷清单——建索引期间 volumes 尚无该卷条目，据此判定"初建中" */
  configured: string[];
  volumes: Record<string, IndexVolumeStatus>;
}

export interface IndexVolumeStatus {
  entries: number;
  fresh: boolean;
  error: string | null;
}

/** 重复文件组（同 SHA-256 指纹，>1 份） */
export interface DupGroup {
  hash: string;
  size: number;
  paths: string[];
}

/** 目录体积条目（文件夹 = 递归合计） */
export interface DirSizeEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  files: number;
}

/** 双文件夹比较：相对路径条目 */
export interface CompareRelItem {
  rel: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
}

export interface CompareResult {
  aOnly: CompareRelItem[];
  bOnly: CompareRelItem[];
  differ: CompareRelItem[];
  same: number;
}

/** 空文件/空文件夹扫描结果（0 字节文件 + 无子项目录） */
export interface EmptyScan {
  emptyFiles: string[];
  emptyDirs: string[];
  scanned: number;
}

/** 批量新建文件夹回执（created = 实际路径，与磁盘重名时自动 "(2)" 递增） */
export interface CreateDirsResult {
  created: string[];
  failed: { name: string; message: string }[];
}

/** 导出文件清单回执（path = 实际落点，重名自动 "(2)" 递增；count = 行数） */
export interface ExportedListing {
  path: string;
  count: number;
}

/** 导出文件清单格式（Rust fs/listing.rs 四格式：xlsx 工作簿 / CSV / MD / txt） */
export type ListingFormat = "xlsx" | "csv" | "md" | "txt";

// ── 文件工具（2026-11-09 功能库「工具」组，Rust commands/filetools_cmds.rs）──

export type HashAlgo = "md5" | "sha1" | "sha256" | "sha512";

/** 单文件哈希结果（hash = null 时 error 给出原因，逐行展示不中断批量） */
export interface HashRow {
  path: string;
  name: string;
  hash: string | null;
  error: string | null;
}

/** 校验文件核对单行（status ∈ ok/mismatch/missing/error） */
export interface VerifyRow {
  name: string;
  expected: string;
  actual: string | null;
  status: "ok" | "mismatch" | "missing" | "error";
}

/** 校验文件核对报告（algo = 按扩展名/哈希长度推断） */
export interface VerifyReport {
  algo: HashAlgo;
  total: number;
  okCount: number;
  rows: VerifyRow[];
}

/** 时间戳/属性批改回执（best-effort：逐项失败不中断整批） */
export interface MetaResult {
  applied: number;
  failed: { path: string; message: string }[];
}

/** 批量改名回执单行（Rust commands/files.rs RenameOutcome 镜像）：
 *  ok=false 时 message 给原因；成功 to = 实际落点全路径 */
export interface RenameOutcome {
  from: string;
  name: string;
  ok: boolean;
  to: string;
  message: string;
}

export interface DriveInfo {
  letter: string;
  label: string;
  driveType: "fixed" | "removable" | "cdrom" | "remote";
  totalBytes: number;
  freeBytes: number;
  /** 卷信息是否可读（2026-11-27）：断连网络盘/未就绪设备 false，此电脑页
   *  「可用空间」列显示「不可用」而非误导的 0 B */
  reachable: boolean;
}

/** 云同步根（OneDrive/坚果云）（Rust commands/drives.rs CloudRootInfo 镜像）：
 *  name = 客户端显示名（Explorer 同款，如 "OneDrive - Personal"），
 *  path = 本地同步根全路径（真实目录，浏览/导航全链路可用）；
 *  custom = 坚果云自选同步文件夹（OS 同步根枚举补齐的任意路径同步单元）——
 *  磁盘上的普通目录，cloudRootSelf 跳过「上一级 = 此电脑」的类磁盘语义
 *  走物理父目录（2026-12-10 用户反馈「这种自选的同步文件夹要能够返回文件
 *  夹上一级」）；OneDrive 根与坚果云云桥根恒 false */
export interface CloudRootInfo {
  name: string;
  path: string;
  custom: boolean;
}

/** 快速访问条目（Rust commands/drives.rs QuickAccessInfo 镜像，2026-12-18）：
 *  资源管理器「快速访问」同源映射，二轮定案「只映射系统文件夹就行」——仅
 *  收已知文件夹（自定固定/常用文件夹 Rust 端整条剔除），此电脑页直导航用；
 *  name = shell 显示名（本机 UI 语言）；path = 文件系统全路径（真实目录）；
 *  kind = 已知文件夹身份（desktop/downloads/documents/pictures/music/videos，
 *  恒有值）——类型列「系统文件夹」与语义图标单源 */
export interface QuickAccessInfo {
  name: string;
  path: string;
  kind: string;
}

/** 系统字体族（Rust commands/fonts.rs SysFont 镜像，DirectWrite 枚举）：
 *  name = CSS font-family 直用家族名（en 名优先，跨 UI 语言稳定）；
 *  display = 界面展示名（zh 本地化名优先，如「微软雅黑」）；
 *  cjk = 是否支持中文（三汉字探针，含简体特有字——日韩字体排除） */
export interface SysFont {
  name: string;
  display: string;
  cjk: boolean;
}

/** 云占位项 pin 批量回执（Rust commands/files.rs CloudPinOutcome 镜像）：
 *  pinned = 本次设置方向；ok = 成功数；failed = 失败项「文件名：原因」 */
export interface CloudPinOutcome {
  pinned: boolean;
  ok: number;
  failed: string[];
}

export interface ConflictInfo {
  sourceName: string;
  existingIsDir: boolean;
  existingSize: number;
}

/** Rust AppError 镜像（src-tauri/src/commands/files.rs）：全部命令的错误通道。
 *  invoke reject 时 Tauri 抛出的就是该对象（不再是字符串），展示时请自行格式化 */
export interface AppError {
  code:
    | "E_NOT_FOUND"
    | "E_PERM"
    | "E_EXISTS"
    | "E_INVALID_NAME"
    | "E_IO"
    | "E_UNKNOWN"
    | "E_UNSUPPORTED"
    // Rust 侧其余产出点（2026-11-01 审查补齐）：回收站还原（jobs_cmds）
    | "E_TRASH"
    // PDF 任务（pdf_cmds）
    | "E_PDF"
    // 索引模式取消（index）
    | "E_CANCELLED"
    // 分析类任务的失败通道（analyze_cmds）
    | "E_JOB_FAILED"
    // 解除占用命令（locks_cmds，2026-11-01）
    | "E_LOCKS";
  message: string;
}

/** 删除失败的结构化原因（Rust jobs::FailReason 镜像，serde camelCase）；
 *  job-done 的 failed[].reason 下发，inUse 触发「解除占用」对话框 */
export type FailReason = "inUse" | "accessDenied" | "missing" | "password";

/** 设备与运行环境（Rust commands/system_info.rs 镜像，关于弹窗展示） */
export interface SystemInfo {
  /** "Windows 11 专业版 (build 22631)" */
  os: string;
  /** "12th Gen Intel Core i7-12700 · 20 线程" */
  cpu: string;
  /** 逻辑处理器数（性能模式判定用；0 = 不可得） */
  cpuThreads: number;
  /** 物理内存总量 GB（1 位小数） */
  memoryGb: number;
  /** 显卡型号（硬件适配器，主卡在前，软件渲染器已滤除） */
  gpus: string[];
}

/** 诊断日志级别名（Rust diag::Level::name 镜像；mark = 用户标记） */
export type DiagLevelName = "debug" | "info" | "warn" | "error" | "mark";

/** 诊断日志条目（Rust commands/diag_cmds.rs DiagLine 镜像，2026-12-29） */
export interface DiagLine {
  seq: number;
  /** 发生时刻（Unix ms；前端行取前端时间戳） */
  ms: number;
  level: DiagLevelName;
  /** "be" = Rust / "fe" = 前端 */
  src: string;
  cat: string;
  msg: string;
}

/** 诊断日志增量页（Rust DiagPage 镜像） */
export interface DiagPage {
  lines: DiagLine[];
  /** 当前最新 seq（下次轮询的 sinceSeq） */
  lastSeq: number;
  /** 环形缓冲累计淘汰条数（非 0 = 早期记录已被覆盖） */
  dropped: number;
  /** 按天日志目录完整路径 logs/diag（未初始化落盘 = null） */
  dir: string | null;
  verbose: boolean;
}

/** 诊断日志目录占用统计（Rust diag::Storage 镜像；按天文件 logs/diag） */
export interface DiagStorage {
  bytes: number;
  files: number;
  /** 最早一份日志的日期 YYYY-MM-DD（目录为空 = null） */
  oldest: string | null;
  keepDays: number;
}

/** 占用进程（Rust locks::LockingProcess 镜像） */
export interface LockingProcess {
  pid: number;
  /** 进程映像名（如 WINWORD.EXE）；取不到时为 "PID <pid>" */
  name: string;
}

/** 单个路径的占用进程清单（Rust locks::FileLocks 镜像） */
export interface FileLocks {
  path: string;
  lockers: LockingProcess[];
  /** true = 扫描超时被截断（病态句柄卡死枚举），结果可能不全 */
  truncated: boolean;
}

/** 逐路径占用查询进度（2026-12-25 提速：locks-progress 事件载荷，
 *  Rust locks::LocksProgress 镜像——解锁弹窗按 index 渐进上屏） */
export interface LocksProgress {
  index: number;
  file: FileLocks;
}

/** 解除占用结果（Rust locks::ReleaseLocksResult 镜像） */
export interface ReleaseLocksResult {
  /** 已远程关闭的句柄数 */
  closed: number;
  /** 仍占用该文件的进程（权限不足等关不掉的） */
  remaining: LockingProcess[];
  /** true = 关闭前扫描超时被截断，可能仍有未关到的占用句柄 */
  truncated: boolean;
}

export interface ColorRule {
  pattern: string;
  color: TagColor;
}

/** 批量重命名方案：保存的规则链（套用时深拷贝并重发 id） */
export interface RenameScheme {
  id: string;
  name: string;
  ops: RenameOp[];
}

/** 玻璃背景图案 = 玻璃主题名单（2026-11-18 收敛为极光基座+自定义图片；
 *  2026-12-19 用户需求「再绘制一套类似极光的这种主题」先回灌暖调暮霞
 *  afterglow，同日用户实测「和极光太接近」否决，改回灌 v5 静奢系
 *  「鼠尾草 sage」（绿色系水彩晕染，与极光蓝紫粉色相差最大，预览
 *  design/glassbg-proposals-v5.html #p3）；旧档值（含已删 afterglow）
 *  经 GLASS_BG_KEYS 守卫回落极光 */
export type GlassBg = "aurora" | "sage" | "custom";

/** 快速预览唤起模式三档（2026-12-18 用户定案「改造为独立窗口，删全局共享
 *  档」）：决定 Space 与功能区「预览」的路由口径（单源在 stores/preview.
 *  openRouted）。window = 每次预览开独立可拖动 OS 小窗（同文件已有存活窗 =
 *  聚焦去重，上限 8 关最旧）；pane = 恒开活动窗格停靠栏；auto = 有停靠栏在
 *  场进停靠否则独立窗口。全局共享浮层档已删（浮层仅保留「取消固定」回退路
 *  径与全盘搜索内嵌宿主） */
export type PreviewLaunchMode = "window" | "pane" | "auto";

/** 预览窗格上限（2026-12-19 智能布局：格数 = 命中文件数，3×3 满配，
 *  超出 toast 截断。散窗时代 8 窗上限已废弃） */
export const PV_MAX_PANES = 9;

/** pv_open 入参：循环队列快照 + 选中命中集（窗格数 = 命中数，布局由
 *  lib/layoutTree smartTree 智能排列）。窗尺寸/落位 = 同心圆环默认模型
 *  （2026-12-19：尺寸按主窗外框长宽比面积守恒展开并等比缩进主窗外框内、
 *  外框中心对齐主窗中心；几何记忆 retired），全在 Rust 侧，不经前端 */
export interface PvOpenSpec {
  queue: FileEntry[];
  selected: string[];
}

/** pv_open 返回："open" = 新建（载荷经 pv_take_init 投递，主窗免补发）/
 *  "focused" = 已存活聚焦（主窗须补发 pv-fill 事件） */
export type PvOpenStatus = "open" | "focused";

/** pv_take_init 回传载荷（队列快照 + 选中命中集） */
export interface PvInitPayload {
  queue: FileEntry[];
  selected: string[];
}

/** save_settings 落盘载荷（2026-12-19 起 pvWindowGeom/pvWindowLayout 不在
 *  其中：所有权归 Rust 直写，store 陈旧副本经 save_settings 竞态顶掉磁盘新
 *  值实测复现；Rust 侧合并语义对缺键保留磁盘现值， narrowing 安全） */
export type SettingsSavePayload = Omit<Settings, "pvWindowGeom" | "pvWindowLayout">;

export interface Settings {
  theme: "system" | "light" | "dark";
  /** 界面风格皮肤（2026-12-26）：default = 出厂极简现代 / blueprint = 工程图纸
   *  线框风格（lib/skin 名单单源）；只切 CSS 作用域类，脏档回落 default。
   *  Rust 端 settings.json 为无 schema JSON，本键无需后端改动 */
  skin: Skin;
  /** 界面语言（2026-10-21）：zh=中文 / en=English，暂只此两种 */
  lang: "zh" | "en";
  /** "在终端打开"用的 shell：wt 存在时按它追加命令行，回退经典控制台同规则 */
  terminal: "powershell" | "cmd";
  showHidden: boolean;
  defaultView: ViewMode;
  defaultSort: Sort;
  confirmDelete: boolean;
  /** 关闭含标签窗格前确认（2026-11-17 用户定案）：弹窗内「以后不再确认」即置 false，
   *  设置 → 文件操作可恢复 */
  confirmClosePane: boolean;
  /** 是否展示文件夹的大小（2026-11-17 用户定案）：开启 = 窗格列表异步计算并
   *  显示递归体积；关闭 = 大小列留空。旧档 folderSizePlaceholder 由 load 迁移 */
  showFolderSize: boolean;
  /** 性能模式（2026-11-17 性能 tab）：auto = 按设备判定档；显式档直通 */
  perfMode: "auto" | "high" | "low";
  /** 首启硬件判定档（auto 模式的生效依据，判定一次缓存） */
  perfTier: "high" | "low";
  /** 最近一次实际应用的档位（防重复应用预设） */
  perfApplied: "high" | "low" | null;
  /** 浮层毛玻璃（右键菜单「霜」/日历吸顶）：弱 GPU/远程会话关 = 实底 */
  fxGlass: boolean;
  /** 界面动效（主题圆形揭示/浮层进场过渡）：关 = 直切 */
  fxAnim: boolean;
  /** 窗口毛玻璃（2026-11-17 外观 tab）：纯 CSS——画布铺柔和渐变，面板卡片
   *  挂 backdrop-filter 实时模糊透出底色（不依赖 OS 合成器）；off = 实底画布。
   *  低性能预设强制 off */
  windowGlass: "off" | "on";
  /** 玻璃背景图案（2026-11-18 外观 tab：极光基座 + 自定义图片）：glasswin
   *  画布 --np-bg 预设；custom = 用户图片（glassBgCustom 绝对路径，经 asset
   *  协议 convertFileSrc 展示），叠加 --glassbg-veil 蒙版保可读性 */
  glassBg: GlassBg;
  glassBgCustom: string;
  /** 蒙版浓度 0-60（百分比；浅色蒙白雾/深色蒙夜幕） */
  glassBgVeil: number;
  /** 模糊强度 0-48 px（2026-11-19 外观可调）：主界面卡片家族的
   *  backdrop-filter 半径，经 --np-glass-blur 下发；弹窗/浮层走弹层模糊 */
  glassBlur: number;
  /** 霜面浓度 20-80 %（2026-11-19 外观可调）：卡片霜面 --np-surface 的
   *  不透明度，经 --np-glass-alpha 下发；强霜 0.78/弹窗染色不随 */
  glassFrost: number;
  /** 弹层模糊 0-64 px（2026-11-19 外观可调 = 二级弹窗独立参数）：弹窗三
   *  载体直接随（8px 下限），强霜浮层按 0.55 比例联动——默认 20 时菜单
   *  11，经 --np-glass-pop-blur 下发 */
  glassPopBlur: number;
  /** 弹层浓度 40-95 %（2026-11-19 外观可调 = 二级弹窗独立参数）：强霜面
   *  alpha 直接随（默认 50），弹窗染色渐变各档按原比例
   *  （÷0.78）缩放，经 --np-glass-pop-alpha 下发 */
  glassPopFrost: number;
  /** 每图案玻璃参数记忆（2026-12-19 用户需求「切换主题自动适应主题相应
   *  参数」）：四参数按背景图案独立存档——顶层 glassBlur 等四字段 = 当前
   *  生效值镜像（= glassTune[glassBg]，applyGlassParams 与剪贴板浮窗等
   *  消费点只读镜像，无感本机制）；切换 glassBg 时由 update 回填目标图案
   *  的参数组到镜像字段，滑杆调参写穿回 glassTune[当前图案]。旧档缺键由
   *  load 迁移：aurora/custom 用旧顶层四字段 seed（用户已调值原样保留），
   *  sage 用内置推荐档（旧档 afterglow 键随本机制退役被自然丢弃） */
  glassTune: Record<GlassBg, GlassTune>;
  restoreLastSession: boolean;
  /** 开机自启（2026-11-15）：单一事实源在 settings.json，注册表 Run 键为派生态
   *  （Rust 启动回放 apply_autostart_pref；切换经 api.autostartSet 刷注册表） */
  autostart: boolean;
  /** 配置备份保留上限（2026-12-09 用户需求「默认 20 份，可以在设置中修改」；
   *  Rust 端在备份发生时读档钳制 1–100，超限淘汰最旧） */
  backupMaxKeep: number;
  favorites: { name: string; path: string; group?: string }[];
  /** 自定义右键命令模板（设置 → 右键菜单 → 命令模板；由菜单条目引用） */
  customCommands: CustomCommand[];
  /** 右键菜单布局（有序条目：内置功能/自定义命令/分割线，含出现条件） */
  menuEntries: MenuEntry[];
  /** PDF 功能族入驻菜单的补种版本号（2026-11-11 定案）：低于 PDF_MENU_SEED_VERSION
   *  即补种缺失的 PDF 组条目（新功能入库时版本 +1 一次性送达存量档）；此后
   *  编辑器删减的条目不再回填 */
  menuSeedV: number;
  /** 批量重命名方案（规则链预设：方案面板保存/套用/删除，随 settings.json 持久化） */
  renameSchemes: RenameScheme[];
  /** 右键菜单编辑器左栏（启用菜单）宽（px，两栏间可拖，钳制 240–720，默认 520） */
  menuedLeftWidth: number;
  /** V2：真实文件图标（SHGetFileInfo） */
  realIcons: boolean;
  /** shell overlay 角标「挨个问」（2026-12-11）：逐文件询问系统注册的
   *  同步盘/加密软件等角标处理器，图标左下角自动显示各软件的文件状态角标 */
  overlayBadges: boolean;
  /** 诊断日志保存期限（天；2026-12-29 用户定案「默认保存 7 天内，用户可以选择
   *  保存更长时间，避免日志文件太大」）：日志按天落盘 logs/diag/YYYY-MM-DD.log，
   *  Rust 启动 / 跨天 / 变更时按日历天数清理过期日期（每日另有 2MB × 3 段封顶） */
  diagKeepDays: number;
  /** 云占位状态列显示文字（2026-12-10：默认仅图标，开启后附「仅联机/本地可用/始终保留」） */
  statusTextVisible: boolean;
  /** V2：复制/移动走 IFileOperation 原生引擎（系统进度与冲突对话框） */
  nativeFileOps: boolean;
  /** 覆盖安全网（2026-12-16 用户友好度批）：开启 = 覆盖同名文件前旧文件先移入
   *  回收站再落新文件（覆盖不再不可逆，可在回收站页找回）；传输同时改走内置
   *  引擎使本设置生效（原生引擎的覆盖语义由系统决定，无法介入）。默认关 */
  overwriteToRecycleBin: boolean;
  /** 日历「显示已完成条目」开关（2026-12-16 §3.8 P2）：关 = 格子药丸与右栏
   *  清单隐藏已完成条目（原索引保留，改期/勾选不受影响）。默认显示 */
  calShowDone: boolean;
  /** V2：手动颜色标记（路径 → 色） */
  colorTags: Record<string, TagColor>;
  /** 窗格工具栏布局（定制页共享功能库：有序 MenuEntry，条件按窗格选中项判定） */
  toolbarEntries: MenuEntry[];
  /** V2：着色规则（*.ext 或名称子串 → 色），列表顺序即优先级 */
  colorRules: ColorRule[];
  /** 界面缩放（Ctrl +/-/0、Ctrl+滚轮；WebView2 ZoomFactor，1 = 100%） */
  uiZoom: number;
  /** 正文字号（2026-12-08 用户需求「只放大字体」）：px，11–18，默认 13；
   *  经 --np-font-scale 根变量只缩放文字 token（--np-font-ui/sm），不放大
   *  窗口与控件（区别于界面缩放的等比全局放大） */
  fontUi: number;
  /** 字体族（2026-12-14 界面友好度批）：值 = "default"（不覆盖，body 走
   *  index.css 回退链字面量）或字体家族名（DirectWrite 枚举的系统已装
   *  字体 name；经 applyFontFace 内联下发 --np-font-face-user）。旧五档
   *  预设 id（yahei/simsun 等）由 lib/fonts sanitizeFontFace 迁移为家族名 */
  fontFace: string;
  /** 收藏分组注册表（2026-12-08 方案 D3）：分组名清单（顺序 = 展示序，命名
   *  分组节头按此渲染）；条目的 group 字段引用此处名称，空分组可存在 */
  favGroups: string[];
  /** 全局置顶文件/文件夹（2026-12-08 用户需求）：绝对路径清单（尾部追加，
   *  上限 200）；列表按置顶优先排序——纯应用内虚拟排序，不改磁盘；
   *  Rust 端 list_dir 读本字段排序（save_settings/导入/启动三处刷新缓存）。
   *  时序契约（2026-12-17）：改动方（置顶/重排）必须经 settlePendingSave
   *  冲刷落盘并等 save_settings 回执后再触发列表软刷新——Rust 在
   *  save_settings 返回前才刷新置顶缓存，不等待回执的并发 list_dir 读旧序 */
  pinnedFiles: string[];
  /** 布局方案条带开合（2026-12-08 用户需求「方案栏类似导航栏：顶栏按钮开合，
   *  默认开启；栏尾折叠钮同开关」）：false = 顶栏以下不渲染条带 */
  schemeStripVisible: boolean;
  /** ── UI 偏好（2026-10-12 集中化：原散落 localStorage，随 settings.json 保存/导出）── */
  sidebarWidth: number;
  /** 收藏夹卡显隐（2026-12-08 用户需求「收藏夹和暂存区的开关是独立的」）：
   *  false = 卡片整体隐藏，顶栏「收藏夹」开关开回；取代折叠收起模式 */
  favVisible: boolean;
  /** 暂存卡显隐（同上，独立开关）：false = 卡片整体隐藏，顶栏「暂存区」开关开回 */
  shelfVisible: boolean;
  /** 边栏「收藏夹 / 暂存区」两卡的上下分割比例（收藏夹占比，0.2–0.8；拖中间把手调整） */
  sideSplitRatio: number;
  colWidths: { name: number; mtime: number; type: number; size: number; loc: number };
  /** 全盘搜索结果列宽（独立于文件列表：弹窗宽固定，两侧比例偏好互不干扰） */
  gsearchColWidths: { name: number; loc: number; size: number; type: number; mtime: number };
  /** 全盘搜索结果排序（列头点击写入；整页关闭即卸载组件，寄存设置跨会话记忆，
   *  键集 name/path/size/mtime/type 由 lib/searchStream ResultSort 定义） */
  gsearchSort: ResultSort;
  /** 全盘搜索结果数量上限档（500/2000/5000，2026-12-28 第三批持久化） */
  gsearchMax: number;
  /** 全盘搜索类型选择（SEARCH_TYPE_OPTIONS 键：all/files/dirs/常用类型预设） */
  gsearchType: string;
  /** 全盘搜索内嵌预览面板（Spotlight 式右栏）开关，默认开启 */
  gsearchPreview: boolean;
  /** 全盘搜索预览面板宽（px，分隔条可拖，钳制 280–640） */
  gsearchPreviewWidth: number;
  /** 全盘搜索呼出热键（系统级全局热键，2026-11-25；功能常驻无开关，
   *  tauri-plugin-global-shortcut 字符串，可自定义录制） */
  gsearchHotkey: string;
  /** 表格预览行高三档（2026-11-25 持久化，原会话级）：SheetPreview 行高切换
   *  Seg（单行省略/换行自适应/宽松留白），默认换行 = 2026-11-03 定案；
   *  控件驻 QuickPreview footer 中央槽（无槽宿主回退文档流工具行） */
  pvSheetRowMode: SheetRowMode;
  /** 窗格预览停靠栏宽全局默认（2026-12-07，Explorer 预览窗格口径；每窗格可
   *  拖拽覆写，覆写值存布局树 PaneNode.pvDockW 随工作区持久化；px，绝对钳
   *  220–560，实际拖拽/渲染上限 = 窗格宽 80%） */
  pvDockWidth: number;
  /** 本地自动备份开关（2026-12-12 用户需求「支持本地自动备份，默认关闭」）：
   *  开启后 Rust 调度线程按 autoBackupMinutes 间隔在应用运行期间定时产出
   *  auto 类别备份（与手动/升级备份共用保留上限轮换） */
  autoBackupEnabled: boolean;
  /** 本地自动备份间隔分钟（默认 180 = 3 小时；合法区间 3–1440，即最小 3
   *  分钟、最大 24 小时；Rust 调度线程 30s 切片读盘即时跟随改动） */
  autoBackupMinutes: number;
  /** WebDAV 云端备份开关（2026-12-12 用户需求「参考 Cherry Studio 做一个
   *  通用的 WebDAV 云端备份的功能」）：开启后手动/定时备份同步上传云端 */
  webDavEnabled: boolean;
  /** WebDAV 服务器地址（默认预填坚果云 WebDAV 端点；任意 WebDAV 网盘可改）。
   *  注意：密码不在此——settings.json 本身会被打进备份 zip，凭据单独存
   *  config/cloud-dav.secret（备份排除清单隔离，永不随备份上云） */
  webDavUrl: string;
  /** WebDAV 账号（坚果云 = 登录邮箱） */
  webDavUser: string;
  /** WebDAV 远程文件夹（网盘根下专用目录；空/非法回落 X-Dir-Backup） */
  webDavDir: string;
  /** 云端自动备份开关（2026-12-13 用户需求「云端备份也要支持设置自动备份
   *  和间隔时间」）：开启后 Rust 调度线程按 cloudAutoBackupMinutes 间隔定时
   *  产出备份并上传云端（独立于本地自动备份计时；需 webDavEnabled 且凭据
   *  齐全，与本地备份共用保留上限轮换） */
  cloudAutoBackupEnabled: boolean;
  /** 云端自动备份间隔分钟（默认 180 = 3 小时；合法区间 3–1440；Rust 调度
   *  线程与本地自动备份同口径 30s 切片读盘即时跟随改动） */
  cloudAutoBackupMinutes: number;
  /** 快速预览唤起模式三档（2026-12-18 用户定案「改造为独立窗口」并设为
   *  默认，删全局共享档；2026-12-12 首版独立窗同日撤除记录见 features.md
   *  §5.2）：Space 与功能区「预览」共用路由口径——window = 每次预览开独立
   *  可拖动 OS 小窗；pane = 恒开活动窗格停靠栏（各窗格独立）；auto = 有停
   *  靠栏在场进停靠否则独立窗口 */
  pvMode: PreviewLaunchMode;
  /** 一次性迁移标记（2026-12-18 独立窗口设为默认，强制翻档一次；全新键，
   *  不复用 12-12 旧 flag pvWindowMigrated——可能 true 残留用户磁盘配置） */
  pvModeWindowMigrated: boolean;
  /** 预览界面跟随选中（2026-12-19 跟随模式，默认关）：开 = 预览界面顶栏
   *  Eye 钮切换；单窗格时主窗活动窗格选中变化（防抖 150ms）自动换内容不扩
   *  格，多窗格布局不跟随（格数恒等命中数不变式） */
  pvFollowSelection: boolean;
  /** 预览界面默认置顶（2026-12-19 用户需求默认置顶；同日改定案置顶态跨会
   *  话记忆——Rust 建窗读此键定初始置顶，预览窗钉钮切换写回） */
  pvAlwaysOnTop: boolean;
  /** 预览独立窗几何记忆（**已退役 2026-12-19 同心圆环模型**：尺寸恒随主窗
   *  比例 + 中心对齐，记忆覆盖曾把手拖形状带回破坏同心比例；键可能残留在
   *  旧 settings.json，Rust 不再读写，字段仅存量兼容） */
  pvWindowGeom: { x: number; y: number; w: number; h: number } | null;
  /** 预览界面布局形状（pv_save_layout 直写，文件路径已剥离；null = 从未
   *  记录。脏档守卫见 settings.ts） */
  pvWindowLayout: unknown;
  navTreeWidth: number;
  navTreeVisible: boolean;
  navTreeExpanded: string[];
  /** 浏览历史（全局，跨窗格去重置顶，上限 50 条） */
  recentFolders: string[];
  /** 最近打开的文件（全局，最新在前，上限 50 条；2026-12-07 CLI v1.5 数据源） */
  recentFiles: string[];
  /** 全盘搜索历史（去重置顶，上限 20 条） */
  recentSearches: string[];
  /** 解压到…记忆目录（2026-11-08）：null = 未用过（对话框默认当前目录） */
  extractDestDir: string | null;
  /** 对话框上次确认参数（2026-11-09 参数记忆）：key = 对话框名（如 imgCompress），
   *  value = 该对话框提交的参数子集——路径与密码类字段永不入存；打开时与
   *  内置默认浅合并（lib/dialogPrefs.ts），确认时写回 */
  dialogPrefs: Record<string, Record<string, unknown>>;
  /** 导航后按路径记忆选中集（回到该目录自动恢复；Ctrl+A/Esc 等显式操作不受影响） */
  rememberSelection: boolean;
  /** 暂存区（侧边栏下半）：临时拖放的文件/文件夹路径，跨会话保留；去重与上限见 lib/shelf.ts */
  staging: string[];
  /** 布局方案显示顺序（2026-11-06 拖动排序）：方案名列表；不在表中的新方案
   *  按文件名字典序追加尾部，表中的已删方案自然失效（读取时过滤） */
  workspaceOrder: string[];
  /** 当前选中的布局方案（2026-11-17 用户反馈「重启回到默认方案」定案）：
   *  侧栏高亮与启动回退（上次会话不可用时回到该方案）的单一事实源；
   *  null = 未选（显示与回落均为内置默认方案）。Rust 侧 settings 为 Value
   *  直通，本字段随 save_settings 原样落盘 */
  activeScheme: string | null;
  /** 暂存区拖出语义（暂存区标题切换钮）：move = 落窗格即移动并移出暂存；
   *  copy = 复制到目标窗格、条目保留 */
  stagingMode: "move" | "copy";
  /** 全盘搜索索引模式（NTFS MFT/USN，需提权守护进程；默认关闭） */
  nameIndex: { enabled: boolean };
  /** 截图（§3.6）：系统级热键开关（X-Dir 运行时任意界面生效）与键位 */
  shotEnabled: boolean;
  /** 截图热键键位（tauri-plugin-global-shortcut 字符串，如 "Ctrl+Alt+A"） */
  shotHotkey: string;
  /** 截图框选跟随态的全屏十字辅助线开关（2026-11-11 低配机定案，默认开；
   *  关闭 = 覆盖层不渲染跟随光标的水平/垂直发丝线，减少全屏合成开销。
   *  常规设置键：主窗写、覆盖层挂载读，不走 shot_save_prefs 补丁通道） */
  shotCrosshair: boolean;
  /** 截图标注：阴影宽度（CSS px，0=关；滑块记忆） */
  shotShadowW: number;
  /** 截图标注：边框宽度（CSS px，0=关；滑块记忆） */
  shotBorderW: number;
  /** 截图标注：边框颜色（默认黑） */
  shotBorderColor: string;
  /** 截图标注「滚轮记忆」（2026-10-30）：线形线宽 1~30（新图形默认值） */
  shotStrokeW?: number;
  /** 滚轮记忆：文字字号 10~80 */
  shotTextFont?: number;
  /** 滚轮记忆：序号圈尺寸档 1~20（直径 = 16+w×2.6 css） */
  shotStepW?: number;
  /** 滚轮记忆：马赛克格宽档 2~20（格 = max(4,w×3) css） */
  shotMosaicW?: number;
  /** 滚轮记忆：模糊不透明度 0.15~1（缺省 1） */
  shotBlurAlpha?: number;
  /** ── 剪贴板历史（§3.7，2026-10-30 定案，Ditto 式）── */
  /** 剪贴板监听开关（系统级热键呼出浮窗） */
  cliphistEnabled: boolean;
  /** 呼出热键（tauri-plugin-global-shortcut 字符串，可自定义录制） */
  cliphistHotkey: string;
  /** 选中条目后直接粘贴到目标窗口（恢复焦点 + 模拟 Ctrl+V；失败降级仅复制） */
  cliphistDirectPaste: boolean;
  /** 历史容量上限（条，后端钳制 50–10000，超限删最旧非置顶） */
  cliphistCapacity: number;
  /** 保留天数（0 = 永不按时清理；置顶条目豁免清理） */
  cliphistKeepDays: number;
  /** ── 工作日历（2026-11-13，design/calendar-plan.md）── */
  /** 工作日历启用开关（关闭 = 系统热键注销，主窗页面入口保留置灰提示） */
  calendarEnabled: boolean;
  /** 呼出热键（tauri-plugin-global-shortcut 字符串，可自定义录制） */
  calendarHotkey: string;
  /** 格子内显示农历/节气/传统节日副标题 */
  calendarShowLunar: boolean;
  /** 任务分类定义（条目按 id 引用；色 = --np-tag-* 六色） */
  calendarCategories: CalendarCategory[];
  /** 格子竖条着色维度：按状态（默认）/ 按分类 */
  calendarColorBy: "status" | "category";
  /** 定期任务模板（模板生成式：保存时往后生成 90 天实例，实例独立可改可删） */
  calendarRecurrence: RecurrenceTemplate[];
  /** 右栏任务清单已折叠的分组（2026-12-08）：key = 分类 id，未分类 = "__uncat__" */
  calendarCollapsedCats: string[];
  /** 排除应用（逗号/分号分隔进程名，T1-1；命中则该应用复制不入库） */
  cliphistExcludeApps: string;
  /** 富文本保真（T3-1）：文本条目附带存 HTML 片段，粘贴回 Word/浏览器保留格式 */
  cliphistRichText: boolean;
  /** 浮窗尺寸（边缘拖拽调宽高，2026-10-31；逻辑 px，仅经 cliphist_save_size
   *  白名单补丁落盘，主窗不回写——可选键，旧档无此键用默认） */
  cliphistWinW?: number;
  cliphistWinH?: number;
  /** ── 界面度量（2026-11-03 统一规范：面板圆角与组件间隔一档到底、设置可调）── */
  /** 面板统一圆角（px，0–24，默认 10）：驱动 --np-radius-pane——窗格/侧栏卡/
   *  导航树/暂存架/顶栏/全盘搜索页/Dialog/浮层面板同值；瞬态菜单·提示与
   *  控件小圆角、pill 不随动（层级保留） */
  uiRadius: number;
  /** 组件间隔宽度（px，4–24，默认 6）：驱动 --np-gutter——窗格分隔条热区、
   *  卡片间距与画布四周留白同源（分隔条可拖依赖此宽度，下限 4） */
  uiGap: number;
  /** 强调色预设（2026-11-25 外观 tab）：id = lib/accent ACCENT_PRESETS 成员；
   *  default = 不覆盖（index.css 回退链字面量），其余经 applyAccent 内联下发
   *  --np-accent-user(-dark) 浅/深成对变量。脏档回落 default */
  accent: string;
  /** 首次启动欢迎引导（2026-11-25）：已看过 = true 不再自动弹出；设置 →
   *  配置页「重新查看欢迎引导」可重开 */
  welcomeSeen: boolean;
  /** ── 工具使用统计（2026-12-03，数据本体 toolStats 字段 Rust 端独有写权，
   *  前端 Settings 不含该字段——只读走 api.statsGet）── */
  /** 统计开关（关闭 = stats_bump 不落盘；统计整页页头可切换） */
  toolStatsEnabled: boolean;
  /** daily 滚动窗口保留天数（0 = 永久；Rust 端写入时读档裁剪） */
  toolStatsKeepDays: number;
  /** 统计页展示时间范围（天；0 = 保留窗口内全部，默认） */
  toolStatsRange: number;
  /** ── 使用量遥测（2026-12-08，docs/telemetry-api.md）：opt-in 匿名心跳 ──
   *  三态：null = 未询问（首启对话框待选，Rust 端视为关闭零网络请求）/
   *  true / false。上报仅 installId（Rust 端 telemetryId 键，不在本类型）、
   *  版本、平台，无任何文件路径与隐私数据 */
  telemetryEnabled: boolean | null;
}

/** 单工具统计条目：次数 / 处理文件数 / 处理字节数（成果量指标） */
export interface ToolStatEntry {
  c: number;
  f: number;
  b: number;
}

/** 工具使用统计快照（stats_get 返回；Rust stats.rs 同构镜像，
 *  聚合纯函数与键定义在 lib/toolStats.ts）。旧档 byTool 值为纯次数
 *  number（读端 normEntry 归一） */
export interface ToolStats {
  v: 2;
  firstDay: string;
  byTool: Record<string, ToolStatEntry>;
  lastUsed: Record<string, number>;
  daily: Record<string, number>;
  /** 按日按工具（时间范围切换的数据源；随保留窗口裁剪） */
  dailyTool: Record<string, Record<string, ToolStatEntry>>;
}

/** 自定义右键命令：占位符 %f=全部选中路径（逐个引号包裹） %n=首项文件名 %d=所在目录；
 *  模板不含占位符时自动在末尾追加 %f。出现条件由菜单条目（MenuEntry.cond）承载 */
export interface CustomCommand {
  /** 稳定标识（菜单条目引用）；旧档由 settings.load 补发 */
  id: string;
  name: string;
  command: string;
  /** 最少选中数（默认 1）——仅作新建菜单条目时的默认条件 */
  minCount: number;
  /** 最大选中数（0 = 不限） */
  maxCount: number;
  /** 作用对象：全部 / 仅文件 / 仅文件夹 */
  target: "all" | "file" | "dir";
  /** 扩展名白名单（逗号/空格分隔如 "txt,md"；空 = 不限） */
  exts: string;
}

/** 右键菜单条目条件：对象类型 + 数量上下限 + 扩展名白名单（area=blank 时忽略） */
export interface MenuCond {
  /** 选中对象类型：全部 / 仅文件 / 仅文件夹 */
  target: "all" | "file" | "dir";
  /** 最少选中数（默认 1） */
  minCount: number;
  /** 最大选中数（0 = 不限） */
  maxCount: number;
  /** 扩展名白名单（空 = 不限；非空时选中须为匹配扩展名的文件，文件夹不适用） */
  exts: string;
}

/** 右键菜单条目：有序存 settings.menuEntries，渲染时按条件过滤 */
export interface MenuEntry {
  /** builtin:<功能 key> | custom:<命令 id> | sep:<随机串> */
  id: string;
  kind: "builtin" | "custom" | "sep";
  /** 出现区域：sel=右键选中条目 / blank=右键空白处 / both=不限（两处都出现，
   *  仍受功能自身能力位 supportsSel/supportsBlank 约束） */
  area: "sel" | "blank" | "both";
  cond: MenuCond;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  skin: "default",
  lang: "zh",
  terminal: "powershell",
  showHidden: false,
  defaultView: "details",
  defaultSort: { key: "name", dir: "asc" },
  // 默认直删回收站（2026-11-05 定案）：回收站可还原无需默认打断；想要确认
  // 的用户在设置打开，或在弹窗里永远不勾「以后不再确认」
  confirmDelete: false,
  // 关闭窗格前确认默认开（2026-11-17）：多标签一并关闭属破坏性动作
  confirmClosePane: true,
  // 默认开（展示真实体积；旧档占位开关按同布尔折算）
  showFolderSize: true,
  // 性能模式默认自动（首启按设备判定档）；毛玻璃/动效默认开
  perfMode: "auto",
  perfTier: "high",
  perfApplied: null,
  fxGlass: true,
  fxAnim: true,
  // 窗口毛玻璃默认关（显式选择不替用户决定；低性能档自动回退实底）
  windowGlass: "off",
  // 玻璃背景图案默认极光（2026-11-18 收敛：五案删除，旧档值由守卫回灌极光；custom 走 glassBgCustom）
  glassBg: "aurora",
  glassBgCustom: "",
  glassBgVeil: 40,
  // 玻璃参数默认 = 2026-11-19 用户实机调选定档（轻透风：卡片 blur 10 /
  // frost 40，弹层 popBlur 20 / popFrost 50；设置 → 外观可调）
  glassBlur: 10,
  glassFrost: 40,
  glassPopBlur: 20,
  glassPopFrost: 50,
  // 每图案玻璃参数记忆默认 = 内置推荐档（2026-12-19 每主题参数自动适应，
  // 单源在 lib/glassTune.ts；glassBg 默认 aurora，其推荐档与上方顶层四
  // 默认值同值——两处同步口径，glassTune.test.ts 锁定）
  glassTune: GLASS_TUNE_PRESETS,
  toolbarEntries: [],
  restoreLastSession: true,
  // 开机自启默认关（2026-11-15）：自启属显式选择，不替用户决定
  autostart: false,
  // 配置备份保留上限（2026-12-09 用户定案默认 20 份）
  backupMaxKeep: 20,
  autoBackupEnabled: false,
  autoBackupMinutes: 180,
  // WebDAV 云端备份（2026-12-12）：默认关 + 预填坚果云端点与默认目录
  webDavEnabled: false,
  webDavUrl: "https://dav.jianguoyun.com/dav/",
  webDavUser: "",
  webDavDir: "X-Dir-Backup",
  // 云端自动备份（2026-12-13）：默认关 + 间隔与本地自动备份同默认（3 小时）
  cloudAutoBackupEnabled: false,
  cloudAutoBackupMinutes: 180,
  favorites: [],
  customCommands: [],
  // 出厂布局由 settings.load 的迁移填充（defaultMenuEntries，含旧命令条目化）
  menuEntries: [],
  menuSeedV: 0,
  renameSchemes: [],
  // 定制页「启用菜单」栏默认宽（2026-11-09 用户反馈 300→520，上限 720）
  menuedLeftWidth: 520,
  // 云占位状态列默认仅图标（2026-12-10 用户定案「状态的中文语意默认不展示，
  // 可以在设置中打开显示」）
  statusTextVisible: false,
  realIcons: true,
  // 角标「挨个问」默认开（与真实图标同策略：Explorer 同款信息展示，
  // Rust 端慢处理器拉黑 + 批内现问护栏护住列表流畅）
  overlayBadges: true,
  // 2026-10-15 定案：默认走内置引擎（灵动岛字节级进度 + 应用内冲突框）；
  // 原生 IFileOperation 的进度/冲突交系统 UI 且快操作不弹窗，改为可选开启
  nativeFileOps: false,
  // 覆盖安全网默认关（2026-12-16）：显式选择不改变 Explorer 惯例语义
  overwriteToRecycleBin: false,
  // 日历默认显示已完成条目（开关是收起视图的显式动作）
  calShowDone: true,
  colorTags: {},
  colorRules: [],
  uiZoom: 1,
  // 正文字号默认 13px（2026-12-08「只放大字体」）：与 index.css --np-font-ui
  // 基准值同源，改默认必须两处同改
  fontUi: 13,
  // 字体族默认 = 系统默认（2026-12-14 界面友好度批）：不内联覆写，body 走
  // index.css 回退链字面量（lib/fonts DEFAULT_FONT_ID 同源）
  fontFace: "default",
  pinnedFiles: [],
  // 收藏分组默认空（2026-12-08 方案 D3：卡头「新增分组」钮创建）
  favGroups: [],
  // 布局方案条带默认开启（2026-12-08「默认是激活布局栏状态」）
  schemeStripVisible: true,
  // 布局方案边栏默认宽（2026-11-25 用户反馈 136 时标题「布局方案」折两行）：
  // 标题行最小需求 ≈146（卡 padding 12 + 行 padding 10 + 四字 52 + 三钮 70 + gap），
  // 取 168 留余量；旧档 136 由 settings.load 一次性迁移
  sidebarWidth: 168,
  // 收藏夹/暂存卡默认显示，两枚独立顶栏开关各管各卡（2026-12-08 用户需求）
  favVisible: true,
  shelfVisible: true,
  sideSplitRatio: 0.5,
  colWidths: { name: 240, mtime: 130, type: 110, size: 80, loc: 160 },
  gsearchColWidths: { name: 168, loc: 134, size: 72, type: 72, mtime: 132 },
  gsearchSort: { key: "name", dir: "asc" },
  gsearchMax: 500,
  gsearchType: "all",
  gsearchPreview: true,
  gsearchPreviewWidth: 400,
  gsearchHotkey: "Ctrl+Alt+F",
  pvSheetRowMode: "wrap",
  pvDockWidth: 340,
  pvMode: "window",
  pvModeWindowMigrated: false,
  pvFollowSelection: false,
  pvAlwaysOnTop: false,
  pvWindowGeom: null,
  pvWindowLayout: null,
  navTreeWidth: 200,
  navTreeVisible: true,
  navTreeExpanded: [THIS_PC],
  recentFolders: [],
  recentFiles: [],
  recentSearches: [],
  extractDestDir: null,
  dialogPrefs: {},
  rememberSelection: true,
  staging: [],
  workspaceOrder: [],
  activeScheme: null,
  stagingMode: "move",
  nameIndex: { enabled: false },
  shotEnabled: true,
  shotHotkey: "Ctrl+Alt+A",
  shotCrosshair: true,
  /** 截图阴影默认宽（2026-11-06 3→10？原 0=关）：改 10——柔和投影是主流
   *  默认（Snipaste 口径），且预览/导出已统一 shadowBlur 高斯（真渐变），
   *  10px 才能呈现出渐变层次；已显式存值的用户不受影响 */
  shotShadowW: 10,
  shotBorderW: 0,
  shotBorderColor: "#000000",
  cliphistEnabled: true,
  // 默认键位不可与其他系统级热键同族撞键（gsearch=Ctrl+Alt+F、shot=Ctrl+Alt+A、
  // calendar=Ctrl+Alt+D）也不可撞内置 global 快捷键——纵向窗格分裂 2026-12-24
  // 起为 Ctrl+Alt+B（keyboard.ts，scope=global），Ctrl+Alt+V 仍错开；系统级
  // RegisterHotKey 会先吞掉撞键组合使内置键永远无法触发。已显式存值的用户设置不受默认值影响
  cliphistHotkey: "Ctrl+Alt+V",
  cliphistDirectPaste: true,
  cliphistCapacity: 500,
  cliphistKeepDays: 30,
  calendarEnabled: true,
  calendarHotkey: "Ctrl+Alt+D",
  calendarShowLunar: true,
  calendarCategories: [
    { id: "work", name: "工作", color: "blue" },
    { id: "personal", name: "个人", color: "green" },
  ],
  calendarColorBy: "status",
  calendarRecurrence: [],
  calendarCollapsedCats: [],
  cliphistExcludeApps: "keepass.exe,keepassxc.exe,1password.exe",
  cliphistRichText: true,
  uiRadius: 10,
  uiGap: 6,
  accent: "default",
  welcomeSeen: false,
  toolStatsEnabled: true,
  toolStatsKeepDays: 180,
  toolStatsRange: 0,
  // 诊断日志默认保留 7 天（2026-12-29 用户定案；可选 3/7/14/30/90）
  diagKeepDays: 7,
  // 使用量遥测默认「未询问」：首启对话框让用户选择（Rust 端 null = 不上报）
  telemetryEnabled: null,
};
export const PAGE_SIZE = 500;

/** 剪贴板历史条目（分页元数据；thumb = 缩略图 dataURL 或 null） */
export interface ClipHistItem {
  id: number;
  kind: "text" | "image" | "files" | "dirs" | "link" | "path";
  preview: string;
  size: number;
  pinned: boolean;
  /** 收藏（T3-2：豁免清理、排最前、独立过滤档） */
  fav: boolean;
  createdAt: number;
  lastUsedAt: number;
  thumb: string | null;
  /** 来源进程名（T2-2，如 excel.exe；旧条目为 null） */
  source: string | null;
}

export interface ClipHistPage {
  items: ClipHistItem[];
  total: number;
}

/** 剪贴板来源应用（2026-11-25 浮窗来源筛选）：name = 来源进程名，count = 条目数 */
export interface ClipSource {
  name: string;
  count: number;
}

/** 全局热键注册项（hotkeysSync 全量重建，回调按 id 分发） */
export interface HotkeySpec {
  id: string;
  hotkey: string;
}

/** 工作日历条目（text 非空；status 二态 todo/done，遗留 doing 由 Rust 读写下单点归一，与 Rust worklog.rs 镜像） */
export interface WorkEntry {
  text: string;
  status: "todo" | "done";
  /** 分类 id（settings.calendarCategories 内定义；缺省 = 未分类） */
  category?: string;
  /** 定期任务模板 id（生成式实例溯源；模板引擎据此防重） */
  gen?: string;
}

/** 某日全部条目（date = "yyyy-MM-dd"；仅含有条目的日期下发） */
export interface WorklogDay {
  date: string;
  entries: WorkEntry[];
}

/** 全量搜索命中（date 升序；上限 200 条，Rust 端截断） */
export interface WorklogHit {
  date: string;
  index: number;
  text: string;
  status: WorkEntry["status"];
  category?: string | null;
}

/** 任务分类（色 = --np-tag-* 六色 token，与文件着色规则同源） */
export interface CalendarCategory {
  id: string;
  name: string;
  color: TagColor;
}

/** 定期任务规则（模板生成式：有限档位，不做完整 RRULE 系列） */
export type RecurrenceRule =
  | { kind: "weekly"; days: number[] } // 0=周一 … 6=周日
  | { kind: "workdays" } // 每工作日 = kind work/on（法定休日不含、调休班日含）
  | { kind: "monthly"; day: number } // 每月 D 号（月末钳制）
  | { kind: "yearly"; m: number; d: number }; // 每年 M-D

export interface RecurrenceTemplate {
  id: string;
  text: string;
  status: WorkEntry["status"];
  category?: string;
  rule: RecurrenceRule;
  /** 避开法定休日：命中休日顺延到下一个非法定休日（仅 weekly/monthly/yearly） */
  postponeHoliday: boolean;
  enabled: boolean;
}

/** XLSX 导出行（前端按展示口径组装好中文显示串，Rust 只校验路径与写表） */
export interface WorklogXlsxRow {
  date: string;
  weekday: string;
  kind: string;
  status: string;
  category: string;
  text: string;
}

export interface WorklogXlsxStat {
  label: string;
  value: string;
}

export interface WorklogXlsxSummary {
  rows: number;
}

/** 后端命令错误（Rust AppError 序列化为 {code,message}；Err(String) 命令
 *  reject 裸串）。cmd() 在源头归一为该形状：String(e) 直接得到用户可读
 *  文案（toString 定制，不带 Error: 前缀）——此前调用点 String(e) 对对象
 *  reject 渲染出 [object Object]（2026-11-06 窗格报错修复时全局收敛） */
export interface CmdError {
  code: string | null;
  message: string;
  /** String(e) 直接得到 message（不带 Error: 前缀） */
  toString(): string;
}

function normCmdError(e: unknown): CmdError {
  let code: string | null = null;
  let msg: string;
  if (e && typeof e === "object") {
    const o = e as { code?: unknown; message?: unknown };
    if (typeof o.code === "string") code = o.code;
    if (typeof o.message === "string") msg = o.message;
    else if (e instanceof Error) msg = e.message;
    else msg = JSON.stringify(e);
  } else if (typeof e === "string") {
    msg = e;
  } else {
    msg = String(e);
  }
  return { code, message: msg, toString: () => msg };
}

/** IPC 失败的诊断记录口径（2026-12-29）：常态性失败走 Debug 不刷屏——断连
 *  网络盘查容量、watch 目录瞬时不存在（Rust 侧已记 Warn）、启动期探测工作区
 *  档是否存在（loadWorkspace("上次会话") 缺档即回落是正常路径）；其余失败
 *  一律 Warn——「界面没反应 / 数据没出来」的多数根因就是某条 IPC 静默 reject */
const IPC_FAIL_DEBUG = new Set(["get_volume", "watch_dir", "stat_paths", "load_workspace"]);

function cmd<T>(
  name: string,
  args?: Record<string, unknown> | Uint8Array,
): Promise<T> {
  // Uint8Array 请求体 = tauri 原始通道（InvokeBody::Raw），运行时直传字节
  return invoke<T>(name, args as Record<string, unknown>).catch((e) => {
    const err = normCmdError(e);
    // 诊断日志通道自身失败不再记（防自激）；诊断行文本只取码 + 消息
    if (name !== "diag_log") {
      diagLog(IPC_FAIL_DEBUG.has(name) ? "D" : "W", "ipc", `fail ${name} code=${err.code ?? "-"} ${err.message}`);
    }
    throw err;
  });
}

/** 原始直传帧体：[w u32 LE][h u32 LE][x i32 LE][y i32 LE][RGBA...]。invoke
 *  请求体整体传 Uint8Array 时 tauri 自动走 application/octet-stream 原始
 *  通道（InvokeBody::Raw），免 base64/JSON 序列化 */
function frameBody(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
): Uint8Array {
  const body = new Uint8Array(16 + rgba.byteLength);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, width, true);
  dv.setUint32(4, height, true);
  dv.setInt32(8, x, true);
  dv.setInt32(12, y, true);
  body.set(rgba, 16);
  return body;
}

// ── CLI 命令行接口（docs/cli-interface.md，2026-12-07 v1.2）：与 Rust
// cli.rs / cli_instance.rs 结构体镜像（serde rename_all = "camelCase"）──

/** 位置路径 / --select 目标：发送方进程已绝对化（分隔符已归一反斜杠）+ 判定
 *  目录/文件；missing = metadata 失败（实例内 toast 提示并跳过打开，§3.3 不静默
 *  丢弃）。Rust 端恒序列化该字段 */
export interface CliPathTarget {
  path: string;
  isDir: boolean;
  missing: boolean;
}

/** 打开指令（cli-open 事件 / cli_take_open 拉取共用载荷）：fid = 热转发自增序号
 *  （cli-open 事件与拉取兜底两路以此去重，事件路径应用后经 cliOpenAck 清除暂存；
 *  冷启动载荷无此字段） */
export interface CliOpenPayload {
  fid?: number;
  /** --goto：焦点窗格焦点标签跳转（§3.3） */
  goto: CliPathTarget | null;
  /** --locate：焦点窗格焦点标签定位（§3.3） */
  locate: CliPathTarget[] | null;
  /** --select：焦点窗格新标签页定位（§3.3） */
  select: CliPathTarget[] | null;
  /** --set-selection：焦点标签当前文件夹内选中（token 为文件名或路径原样，§3.3） */
  setSelection: CliPathTarget[] | null;
  paths: CliPathTarget[] | null;
}

/** 查询请求面（cli-query 事件）：selection/cwd 至少一者 true；json = 快照口径。
 *  recentFiles/recentFolders = 数量上限（null = 未请求）；openDirs = 全窗格目录。
 *  kind = "quicker-context" 时为 Quicker 接入协议的 context 请求面（fields =
 *  请求字段，常规查询字段不携带） */
export interface CliQueryRequest {
  id: string;
  selection: boolean;
  cwd: boolean;
  recentFiles: number | null;
  recentFolders: number | null;
  openDirs: boolean;
  json: boolean;
  /** "quicker-context" = Quicker 接入协议 context；"quicker-views" = views 枚举
   *  （缺省 = 常规查询面） */
  kind?: "quicker-context" | "quicker-views";
  /** context 请求字段（location / selection 的非空子集） */
  fields?: string[];
}

/** 快照（schema xdir.query/1）：全部窗格（DFS 序）× 各标签路径/标题/选中项 */
export interface CliTabSnapshot {
  title: string;
  path: string;
  selected: string[];
}
export interface CliPaneSnapshot {
  id: string;
  active: boolean;
  activeTab: number;
  tabs: CliTabSnapshot[];
}

/** --json 快照信封（§3.4 schema xdir.query/1）：破坏性变更递增 schema 版本号 */
export interface CliQuerySnapshot {
  schema: "xdir.query/1";
  activePane: string | null;
  panes: CliPaneSnapshot[];
}

/** Quicker 协议 context 的位置值：文件系统绝对路径或虚拟位置标签（协议 §3）。
 *  Rust 侧按 data.location / data.selection 平铺读取（与 legacy selection 同键） */
export type CliQuickLocation =
  | { kind: "fileSystem"; path: string }
  | { kind: "virtual"; label: string };

/** Quicker 协议 views 的窗格项（协议 §5，每窗格一项）。hwnd/pid 由实例侧统一
 *  回填，前端只出窗格级数据 */
export interface CliQuickViewItem {
  paneId: string;
  /** 该窗格活动标签的 id */
  tabId: string;
  location: CliQuickLocation;
  /** 本项即该窗格的活动标签（每窗格一项口径下恒 true，协议字段保留） */
  activeTab: boolean;
  /** 是否本会话的焦点窗格 */
  focusedPane: boolean;
}

/** 查询应答载荷：按请求面填装（--json → snapshot 信封；否则 selection/cwd；
 *  quicker-context → location + selection 平铺） */
export interface CliQueryReplyData {
  selection?: string[];
  cwd?: string;
  /** Quicker context 应答：焦点窗格活动标签位置（legacy 查询面不填装） */
  location?: CliQuickLocation;
  /** Quicker views 应答：全部窗口×窗格清单（协议键名 items，每窗格一项；hwnd/pid 实例侧回填） */
  items?: CliQuickViewItem[];
  /** 最近打开的文件路径（--get-recent-files [N]） */
  recentFiles?: string[];
  /** 最近访问的文件夹路径（--get-recent-folders [N]） */
  recentFolders?: string[];
  /** 全部窗格当前打开的目录（--get-open-dirs，每窗格一行） */
  openDirs?: string[];
  /** --json 全量快照（schema 契约见 CliQuerySnapshot） */
  snapshot?: CliQuerySnapshot;
}

export const api = {
  listDir: (o: {
    path: string;
    sort: Sort;
    showHidden: boolean;
    offset: number;
    limit: number;
    force?: boolean;
    /** 视图内名称过滤（空格分隔多词 = AND；ASCII 词追加拼音首字母匹配）；
     *  传 undefined = 不过滤 */
    nameFilter?: string;
    /** 后端已支持（ext_filter），前端暂未接线；传 undefined 即不过滤 */
    extFilter?: string[];
    /** 日期分组（2027-01-01）：true = 视图按日期桶重排并附带 groups；
     *  同一目录的全部分页请求（首页/补页/全量补齐/定位）必须同值，
     *  否则各页分属不同视图序，展示与选中错位 */
    groupDates?: boolean;
  }) =>
    cmd<DirPage>("list_dir", {
      path: o.path,
      sort: o.sort,
      showHidden: o.showHidden,
      offset: o.offset,
      limit: o.limit,
      force: o.force ?? false,
      nameFilter: o.nameFilter,
      // 接线 ext_filter（2026-11-01：类型里声明却不下发，调用方传了会被
      // 静默丢弃——后端自始支持，Rust 端空表 = 不过滤）
      extFilter: o.extFilter,
      groupDates: o.groupDates ?? false,
    }),
  listDirs: (path: string, showHidden = false) =>
    cmd<string[]>("list_dirs", { path, showHidden }),
  /** 条目在当前分页视图中的序号（排序 / 过滤 / 隐藏位与 listDir 同参）：未加载页
   *  的定位目标据此滚到目标页；不在视图（不存在 / 被过滤）= null */
  locateInDir: (o: {
    path: string;
    target: string;
    sort: Sort;
    showHidden: boolean;
    nameFilter?: string;
    /** 与 listDir 的 groupDates 同值：同 ViewKey 才命中同一视图，序号才与
     *  前端展示一致（2027-01-01 日期分组） */
    groupDates?: boolean;
  }) =>
    cmd<{ index: number; total: number } | null>("locate_in_dir", {
      path: o.path,
      target: o.target,
      sort: o.sort,
      showHidden: o.showHidden,
      force: false,
      nameFilter: o.nameFilter,
      groupDates: o.groupDates ?? false,
    }),
  /** 批量重命名「添加文件」：原生多选对话框回传的任意路径批量补全元数据
   *  （逐路径读取，失败路径后端跳过；时间类规则依赖真实 mtime） */
  statPaths: (paths: string[]) => cmd<FileEntry[]>("stat_paths", { paths }),
  exportConfig: (path: string) =>
    cmd<{ workspaces: number; sourceSettingsPath: string }>("export_config", { path }),
  importConfig: (path: string) =>
    cmd<{ workspaces: number; importedSettings: boolean }>("import_config", { path }),
  /** 配置备份清单（设置 → 配置页；按内嵌时间戳新到旧） */
  configBackupList: () => cmd<ConfigBackupInfo[]>("config_backup_list"),
  /** 手动备份一次：整份快照 config/ → backups/manual_<版本>_<时间戳> */
  configBackupCreate: () => cmd<ConfigBackupInfo>("config_backup_create"),
  /** 恢复备份：当前配置先自动快照 prerestore，再同名覆盖回灌（多余保留） */
  configBackupRestore: (name: string) => cmd<void>("config_backup_restore", { name }),
  /** 删除一份备份（备份管理对话框「删除」）：zip/旧版文件夹双格式按形态删除 */
  configBackupDelete: (name: string) => cmd<void>("config_backup_delete", { name }),
  /** 云端凭据状态（设置页回显「已保存」态；密码只回有无不回明文） */
  cloudBackupStatus: () => cmd<CloudBackupStatus>("cloud_backup_status"),
  /** 保存/清除云端凭据（密码输入失焦提交；null = 清除，返回保存后有无） */
  cloudBackupPasswordSet: (password: string | null) =>
    cmd<boolean>("cloud_backup_password_set", { password }),
  /** 连接测试（表单现值探测网盘根 + 远程目录在位；密码留空回落已存凭据） */
  cloudBackupTest: (o: { url: string; user: string; password: string; dir: string }) =>
    cmd<void>("cloud_backup_test", o),
  /** 云端备份清单（云端备份管理对话框；PROPFIND + 本地同名法解析） */
  cloudBackupList: () => cmd<ConfigBackupInfo[]>("cloud_backup_list"),
  /** 上传一份本地备份到云端（「立即备份」云同步 + 云端对话框补传） */
  cloudBackupUpload: (name: string) => cmd<number>("cloud_backup_upload", { name }),
  /** 云端备份恢复：下载 zip → 复用本地恢复链（prerestore 快照 + 热重载广播） */
  cloudBackupRestore: (name: string) => cmd<void>("cloud_backup_restore", { name }),
  /** 删除云端备份副本（DELETE 远端文件；本地副本不受影响） */
  cloudBackupDelete: (name: string) => cmd<void>("cloud_backup_delete", { name }),
  searchDir: (o: {
    path: string;
    query: string;
    maxResults?: number;
    typeFilter?: SearchTypeFilter;
    reqId?: number;
    /** 是否递归穿透子文件夹；默认 false 仅当前目录（2026-11-01 搜索浮层开关） */
    deep?: boolean;
  }) =>
    cmd<SearchResult>("search_dir", {
      path: o.path,
      query: o.query,
      maxResults: o.maxResults,
      typeFilter: o.typeFilter,
      reqId: o.reqId,
      deep: o.deep,
    }),
  /** roots 省略 = 全部固定盘；索引模式可用时自动走索引通道（毫秒级） */
  searchAll: (o: {
    query: string;
    maxResults?: number;
    roots?: string[];
    typeFilter?: SearchTypeFilter;
    reqId?: number;
    /** size/mtime = 后端真排序（索引通道对全部命中补元数据后按请求序排序再
     *  截断，2026-12-28 第三批）；name/path/type 不下发（客户端排序即全序） */
    sort?: Sort;
  }) =>
    cmd<GlobalSearchResult>("search_all", {
      query: o.query,
      maxResults: o.maxResults,
      roots: o.roots,
      typeFilter: o.typeFilter,
      reqId: o.reqId,
      sort: o.sort,
    }),
  /** 取消指定槽位（reqId）正在进行的搜索 */
  cancelSearch: (reqId: number) => cmd<void>("cancel_search", { reqId }),
  indexStatus: () =>
    cmd<IndexStatus>("index_status"),
  enableIndexMode: () => cmd<void>("enable_index_mode"),
  disableIndexMode: () => cmd<void>("disable_index_mode"),
  suggestPaths: (input: string, limit = 8) =>
    cmd<string[]>("suggest_paths", { input, limit }),
  checkConflicts: (sources: string[], destDir: string) =>
    cmd<ConflictInfo[]>("check_conflicts", { sources, destDir }),
  copyItems: (sources: string[], destDir: string, policy: Policy, native: boolean, overwriteTrash = false) =>
    cmd<{ jobId: number }>("copy_items", { sources, destDir, policy, native, overwriteTrash }),
  moveItems: (sources: string[], destDir: string, policy: Policy, native: boolean, overwriteTrash = false) =>
    cmd<{ jobId: number }>("move_items", { sources, destDir, policy, native, overwriteTrash }),
  deleteItems: (paths: string[], permanent = false) =>
    cmd<{ jobId: number }>("delete_items", { paths, permanent }),
  /** 解除占用（2026-11-01）：查询一批路径的占用进程（排除本应用自身） */
  findFileLocks: (paths: string[]) =>
    cmd<FileLocks[]>("find_file_locks", { paths }),
  /** 解除占用：远程关闭指向该文件的句柄（DUPLICATE_CLOSE_SOURCE） */
  releaseFileLocks: (path: string) =>
    cmd<ReleaseLocksResult>("release_file_locks", { path }),
  restoreFromTrash: (paths: string[]) =>
    cmd<{ restored: number; missing: number }>("restore_trash", { paths }),
  pdfPageCount: (path: string) => cmd<number>("pdf_page_count", { path }),
  /** PDF 合并（2026-10-22 扩展）：mergeByFolder = 按文件夹分组合并（各组输出
   *  合并结果-<文件夹名>-<时间戳>.pdf，output 忽略）；autoInsertBlankPage =
   *  空白 A4 页凑偶数（blankPagePosition = 第1页之前 | 最后1页之后）；
   *  PDF/图片混列均可（jpg/jpeg/png），缺失/不可读源自动跳过 */
  pdfMerge: (
    paths: string[],
    output: string,
    mergeByFolder?: boolean,
    autoInsertBlankPage?: boolean,
    blankPagePosition?: "第1页之前" | "最后1页之后",
  ) =>
    cmd<{ jobId: number }>("pdf_merge", {
      paths,
      output,
      mergeByFolder,
      autoInsertBlankPage,
      blankPagePosition,
    }),
  /** PDF 拆分（2026-11-10 参数化）：method ∈ pages|bookmarks；pages 模式每
   *  nPages 页一份，bookmarks 模式按 bookmarkLevel 层级（0=顶级，空取最深）；
   *  namingRule 占位符 [原文件名][序号][页码] 自动补 .pdf；saveToFolder =
   *  存进源文件名子文件夹（outDir 传该子夹路径） */
  pdfSplit: (
    path: string,
    outDir: string,
    method: "pages" | "bookmarks",
    nPages: number,
    bookmarkLevel: number,
    namingRule: string,
    saveToFolder: boolean,
  ) =>
    cmd<{ jobId: number }>("pdf_split", {
      path,
      outDir,
      method,
      nPages,
      bookmarkLevel,
      namingRule,
      saveToFolder,
    }),
  /** PDF 加水印参数（2026-10-22 参数化）：文字支持占位符 [原文件名]
   *  [原文件夹名] [页码] [页面标签] [日期时间]；字体 4 种（嵌入渲染）、
   *  8 色、11 位置（九宫格 + 对角线）、透明度 0–10、页范围、页码/日期格式 */
  pdfWatermark: (o: {
    paths: string[];
    text: string;
    /** 输出名模板：[原文件名]/[原文件夹名]/[日期时间] 可组合，默认 [原文件名]-水印 */
    outName?: string;
    fontName?: string;
    fontSize?: number;
    fontColor?: string;
    position?: string;
    transparency?: number;
    margin?: number;
    pageRange?: string;
    pageNumberFormat?: string;
    datetimeFormat?: string;
  }) =>
    cmd<{ jobId: number }>("pdf_watermark", {
      paths: o.paths,
      text: o.text,
      outName: o.outName,
      fontName: o.fontName,
      fontSize: o.fontSize,
      fontColor: o.fontColor,
      position: o.position,
      transparency: o.transparency,
      margin: o.margin,
      pageRange: o.pageRange,
      pageNumberFormat: o.pageNumberFormat,
      datetimeFormat: o.datetimeFormat,
    }),
  /** 图片压缩：target 0=Auto 1=JPEG 2=PNG8 3=无损优化；quality = JPEG 质量 1–100 */
  imgCompress: (paths: string[], target: 0 | 1 | 2 | 3, quality: number) =>
    cmd<{ jobId: number }>("img_compress", { paths, target, quality }),
  /** 图片水印：imagePath 空串 = 文字水印；tile = 平铺/角标；opacity 10–100；
   *  scaleDiv = 水印尺寸 = 图像短边 / scaleDiv（4–64）；color = 色码（同 PDF
   *  水印 8 色板，仅文字水印生效）；pos = 九宫格位置码（tile=false 角标用，
   *  非法值回落右下） */
  imgWatermark: (
    paths: string[],
    opts: {
      imagePath: string;
      text: string;
      tile: boolean;
      opacity: number;
      scaleDiv: number;
      color: string;
      pos: string;
    },
  ) => cmd<{ jobId: number }>("img_watermark", { paths, ...opts }),
  /** 图片格式转换：target 0=png 1=jpg 2=bmp 3=tiff 4=ico 5=webp（无损） */
  imgConvert: (
    paths: string[],
    target: 0 | 1 | 2 | 3 | 4 | 5,
    quality: number,
    bakeExif: boolean,
  ) => cmd<{ jobId: number }>("img_convert", { paths, target, quality, bakeExif }),
  /** 图片尺寸调整：mode 0=百分比(1–800) 1=指定宽 2=指定高(1–20000) */
  imgResize: (
    paths: string[],
    mode: 0 | 1 | 2,
    value: number,
    lanczos: boolean,
    onlyDown: boolean,
  ) => cmd<{ jobId: number }>("img_resize", { paths, mode, value, lanczos, onlyDown }),
  /** 宫格拼图：cols 2–6 / cell 128–2048 / gap 0–64；bg 0=白 1=黑 2=透明；
   *  output = 完整输出路径（重名自动 (2)） */
  imgMontage: (
    paths: string[],
    opts: {
      cols: number;
      cell: number;
      gap: number;
      cover: boolean;
      bg: 0 | 1 | 2;
      output: string;
      png: boolean;
    },
  ) => cmd<{ jobId: number }>("img_montage", { paths, ...opts }),
  cancelJob: (jobId: number) => cmd<void>("cancel_job", { jobId }),
  pauseJob: (jobId: number) => cmd<void>("pause_job", { jobId }),
  resumeJob: (jobId: number) => cmd<void>("resume_job", { jobId }),
  renameItem: (path: string, newName: string) =>
    cmd<void>("rename_item", { path, newName }),
  /** 批量重命名（批量重命名对话框执行清单）：一次 IPC 逐项顺序执行，
   *  单项失败不中断；ok 项 to = 实际落点（撤销栈构造用） */
  renameItems: (items: { path: string; newName: string }[]) =>
    cmd<RenameOutcome[]>("rename_items", { items }),
  createDir: (parentDir: string, name: string) =>
    cmd<string>("create_dir", { parentDir, name }),
  createFile: (parentDir: string, name: string) =>
    cmd<string>("create_file", { parentDir, name }),
  openItem: (path: string) => cmd<void>("open_item", { path }),
  openTerminal: (path: string, shell: "powershell" | "cmd") =>
    cmd<void>("open_terminal", { path, shell }),
  getDrives: () => cmd<DriveInfo[]>("get_drives"),
  /** 云同步根清单（2026-12-10 OneDrive 适配）：非逻辑盘，注册表账号枚举 */
  getCloudRoots: () => cmd<CloudRootInfo[]>("get_cloud_roots"),
  /** 快速访问清单（2026-12-18）：资源管理器「快速访问」同源映射，二轮定案
   *  「只映射系统文件夹」——仅已知文件夹（桌面/下载等），此电脑页接入 */
  getQuickAccess: () => cmd<QuickAccessInfo[]>("get_quick_access"),
  /** 云占位项 pin 批量设置（2026-12-10 右键「离线保存/释放空间」）：
   *  pinned=true 离线保存（PINNED，客户端下载并常驻）、false 释放空间
   *  （UNPINNED，内容回收云端留占位）；目录项递归整树 */
  cloudSetPin: (paths: string[], pinned: boolean) =>
    cmd<CloudPinOutcome>("cloud_set_pin", { paths, pinned }),
  /** 解析 .lnk 快捷方式的目录目标（Rust commands/files.rs lnk_target 镜像）：
   *  仅目录目标返回路径（坚果云自选同步文件夹快捷方式应用内导航，2026-12-10
   *  用户反馈「点击之后要能进入对应的文件夹，而不是调用资源管理器」）；
   *  非 .lnk / 目标是文件 / 解析失败 = null（调用方回落默认程序打开） */
  lnkTarget: (path: string) => cmd<string | null>("lnk_target", { path }),
  getVolume: (path: string) =>
    cmd<{ freeBytes: number; totalBytes: number }>("get_volume", { path }),
  getKnownFolder: (id: string) => cmd<string>("get_known_folder", { id }),
  /** 批量取缩略图（2026-11-25 grid 视图）：96px PNG data URL，缓存键含 mtime */
  getThumbnails: (paths: string[]) =>
    cmd<Record<string, string>>("get_thumbnails", { paths }),
  /** 回收站（2026-11-25 虚拟页）：条目清单（$I 元数据直读） */
  recyclebinList: () => cmd<RecycleEntry[]>("recyclebin_list"),
  /** 回收站还原：$R 移回原路径（原名被占旁写 (2)；原位置缺失重建） */
  recyclebinRestore: (items: RecycleEntry[]) =>
    cmd<RecycleOpResult>("recyclebin_restore", { items }),
  /** 回收站永久删除（$R 递归删除；清空 = 全量 rPaths） */
  recyclebinDelete: (rPaths: string[]) =>
    cmd<RecycleOpResult>("recyclebin_delete", { rPaths }),
  getLaunchArgs: () => cmd<string[]>("get_launch_args"),
  /** 关于浮窗更新检查：Rust 侧双源直取 update.json（绕开 WebView CORS/代理态不稳） */
  fetchUpdateManifest: () => cmd<UpdateFetchResult>("fetch_update_manifest"),
  /** CLI（§8.2）：前端启动后拉取冷启动打开指令（热转发走 cli-open 事件） */
  cliTakeOpen: () => cmd<CliOpenPayload | null>("cli_take_open"),
  /** 确认已应用 cli-open 事件载荷：按 fid 清除热转发暂存（防拉取兜底重复应用） */
  cliOpenAck: (fid: number) => cmd<boolean>("cli_open_ack", { fid }),
  /** CLI 查询应答（§3.4）：cli-query 事件 → 前端取选中/目录快照 → 回传管道线程 */
  cliQueryReply: (id: string, data: CliQueryReplyData) =>
    cmd<boolean>("cli_query_reply", { id, data }),
  /** CLI（设置「命令参数」页）：当前 exe 路径，示例按它生成完整命令供复制 */
  cliExePath: () => cmd<string>("cli_exe_path"),
  /** CLI（设置「命令参数」页）：打开 cmd 终端（已 cd 到程序目录，简写示例可直接运行） */
  cliOpenTerminal: () => cmd<void>("cli_open_terminal"),
  watchDir: (path: string) => cmd<void>("watch_dir", { path }),
  unwatchDir: (path: string) => cmd<void>("unwatch_dir", { path }),
  setClipboardFiles: (paths: string[], cut: boolean) =>
    cmd<void>("set_clipboard_files", { paths, cut }),
  getClipboardFiles: () =>
    cmd<{ paths: string[]; cut: boolean } | null>("get_clipboard_files"),
  clearClipboard: () => cmd<void>("clear_clipboard"),
  getFileIcons: (paths: string[]) =>
    cmd<Record<string, string>>("get_file_icons", { paths }),
  /** shell overlay 角标处理器全量清单（角标图进程级缓存，一次/会话） */
  getOverlayHandlers: () => cmd<OverlayHandlerBadge[]>("get_overlay_handlers"),
  /** 批量询问逐路径首个认领处理器（挨个问通道；无人认领 = overlay null） */
  getOverlayBadges: (paths: string[]) =>
    cmd<OverlayBadge[]>("get_overlay_badges", { paths }),
  /** 占用锁定批量复探（二十三轮瞬态行轮询保鲜：关文件句柄/提供商上传完成
   *  均无目录事件，watch 链路收不到——前端对可见瞬态行 2s 轮询双通道之一；
   *  occupied = null 非占用项/非 Windows） */
  probeOccupied: (items: { path: string; isDir: boolean }[]) =>
    cmd<{ path: string; occupied: boolean | null }[]>("probe_occupied", { items }),
  /** 同步根全局状态（面包屑「同步已完成」同源通道）：路径在同步根内返回
   *  提供商状态文案+图标，非同步根 = null（Rust 15s TTL 缓存） */
  getSyncRootStatus: (path: string) =>
    cmd<SyncRootStatus | null>("get_sync_root_status", { path }),
  /** 系统已装字体全量家族（DirectWrite；字体设置选择器数据源，会话级缓存在前端） */
  listSystemFonts: () => cmd<SysFont[]>("list_system_fonts", {}),
  /** paths + 呼出点（自定义菜单锚位，CSS 像素）：系统二级菜单锚定最初右键位置 */
  showContextMenu: (paths: string[], x?: number, y?: number) =>
    cmd<void>("show_context_menu", { paths, x, y }),
  /** 主题切换时同步无边框窗口顶部 1px 非客户区颜色（COLORREF 0x00BBGGRR），
   *  填成画布色融入背景，防系统强调色/窗口背景亮条浮出（实测 2026-10-17） */
  setBorderColor: (color: number) => cmd<void>("set_border_color", { color }),
  /** 返回落点效果："copy"/"move"；"drop" = 已放置但落点未回写 effect（WebView2 网页落点）；
   *  "none" = 未放置（拖拽取消/落在无效目标） */
  startDrag: (paths: string[]) =>
    cmd<"copy" | "move" | "drop" | "none">("start_drag", { paths }),
  /** settings.json 缺失/解析失败时后端返回 null（stores/settings 以 DEFAULT_SETTINGS 兜底） */
  getSettings: () => cmd<Partial<Settings> | null>("get_settings"),
  saveSettings: (s: SettingsSavePayload) => cmd<void>("save_settings", { json: s }),
  listWorkspaces: () => cmd<string[]>("list_workspaces"),
  loadWorkspace: (name: string) =>
    cmd<{ name: string; tree: unknown }>("load_workspace", { name }),
  saveWorkspace: (name: string, tree: unknown) =>
    cmd<void>("save_workspace", { name, tree }),
  deleteWorkspace: (name: string) => cmd<void>("delete_workspace", { name }),
  /** 重命名布局方案（2026-11-11）：同名冲突拒绝（不静默覆盖），文档 name 字段同步改写 */
  renameWorkspace: (oldName: string, newName: string) =>
    cmd<void>("rename_workspace", { old: oldName, new: newName }),
  /** 开机自启开关（2026-11-15）：刷注册表 Run 键（事实源 settings.json 由前端 update 落盘） */
  autostartSet: (enabled: boolean) => cmd<void>("autostart_set", { enabled }),
  /** 在资源管理器中定位集中配置文件（settings.json），返回其完整路径供回执 */
  openConfigFolder: () => cmd<string>("open_config_folder"),
  /** 工具使用统计：上报一次成功完成（键单一来源 lib/toolStats.ts；失败由
   *  调用方静默）与读取快照（统计整页挂载拉取）；清空 = 移除 toolStats 字段 */
  statsBump: (key: string, files?: number, bytes?: number) =>
    cmd<void>("stats_bump", { key, files, bytes }),
  statsGet: () => cmd<ToolStats>("stats_get"),
  statsReset: () => cmd<void>("stats_reset"),
  /** 快速预览：按编码探测读文本（上限 8MB = 后端 TEXT_READ_CAP；maxBytes 为 u32 勿传更大值） */
  previewReadText: (path: string, maxBytes: number) =>
    cmd<PreviewTextResult>("preview_read_text", { path, maxBytes }),
  /** 快速预览：OOXML/ODF/RTF/邮件文本抽取（docx/pptx/xlsx/xls/xlsb/ods/odt/odp/rtf/eml/msg/et/wps/dps） */
  previewExtractOffice: (path: string) =>
    cmd<OfficeTextResult>("preview_extract_office", { path }),
  /** 快速预览：doc/ppt/pps COM 转 PDF（缓存 %TEMP%/xdir_preview；需已装 Office/WPS） */
  previewDocPdf: (path: string) =>
    cmd<DocPdfPreview>("preview_doc_pdf", { path }),
  /** 快速预览：压缩包清单（zip/tar/tar.gz/7z，不解压） */
  listArchive: (path: string) =>
    cmd<ArchiveListing>("preview_list_archive", { path }),
  /** 快速预览：TIFF 解码为 PNG data URL（WebView2 不内置 TIFF 解码） */
  previewTiffDataUrl: (path: string) =>
    cmd<string>("preview_tiff_data_url", { path }),
  /** 多窗格预览界面（2026-12-18）：单例 pv-main 窗开关——未开建窗（载荷经
   *  pv_take_init 投递，返回 "open"）、已开聚焦（返回 "focused"，主窗须补发
   *  pv-fill）。默认位置 = 主窗客户区中心（记忆档优先）。必须 async——同步
   *  建窗阻塞事件循环（2026-12-12 真机定位定案） */
  pvOpen: (spec: PvOpenSpec) => cmd<PvOpenStatus>("pv_open", { spec }),
  /** 预览窗 boot 取走初始化载荷（取走即删；非 pv-* 窗调用返回 null） */
  pvTakeInit: () => cmd<PvInitPayload | null>("pv_take_init", {}),
  /** 预览窗首帧就绪回执：Rust 按预置落位移上屏 + focus */
  pvReady: () => cmd<void>("pv_ready", {}),
  /** 预览界面收回后台（2026-12-19 弹出/收回节奏：主窗点击 / 预览窗失焦触
   *  发；清 topmost + Z 序插到主窗之后，下次空格 pv_raise_front 重申置顶） */
  pvRecede: () => cmd<boolean>("pv_recede", {}),
  /** 主窗 Esc 一铳关全：关预览界面整窗（窗格与文件一并收），无窗返回 false */
  pvClose: () => cmd<boolean>("pv_close", {}),
  /** 预览界面布局形状落盘（树序列化，前端已剥离文件路径；顶层键单键 RMW） */
  pvSaveLayout: (tree: Record<string, unknown>) => cmd<void>("pv_save_layout", { tree }),

  // ── 办公批处理（2026-10-14，全部入任务引擎）──
  /** PDF 提取页（spec 如 "1-3,5,8-"）→ output 新文件 */
  pdfExtractPages: (path: string, spec: string, output: string) =>
    cmd<{ jobId: number }>("pdf_extract_pages", { path, spec, output }),
  /** PDF 删除页（spec 指定要删的页，保留其余）→ output 新文件 */
  pdfRemovePages: (path: string, spec: string, output: string) =>
    cmd<{ jobId: number }>("pdf_remove_pages", { path, spec, output }),
  /** PDF 全部页相对旋转（原地，±90/±180/±270） */
  pdfRotate: (path: string, degrees: number) =>
    cmd<{ jobId: number }>("pdf_rotate", { path, degrees }),
  /** PDF 轻压缩（旁写 *_压缩.pdf） */
  pdfCompress: (paths: string[]) =>
    cmd<{ jobId: number }>("pdf_compress", { paths }),
  /** PDF 插入空白页（2026-11-11）：mode ∈ 1–12——1 末尾凑偶数 / 2 开头凑偶数 /
   *  3 首页前 / 4 首页后 / 5 末页后 / 6 每页前 / 7 每页后 / 8 指定页码前 /
   *  9 指定页码后 / 10 开头凑 N 倍数 / 11 末尾凑 N 倍数 / 12 每隔 N 页；
   *  spec = 模式 8/9 的页码表达式（如 1-3,5,8）；n = 模式 10/11/12 的 N（2–20）。
   *  旁写 *_插页.pdf */
  pdfInsertBlank: (paths: string[], mode: number, spec: string, n: number) =>
    cmd<{ jobId: number }>("pdf_insert_blank", { paths, mode, spec, n }),
  /** PDF AES-128 加密（2026-11-11）：openPassword 开箱口令 / editPassword
   *  权限口令（至少一个非空，只填开箱时权限口令沿用）；perm* = true 即禁止
   *  打印/复制/编辑。旁写 *_加密.pdf */
  pdfEncrypt: (
    paths: string[],
    openPassword: string,
    editPassword: string,
    permPrint: boolean,
    permCopy: boolean,
    permEdit: boolean,
  ) =>
    cmd<{ jobId: number }>("pdf_encrypt", {
      paths,
      openPassword,
      editPassword,
      permPrint,
      permCopy,
      permEdit,
    }),
  /** PDF 解密（2026-11-11）：ownerPassword = 所有者/权限密码（开箱密码同样
   *  可解），旁写 *_解密.pdf，原文件不动 */
  pdfDecrypt: (paths: string[], ownerPassword: string) =>
    cmd<{ jobId: number }>("pdf_decrypt", { paths, ownerPassword }),
  /** 目录可用名 + 创建（转图片独立子文件夹入口）：已存在自动 "(2)" 递增 */
  ensureAvailableDir: (path: string) =>
    cmd<string>("ensure_available_dir", { path }),
  /** 前端渲染产物落盘（PDF 转图片：canvas → PNG base64 → 文件；仅收 .png） */
  writePngFile: (path: string, b64: string) =>
    cmd<void>("write_png_b64", { path, b64 }),
  /** Office/WPS COM 转 PDF（旁写 <stem>.pdf；需已装 Office 或 WPS） */
  officeToPdf: (paths: string[]) =>
    cmd<{ jobId: number }>("office_to_pdf", { paths }),
  /** OOXML 隐私属性清理（旁写 *_清洁.ext） */
  cleanOfficeMeta: (paths: string[]) =>
    cmd<{ jobId: number }>("clean_office_meta", { paths }),
  /** Office 文档导出文本 TXT（旁写 <stem>.txt） */
  officeToText: (paths: string[]) =>
    cmd<{ jobId: number }>("office_to_text", { paths }),
  /** 文本/表格编码转换（旁写 <stem><后缀>.ext；target ∈ utf8bom/utf8/gbk） */
  convertEncoding: (paths: string[], target: "utf8bom" | "utf8" | "gbk") =>
    cmd<{ jobId: number }>("convert_encoding", { paths, target }),
  /** CSV/TSV 合并（去重复表头）→ output（UTF-8 BOM） */
  mergeCsv: (paths: string[], output: string) =>
    cmd<{ jobId: number }>("merge_csv", { paths, output }),
  /** 文本合并（空行分隔）→ output（UTF-8 BOM） */
  mergeTexts: (paths: string[], output: string) =>
    cmd<{ jobId: number }>("merge_texts", { paths, output }),
  /** Excel 工作簿合并（全部源 xlsx/xlsm 且分表保留时走 umya 保真通道）；
   *  mode ∈ "sheets"（每源表一张目标表）| "rows"（纵向拼接）；
   *  sheetScope ∈ "visible"|"all"；nameRule ∈ "smart"|"sheet"|"file"；
   *  headerRows = 拼接表头行数（0 = 无表头）；dedupHeader 仅 rows；
   *  sourceCol ∈ "none"|"file"|"fileSheet"（rows 来源列） */
  mergeXlsx: (
    paths: string[],
    output: string,
    mode: "sheets" | "rows",
    opts?: {
      sheetScope: "visible" | "all";
      nameRule: "smart" | "sheet" | "file";
      headerRows: number;
      dedupHeader: boolean;
      sourceCol: "none" | "file" | "fileSheet";
    },
  ) =>
    cmd<{ jobId: number }>("merge_xlsx", {
      paths,
      output,
      mode,
      sheetScope: opts?.sheetScope,
      nameRule: opts?.nameRule,
      headerRows: opts?.headerRows,
      dedupHeader: opts?.dedupHeader,
      sourceCol: opts?.sourceCol,
    }),
  /** Excel 工作表信息（拆分对话框选表/选列：表名/可见性/行列数/首行样本，
   *  rows/cols/firstRow 为 null = 超出解析预算未统计） */
  xlsxSheetInfo: (path: string) =>
    cmd<
      Array<{
        name: string;
        visible: boolean;
        rows: number | null;
        cols: number | null;
        firstRow: string[] | null;
      }>
    >("xlsx_sheet_info", { path }),
  /** Excel 拆分：mode ∈ "sheet"|"rows"|"value"|"parts"；rows/value/parts
   *  仅单文件；headerRows = 每份表头行数（0 = 不带表头，缺省 1）；
   *  subFolder 缺省 true，includeHidden/skipEmpty 仅 sheet 模式 */
  splitXlsx: (
    paths: string[],
    mode: "sheet" | "rows" | "value" | "parts",
    opts?: {
      sheetName?: string;
      rowsPerPart?: number;
      colIndex?: number;
      parts?: number;
      includeHidden?: boolean;
      skipEmpty?: boolean;
      headerRows?: number;
      subFolder?: boolean;
    },
  ) =>
    cmd<{ jobId: number }>("split_xlsx", {
      paths,
      mode,
      sheetName: opts?.sheetName,
      rowsPerPart: opts?.rowsPerPart,
      colIndex: opts?.colIndex,
      parts: opts?.parts,
      includeHidden: opts?.includeHidden,
      skipEmpty: opts?.skipEmpty,
      headerRows: opts?.headerRows,
      subFolder: opts?.subFolder,
    }),
  /** 压缩（文件平铺、文件夹递归含顶层目录）：format = zip/7z/targz（缺省
   *  zip）；password/encryptHeader 仅 7z（AES-256 + 加密文件清单） */
  zipFiles: (
    paths: string[],
    output: string,
    format?: "zip" | "7z" | "targz",
    password?: string,
    encryptHeader?: boolean,
  ) =>
    cmd<{ jobId: number }>("zip_files", {
      paths,
      output,
      format,
      password,
      encryptHeader,
    }),
  /** 解压 zip/7z/rar/tar 系/gz/xz/bz2：多文件包解到 dest_dir 下 <包名>/ 子目录，
   *  gz/xz/bz2 单文件流旁写内层名；password = 加密包密码（缺省 None） */
  extractArchives: (sources: string[], destDir: string, password?: string) =>
    cmd<{ jobId: number }>("extract_archives", { sources, destDir, password }),
  // ── 文件工具（2026-11-09 功能库「工具」组）──
  /** 批量哈希（MD5/SHA-1/SHA-256/SHA-512；逐行返回，单项失败不中断） */
  hashFiles: (paths: string[], algo: HashAlgo) =>
    cmd<HashRow[]>("hash_files", { paths, algo }),
  /** 核对校验文件（GNU SUMS 格式，以清单所在目录为基准哈希比对） */
  verifySumsFile: (path: string) => cmd<VerifyReport>("verify_sums_file", { path }),
  /** 批改时间戳/属性（null = 保持不动；时间 = 毫秒时间戳） */
  setFileMeta: (
    paths: string[],
    opts: {
      mtimeMs?: number | null;
      atimeMs?: number | null;
      readonly?: boolean | null;
      hidden?: boolean | null;
    },
  ) => cmd<MetaResult>("set_file_meta", { paths, ...opts }),
  /** 同目录旁建 NTFS 链接（kind ∈ hard|symlink），返回新链接路径 */
  createLink: (path: string, kind: "hard" | "symlink") =>
    cmd<string>("create_link", { path, kind }),
  /** 文件分割入任务引擎（partMb ∈ 0.1–10240 MB → .partNNN + .crc 清单） */
  splitFile: (path: string, partMb: number) =>
    cmd<{ jobId: number }>("split_file", { path, partMb }),
  /** 合并 .part 分割部件入任务引擎（.crc 自动验签） */
  combineParts: (paths: string[]) =>
    cmd<{ jobId: number }>("combine_parts", { paths }),
  /** 行尾转换（字节级重写不改编码，旁写 *_crlf/_lf.ext） */
  convertEol: (paths: string[], to: "crlf" | "lf") =>
    cmd<{ jobId: number }>("convert_eol", { paths, to }),
  /** 保存校验清单（GNU SUMS 纯文本：无 BOM、LF 行尾） */
  saveSumsFile: (path: string, content: string) =>
    cmd<void>("save_sums_file", { path, content }),
  /** 重复文件查找（SHA-256 指纹） */
  findDuplicates: (dir: string) => cmd<DupGroup[]>("find_duplicates", { dir }),
  /** 空文件/空文件夹扫描（0 字节文件 + 字面空目录） */
  scanEmpty: (dir: string) => cmd<EmptyScan>("scan_empty", { dir }),
  /** 批量新建文件夹（与磁盘重名自动 "(2)"；名单内重名/非法名逐条报错不中断） */
  createDirs: (parentDir: string, names: string[]) =>
    cmd<CreateDirsResult>("create_dirs", { parentDir, names }),
  /** 目录体积分析（直接子项） */
  dirSizes: (dir: string) => cmd<DirSizeEntry[]>("dir_sizes", { dir }),
  /** 双文件夹比较（相对路径对齐） */
  compareDirs: (a: string, b: string) => cmd<CompareResult>("compare_dirs", { a, b }),
  /** 保存文本文件（UTF-8 BOM；导出文件清单用） */
  saveTextFile: (path: string, content: string) =>
    cmd<void>("save_text_file", { path, content }),
  /** 导出文件清单（2026-11-10 参数面板）：免保存框直写 dir 下
   *  「<fileName>.<fmt>」（空名回落「文件夹名-文件清单」，非法名报错），
   *  重名自动 "(2)" 递增；content ∈ all|files|dirs 内容筛选；
   *  recursive = 穿透子文件夹。UTF-8 BOM + CRLF */
  exportListing: (
    paths: string[],
    dir: string,
    fileName: string,
    fmt: ListingFormat,
    content: "all" | "files" | "dirs",
    recursive: boolean,
  ) =>
    cmd<ExportedListing>("export_listing", {
      paths,
      dir,
      fileName,
      fmt,
      content,
      recursive,
    }),
  /** 截图（§3.6）：开始一次会话（定格光标所在显示器 + 打开覆盖窗） */
  shotBegin: () => cmd<void>("shot_begin"),
  /** 关闭截图覆盖窗（完成 / 取消收尾） */
  shotClose: () => cmd<void>("shot_close"),
  /** 截图窗族内容首帧就绪：Rust 此时才 show（提前 show 会闪黑屏）。
   *  marks（2026-12-24 分段打点）：ShotOverlay 前端压平分段耗时，与 Rust
   *  采集段拼成感知延迟一行账 */
  shotReady: (marks?: { frameMs: number; flatMs: number }) =>
    cmd<void>(
      "shot_ready",
      marks ? { marks: { frameMs: marks.frameMs, flatMs: marks.flatMs } } : undefined,
    ),
  /** 常驻截图覆盖窗页面就绪（事件监听已注册）：Rust 放行会话事件下发 */
  shotPageReady: () => cmd<void>("shot_page_ready"),
  /** 会话定格帧二进制直传（RGBA 原始字节，显示器整幅）：前端 putImageData
   *  直绘，无 BMP 落盘/asset 读回/解码三跳；空 ArrayBuffer = 无进行中的会话 */
  shotFrame: () => cmd<ArrayBuffer>("shot_frame"),
  /** 截图准星键盘微调（WASD/方向键）：移动真实光标（物理像素相对位移），
   *  生成的鼠标移动由覆盖窗 pointermove 正常接管 */
  shotNudgeCursor: (dx: number, dy: number) => cmd<void>("shot_nudge_cursor", { dx, dy }),
  /** 贴图拖动会话：Rust 线程 125Hz 轮询系统光标直接驱动窗口（零逐帧 IPC）；
   *  松开左键自动结束 */
  shotPinDragStart: () => cmd<void>("shot_pin_drag_start"),
  /** 贴图拖动冗余收场（正常由松键检测结束） */
  shotPinDragStop: () => cmd<void>("shot_pin_drag_stop"),
  /** 复制图像 PNG（dataURL）到系统剪贴板（回落路径：含 PNG 编码/解码） */
  shotCopy: (dataUrl: string) => cmd<void>("shot_copy", { dataUrl }),
  /** 复制选区到剪贴板（感知优先路径）：RGBA 原始字节整体作为 invoke 请求体
   *  （Uint8Array → tauri 自动走 application/octet-stream 原始通道
   *  InvokeBody::Raw），免 PNG 编码/base64/JSON/PNG 解码四道工序；
   *  请求体 = [w u32 LE][h u32 LE][RGBA...]；报错时调用方回落 shotCopy */
  shotCopyRaw: (
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
  ): Promise<void> => cmd<void>("shot_copy_raw", frameBody(rgba, width, height, 0, 0)),
  /** 复制快路（零 IPC）：无标注时只传选区整数矩形（显示器相对物理坐标），
   *  Rust 进程内裁剪定格帧后直写剪贴板——免 getImageData 与 RGBA 跨进程拷贝；
   *  Err（无会话/矩形不合法）时前端回落 shotCopyRaw */
  shotCopyCrop: (x: number, y: number, w: number, h: number): Promise<void> =>
    cmd<void>("shot_copy_crop", { x, y, w, h }),
  /** 选区 OCR 文字识别（Windows.Media.Ocr，系统组件）：入参与 shotCopyCrop
   *  同口径（显示器相对物理像素整数矩形），Rust 进程内裁剪会话定格帧后
   *  在 blocking 线程纯识别——不写剪贴板（结果面板由用户编辑后自行复制）；
   *  Err（无会话/矩形不合法/未识别出文字/无引擎）由前端 HUD 呈现 */
  shotOcr: (x: number, y: number, w: number, h: number): Promise<string> =>
    cmd<string>("shot_ocr", { x, y, w, h }),
  /** 贴图：PNG dataURL 钉成置顶窗（x/y/w/h = 虚拟桌面物理坐标） */
  shotPin: (dataUrl: string, x: number, y: number, w: number, h: number) =>
    cmd<void>("shot_pin", { dataUrl, x, y, w, h }),
  /** 保存 PNG dataURL 为文件（原生保存对话框；用户取消 = null；回落路径） */
  shotSaveData: (dataUrl: string) =>
    cmd<string | null>("shot_save_data", { dataUrl }),
  /** 暂存选区帧（RGBA 原始字节直传）：后续 shotSaveRaw 开对话框 */
  shotStageRaw: (
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
  ): Promise<void> => cmd<void>("shot_stage_raw", frameBody(rgba, width, height, 0, 0)),
  /** 快存暂存（零 IPC）：无标注时只传选区整数矩形（显示器相对物理坐标），
   *  Rust 进程内从会话定格帧裁剪暂存——免 getImageData 与 RGBA 跨进程拷贝；
   *  Err（无会话/矩形不合法）时前端回落 shotStageRaw */
  shotStageCrop: (x: number, y: number, w: number, h: number): Promise<void> =>
    cmd<void>("shot_stage_crop", { x, y, w, h }),
  /** 保存暂存帧：对话框即时打开，PNG 原生 Fast 编码在对话框期间并行完成，
   *  选完路径即刻写盘（用户取消 = null） */
  shotSaveRaw: (): Promise<string | null> => cmd<string | null>("shot_save_raw"),
  /** 贴图暂存帧直传落位（BMP 临时文件 memcpy 级编码；回落路径 shotPin） */
  shotPinRaw: (
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    x: number,
    y: number,
  ): Promise<void> => cmd<void>("shot_pin_raw", frameBody(rgba, width, height, x, y)),
  /** 贴图快存落位（零 IPC）：选区整数矩形（显示器相对）+ 屏幕落位物理坐标，
   *  Rust 进程内裁剪定格帧后直接建贴图窗；Err 时前端回落 shotPinRaw */
  shotPinCrop: (x: number, y: number, w: number, h: number, sx: number, sy: number) =>
    cmd<void>("shot_pin_crop", { x, y, w, h, sx, sy }),
  /** 全局热键全量重建（§3.7，2026-10-30）：全部系统级热键单点注册（截图
   *  shot-open / 剪贴板 cliphist-toggle），取代旧 shotRegisterHotkey——
   *  其 unregister_all 全清语义无法与第二个热键并存 */
  hotkeysSync: (hotkeys: HotkeySpec[]) => cmd<void>("hotkeys_sync", { hotkeys }),
  /** 剪贴板历史（§3.7）：启停监听 + 推送容量/天数护栏（启动与设置变更时调用） */
  cliphistConfigure: (
    enabled: boolean,
    capacity: number,
    keepDays: number,
    excludeApps?: string,
    richText?: boolean,
  ) =>
    cmd<void>("cliphist_configure", {
      enabled,
      capacity,
      keepDays,
      excludeApps,
      richText,
    }),
  /** 剪贴板历史：分页查询（query 空串=全部；kind 空串=全部类型；
   *  source 空串=全部来源，精确等值） */
  cliphistList: (query: string, kind: string, offset: number, limit: number, source?: string) =>
    cmd<ClipHistPage>("cliphist_list", { query, kind, offset, limit, source }),
  /** 来源应用清单（2026-11-25 来源筛选）：去重计数降序，供浮窗筛选下拉 */
  cliphistSources: () => cmd<ClipSource[]>("cliphist_sources"),
  /** 剪贴板历史：写回系统剪贴板；paste=true 直接粘贴（返回 pasted，失败
   *  由前端降级提示「已复制」） */
  cliphistWriteBack: (id: number, paste: boolean) =>
    cmd<boolean>("cliphist_write_back", { id, paste }),
  /** 剪贴板历史：置顶 / 取消置顶（置顶豁免容量与天数清理） */
  cliphistSetPin: (id: number, pinned: boolean) =>
    cmd<void>("cliphist_set_pin", { id, pinned }),
  /** 剪贴板历史：备份导出到 JSON 文件（返回条数） */
  cliphistExport: (path: string) => cmd<number>("cliphist_export", { path }),
  /** 剪贴板历史：备份导入（追加，返回导入条数） */
  cliphistImport: (path: string) => cmd<number>("cliphist_import", { path }),
  /** 剪贴板历史：收藏/取消收藏（豁免清理、排最前、过滤档「收藏」） */
  cliphistSetFav: (id: number, fav: boolean) => cmd<void>("cliphist_set_fav", { id, fav }),
  /** 剪贴板历史：删除单条 */
  cliphistDelete: (id: number) => cmd<void>("cliphist_delete", { id }),
  /** 剪贴板历史：清空最近 N 天条目（置顶/收藏豁免；0 = 全部非置顶/收藏），
   *  返回删除条数。入口 = 设置 → 剪贴板「清理历史条目」（页脚清空钮已退役） */
  cliphistClearRecent: (days: number) => cmd<number>("cliphist_clear_recent", { days }),
  /** 剪贴板历史：收浮窗（Esc / 选中条目后；失焦自动收由 Rust 窗口事件处理） */
  cliphistHide: () => cmd<void>("cliphist_hide"),
  /** 剪贴板历史：开/关浮窗（顶栏剪贴板钮，2026-11-06）——与系统热键同入口 */
  /** 设备与运行环境信息（关于弹窗，2026-11-06）：OS/CPU/内存/GPU 静态配置 */
  systemInfo: () =>
    cmd<SystemInfo>("system_info"),
  /** 诊断日志（设置 → 诊断日志，2026-12-29）：增量读取——seq > sinceSeq
   *  的条目（缺省从头），至多 limit 条（缺省 4000） */
  diagRead: (sinceSeq?: number, limit?: number) =>
    cmd<DiagPage>("diag_read", { sinceSeq: sinceSeq ?? null, limit: limit ?? null }),
  /** 诊断日志：用户标记（在时间线上钉一条 mark，可选说明文字），返回 seq */
  diagMark: (note?: string) => cmd<number>("diag_mark", { note: note ?? null }),
  /** 诊断日志：清空环形缓冲 + 落盘文件 */
  diagClear: () => cmd<void>("diag_clear"),
  /** 诊断日志：详细模式（Debug 级入缓冲；翻页 / 图标批等高频细节） */
  diagVerbose: (on: boolean) => cmd<void>("diag_verbose", { on }),
  /** 诊断日志：资源管理器打开按天日志目录 logs/diag，返回目录路径 */
  diagOpenFolder: () => cmd<string>("diag_open_folder"),
  /** 诊断日志：日志目录占用统计（字节数 / 文件数 / 最早日期 / 保留天数） */
  diagStorage: () => cmd<DiagStorage>("diag_storage"),
  /** 诊断日志：保存期限变更（天）——写线程更新跨天清理天数 + 同步按新期限清理，
   *  返回清理后的占用统计；期限本体由设置 store 落 settings.json */
  diagSetKeepDays: (days: number) => cmd<DiagStorage>("diag_set_keep_days", { days }),
  /** 诊断日志：组装诊断报告纯文本（环形缓冲 + 标记 + 环境 + 主日志尾部）；
   *  maskUser = 遮蔽路径中的系统用户名；feEnv = 前端环境 pretty JSON
   *  （lib/diag.buildFeEnv 产出） */
  diagReport: (maskUser: boolean, feEnv: string) =>
    cmd<string>("diag_report", { maskUser, feEnv }),
  /** 远程会话检测（RDP/远程桌面，性能模式判定） */
  isRemoteSession: () => cmd<boolean>("is_remote_session"),
  /** 系统双击时窗毫秒（GetDoubleClickTime，控制面板可调 200–900）：
   *  单击改名延迟与之共用同一时窗，双击永远优先开项 */
  doubleClickTime: () => cmd<number>("double_click_time"),
  cliphistToggle: () => cmd<void>("cliphist_toggle"),
  /** 工作日历：读某月全部有条目日期（2026-11-13 新功能） */
  worklogGetMonth: (year: number, month: number) =>
    cmd<WorklogDay[]>("worklog_get_month", { year, month }),
  /** 工作日历：写某日条目（空清单 = 删除该日） */
  worklogSetDay: (date: string, entries: WorkEntry[]) =>
    cmd<void>("worklog_set_day", { date, entries }),
  /** 工作日历：全量搜索（子串 + 拼音首字母，可按分类过滤，上限 200） */
  worklogSearch: (query: string, category?: string) =>
    cmd<WorklogHit[]>("worklog_search", { query, category }),
  /** 工作日历：导出 XLSX（统计 + 明细两表；rows 为前端组装好的展示串） */
  worklogExportXlsx: (path: string, rows: WorklogXlsxRow[], stats: WorklogXlsxStat[]) =>
    cmd<WorklogXlsxSummary>("worklog_export_xlsx", { path, rows, stats }),
  /** 写纯文本进系统剪贴板（复制本周小结等） */
  setClipboardText: (text: string) => cmd<void>("set_clipboard_text", { text }),
  /** 剪贴板历史：浮窗置顶常驻开关（true = 失焦不自动收窗，Esc/热键仍收） */
  cliphistSetPinned: (pinned: boolean) => cmd<void>("cliphist_set_pinned", { pinned }),
  /** 剪贴板历史：浮窗最大化/还原（撑满所在显示器工作区，Rust 侧手动尺寸方案） */
  cliphistSetMaximized: (maximized: boolean) =>
    cmd<void>("cliphist_set_maximized", { maximized }),
  /** 剪贴板历史：顶栏设置钮——唤起主窗并直达设置面板（浮窗收起） */
  cliphistOpenSettings: () => cmd<void>("cliphist_open_settings"),
  /** 一键更新看门狗（2026-11-12）：下载前拉起分离进程——等安装器退出后确保新版
   *  重启（NSIS /R 自启的兜底，/R 成功时看门狗检测到实例静默退出绝不多开） */
  spawnUpdateWatchdog: (version: string) => cmd<void>("spawn_update_watchdog", { version }),
  /** 剪贴板历史：图片 OCR 取字（T2-4；识别文本写回剪贴板并返回） */
  cliphistOcr: (id: number) => cmd<string>("cliphist_ocr", { id }),
  /** 剪贴板历史：图片条目原图 dataURL（T2-1 放大预览） */
  cliphistGetImage: (id: number) => cmd<string>("cliphist_get_image", { id }),
  /** 剪贴板历史：多选合并粘贴（T1-4；ids 按列表序，仅文本/链接/路径参与） */
  cliphistMergePaste: (ids: number[], paste: boolean) =>
    cmd<boolean>("cliphist_merge_paste", { ids, paste }),
  /** 剪贴板历史：文件条目粘贴到主窗当前活动窗格（T1-2，仅 files/dirs 类） */
  cliphistPasteToPane: (id: number) => cmd<void>("cliphist_paste_to_pane", { id }),
  /** 剪贴板历史：浮窗尺寸持久化（边缘拖拽后防抖落盘，Rust 侧钳制） */
  cliphistSaveSize: (width: number, height: number) =>
    cmd<void>("cliphist_save_size", { width, height }),
  /** 截图标注偏好补丁写：Rust 侧白名单键合并（装饰三键 + 滚轮记忆五键
   *  shotStrokeW/shotTextFont/shotStepW/shotMosaicW/shotBlurAlpha），
   *  避免轻量截图页整对象回写覆盖主窗设置 */
  shotSavePrefs: (prefs: Record<string, unknown>) => cmd<void>("shot_save_prefs", { prefs }),
  /** 滚动长截图（§3.6 二期）：以选区（显示器相对物理坐标）开滚动会话。
   *  两段式（贴图 finish 流同款）：begin 校验+装钩+收覆盖窗后返回，主循环把
   *  停靠消息处理完，前端随即调 launch 建浮条窗起循环——蒙层未离屏即建窗
   *  实测永久卡死（WebView2 build() 泵消息坑） */
  shotScrollBegin: (rx: number, ry: number, rw: number, rh: number, mx: number, my: number) =>
    cmd<void>("shot_scroll_begin", { rx, ry, rw, rh, mx, my }),
  shotScrollLaunch: () => cmd<void>("shot_scroll_launch", {}),
  /** 滚动预览窗增量拉取已拼行 [fromY..h)：原始 RGBA 行主序二进制直传；
   *  空响应 = 无新内容或会话已收尾 */
  shotScrollChunk: (fromY: number) => cmd<ArrayBuffer>("shot_scroll_chunk", { fromY }),
  /** 滚动预览窗操作：finish = 用已拼内容出结果；cancel = 丢弃 */
  shotScrollControl: (action: "finish" | "cancel") =>
    cmd<void>("shot_scroll_control", { action }),
  /** GIF 录制第一段：选区整数矩形（显示器相对物理坐标）+ 显示器原点。
   *  校验/互斥（与滚动会话双向拒绝）后停靠覆盖窗，载荷待 launch 消费 */
  shotGifBegin: (rx: number, ry: number, w: number, h: number, mx: number, my: number) =>
    cmd<void>("shot_gif_begin", { rx, ry, rw: w, rh: h, mx, my }),
  /** GIF 录制第二段：等蒙层停靠 → 复用 shot-bar 窗换装 gifbar 浮条 → 起录制循环 */
  shotGifLaunch: () => cmd<void>("shot_gif_launch"),
  /** 录制浮条操作：start = 待命态开始录制（点开始才录，2026-11-19 定案）；
   *  finish = 录制中完成出结果；cancel = 丢弃并删临时文件（待命/录制均可）；
   *  pause/resume = 录制中暂停/继续（不抓帧计时冻结，2026-11-20）；
   *  fps:N = 切换帧率档（8/12/15，下一帧起生效）；
   *  bar:on|low|off = 底部进度条三态（平滑 40 级 / 省体积 10 级 / 关闭，
   *  2026-11-20 用户需求「进度条平滑度可设」）；
   *  cursor:on|off = 鼠标指针叠画开关（待命/录制可切，下一帧起生效，2026-11-20）；
   *  keep:N = 静止段保留秒数（1-60，每秒一拍兜底帧下保留 N 帧 = 停顿回放
   *  最多 N 秒，收尾压缩时生效，2026-11-20）；
   *  colors:256|128|64 = 全帧量化色数档（≤档位独特色精确调色板零损失，下一
   *  帧起生效，2026-11-21）；
   *  lossy:off|low|mid|high = 近色容差档（容差内帧间微变按未变处理的自研
   *  lossy，下一帧起生效，2026-11-21）；
   *  scale:100|75|50 = 导出缩放档（捕获后区域平均重采样，待命设定、会话
   *  开始定档，2026-11-21） */
  shotGifControl: (
    action:
      | "start"
      | "finish"
      | "cancel"
      | "pause"
      | "resume"
      | `fps:${8 | 12 | 15}`
      | `bar:${"on" | "low" | "off"}`
      | `cursor:${"on" | "off"}`
      | `keep:${number}`
      | `colors:${256 | 128 | 64}`
      | `lossy:${"off" | "low" | "mid" | "high"}`
      | `scale:${100 | 75 | 50}`,
  ) => cmd<void>("shot_gif_control", { action }),
  /** 浮条内容自适应宽度（2026-11-21 用户反馈「GIF 工具条太宽」）：前端量
   *  np-shot-sbar 内容实宽（逻辑 px，16px 档量化）后调用，Rust 保持条中心
   *  稳定缩放重定位；GIF 浮条与滚动控制条共用 shot-bar 窗 */
  /** 浮条内容自适应回传：w/h = 内容逻辑尺寸；up = 面板向上展开（底缘锚定
   *  生长，行面屏幕位置不变）。h 缺省保持现高 */
  shotBarResize: (w: number, h?: number, up?: boolean) =>
    cmd<void>("shot_bar_resize", { w, h, up }),
  /** 滚动结果窗：长图（临时 PNG 路径）写入剪贴板 */
  shotResultCopy: (file: string) => cmd<void>("shot_result_copy", { file }),
  /** 结果窗：另存（原生对话框；kind = png 滚动长图（缺省）/ gif GIF 录制，
   *  过滤器与默认名分域；用户取消 = null） */
  shotResultSave: (file: string, kind?: "png" | "gif") =>
    cmd<string | null>("shot_result_save", { file, kind }),
  /** 结果窗：在资源管理器中定位结果文件（GIF 录制「打开所在文件夹」） */
  shotResultReveal: (file: string) => cmd<void>("shot_result_reveal", { file }),
  /** 长图贴图：以临时 PNG 路径钉成置顶窗（cx/cy = 窗中心全局物理坐标） */
  shotPinFile: (file: string, cx: number, cy: number) =>
    cmd<void>("shot_pin_file", { file, cx, cy }),
};
