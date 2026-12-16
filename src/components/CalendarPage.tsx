// 工作日历整页（2026-11-13 新功能；2026-11-13 增强批：搜索 / 任务分类 /
// 拖拽改期 / 条目右键轻菜单 / Ctrl-C·V·Delete 键盘补全 / 年视图热力图 /
// 定期任务入口）。占满顶栏以下区域（np-menupage 壳，与定制页/全盘搜索页
// 同构，整页互斥）。左 = 月视图（首行单行收纳 日期+农历/节日+班休徽标，
// 条目摘要 ≤2 行带状态竖条）或年视图热力图；右 = 当日条目编辑面板（含
// 「把昨天未完成移到今天」顺延钮，2026-12-15：今天选中且昨天有待办时出现）。
// 数据在 Rust 端 config/worklog.json（铁律 3：按月下发，前端不囤全量）。
// 键盘：方向键移格 / Enter 新增 / T 今天 / PgUp PgDn 翻月 / Ctrl-C·V 跨日
// 复制粘贴 / Delete 删除选中条目。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Button, Dialog, DialogBody, InputGroup, Switch } from "@blueprintjs/core";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  FastForward,
  Pencil,
  Plus,
  Search,
  Tags,
  Trash2,
  X,
} from "lucide-react";

import { TAG_COLORS, useSettings, fxMotionOk } from "../stores/settings";
import { useUi, type MenuItem } from "../stores/ui";
import { t, useT } from "../lib/i18n";
import { api, type TagColor, type WorkEntry, type WorklogHit } from "../lib/ipc";
import { startReorder, type ReorderSession } from "../lib/reorderAnim";
import {
  calMoveEntry,
  carryOverUnfinished,
  dateKey,
  dayKind,
  holidayOf,
  lunarLine,
  lunarSubtitle,
  monthMatrix,
  parseKey,
  parseQuickTask,
  WEEK_ZH,
  type SubTag,
  type Worklog,
} from "../lib/calendar";
import { AppIcon, ic } from "./AppIcon";
import { Seg } from "./ImgDialogs";
import { NpSelect } from "./NpSelect";
import { recurrenceSummary } from "./RecurrenceEditDialog";
import { DENSITY } from "../lib/tokens";


/** 「今天」取整页挂载时刻（useMemo [] = 每次打开页面刷新）：模块级常量
 *  会跨零点过期——常驻运行的应用在午夜后打开日历，今天高亮/T 键/跳转/
 *  过期判定会全部指向昨天（跨月零点更会出现今天格不在月窗内） */
function useToday(): { TODAY: Date; TODAY_KEY: string } {
  return useMemo(() => {
    const d = new Date();
    return { TODAY: d, TODAY_KEY: dateKey(d.getFullYear(), d.getMonth() + 1, d.getDate()) };
  }, []);
}

const STATUS_ORDER = ["todo", "done"] as const;

/** 日期单元格转真实键：monthMatrix 灰格已存真实相邻月日期，这里只做
 *  y-m-d → "yyyy-MM-dd" 归一（历史约定的兼容层，消费端统一以真实键存取） */
function realDate(cell: { y: number; m: number; d: number }): {
  ry: number;
  rm: number;
  rd: number;
  key: string;
} {
  const dt = new Date(cell.y, cell.m - 1, cell.d);
  const ry = dt.getFullYear();
  const rm = dt.getMonth() + 1;
  const rd = dt.getDate();
  return { ry, rm, rd, key: dateKey(ry, rm, rd) };
}

/** 搜索命中高亮：大小写不敏感切分，命中段加粗 */
function highlightText(text: string, query: string): Array<{ t: string; hit: boolean }> {
  const q = query.trim();
  if (!q) return [{ t: text, hit: false }];
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig");
  const out: Array<{ t: string; hit: boolean }> = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ t: text.slice(last, i), hit: false });
    out.push({ t: text.slice(i, i + m[0].length), hit: true });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last), hit: false });
  return out;
}

export function CalendarPage() {
  const t = useT();
  const { TODAY, TODAY_KEY } = useToday();
  const showLunar = useSettings((s) => s.calendarShowLunar);
  const categories = useSettings((s) => s.calendarCategories);
  const collapsedCats = useSettings((s) => s.calendarCollapsedCats);
  const colorBy = useSettings((s) => s.calendarColorBy);
  /** 折叠/展开右栏任务分组（2026-12-08 用户需求）：折叠 key 持久化进
   *  settings.calendarCollapsedCats，未分类节 key = "__uncat__" */
  const toggleSec = (cat: string | null) => {
    const st = useSettings.getState();
    const key = cat ?? "__uncat__";
    const cur = st.calendarCollapsedCats;
    st.update({
      calendarCollapsedCats: cur.includes(key)
        ? cur.filter((k) => k !== key)
        : [...cur, key],
    });
  };
  const [view, setView] = useState<"month" | "year">("month");
  const [y, setY] = useState(TODAY.getFullYear());
  const [m, setM] = useState(TODAY.getMonth() + 1);
  const [sel, setSel] = useState(TODAY_KEY);
  const [worklog, setWorklog] = useState<Worklog>({});
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [selEntry, setSelEntry] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<WorklogHit[] | null>(null);
  // 连续滚动式月视图（2026-11-14 用户定案）：月份窗口随滚动双向扩展，
  // 页头年月为按钮（智能跳转面板：年份网格 + 12 月网格直达任意年月）
  const [months, setMonths] = useState<Array<[number, number]>>(() => {
    const arr: Array<[number, number]> = [];
    const base = new Date(TODAY.getFullYear(), TODAY.getMonth() - 2, 1);
    for (let i = 0; i < 5; i++) {
      const dt = new Date(base.getFullYear(), base.getMonth() + i, 1);
      arr.push([dt.getFullYear(), dt.getMonth() + 1]);
    }
    return arr;
  });
  const [jumpOpen, setJumpOpen] = useState(false);
  // 任务分类 / 定期任务模板管理弹窗（2026-11-18 自设置「日历」分页迁入）
  const [catOpen, setCatOpen] = useState(false);
  const [rtOpen, setRtOpen] = useState(false);
  const [jumpYear, setJumpYear] = useState(TODAY.getFullYear());
  const scrollRef = useRef<HTMLDivElement>(null);
  const fetchedRef = useRef<Set<string>>(new Set());
  const pendingScrollRef = useRef<string | null>(null);
  const pendingCellRef = useRef<string | null>(null);
  const prevFirstRef = useRef<string | null>(null);
  const headCutRef = useRef(0);
  const growGuardRef = useRef(0);
  // 跳月平滑伺服在飞标记（2026-12-10 动效整体优化 P2）：rAF 循环每帧查证，
  // null = 已完成/被打断；滚轮/触摸即断，卸载清空（循环自灭）
  const smoothJumpRef = useRef<{ block: HTMLElement } | null>(null);
  useEffect(() => () => {
    smoothJumpRef.current = null;
  }, []);
  // ── 跨格拖拽改期（2026-11-13；2026-12-08 用户实测「没有效果」重构）：
  //    旧实现走 HTML5 DnD（draggable/onDragOver/onDrop），Tauri 在 Windows
  //    上注册的原生文件拖放监听会吞掉 WebView2 的 HTML5 拖放事件，功能实际
  //    从未生效——改指针会话（同收藏夹/方案条带语言）：任务药丸上按下 ≥4px
  //    起拖，落点格 is-drop 高亮，松手 moveEntry 改期；源药丸半透明 ──
  //    2026-12-12 用户需求「拖动任务到其他格子，增加一个拖动的胶囊动效」：
  //    起拖接入 reorderAnim 幽灵胶囊（§4.11 语言）——源药丸塌缩淡出 + 克隆
  //    胶囊跟随指针 + 松手飞抵目标格末尾（moveEntry 即追加语义）/ 无落点或
  //    源格取消弹回。reflow:false = 格内不做让位与插槽幽灵（格子改期属
  //    「移动」非列表排序，目标格高亮仍由 is-drop 承担）──
  const [dragFrom, setDragFrom] = useState<{ key: string; index: number } | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const cellDragRef = useRef<{
    from: string;
    index: number;
    x: number;
    y: number;
    moved: boolean;
    session: ReorderSession | null;
  } | null>(null);
  const dropKeyRef = useRef<string | null>(null);
  dropKeyRef.current = dropKey;
  const startCellDrag = (e: React.PointerEvent, key: string, index: number) => {
    if (e.button !== 0) return;
    const pillEl = e.currentTarget as HTMLElement;
    cellDragRef.current = { from: key, index, x: e.clientX, y: e.clientY, moved: false, session: null };
    const onMove = (ev: PointerEvent) => {
      const ss = cellDragRef.current;
      if (!ss) return;
      if (!ss.moved && Math.hypot(ev.clientX - ss.x, ev.clientY - ss.y) < 4) return;
      if (!ss.moved) {
        ss.moved = true;
        setDragFrom({ key: ss.from, index: ss.index });
        ss.session = startReorder({
          srcEl: pillEl,
          containers: () =>
            Array.from(document.querySelectorAll<HTMLElement>("[data-cal-key]")).map((el) => ({
              el,
              rows: () => Array.from(el.querySelectorAll(".np-cal-log")),
            })),
          pointer: { clientX: ss.x, clientY: ss.y },
          reflow: false,
        });
      }
      const hit = ss.session?.move(ev) ?? null;
      const k = hit ? (hit.el.dataset.calKey ?? null) : null;
      if (ss.session && hit) {
        // 落点格 = 追加语义（胶囊飞抵该格末尾药丸之下）；源格/出格 = 取消
        if (k && k !== ss.from) ss.session.setAppend(hit.el);
        else ss.session.clearHit();
      }
      if (k !== dropKeyRef.current) setDropKey(k && k !== ss.from ? k : null);
    };
    const onUp = () => {
      const ss = cellDragRef.current;
      cellDragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (!ss?.moved || !ss.session) return;
      const hit = ss.session.lastHit();
      const target = hit ? (hit.el.dataset.calKey ?? null) : null;
      setDragFrom(null);
      setDropKey(null);
      if (!target || target === ss.from) {
        ss.session.restore();
        return;
      }
      const to = target;
      ss.session.land(
        () => {
          setDropKey(null);
          moveEntry(ss.from, ss.index, to);
        },
        // 落位药丸 = 目标格末尾（moveEntry 追加语义；flushSync 渲染后现取）
        () => {
          const cell = document.querySelector<HTMLElement>(
            `[data-cal-key="${CSS.escape(to)}"]`,
          );
          const pills = cell?.querySelectorAll(".np-cal-log");
          return pills && pills.length
            ? (pills[pills.length - 1] as HTMLElement)
            : null;
        },
      );
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const dayClipboard = useRef<WorkEntry[] | null>(null);
  const worklogRef = useRef<Worklog>({});
  const pendingRef = useRef<Map<string, WorkEntry[]>>(new Map());
  const saveTimer = useRef<number | undefined>(undefined);
  worklogRef.current = worklog;
  const monthsRef = useRef(months);
  monthsRef.current = months;

  const statusLabel = useMemo(
    () => ({
      todo: t("待办"),
      done: t("已完成"),
    }),
    [t],
  );
  /** 全量冲刷未落盘修改（翻月/卸载前调用，防串月丢更新） */
  const flushAll = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    const pending = pendingRef.current;
    pendingRef.current = new Map();
    for (const [key, entries] of pending) {
      void api.worklogSetDay(key, entries).catch(() => {
        useUi.getState().toast(t("工作记录保存失败：{k}", { k: key }), "error");
      });
    }
  }, [t]);

  // 数据拉取：月视图 = 滚动窗口内逐月按需拉取（每 (年,月) 一次）；
  // 年视图 = 全年 12 个月。窗口变化前先冲刷未落盘修改。
  useEffect(() => {
    flushAll();
    if (view !== "month") {
      let alive = true;
      void Promise.all(
        Array.from({ length: 12 }, (_, i) => api.worklogGetMonth(y, i + 1).catch(() => [])),
      ).then((rows) => {
        if (!alive) return;
        setWorklog((prev) => {
          const next = { ...prev };
          for (const days of rows)
            for (const d of days) {
              if (pendingRef.current.has(d.date)) continue; // 同月视图：不覆盖在途编辑
              next[d.date] = d.entries;
            }
          return next;
        });
      });
      return () => {
        alive = false;
      };
    }
    for (const [yy, mm] of months) {
      const k = `${yy}-${mm}`;
      if (fetchedRef.current.has(k)) continue;
      fetchedRef.current.add(k);
      void api
        .worklogGetMonth(yy, mm)
        .then((days) => {
          setWorklog((prev) => {
            const next = { ...prev };
            for (const d of days) {
              // 本地在途编辑（未落盘）不被拉取响应覆盖：打开页面瞬间的
              // 竞态窗口里新增的条目会被服务器旧值冲掉且不再重发
              if (pendingRef.current.has(d.date)) continue;
              next[d.date] = d.entries;
            }
            return next;
          });
        })
        .catch(() => undefined);
    }
  }, [view, y, months, flushAll]);

  // 卸载兜底冲刷
  useEffect(() => () => flushAll(), [flushAll]);

  // 搜索（250ms 防抖；空查询收起结果）
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void api
        .worklogSearch(q)
        .then((rs) => setHits(rs))
        .catch(() => setHits([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  /** 改某日条目：本地态即时 + 800ms 防抖批量落盘（空清单 = 删日） */
  const mutate = useCallback(
    (key: string, entries: WorkEntry[]) => {
      setWorklog((prev) => {
        const next = { ...prev };
        if (entries.length) next[key] = entries;
        else delete next[key];
        return next;
      });
      pendingRef.current.set(key, entries);
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        const pending = pendingRef.current;
        pendingRef.current = new Map();
        // catch 是异步回调，同步读标志恒为 false（落盘失败静默假「已保存」）：
        // 全部 settle 后再统一判定成功/失败（口径对齐 flushAll 的逐键报错）
        const jobs = [...pending].map(([k, list]) =>
          api.worklogSetDay(k, list).then(
            () => null,
            () => k,
          ),
        );
        void Promise.all(jobs).then((results) => {
          const bad = results.filter((k): k is string => k !== null);
          if (bad.length) {
            for (const k of bad) useUi.getState().toast(t("工作记录保存失败：{k}", { k }), "error");
            return;
          }
          const now = new Date();
          setSavedAt(
            `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
          );
        });
      }, 800);
    },
    [t],
  );

  // ── 连续滚动窗口操作 ──
  const MONTH_CAP = 15;
  const prevYM = ([a, b]: [number, number]): [number, number] => (b === 1 ? [a - 1, 12] : [a, b - 1]);
  const nextYM = ([a, b]: [number, number]): [number, number] => (b === 12 ? [a + 1, 1] : [a, b + 1]);

  /** 确保月已入窗；未在窗时重置窗口并以目标月为中心、滚动静待落位 */
  const ensureMonth = useCallback((yy: number, mm: number) => {
    setMonths((prev) => {
      if (prev.some(([a, b]) => a === yy && b === mm)) return prev;
      const arr: Array<[number, number]> = [];
      const base = new Date(yy, mm - 3, 1);
      for (let i = 0; i < 5; i++) {
        const dt = new Date(base.getFullYear(), base.getMonth() + i, 1);
        arr.push([dt.getFullYear(), dt.getMonth() + 1]);
      }
      pendingScrollRef.current = `${yy}-${mm}`;
      return arr;
    });
  }, []);

  /** 窗口向头部扩展 n 个月（超上限裁尾——尾部裁剪不影响头部滚动位置） */
  const growHead = useCallback((n: number) => {
    const arr = [...monthsRef.current];
    for (let i = 0; i < n; i++) arr.unshift(prevYM(arr[0]));
    while (arr.length > MONTH_CAP) arr.pop();
    if (arr[0][0] !== monthsRef.current[0][0] || arr[0][1] !== monthsRef.current[0][1]) {
      setMonths(arr);
    }
  }, []);

  /** 窗口向尾部扩展 n 个月（超上限裁头——裁剪块数记账，布局效应补偿滚动位置） */
  const growTail = useCallback((n: number) => {
    const arr = [...monthsRef.current];
    for (let i = 0; i < n; i++) arr.push(nextYM(arr[arr.length - 1]));
    const cut = arr.length - MONTH_CAP;
    if (cut > 0) {
      arr.splice(0, cut);
      headCutRef.current += cut;
    }
    setMonths(arr);
  }, []);

  /** 滚动：近两端扩窗 + 焦点月跟踪（视口中心所在月驱动页头标签） */
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const now = Date.now();
    if (now - growGuardRef.current > 120) {
      if (el.scrollTop < el.clientHeight) {
        growGuardRef.current = now;
        growHead(2);
      } else if (el.scrollHeight - el.scrollTop - el.clientHeight < el.clientHeight) {
        growGuardRef.current = now;
        growTail(2);
      }
    }
    const center = el.scrollTop + el.clientHeight / 2;
    for (const b of Array.from(el.querySelectorAll("[data-month]")) as HTMLElement[]) {
      if (b.offsetTop <= center && center < b.offsetTop + b.offsetHeight) {
        const [fy, fm] = (b.dataset.month ?? "").split("-").map(Number);
        if (fy && fm && (fy !== y || fm !== m)) {
          setY(fy);
          setM(fm);
        }
        break;
      }
    }
  }, [growHead, growTail, y, m]);

  /** 窗口变化后的滚动锚定：跳转落位 / 头部 prepend 与裁剪补偿 */
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const [fy, fm] = months[0];
    const firstKey = `${fy}-${fm}`;
    if (!el) {
      prevFirstRef.current = firstKey;
      return;
    }
    const target = pendingScrollRef.current;
    if (target) {
      pendingScrollRef.current = null;
      const block = el.querySelector(`[data-month="${target}"]`) as HTMLElement | null;
      prevFirstRef.current = firstKey;
      if (block) el.scrollTop += block.getBoundingClientRect().top - el.getBoundingClientRect().top - 6;
      if (pendingCellRef.current) {
        const k = pendingCellRef.current;
        pendingCellRef.current = null;
        const cell = el.querySelector(`[data-cal-key="${k}"]`);
        if (cell) {
          const cr = cell.getBoundingClientRect();
          const er = el.getBoundingClientRect();
          el.scrollTop += cr.top - er.top - (er.height - cr.height) / 2;
        }
      }
      return;
    }
    if (prevFirstRef.current && prevFirstRef.current !== firstKey) {
      const idx = months.findIndex(([a, b]) => `${a}-${b}` === prevFirstRef.current);
      const h = (el.querySelector("[data-month]") as HTMLElement | null)?.offsetHeight ?? 0;
      const blockH = h > 0 ? h + 8 : 0;
      if (idx > 0) {
        el.scrollTop += idx * blockH; // 头部 prepend：内容下移，滚动位置等量补偿
      } else if (headCutRef.current > 0) {
        el.scrollTop -= headCutRef.current * blockH; // 头部裁剪：内容上移
        headCutRef.current = 0;
      }
    }
    prevFirstRef.current = firstKey;
  }, [months]);

  /** 格子级滚入视野：已完整可见（8px 内边距）则不动；不可见才居中滚入。
   *  返回 false = 格子不在 DOM（窗口重置中，由 pendingCell 机制兜底） */
  const centerDayCell = useCallback((key: string): boolean => {
    const el = scrollRef.current;
    if (!el) return false;
    const cell = el.querySelector(`[data-cal-key="${key}"]`) as HTMLElement | null;
    if (!cell) return false;
    const cr = cell.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (cr.top >= er.top + 8 && cr.bottom <= er.bottom - 8) return true;
    el.scrollTop += cr.top - er.top - (er.height - cr.height) / 2;
    return true;
  }, []);

  // 选中日格子滚入视野（方向键越过月界 / 翻月 / 窗口重置共用）：
  // 格子已完整可见则不动（2026-11-14 用户反馈：点击日历底部的格子不得自动跳转置顶）；
  // 不可见才居中滚入。依赖只挂 sel/view：窗口扩窗（months 变化）不触发重判。
  useEffect(() => {
    if (view !== "month") return;
    centerDayCell(sel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, view, centerDayCell]);

  const stepMonth = useCallback(
    (delta: number) => {
      if (view === "year") {
        setY((prev) => prev + delta);
        return;
      }
      const [ny, nm] = delta < 0 ? prevYM([y, m]) : nextYM([y, m]);
      setY(ny);
      setM(nm);
      ensureMonth(ny, nm);
    },
    [view, y, m, ensureMonth],
  );

  const gotoOffset = useCallback(
    (days: number) => {
      setSel((prev) => {
        const p = prev.split("-").map(Number);
        const dt = new Date(p[0], p[1] - 1, p[2] + days);
        const ny = dt.getFullYear();
        const nm = dt.getMonth() + 1;
        const nd = dt.getDate();
        setY(ny);
        setM(nm);
        ensureMonth(ny, nm);
        return dateKey(ny, nm, nd);
      });
    },
    [ensureMonth],
  );

  const gotoToday = useCallback(() => {
    const ty = TODAY.getFullYear();
    const tm = TODAY.getMonth() + 1;
    setY(ty);
    setM(tm);
    ensureMonth(ty, tm);
    setSel(TODAY_KEY);
    // 不依赖 sel 效应（sel 已是今天时 setSel 不变、效应不重跑 = 「点了没反应」）：
    // 直接落位月块顶部；月未在窗时 ensureMonth 已挂 pendingScroll 由布局效应落位
    const el = scrollRef.current;
    const block = el?.querySelector(`[data-month="${ty}-${tm}"]`) as HTMLElement | null;
    if (el && block) el.scrollTop += block.getBoundingClientRect().top - el.getBoundingClientRect().top - 6;
  }, [ensureMonth]);

  // 「回到今天」外部请求（2026-12-09 用户需求「点击顶栏工作日历按钮 = 回到
  // 日历的今天单元格」）：openCalendar 每次自增 calendarTodayReq，这里订阅
  // 执行同源 gotoToday——已开时再点顶栏钮/再按系统热键 = snap 回今天（不关闭
  // 整页）；挂载即非零 = 打开直接落位今天。gotoToday 依赖恒定（ensureMonth
  // 稳定），计数为唯一触发源
  const calendarTodayReq = useUi((s) => s.calendarTodayReq);
  useEffect(() => {
    if (calendarTodayReq > 0) gotoToday();
  }, [calendarTodayReq, gotoToday]);

  const jumpToDate = useCallback((key: string) => {
    const p = key.split("-").map(Number);
    setView("month");
    setY(p[0]);
    setM(p[1]);
    ensureMonth(p[0], p[1]);
    setSel(key);
  }, [ensureMonth]);

  /** 新增入口（双击格子 / 悬停 ＋ / Enter）：选中该日 + 聚焦右栏快速添加框
   *  （2026-12-08 滴答清单式重设计——输入 + 回车即建，不再直接落空条目） */
  const addEntry = useCallback(
    (key: string) => {
      setSel(key);
      setView("month");
      const p = key.split("-").map(Number);
      setY(p[0]);
      setM(p[1]);
      ensureMonth(p[0], p[1]);
      window.setTimeout(() => quickRef.current?.focus(), 0);
    },
    [ensureMonth],
  );

  // ── 右栏快速添加（滴答清单式，2026-12-08 用户需求「添加任务更便捷友好，
  //    参考滴答清单添加界面逻辑」）：常驻输入框回车即建（默认未完成），支持
  //    「今天/明天/后天/大后天/M月D日」日期前缀智能解析（parseQuickTask），
  //    跨月目标自动扩窗；回车后清空并保持焦点 = 连续录入 ──
  const [quickText, setQuickText] = useState("");
  const quickRef = useRef<HTMLTextAreaElement | null>(null);
  // 快速添加的分类选择（2026-12-08 用户需求「输入框支持同时选择一个任务分类，
  // 默认不设置」）："" = 未分类；添加后保留选择便于同分类连续录入
  const [quickCat, setQuickCat] = useState("");
  const quickAdd = useCallback(() => {
    if (!quickText.trim()) return;
    const { date, text } = parseQuickTask(quickText, sel, TODAY);
    if (!text.trim()) {
      // 仅日期前缀无文本：视为跳转到该日（不建空任务）
      const p = date.split("-").map(Number);
      setSel(date);
      setY(p[0]);
      setM(p[1]);
      ensureMonth(p[0], p[1]);
      setQuickText("");
      window.setTimeout(() => quickRef.current?.focus(), 0);
      return;
    }
    mutate(
      date,
      [
        ...(worklogRef.current[date] ?? []),
        // 分类随快速添加框选择（2026-12-08 用户需求；默认未分类 = undefined）
        { text: text.trim(), status: "todo", category: quickCat || undefined },
      ],
    );
    setQuickText("");
    if (date !== sel) {
      const p = date.split("-").map(Number);
      setSel(date);
      setY(p[0]);
      setM(p[1]);
      ensureMonth(p[0], p[1]);
    }
    window.setTimeout(() => quickRef.current?.focus(), 0);
  }, [quickText, quickCat, sel, TODAY, mutate, ensureMonth]);

  // ── 右栏任务行拖拽（幽灵胶囊标准动效 lib/reorderAnim.ts，2026-12-08 全局
  //    排序规范统一）：行上按下 ≥4px 起拖（源行塌缩淡出 + 虚线胶囊跟随，
  //    各分组其余行让位开槽，无插入线）；目标 = 任务行插槽（calMoveEntry row
  //    语义，随落位行分类）或分组头（整条移入该分类，cat 语义，分组头保留
  //    悬停高亮）；编辑态不武装（EntryRow 行内输入时 onRowMouseDown 不调，
  //    2026-12-09 用户需求「任务在修改状态下，不要支持拖拽」）；松手浮影
  //    飞入插槽落位 + 300ms 吞点击 ──
  const [catOver, setCatOver] = useState<string | null>(null);
  const catOverRef = useRef<string | null>(null);
  catOverRef.current = catOver;
  const rowDragRef = useRef<{
    index: number;
    x: number;
    y: number;
    moved: boolean;
    session: ReorderSession | null;
  } | null>(null);
  const rowSwallowRef = useRef(0);
  const onRowMouseDown = (e: React.MouseEvent, index: number) => {
    if (e.button !== 0) return;
    setSelEntry(index);
    rowDragRef.current = { index, x: e.clientX, y: e.clientY, moved: false, session: null };
    const onMove = (ev: PointerEvent) => {
      const ss = rowDragRef.current;
      if (!ss) return;
      if (!ss.moved && Math.hypot(ev.clientX - ss.x, ev.clientY - ss.y) < 4) return;
      if (!ss.moved) {
        ss.moved = true;
        const srcEl = document.querySelector<HTMLElement>(`[data-trow-idx="${ss.index}"]`);
        const secs = Array.from(document.querySelectorAll<HTMLElement>("[data-cal-sec]"));
        if (!srcEl || !secs.length) return;
        // 指针捕获：拖出窗口外松手（pointerup 不派发）导致会话残留的根治
        // （同 Pane.tsx 标签拖拽定案）；pointercancel 同清。行内勾选/修改/
        // 删除钮在阈值未到时不捕获，click 落点不受影响
        srcEl.setPointerCapture(ev.pointerId);
        ss.session = startReorder({
          srcEl,
          containers: secs.map((sec) => ({
            el: sec,
            rows: () => Array.from(sec.querySelectorAll<HTMLElement>("[data-trow-idx]")),
          })),
          pointer: { clientX: ev.clientX, clientY: ev.clientY },
        });
      }
      const hit = ss.session?.move(ev) ?? null;
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      const headHit = els.find(
        (el) => el instanceof HTMLElement && el.dataset.catHead !== undefined,
      ) as HTMLElement | undefined;
      if (headHit) {
        // 分组头悬停 = 整节末尾开槽（cat 语义），头保留悬停高亮
        const c = headHit.dataset.catHead ?? "";
        setCatOver(c === "" ? "__uncat__" : c);
        const sec = document.querySelector<HTMLElement>(
          `[data-cal-sec="${c === "" ? "__uncat__" : c}"]`,
        );
        if (sec && ss.session) ss.session.setAppend(sec);
        return;
      }
      setCatOver(null);
      void hit;
    };
    const onCancel = () => {
      const ss = rowDragRef.current;
      rowDragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      ss?.session?.restore();
    };
    const onUp = () => {
      const ss = rowDragRef.current;
      rowDragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (!ss?.moved) return;
      rowSwallowRef.current = Date.now() + 300;
      const s = ss.session;
      const overCat = catOverRef.current;
      setCatOver(null);
      if (!s) return;
      let target:
        | { kind: "row"; index: number }
        | { kind: "cat"; category: string | null }
        | null = null;
      if (overCat != null) {
        target = { kind: "cat", category: overCat === "__uncat__" ? null : overCat };
      } else {
        const hit = s.lastHit();
        if (hit) {
          const rows = Array.from(hit.el.querySelectorAll<HTMLElement>("[data-trow-idx]"));
          const othersIds = rows
            .map((el) => Number(el.dataset.trowIdx))
            .filter((i) => i !== ss.index);
          if (hit.index >= othersIds.length) {
            // 节内末尾插槽 = cat 语义（随节分类）
            const cat = hit.el.dataset.calSec ?? "__uncat__";
            target = { kind: "cat", category: cat === "__uncat__" ? null : cat };
          } else {
            target = { kind: "row", index: othersIds[hit.index] };
          }
        }
      }
      if (!target) {
        s.restore();
        return;
      }
      const cur = worklogRef.current[sel] ?? [];
      const next = calMoveEntry(cur, ss.index, target);
      // 落位下标（浮影飞抵后换出源行）：复刻 calMoveEntry 的插入位计算
      let newIdx: number;
      if (target.kind === "row") {
        newIdx = target.index > ss.index ? target.index - 1 : target.index;
      } else {
        const rest = cur.filter((_, i) => i !== ss.index);
        const cat = target.category ?? null;
        let to = rest.length;
        for (let i = rest.length - 1; i >= 0; i--) {
          if ((rest[i].category ?? null) === cat) {
            to = i + 1;
            break;
          }
        }
        newIdx = to;
      }
      const secKey =
        target.kind === "cat"
          ? (target.category ?? "__uncat__")
          : (cur[target.index]?.category ?? "__uncat__");
      const secEl = document.querySelector<HTMLElement>(`[data-cal-sec="${secKey}"]`);
      s.land(
        () => {
          if (next !== cur) mutate(sel, next);
        },
        () => secEl?.querySelector<HTMLElement>(`[data-trow-idx="${newIdx}"]`) ?? null,
      );
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  /** 条目迁移（拖放 / 右键菜单同源）：源日删除 + 目标日追加 */
  const moveEntry = useCallback(
    (from: string, index: number, to: string) => {
      if (from === to) return;
      const src = [...(worklogRef.current[from] ?? [])];
      const [entry] = src.splice(index, 1);
      if (!entry) return;
      mutate(from, src);
      mutate(to, [...(worklogRef.current[to] ?? []), entry]);
    },
    [mutate],
  );

  /** 条目行右键轻菜单：二态标记 / 分类指派 / 迁移 / 删除（useUi.openMenu
   *  现成基建；格子摘要行与右栏任务行共用。分类指派自 2026-12-08 右栏
   *  去常驻下拉后收编入此，避免逐行占横向空间） */
  const entryMenu = useCallback(
    (key: string, index: number, x: number, y: number) => {
      const entry = (worklogRef.current[key] ?? [])[index];
      if (!entry) return;
      const moveTo = (to: string) => moveEntry(key, index, to);
      const setCat = (cid: string | undefined) => {
        const list = [...(worklogRef.current[key] ?? [])];
        if (!list[index]) return;
        list[index] = { ...list[index], category: cid };
        mutate(key, list);
      };
      const items: MenuItem[] = [
        ...STATUS_ORDER.map((s) => ({
          label: statusLabel[s],
          disabled: entry.status === s,
          action: () => {
            const list = [...(worklogRef.current[key] ?? [])];
            if (!list[index]) return;
            list[index] = { ...list[index], status: s };
            mutate(key, list);
          },
        })),
        { sep: true },
        {
          label: t("分类"),
          sub: [
            { label: t("未分类"), disabled: !entry.category, action: () => setCat(undefined) },
            ...categories.map((c) => ({
              label: c.name,
              disabled: entry.category === c.id,
              action: () => setCat(c.id),
            })),
            { sep: true },
            {
              label: t("＋ 新建分类…"),
              action: () =>
                void useUi
                  .getState()
                  .openDialog<string>({ type: "categoryNew" })
                  .then((id) => {
                    if (id) setCat(id);
                  }),
            },
          ],
        },
        { sep: true },
        { label: t("迁移到昨天"), action: () => moveTo(offsetKey(key, -1)) },
        { label: t("迁移到明天"), action: () => moveTo(offsetKey(key, 1)) },
        { label: t("迁移到下周同一天"), action: () => moveTo(offsetKey(key, 7)) },
        {
          label: t("迁移到指定日期…"),
          action: () => {
            void useUi
              .getState()
              .openDialog<string>({
                type: "input",
                title: t("迁移到指定日期"),
                label: t("日期（yyyy-MM-dd）"),
                initial: key,
                validate: (v) => (parseKey(v.trim()) ? null : t("格式 yyyy-MM-dd")),
              })
              .then((v) => {
                const k = v?.trim();
                if (k) moveTo(k);
              });
          },
        },
        { sep: true },
        {
          label: t("删除"),
          danger: true,
          action: () => {
            const list = (worklogRef.current[key] ?? []).filter((_, j) => j !== index);
            mutate(key, list);
          },
        },
      ];
      useUi.getState().openMenu(items, x, y);
    },
    [mutate, moveEntry, statusLabel, t, categories],
  );

  /** 格子空白右键：新增 / 定期任务 / 粘贴 */
  const cellMenu = useCallback(
    (key: string, x: number, y: number) => {
      const clip = dayClipboard.current;
      const items: MenuItem[] = [
        { label: t("添加一条工作"), action: () => addEntry(key) },
        {
          label: t("添加定期任务…"),
          action: () => {
            const p = parseKey(key);
            void useUi.getState().openDialog({ type: "recurrenceEdit", presetDay: p?.d });
          },
        },
      ];
      if (clip?.length) {
        items.push({ sep: true }, {
          label: t("粘贴 {n} 条", { n: clip.length }),
          action: () =>
            mutate(key, [...(worklogRef.current[key] ?? []), ...clip.map((e) => ({ ...e }))]),
        });
      }
      useUi.getState().openMenu(items, x, y);
    },
    [addEntry, mutate, t],
  );

  /** 智能跳转（跳转面板/快捷调用）：目标月在窗且两侧余量足够（头 ≥2 / 尾 ≥3
   *  块，扩窗触发阈值之外）时直接落位；否则重置窗口为目标月 ±3 居中，
   *  经 pendingScroll 在布局效应中统一落位——避免落位后生长补偿打架 */
  const jumpTo = useCallback(
    (yy: number, mm: number) => {
      setView("month");
      setY(yy);
      setM(mm);
      const arr = monthsRef.current;
      const idx = arr.findIndex(([a, b]) => a === yy && b === mm);
      const key = `${yy}-${mm}`;
      const el = scrollRef.current;
      if (idx >= 2 && arr.length - idx >= 3 && el) {
        pendingScrollRef.current = key;
        const block = el.querySelector(`[data-month="${key}"]`) as HTMLElement | null;
        // 跳月平滑滚动（2026-12-10 动效整体优化 P2）：仅「目标月在窗且余量
        // 充足」分支启用（飞行中不会触发扩窗裁剪的窗口内跳转）。闭环 rAF
        // 伺服——每帧重测目标块现位再趋近（即使后续滚动引发扩窗/裁剪补偿
        // 也自校正到同一锚点），滚轮/触摸即断（用户意图优先）；fxMotionOk
        // 不满足（性能模式/系统减弱动效）维持瞬时落位。窗口重置分支内容
        // 瞬换无平滑语义，保持原口径
        if (block && fxMotionOk()) {
          smoothJumpRef.current = { block };
          const t0 = performance.now();
          const stop = () => {
            window.removeEventListener("wheel", stop);
            window.removeEventListener("touchstart", stop);
            smoothJumpRef.current = null;
          };
          window.addEventListener("wheel", stop, { passive: true });
          window.addEventListener("touchstart", stop, { passive: true });
          const step = () => {
            const s = smoothJumpRef.current;
            if (!s || s.block !== block) return;
            const delta =
              block.getBoundingClientRect().top - el.getBoundingClientRect().top - 6;
            if (Math.abs(delta) < 0.5 || performance.now() - t0 > 400) {
              el.scrollTop += delta;
              stop();
              return;
            }
            el.scrollTop += delta * 0.3;
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        } else if (block) {
          el.scrollTop += block.getBoundingClientRect().top - el.getBoundingClientRect().top - 6;
        }
      } else {
        const arr2: Array<[number, number]> = [];
        const base = new Date(yy, mm - 4, 1);
        for (let i = 0; i < 7; i++) {
          const dt = new Date(base.getFullYear(), base.getMonth() + i, 1);
          arr2.push([dt.getFullYear(), dt.getMonth() + 1]);
        }
        pendingScrollRef.current = key;
        setMonths(arr2);
      }
    },
    [],
  );

  // 跳转面板外点关闭
  useEffect(() => {
    if (!jumpOpen) return;
    const h = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest(".np-cal-jump") && !t.closest(".np-cal-ym")) setJumpOpen(false);
    };
    document.addEventListener("pointerdown", h);
    return () => document.removeEventListener("pointerdown", h);
  }, [jumpOpen]);

  // 页内键盘（输入控件聚焦时让位：textarea 内 Enter 是换行、方向键是移光标）
  const onPageKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === "c") {
      e.preventDefault();
      dayClipboard.current = (worklogRef.current[sel] ?? []).map((x) => ({ ...x }));
      if (dayClipboard.current.length) {
        useUi.getState().toast(t("已复制 {n} 条，点目标格子右键粘贴", { n: dayClipboard.current.length }));
      }
      return;
    }
    if (ctrl && e.key.toLowerCase() === "v") {
      e.preventDefault();
      const clip = dayClipboard.current;
      if (clip?.length) {
        mutate(sel, [...(worklogRef.current[sel] ?? []), ...clip.map((x) => ({ ...x }))]);
      }
      return;
    }
    if (e.key === "Delete" && selEntry != null) {
      e.preventDefault();
      const list = (worklogRef.current[sel] ?? []).filter((_, j) => j !== selEntry);
      mutate(sel, list);
      setSelEntry(null);
      return;
    }
    const dirs: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (e.key in dirs) {
      e.preventDefault();
      gotoOffset(dirs[e.key]);
    } else if (e.key === "Enter") {
      e.preventDefault();
      addEntry(sel);
    } else if (e.key === "t" || e.key === "T") {
      gotoToday();
    } else if (e.key === "PageUp") {
      e.preventDefault();
      stepMonth(-1);
    } else if (e.key === "PageDown") {
      e.preventDefault();
      stepMonth(1);
    }
  };

  const selParts = sel.split("-").map(Number);
  const selDt = new Date(selParts[0], selParts[1] - 1, selParts[2]);
  const selEntries = worklog[sel] ?? [];
  // 显示已完成开关（2026-12-16 §3.8 P2）：关 = 格子药丸与右栏清单都隐藏
  // 已完成条目（原索引随 filter 保留，改期/勾选等 mutate 仍按原始下标）；
  // 偏好持久化 settings.calShowDone，默认显示
  const showDone = useSettings((s) => s.calShowDone);
  const doneCount = selEntries.filter((e) => e.status === "done").length;
  const monthPrefix = `${selParts[0]}-${String(selParts[1]).padStart(2, "0")}`;
  let monthDays = 0;
  let monthDone = 0;
  for (const [k, list] of Object.entries(worklog)) {
    if (!k.startsWith(monthPrefix)) continue;
    monthDays++;
    monthDone += list.filter((e) => e.status === "done").length;
  }
  const kind = dayKind(selParts[0], selParts[1], selParts[2]);
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  /** 格内任务药丸着色类（2026-12-08 参考飞书月视图低饱和彩底）：状态维度
   *  （默认：待办 accent / 已完成 success）/ 分类维度（未分类回落待办） */
  const pillCls = useCallback(
    (e: WorkEntry): string => {
      if (colorBy === "category" && e.category && catById.has(e.category)) {
        return `is-cat-${catById.get(e.category)!.color}`;
      }
      return `is-${e.status}`;
    },
    [colorBy, catById],
  );

  // ── 周末列动态宽度（2026-12-08 用户需求「周六/周日没有工作任务收至最窄，
  //    有任务适当拉宽」）：逐月独立计算两列有无条目（含邻月灰格——它们同样
  //    在本月网格内渲染占据列宽），无任务列收窄至仅容 日期数 + 班休角标，
  //    有任务列保持 0.75fr；模板逐月缓存，随滚动窗口/数据变化重算。
  //    nav = 收窄列的星期几集合（6=周六 0=周日），格子挂 is-navcol 藏农历
  //    副标签——52px 下截断成「初..」不如不显（2026-12-09 深色体检顺带）──
  const colTpl = useMemo(() => {
    const m = new Map<string, { tpl: string; nav: Set<number> }>();
    const col = (has: boolean) => (has ? "0.75fr" : "52px");
    for (const [my, mm] of months) {
      let sat = false;
      let sun = false;
      for (const cell of monthMatrix(my, mm)) {
        const { ry, rm, rd, key } = realDate(cell);
        const dow = new Date(ry, rm - 1, rd).getDay();
        if (dow !== 6 && dow !== 0) continue;
        if (!(worklog[key] ?? []).some((e) => e.text)) continue;
        if (dow === 6) sat = true;
        else sun = true;
      }
      const nav = new Set<number>();
      if (!sat) nav.add(6);
      if (!sun) nav.add(0);
      m.set(`${my}-${mm}`, { tpl: `repeat(5, 1.25fr) ${col(sat)} ${col(sun)}`, nav });
    }
    return m;
  }, [months, worklog]);

  // ── 右栏任务清单按分类分组（2026-12-08 用户需求「任务列表按照任务分类
  //    分组展示，默认未分类」）：命名分类按注册表序在前（仅含有条目的），
  //    未分类节固定最后；单节时无节头平铺。分组头是跨组拖拽的落点 ──
  const daySections = useMemo(() => {
    const map = new Map<string | null, Array<{ e: WorkEntry; idx: number }>>();
    selEntries.forEach((e, idx) => {
      if (!showDone && e.status === "done") return;
      const c = e.category ?? null;
      if (!map.has(c)) map.set(c, []);
      map.get(c)!.push({ e, idx });
    });
    const out: Array<{
      cat: string | null;
      catName: string;
      color?: string;
      items: Array<{ e: WorkEntry; idx: number }>;
    }> = [];
    for (const c of categories) {
      if (map.has(c.id))
        out.push({ cat: c.id, catName: c.name, color: c.color, items: map.get(c.id)! });
    }
    if (map.has(null) && map.get(null)!.length)
      out.push({ cat: null, catName: t("未分类"), items: map.get(null)! });
    return out;
  }, [selEntries, categories, t, showDone]);

  // ── 年视图年度一览（2026-12-08 用户参考图重构为 12 迷你月历，每行 4 或
  //    6 个月）：每日条目数驱动色阶，点击某日跳转月视图 ──
  const dayCount = useCallback(
    (key: string) => (worklog[key] ?? []).filter((e) => e.text).length,
    [worklog],
  );

  const hitList = hits;

  // ── 昨日未完成顺延（2026-12-15 用户需求「直接把昨天未完成的工作移动到
  //    今天」）：选中日 = 今天且昨天存在待办条目时，快速添加卡与清单之间
  //    出现整行顺延钮——一键把昨天全部 todo 搬到今天末尾（保序，分类/定期
  //    溯源 gen 字段随迁），已完成条目留在昨天；搬完无可搬条目即自行消失。
  //    昨日数据随月窗口按需拉取，打开页面时初始窗口（今天 ±2 月）已覆盖
  //    昨天（含今天为 1 号跨月的场景）──
  const yestKey = offsetKey(TODAY_KEY, -1);
  const carry = carryOverUnfinished(worklog[yestKey] ?? [], worklog[TODAY_KEY] ?? []);
  const carryOver = () => {
    const res = carryOverUnfinished(
      worklogRef.current[yestKey] ?? [],
      worklogRef.current[TODAY_KEY] ?? [],
    );
    if (!res) return;
    mutate(yestKey, res.from);
    mutate(TODAY_KEY, res.to);
  };

  return (
    <section className="np-menupage" onKeyDown={onPageKeyDown}>
      <header className="np-menupage-head">
        <button
          className="np-menupage-back"
          data-tip={t("返回主界面")}
          data-kbd="Esc"
          onClick={() => {
            flushAll();
            useUi.getState().closeCalendar();
          }}
        >
          <AppIcon icon={ArrowLeft} size={DENSITY.iconSm} />
          <span>{t("返回主界面")}</span>
        </button>
        {/* 「今天」置左上角 + 主题蓝实心（2026-12-08 用户需求；T 键同效）：
            intent=primary 走全局 accent 实心规则（index.css Blueprint 对齐段） */}
        <Button
          size="small"
          intent="primary"
          data-tip={t("回到今天所在月份")}
          data-kbd="T"
          onClick={gotoToday}
        >
          {t("今天")}
        </Button>
        {/* 「工作日历」标题可点击 = 回到今天（2026-12-09 用户需求「点击工作日历，
            直接回到今天」）：与「今天」钮 / T 键同效，镜像同款提示与键帽 */}
        <button
          className="np-menupage-title np-cal-title"
          data-tip={t("回到今天所在月份")}
          data-kbd="T"
          onClick={gotoToday}
        >
          {t("工作日历")}
        </button>
        <span className="np-cal-hint">
          {t("方向键移格 · Enter 新增 · T 今天 · Ctrl-C/V 跨日复制 · 拖拽条目改期")}
        </span>
        <span className="np-cal-nav">
          <span className="np-cal-searchwrap">
            <InputGroup
              small
              leftElement={ic(Search)}
              className="np-cal-search"
              placeholder={t("搜索工作记录")}
              data-tip={t("支持拼音首字母检索（如输入 dh 命中「电话会议」）")}
              value={query}
              spellCheck={false}
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setHits(null);
                  setQuery("");
                  e.currentTarget.blur();
                }
              }}
            />
            {hitList !== null && (
              <div className="np-cal-hits">
                {hitList.length === 0 && (
                  <div className="np-cal-hitempty">{t("无匹配结果")}</div>
                )}
                {hitList.map((h, i) => (
                  <button
                    key={`${h.date}-${h.index}-${i}`}
                    className="np-cal-hit"
                    onClick={() => {
                      jumpToDate(h.date);
                      setHits(null);
                    }}
                  >
                    <span className="np-cal-hitdate">{h.date.slice(5)}</span>
                    <i className={`np-cal-bar is-${h.status}`} />
                    <span className="np-cal-hittext">
                      {highlightText(h.text, query).map((seg, j) =>
                        seg.hit ? <b key={j}>{seg.t}</b> : <span key={j}>{seg.t}</span>,
                      )}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </span>
          <Seg<"month" | "year">
            value={view}
            options={[
              { value: "month", label: t("月") },
              { value: "year", label: t("年") },
            ]}
            onChange={(v) => setView(v)}
          />
          <Button
            minimal
            size="small"
            icon={ic(ChevronLeft)}
            aria-label={view === "year" ? t("上一年") : t("上一月")}
            data-tip={view === "year" ? t("上一年") : t("上一月")}
            data-kbd="PageUp"
            onClick={() => stepMonth(-1)}
          />
          <button
            className="np-cal-ym"
            data-tip={t("选择年月跳转")}
            onClick={() => {
              setJumpYear(y);
              setJumpOpen((o) => !o);
            }}
          >
            {y}
            {t("年")}
            {view === "month" && m}
            {view === "month" && t("月")}
          </button>
          {jumpOpen && view === "month" && (
            <div className="np-cal-jump" onClick={(e) => e.stopPropagation()}>
              <div className="np-cal-jumprow">
                <Button minimal size="small" icon={ic(ChevronLeft)} aria-label={t("上一年")} onClick={() => setJumpYear((v) => v - 1)} />
                <span className="np-cal-explabel">
                  {jumpYear}
                  {t("年")}
                </span>
                <Button minimal size="small" icon={ic(ChevronRight)} aria-label={t("下一年")} onClick={() => setJumpYear((v) => v + 1)} />
                <Button
                  minimal
                  size="small"
                  className="np-cal-todaybtn"
                  data-tip={t("回到今天所在月份")}
                  data-kbd="T"
                  onClick={() => {
                    jumpTo(TODAY.getFullYear(), TODAY.getMonth() + 1);
                    setSel(TODAY_KEY);
                    setJumpOpen(false);
                  }}
                >
                  {t("今天")}
                </Button>
              </div>
              <div className="np-cal-jumpgrid">
                {Array.from({ length: 9 }, (_, i) => jumpYear - 4 + i).map((yy) => (
                  <button
                    key={yy}
                    className={"np-cal-jumpcell" + (yy === jumpYear ? " is-cur" : "")}
                    onClick={() => setJumpYear(yy)}
                  >
                    {yy}
                  </button>
                ))}
              </div>
              <div className="np-cal-jumpgrid is-months">
                {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => (
                  <button
                    key={mm}
                    className={"np-cal-jumpcell" + (jumpYear === y && mm === m ? " is-cur" : "")}
                    onClick={() => {
                      jumpTo(jumpYear, mm);
                      setJumpOpen(false);
                    }}
                  >
                    {mm}
                    {t("月")}
                  </button>
                ))}
              </div>
            </div>
          )}
          <Button
            minimal
            size="small"
            icon={ic(ChevronRight)}
            aria-label={view === "year" ? t("下一年") : t("下一月")}
            data-tip={view === "year" ? t("下一年") : t("下一月")}
            data-kbd="PageDown"
            onClick={() => stepMonth(1)}
          />
          {/* 任务分类 / 定期任务模板管理（2026-11-18 自设置「日历」分页迁入）：
              图标钮（悬停出提示）——头部窄幅下文字钮会逐字换行 */}
          <Button
            minimal
            size="small"
            icon={ic(Tags)}
            aria-label={t("任务分类")}
            data-tip={t("管理任务分类（格子着色与导出标注用）")}
            onClick={() => setCatOpen(true)}
          />
          <Button
            minimal
            size="small"
            icon={ic(CalendarClock)}
            aria-label={t("定期任务模板")}
            data-tip={t("管理定期任务模板（保存后往后 90 天生成实例）")}
            onClick={() => setRtOpen(true)}
          />
          <Button
            size="small"
            intent="primary"
            data-tip={t("按月度 / 年度 / 自定义日期范围导出工作 Markdown")}
            onClick={() => {
              flushAll();
              useUi.getState().openDialog({ type: "worklogExport" });
            }}
          >
            {t("导出")}
          </Button>
        </span>
      </header>
      <div className="np-menupage-body">
        <div className="np-cal-body">
          {view === "year" ? (
            <div className="np-cal-card np-cal-heatcard">
              <div className="np-cal-miniwrap">
                {Array.from({ length: 12 }, (_, mi) => mi + 1).map((mm) => (
                  <div className="np-cal-mini" key={mm}>
                    <div className="np-cal-mini-t">
                      {mm}
                      {t("月")}
                    </div>
                    <div className="np-cal-mini-week">
                      {["一", "二", "三", "四", "五", "六", "日"].map((w) => (
                        <span key={w}>{w}</span>
                      ))}
                    </div>
                    <div className="np-cal-mini-grid">
                      {monthMatrix(y, mm).map((cell, i) => {
                        const { rm, rd, key } = realDate(cell);
                        if (!cell.inMonth)
                          return <span key={`${i}-${key}`} className="np-cal-mini-d is-blank" />;
                        const n = dayCount(key);
                        const lv = n === 0 ? 0 : n <= 1 ? 1 : n <= 2 ? 2 : n <= 4 ? 3 : 4;
                        return (
                          <button
                            key={`${i}-${key}`}
                            className={
                              `np-cal-mini-d is-l${lv}` + (key === TODAY_KEY ? " is-today" : "")
                            }
                            data-tip={`${rm}月${rd}日 · ${n} 条`}
                            onClick={() => jumpToDate(key)}
                          >
                            {cell.d}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="np-cal-heatlegend">
                <span>{t("少")}</span>
                {[0, 1, 2, 3, 4].map((l) => (
                  <i key={l} className={`np-cal-mini-d is-legend is-l${l}`} />
                ))}
                <span>{t("多")}</span>
              </div>
            </div>
          ) : (
            <>
              <div className="np-cal-scroll" ref={scrollRef} onScroll={onScroll}>
                {months.map(([my, mm]) => (
                  <div className="np-cal-monthblock" data-month={`${my}-${mm}`} key={`${my}-${mm}`}>
                    <div className="np-cal-monthtitle">
                      {my}
                      {t("年")}
                      {mm}
                      {t("月")}
                    </div>
                    <div
                      className="np-cal-week"
                      style={{ gridTemplateColumns: colTpl.get(`${my}-${mm}`)?.tpl }}
                    >
                  {["一", "二", "三", "四", "五", "六", "日"].map((w) => (
                    <span key={w}>{w}</span>
                  ))}
                </div>
                <div
                  className="np-cal-grid"
                  style={{ gridTemplateColumns: colTpl.get(`${my}-${mm}`)?.tpl }}
                >
                  {monthMatrix(my, mm).map((cell, i) => {
                    const { ry, rm, rd, key } = realDate(cell);
                    const hol = holidayOf(ry, rm, rd);
                    const sub = lunarSubtitle(ry, rm, rd);
                    const list = worklog[key] ?? [];
                    const dt = new Date(ry, rm - 1, rd);
                    const wkend = dt.getDay() === 0 || dt.getDay() === 6;
                    const navcol = colTpl.get(`${my}-${mm}`)?.nav.has(dt.getDay()) ?? false;
                    const cls = [
                      "np-cal-cell",
                      cell.inMonth ? "" : "is-dim",
                      key === sel ? "is-sel" : "",
                      // 今天态只由日期数字圆标承担（2026-12-09 整格描边/底染退役），
                      // is-today 挂在 .np-cal-dnum 上（index.css 周末白字规则经
                      // .np-cal-cell.is-wkend 后代选择器命中）
                      wkend ? "is-wkend" : "",
                      navcol ? "is-navcol" : "",
                      dropKey === key ? "is-drop" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    const subCls: Record<SubTag, string> = {
                      fest: "is-fest",
                      term: "is-term",
                      solarfest: "is-solarfest",
                      plain: "",
                    };
                    return (
                      <div
                        key={`${i}-${key}`}
                        className={cls}
                        data-cal-key={cell.inMonth ? key : ""}
                        data-tip={
                          list.length
                            ? list.map((e) => `● ${statusLabel[e.status]}：${e.text}`).join("\n")
                            : undefined
                        }
                        onClick={(e) => {
                          const k = (e.currentTarget as HTMLElement).dataset.calKey;
                          if (!k) return;
                          setSel(k);
                        }}
                        onDoubleClick={(e) => {
                          const k = (e.currentTarget as HTMLElement).dataset.calKey;
                          if (k) addEntry(k);
                        }}
                        onContextMenu={(e) => {
                          if ((e.target as HTMLElement).closest(".np-cal-log")) return;
                          e.preventDefault();
                          const k = (e.currentTarget as HTMLElement).dataset.calKey;
                          if (k) cellMenu(k, e.clientX, e.clientY);
                        }}
                      >
                        <div className="np-cal-crow">
                          <span className={key === TODAY_KEY ? "np-cal-dnum is-today" : "np-cal-dnum"}>
                            {cell.d}
                          </span>
                          {showLunar && (
                            <span className={`np-cal-sub ${subCls[sub.tag]}`}>{sub.text}</span>
                          )}
                          {hol && (
                            <span className={`np-cal-badge ${hol.off ? "is-off" : "is-on"}`}>
                              {hol.off ? t("休") : t("班")}
                            </span>
                          )}
                        </div>
                        {/* 全量渲染（2026-12-08 用户需求「行高根据这一行任务数量的
                            最大值决定」）：格子不再截断 2 条，周行高 = 行内最忙
                            格子的内容高（np-cal-grid auto 行高，见 index.css） */}
                        {list
                          .map((e, j) => ({ e, j }))
                          .filter(({ e }) => showDone || e.status !== "done")
                          .map(({ e, j }) => (
                          <div
                            key={j}
                            className={`np-cal-log ${pillCls(e)}${
                              dragFrom?.key === key && dragFrom.index === j ? " dragging" : ""
                            }`}
                            onPointerDown={(ev) => startCellDrag(ev, key, j)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              entryMenu(key, j, e.clientX, e.clientY);
                            }}
                          >
                            <span className="np-cal-logtext">{e.text}</span>
                            <button
                              className="np-cal-check"
                              aria-label={e.status === "done" ? t("标记待办") : t("标记已完成")}
                              data-tip={e.status === "done" ? t("标记待办") : t("标记已完成")}
                              tabIndex={-1}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                const next = [...(worklogRef.current[key] ?? [])];
                                if (!next[j]) return;
                                next[j] = { ...next[j], status: next[j].status === "done" ? "todo" : "done" };
                                mutate(key, next);
                              }}
                            >
                              <AppIcon icon={Check} size={DENSITY.iconXs} />
                            </button>
                          </div>
                          ))}
                      </div>
                    );
                  })}
                </div>
                  </div>
                ))}
              </div>

              <aside className="np-cal-detail">
                <div className="np-cal-d1">
                  {selParts[1]}
                  {t("月")}
                  {selParts[2]}
                  {t("日")}
                  <small> {WEEK_ZH[(selDt.getDay() + 6) % 7]}</small>
                  {/* 班休/工作日徽标并入首行右端（2026-12-08 用户需求「别太
                      浪费空间」，原独占一行） */}
                  <span className="np-cal-chips">
                    {kind.kind === "off" && (
                      <span className="np-cal-chip is-off">{t("{n} · 休", { n: kind.holiday?.name ?? "" })}</span>
                    )}
                    {kind.kind === "on" && (
                      <span className="np-cal-chip is-on">
                        {t("调休 · 班（{n}）", { n: kind.holiday?.name ?? "" })}
                      </span>
                    )}
                    {kind.kind === "weekend" && <span className="np-cal-chip">{t("周末")}</span>}
                    {kind.kind === "work" && <span className="np-cal-chip">{t("工作日")}</span>}
                  </span>
                </div>
                <div className="np-cal-d2">{lunarLine(selParts[0], selParts[1], selParts[2])}</div>
                {/* 快速添加卡（滴答清单式，2026-12-08 用户需求「左下选择任务
                    分类，右下添加按钮，高度三行」）：回车或点「添加」即建，
                    支持日期前缀解析；分类随左下选择带入（默认未分类） */}
                <div className="np-cal-quick">
                  <textarea
                    ref={quickRef}
                    className="np-cal-quicktext"
                    rows={3}
                    placeholder={t("添加任务，回车确认…")}
                    value={quickText}
                    spellCheck={false}
                    data-tip={t("支持「今天 / 明天 / 后天 / 大后天 / M月D日」前缀指定日期")}
                    onChange={(e) => setQuickText(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        quickAdd();
                      }
                    }}
                  />
                  <div className="np-cal-quickrow">
                    <NpSelect<string>
                      className="np-cal-quickcat"
                      value={quickCat}
                      title={t("任务分类")}
                      data-tip={t("新任务的分类（默认未分类）")}
                      options={[
                        { value: "", label: t("未分类") },
                        ...categories.map((c) => ({ value: c.id, label: c.name })),
                        { value: "__new__", label: t("＋ 新建分类…") },
                      ]}
                      onChange={(v) => {
                        if (v === "__new__") {
                          void useUi
                            .getState()
                            .openDialog<string>({ type: "categoryNew" })
                            .then((id) => {
                              if (id) setQuickCat(id);
                            });
                          return;
                        }
                        setQuickCat(v);
                      }}
                    />
                    <Button
                      className="np-cal-quickadd"
                      size="small"
                      intent="primary"
                      onClick={quickAdd}
                    >
                      {t("添加")}
                    </Button>
                  </div>
                </div>
                {/* 昨日未完成顺延钮（2026-12-15 用户需求「直接把昨天未完成的
                    工作移动到今天」）：仅今天选中且昨天有待办时出现 */}
                {sel === TODAY_KEY && carry && (
                  <button
                    className="np-cal-carry"
                    data-tip={t("仅移动待办条目，已完成保留在昨天")}
                    onClick={carryOver}
                  >
                    <AppIcon icon={FastForward} />
                    <span>{t("把昨天 {n} 条未完成移到今天", { n: carry.moved })}</span>
                  </button>
                )}
                {/* 显示已完成条目开关（2026-12-16 §3.8 P2）：当日存在已完成
                    条目或处于隐藏态时出现，随 settings.calShowDone 持久化 */}
                {(doneCount > 0 || (!showDone && selEntries.length > 0)) && (
                  <div className="np-cal-donerow">
                    <Switch
                      checked={showDone}
                      label={
                        showDone
                          ? t("已完成 {n} 条", { n: doneCount })
                          : t("已隐藏 {n} 条已完成", { n: doneCount })
                      }
                      data-tip={t("切换已完成条目的显示（右栏与月历格子同步）")}
                      onChange={(e) =>
                        useSettings.getState().update({ calShowDone: e.currentTarget.checked })
                      }
                    />
                  </div>
                )}
                <div className="np-cal-elist">
                  {selEntries.length === 0 && (
                    <div className="np-cal-empty">
                      {t("这一天还没有记录，在上方输入框回车即可添加。")}
                    </div>
                  )}
                  {!showDone && selEntries.length > 0 && daySections.length === 0 && (
                    <div className="np-cal-empty">{t("已完成条目已隐藏")}</div>
                  )}
                  {daySections.map((sec) => {
                    const grouped = daySections.length > 1;
                    const collapsed = grouped && collapsedCats.includes(sec.cat ?? "__uncat__");
                    return (
                      <div
                        key={sec.cat ?? "__uncat__"}
                        data-cal-sec={sec.cat ?? "__uncat__"}
                        className={"np-cal-sec" + (grouped ? " has-head" : "")}
                      >
                        {grouped && (
                          <div
                            className={
                              "np-cal-tghead" +
                              (catOver === (sec.cat ?? "__uncat__") ? " is-dragover" : "")
                            }
                            data-cat-head={sec.cat ?? ""}
                            data-tip={collapsed ? t("展开分组") : t("收起分组")}
                            onClick={() => toggleSec(sec.cat)}
                          >
                            <span className={"np-cal-tgchev" + (collapsed ? "" : " is-open")}>
                              <AppIcon icon={ChevronRight} size={DENSITY.iconXs} />
                            </span>
                            {sec.color && (
                              <i
                                className="np-cal-tdot"
                                style={{ background: `var(--np-tag-${sec.color})` }}
                              />
                            )}
                            <span className="np-ellipsis">{sec.catName}</span>
                            <span className="np-cal-tgcount">{sec.items.length}</span>
                          </div>
                        )}
                        {!collapsed &&
                          sec.items.map(({ e, idx }) => (
                        <EntryRow
                          key={idx}
                          index={idx}
                          entry={e}
                          selected={selEntry === idx}
                          swallowRef={rowSwallowRef}
                          onSelect={() => setSelEntry(idx)}
                          onRowMouseDown={(ev) => onRowMouseDown(ev, idx)}
                          onToggle={() => {
                            const list = [...selEntries];
                            if (!list[idx]) return;
                            list[idx] = {
                              ...list[idx],
                              status: list[idx].status === "done" ? "todo" : "done",
                            };
                            mutate(sel, list);
                          }}
                          onChange={(next) => {
                            const list = [...selEntries];
                            list[idx] = next;
                            mutate(sel, list);
                          }}
                          onRemove={() => {
                            const list = selEntries.filter((_, j) => j !== idx);
                            mutate(sel, list);
                            setSelEntry(null);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            entryMenu(sel, idx, e.clientX, e.clientY);
                          }}
                        />
                        ))}
                    </div>
                    );
                  })}
                </div>
                <div className="np-cal-dfoot">
                  <span>
                    {t("{a} 条 · {b} 字", {
                      a: selEntries.length,
                      b: selEntries.reduce((a, e) => a + e.text.length, 0),
                    })}
                  </span>
                  <span>
                    {savedAt
                      ? t("已保存 {t}", { t: savedAt })
                      : t("本月已记录 {d} 天 · 完成 {n} 条", { d: monthDays, n: monthDone })}
                  </span>
                </div>
              </aside>
            </>
          )}
        </div>
      </div>
      {/* 任务分类 / 定期任务模板管理（2026-11-18 自设置「日历」分页迁入）：
          二级弹窗按 §4.7（标题必有 + DialogBody 玻璃载体） */}
      <Dialog
        isOpen={catOpen}
        onClose={() => setCatOpen(false)}
        className="np-dialog"
        title={t("任务分类")}
        icon={ic(Tags)}
      >
        <DialogBody>
          <div className="np-dialog-muted">
            {t("分类用于格子着色与导出标注；删除分类不影响已有条目（回落未分类）")}
          </div>
          <CalCatManager />
        </DialogBody>
      </Dialog>
      <Dialog
        isOpen={rtOpen}
        onClose={() => setRtOpen(false)}
        className="np-dialog"
        title={t("定期任务模板")}
        icon={ic(CalendarClock)}
      >
        <DialogBody>
          <div className="np-dialog-muted">
            {t("保存模板即往后 90 天生成实例（可单独编辑/删除，删除后不再重生）；格子右键「添加定期任务…」同入口")}
          </div>
          <CalRtManager />
        </DialogBody>
      </Dialog>
    </section>
  );
}

/** 任务分类管理（2026-11-18 自设置「日历」分页迁入日历页「分类」按钮） */
function CalCatManager() {
  const s = useSettings();
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState<TagColor>("orange");
  return (
    <div className="np-cal-catlist">
      {s.calendarCategories.map((c) => (
        <span key={c.id} className="np-cal-catrow">
          <i className="np-cal-catdot" style={{ background: `var(--np-tag-${c.color})` }} />
          <InputGroup
            small
            value={c.name}
            onChange={(e) =>
              s.update({
                calendarCategories: s.calendarCategories.map((x) =>
                  x.id === c.id ? { ...x, name: e.currentTarget.value } : x,
                ),
              })
            }
          />
          <Button
            minimal
            size="small"
            icon={ic(Trash2)}
            data-tip={t("删除分类")}
            onClick={() =>
              s.update({ calendarCategories: s.calendarCategories.filter((x) => x.id !== c.id) })
            }
          />
        </span>
      ))}
      <span className="np-cal-catrow">
        <i className="np-cal-catdot" style={{ background: `var(--np-tag-${newCatColor})` }} />
        <InputGroup
          small
          className="np-cal-catadd"
          placeholder={t("新分类名称")}
          value={newCatName}
          spellCheck={false}
          onChange={(e) => setNewCatName(e.currentTarget.value)}
        />
        <NpSelect<TagColor>
          className="np-cal-catsel"
          value={newCatColor}
          options={TAG_COLORS.map((c) => ({ value: c.key, label: c.label }))}
          onChange={(v) => setNewCatColor(v)}
        />
        <Button
          minimal
          size="small"
          icon={ic(Plus)}
          disabled={!newCatName.trim()}
          data-tip={t("添加分类")}
          onClick={() => {
            const id = `cat_${Date.now().toString(36)}`;
            s.update({
              calendarCategories: [
                ...s.calendarCategories,
                { id, name: newCatName.trim(), color: newCatColor },
              ],
            });
            setNewCatName("");
          }}
        />
      </span>
    </div>
  );
}

/** 定期任务模板管理（2026-11-18 自设置「日历」分页迁入日历页「定期任务」按钮） */
function CalRtManager() {
  const s = useSettings();
  return (
    <div className="np-cal-rtlist">
      {s.calendarRecurrence.length === 0 && (
        <span className="np-cal-rempty">{t("还没有定期任务模板")}</span>
      )}
      {s.calendarRecurrence.map((rt) => (
        <span key={rt.id} className={"np-cal-rtrow" + (rt.enabled ? "" : " is-off")}>
          <Switch
            checked={rt.enabled}
            onChange={(e) =>
              s.update({
                calendarRecurrence: s.calendarRecurrence.map((x) =>
                  x.id === rt.id ? { ...x, enabled: e.currentTarget.checked } : x,
                ),
              })
            }
          />
          <span className="np-cal-rttext">
            {rt.text}
            <small>{recurrenceSummary(rt.rule, rt.postponeHoliday)}</small>
          </span>
          <Button
            minimal
            size="small"
            data-tip={t("编辑模板（保存后新生成缺失实例，已有实例不变）")}
            onClick={() => useUi.getState().openDialog({ type: "recurrenceEdit", templateId: rt.id })}
          >
            {t("编辑")}
          </Button>
          <Button
            minimal
            size="small"
            icon={ic(Trash2)}
            data-tip={t("删除模板（已生成实例保留为普通条目）")}
            onClick={() =>
              s.update({ calendarRecurrence: s.calendarRecurrence.filter((x) => x.id !== rt.id) })
            }
          />
        </span>
      ))}
      <Button
        minimal
        size="small"
        icon={ic(Plus)}
        data-tip={t("新增定期任务模板")}
        onClick={() => useUi.getState().openDialog({ type: "recurrenceEdit" })}
      >
        {t("新增定期任务")}
      </Button>
    </div>
  );
}

/** 日期键位移（右键迁移昨天/明天/下周用） */
function offsetKey(key: string, days: number): string {
  const p = key.split("-").map(Number);
  const dt = new Date(p[0], p[1] - 1, p[2] + days);
  return dateKey(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

/** 单条任务行（滴答清单式紧凑清单，2026-12-08 右栏重设计）：一键勾选完成 /
 *  点文字即改（行内输入，Enter·失焦提交，清空 = 删除）/ 悬停删除 / 右键
 *  迁移与分类菜单；分类以行尾色点标识（常驻下拉 2026-12-08 移除——占横向
 *  空间，指派入口收编右键「分类」）；文字多行完整展示；支持拖拽排序
 *  （dragging 半透明 / drag-over 上缘 accent 插入线；编辑态除外——行内
 *  输入不武装拖拽，2026-12-09 用户需求）；已完成划线淡化、
 *  过期标红、单击选中供 Delete */
function EntryRow({
  index,
  entry,
  selected,
  swallowRef,
  onSelect,
  onRowMouseDown,
  onToggle,
  onChange,
  onRemove,
  onContextMenu,
}: {
  index: number;
  entry: WorkEntry;
  selected: boolean;
  swallowRef: RefObject<number>;
  onSelect(): void;
  onRowMouseDown(e: React.MouseEvent): void;
  onToggle(): void;
  onChange(next: WorkEntry): void;
  onRemove(): void;
  onContextMenu(e: React.MouseEvent): void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.text);
  // 编辑框自动增高（2026-12-10 用户需求「修改只能是移动光标了，可以让文字
  // 换行到第二行，方便修改」）：textarea 随内容换行长高到内容高，长任务
  // 编辑与显示态同为多行观感；overflow hidden 防增高瞬间滚动条闪现
  const editRef = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = editRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft, editing]);
  const done = entry.status === "done";
  const swallowed = () => Date.now() < swallowRef.current;
  const commit = () => {
    setEditing(false);
    const v = draft.trim();
    if (v === entry.text.trim()) return;
    if (!v) {
      onRemove(); // 清空 = 删除（与格子「清空即删条」口径一致）
      return;
    }
    onChange({ ...entry, text: v });
  };
  const cls = [
    "np-cal-trow",
    done ? "is-done" : "",
    selected ? "is-sel" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={cls}
      data-trow-idx={index}
      onMouseDown={(e) => {
        onSelect();
        // 编辑态不武装拖拽（2026-12-09 用户需求「任务在修改状态下，不要支持
        // 拖拽」）：行内输入按下仍走文本默认拖选，≥4px 不再起排序会话
        if (!editing) onRowMouseDown(e);
      }}
      onContextMenu={onContextMenu}
    >
      <button
        className={"np-cal-tcheck" + (done ? " is-on" : "")}
        aria-label={done ? t("标记待办") : t("标记已完成")}
        data-tip={done ? t("标记待办") : t("标记已完成")}
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
          if (swallowed()) return; // 拖拽松手落点防误触
          onToggle();
        }}
      >
        <AppIcon icon={Check} size={DENSITY.iconXs} />
      </button>
      {editing ? (
        <textarea
          ref={editRef}
          autoFocus
          className="np-cal-tedit"
          rows={1}
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            // Enter = 提交（任务文本是单段正文，换行不进数据——display span
            // 白空格折叠）；Esc = 取消。textarea 内方向键/光标移动天然可用
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
            if (e.key === "Escape") setEditing(false);
          }}
        />
      ) : (
        <span className="np-cal-ttext" data-tip={entry.text}>
          {entry.text}
        </span>
      )}
      {!editing && (
        <>
          <button
            className="np-cal-tmod"
            aria-label={t("修改")}
            data-tip={t("修改")}
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              if (swallowed()) return;
              setDraft(entry.text);
              setEditing(true);
            }}
          >
            <AppIcon icon={Pencil} size={DENSITY.iconXs} />
          </button>
          <button
            className="np-cal-edel"
            aria-label={t("删除这条工作")}
            data-tip={t("删除这条工作")}
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              if (swallowed()) return;
              onRemove();
            }}
          >
            <AppIcon icon={X} size={DENSITY.iconXs} />
          </button>
        </>
      )}
    </div>
  );
}

