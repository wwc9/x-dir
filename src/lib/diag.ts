// 诊断日志前端侧（2026-12-29 用户需求「在工具里面增加一个日志功能，记录
// 一下用户出现出错的一些问题，方便把这些问题或者异常的记录返回给我分析」）：
// 前端事件经批量 IPC 写入 Rust 诊断时间线（环形缓冲 + 后台落盘，见
// src-tauri/src/diag.rs），与 Rust 侧事件按各自发生时刻排成一条时间线。
// 行格式 `<unix_ms> <L> <cat> <msg…>`（L ∈ D/I/W/E/M，Rust parse_fe_line 解析）。
//
// 不经 lib/ipc.ts 的 cmd()：cmd() 的失败通道本身要记诊断（互引成环），这里
// 直接 invoke。行格式 / 过滤 / 云态计数 / 时钟格式等纯函数配 vitest。

import { invoke } from "@tauri-apps/api/core";
import type { DiagLine, DiagLevelName, FileEntry } from "./ipc";

/** 行内级别标记（Rust diag::Level::tag 同值） */
export type DiagLevel = "D" | "I" | "W" | "E" | "M";

/** 级别序（筛选「最低级别」用；mark 用户标记恒显示） */
export const DIAG_LEVEL_RANK: Record<DiagLevelName, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  mark: 4,
};

/** 批量冲刷：200ms 或攒满 40 行 */
const FLUSH_MS = 200;
const FLUSH_LINES = 40;
/** 缓冲硬上限（IPC 不可达时丢最旧，不无限增长） */
const BUF_MAX = 2000;
/** 限流：每秒最多记 200 条——JS 错误风暴 / 渲染循环里反复打点不至于刷屏
 *  拖慢界面；被限流的条数在下一秒窗口开头合并成一条 */
const RATE_PER_SEC = 200;
/** 单条消息字符上限（超长错误堆栈截断） */
const MSG_MAX = 2000;

let buf: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let verbose = false;
let winStart = 0;
let winCount = 0;
let winDropped = 0;
/** 送达失败累计行数（诊断页展示「N 行未送达」） */
let sendFailed = 0;

/** 详细模式镜像（诊断页开关；Rust 侧同标志）——开启后 Debug 级才入缓冲 */
export function setDiagVerbose(on: boolean): void {
  verbose = on;
}

export function diagSendFailed(): number {
  return sendFailed;
}

/** 消息归一为单行（与 Rust diag::one_line 同口径：换行 → ` ⏎ `、控制字符
 *  剔除），超长截断 */
export function diagOneLine(msg: string): string {
  const flat = msg
    .replace(/\r/g, "")
    .replace(/\n/g, " ⏎ ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  return flat.length > MSG_MAX ? `${flat.slice(0, MSG_MAX)}…` : flat;
}

/** 行格式（Rust parse_fe_line 的逆） */
export function formatDiagLine(level: DiagLevel, cat: string, msg: string, now: number): string {
  return `${now} ${level} ${cat} ${diagOneLine(msg)}`;
}

function rateOk(now: number): boolean {
  if (now - winStart >= 1000) {
    if (winDropped > 0) {
      buf.push(
        formatDiagLine("W", "diag", `rate-limit dropped=${winDropped} events in the last second`, now),
      );
      winDropped = 0;
    }
    winStart = now;
    winCount = 0;
  }
  if (winCount >= RATE_PER_SEC) {
    winDropped += 1;
    return false;
  }
  winCount += 1;
  return true;
}

/** 记一条前端事件。返回是否入缓冲（Debug 级在详细模式关闭时、或限流时为
 *  false——调用方可据此改走别的通道） */
export function diagLog(level: DiagLevel, cat: string, msg: string): boolean {
  if (level === "D" && !verbose) return false;
  const now = Date.now();
  if (!rateOk(now)) return false;
  buf.push(formatDiagLine(level, cat, msg, now));
  if (buf.length > BUF_MAX) buf.splice(0, buf.length - BUF_MAX);
  if (buf.length >= FLUSH_LINES) void flushDiag();
  else if (timer === null) timer = setTimeout(() => void flushDiag(), FLUSH_MS);
  return true;
}

/** 冲刷缓冲到 Rust（导出报告 / 页面隐藏 / 攒满时调用）；送达失败计入
 *  sendFailed 不重试（防风暴） */
export function flushDiag(): Promise<void> {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  const lines = buf;
  buf = [];
  if (!lines.length) return Promise.resolve();
  return invoke("diag_log", { lines })
    .then(() => undefined)
    .catch(() => {
      sendFailed += lines.length;
    });
}

/** 错误对象 → 单行描述（名字 + 消息 + 堆栈头 3 行） */
export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const head = (err.stack ?? "")
      .split("\n")
      .slice(1, 4)
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" ⏎ ");
    return head ? `${err.name}: ${err.message} ⏎ ${head}` : `${err.name}: ${err.message}`;
  }
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

/** 全局钩子（main.tsx 入口最早安装，启动期异常也不漏）：
 *  - window error / unhandledrejection → Error 级（此前前端异常完全不可见）
 *  - 长任务 ≥50ms（主线程卡顿）→ Debug 级
 *  - 页面隐藏前冲刷 / 可见性翻转留痕（休眠唤醒造成的时间线空档可解释） */
export function installDiagHooks(): void {
  window.addEventListener("error", (ev) => {
    // 资源加载错误的 error 事件不是 ErrorEvent（target 为元素）；监听器签名
    // 按 ErrorEvent 收窄，这里先还原成 Event 再判
    const raw = ev as Event;
    if (raw instanceof ErrorEvent) {
      diagLog(
        "E",
        "js",
        `${describeError(raw.error ?? raw.message)} @ ${raw.filename}:${raw.lineno}:${raw.colno}`,
      );
    } else {
      const tag = (raw.target as Element | null)?.tagName ?? "?";
      diagLog("W", "js", `resource load error <${tag}>`);
    }
  });
  window.addEventListener("unhandledrejection", (ev) => {
    diagLog("E", "js", `unhandled rejection: ${describeError(ev.reason)}`);
  });
  try {
    const po = new PerformanceObserver((list) => {
      for (const en of list.getEntries()) {
        // 2026-12-29 盲区补齐：长任务升 Info——「卡顿」是用户复报的核心症状，
        // 只在详细模式可见等于默认抓不到
        diagLog("I", "perf", `longtask ${Math.round(en.duration)}ms at ${Math.round(en.startTime)}ms`);
      }
    });
    po.observe({ entryTypes: ["longtask"] });
  } catch {
    // 环境不支持 PerformanceObserver longtask：跳过
  }
  window.addEventListener("pagehide", () => {
    void flushDiag();
  });
  document.addEventListener("visibilitychange", () => {
    diagLog("I", "session", `visibility ${document.visibilityState}`);
  });
  diagLog(
    "I",
    "session",
    `frontend ready dpr=${window.devicePixelRatio} viewport=${window.innerWidth}x${window.innerHeight} lang=${navigator.language}`,
  );
}

/** 时钟列「HH:mm:ss.SSS」 */
export function fmtDiagClock(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** 日期列「MM-dd」 */
export function fmtDiagDay(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export interface DiagFilter {
  /** 最低级别（mark 恒显示） */
  minLevel: DiagLevelName;
  /** 类别；空串 = 全部 */
  cat: string;
  /** 文本子串（类别 / 消息内，大小写不敏感）；空串 = 不过滤 */
  text: string;
}

/** 过滤（纯函数）：级别 ≥ minLevel 或 mark，类别相等，文本命中类别或消息 */
export function filterDiag(lines: readonly DiagLine[], f: DiagFilter): DiagLine[] {
  const rank = DIAG_LEVEL_RANK[f.minLevel];
  const q = f.text.trim().toLowerCase();
  return lines.filter(
    (l) =>
      (DIAG_LEVEL_RANK[l.level] >= rank || l.level === "mark") &&
      (!f.cat || l.cat === f.cat) &&
      (!q || l.cat.toLowerCase().includes(q) || l.msg.toLowerCase().includes(q)),
  );
}

/** 类别清单（纯函数）：按出现次数降序——筛选下拉的数据源 */
export function diagCats(lines: readonly DiagLine[]): { cat: string; n: number }[] {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.cat, (m.get(l.cat) ?? 0) + 1);
  return [...m.entries()].map(([cat, n]) => ({ cat, n })).sort((a, b) => b.n - a.n || a.cat.localeCompare(b.cat));
}

/** 分页条目云态计数（诊断行内联，与 Rust files::tally_cloud 同口径）：
 *  `co:仅联机 lo:本地可用 pi:始终保留 none:无状态`——「刷新后云状态消失」
 *  = 首页到达后 none 升高而 Rust 侧 after 计数正常 = 传输/渲染层问题 */
export function tallyCloud(entries: readonly FileEntry[]): string {
  let co = 0;
  let lo = 0;
  let pi = 0;
  let none = 0;
  for (const e of entries) {
    switch (e.attrs.cloudState) {
      case "cloudOnly":
        co += 1;
        break;
      case "local":
        lo += 1;
        break;
      case "pinned":
        pi += 1;
        break;
      default:
        none += 1;
    }
  }
  return `co:${co} lo:${lo} pi:${pi} none:${none}`;
}

/** 导出报告默认文件名：`X-Dir-diag-20261229-1030.txt`（ASCII，任何 locale 可存） */
export function diagFileName(now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, "0");
  return `X-Dir-diag-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.txt`;
}

/** 前端环境与关键设置（诊断报告「前端环境」段）：与刷新链路相关的设置全部
 *  带上——状态列显隐 / 图标角标 / 性能档 / 皮肤与毛玻璃都会影响该链路 */
export function buildFeEnv(input: Record<string, unknown>): string {
  return JSON.stringify(input, null, 2);
}

/** 诊断日志保存期限档位（天；2026-12-29 用户定案「默认保存 7 天内，用户可以
 *  选择保存更长时间，避免日志文件太大」）：设置页 NpSelect 选项 = 载入白名单，
 *  Rust 端独立钳制 1..=365 */
export const DIAG_KEEP_OPTIONS = [3, 7, 14, 30, 90] as const;

/** 日志目录占用字节数 → 展示文本：B / KB / MB（保留一位小数，≥100 取整） */
export function fmtDiagBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 100 * 1024 * 1024 ? 1 : 0)} MB`;
}
