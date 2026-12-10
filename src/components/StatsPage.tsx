// 工具使用统计整页（2026-12-03 用户需求「为工具增加一个统计功能，让用户了解
// 自己使用工具的情况」；指标定案经用户四选：范围 = 工具箱 + 全局功能；指标 =
// 次数与 Top 排行 / 近 30 天每日趋势 / 分组占比与活跃度；入口 = 二级整页 +
// 顶栏会话工具组第 4 钮）。
// 图表定案修订（同日用户看过自绘版后拍板「使用专业的图表套件」+「加一个类似
// github 热力图的显示使用动态」）：趋势/排行/占比换 recharts（MIT，§3.1 台账），
// 热力图 recharts 无此图型 = 格子网格自绘（档位纯函数 heatGrid 配 vitest）。
// 数字卡保留 HTML 卡（图标底座 + hover 浮起）。图表文字/tooltip 全部经
// .np-stats-chart 作用域 CSS 覆盖到 np-token（禁裸值）。
// np-menupage 壳（与定制页/日历页同构，整页互斥）。数据 = settings.json
// toolStats（Rust 端独有写权）：挂载 api.statsGet 拉取；页头管理区 = 开关 /
// 保留天数（普通设置字段）+ 清空（stats_reset，二次确认）。
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { Button, Switch } from "@blueprintjs/core";
import {
  Activity,
  ArrowLeft,
  CalendarDays,
  Flame,
  MousePointerClick,
  SearchX,
  Trash2,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { api, type ToolStats } from "../lib/ipc";
import { settlePendingSave, useSettings, fxMotionOk } from "../stores/settings";
import { confirmDialog, useUi } from "../stores/ui";
import { t, useT } from "../lib/i18n";
import {
  heatGrid,
  lastNDays,
  rangeDaysOf,
  rangeTotal,
  daysAgo,
  outcomeFromAgg,
  statDef,
  topFromAgg,
  aggDailyTool,
  STAT_DEFS,
  streakDays,
  totalBumps,
  dayKey,
  type StatGroup,
} from "../lib/toolStats";
import { formatBytes } from "../lib/format";
import { AppIcon, ic } from "./AppIcon";
import { NpSelect } from "./NpSelect";
import { DENSITY } from "../lib/tokens";

/** 分组显示名（id → 中文源串；EN 词条复用既有功能组名） */
const GROUP_LABELS: Record<StatGroup, string> = {
  pdf: "PDF",
  img: "图片处理",
  office: "办公与表格",
  organize: "整理",
  tool: "工具",
  global: "全局功能",
};

const KEEP_OPTIONS = [90, 180, 365, 0];
/** 展示时间范围档位（天；0 = 保留窗口内全部） */
const RANGE_OPTIONS = [30, 90, 180, 0];

const TOP_N = 8;

/** 数字上卷（2026-12-10 动效整体优化 P2）：挂载后 ~600ms rAF 计数到目标值
 *  （ease-out cubic），中断/目标变化时从当前显示值续滚；fxMotionOk 不满足
 *  （性能模式/系统减弱动效）恒显终值。统计页大数卡与处理成果 KPI 消费 */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(() => (fxMotionOk() ? 0 : value));
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    if (!fxMotionOk()) {
      setShown(value);
      return;
    }
    const from = shownRef.current;
    if (from === value) return;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 600);
      const v = Math.round(from + (value - from) * (1 - Math.pow(1 - k, 3)));
      shownRef.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown.toLocaleString()}</>;
}

/** 图表 tooltip 计数格式（labelFormatter 已出日期，系列名留空）。
 *  item.payload 可取条目附加字段（Top 排行附最近使用相对日） */
function useCountFormatter() {
  const t2 = useT();
  return (v: unknown, _n: unknown, item: unknown) => {
    let extra = "";
    const last = (item as { payload?: { last?: number } } | undefined)?.payload?.last;
    if (last) {
      const d = daysAgo(last, Date.now());
      extra =
        d === null
          ? ""
          : ` · ${d === 0 ? t2("今天") : d === 1 ? t2("昨天") : t2("{n} 天前", { n: d })}`;
    }
    return [`${t2("{n} 次", { n: Number(v).toLocaleString() })}${extra}`, ""] as [string, string];
  };
}

export function StatsPage() {
  const t2 = useT();
  const close = useUi((s) => s.closeStatsPage);
  const statsEnabled = useSettings((s) => s.toolStatsEnabled);
  const keepDays = useSettings((s) => s.toolStatsKeepDays);
  const lang = useSettings((s) => s.lang);
  const [stats, setStats] = useState<ToolStats | null>(null);
  // 今日键取整页挂载时刻（常驻应用跨零点后重开页面即刷新，同日历页口径）
  const today = useMemo(() => dayKey(new Date()), []);
  const fmtCount = useCountFormatter();

  useEffect(() => {
    api
      .statsGet()
      .then(setStats)
      .catch((e) => useUi.getState().toast(t("统计读取失败：{e}", { e: String(e) }), "error"));
    // 实时刷新：任何窗口/线程的统计写入（stats_bump/剪贴板入库）广播最新
    // 快照，页面挂着即随使用实时变动（stats.rs UPDATE_EVENT）
    let live = true;
    const un = listen<ToolStats>("stats-updated", (e) => {
      if (live) setStats(e.payload);
    });
    return () => {
      live = false;
      void un.then((f) => f());
    };
  }, []);

  const refresh = () => {
    api
      .statsGet()
      .then(setStats)
      .catch(() => undefined);
  };

  const clearAll = async () => {
    const ok = await confirmDialog({
      title: t("清空统计数据"),
      message: t("将删除全部工具使用统计数据（次数/趋势/排行），此操作不可撤销。"),
      kind: "warn",
      okText: t("清空"),
    });
    if (!ok) return;
    try {
      await api.statsReset();
      refresh();
      useUi.getState().toast(t("统计数据已清空"));
    } catch (e) {
      useUi.getState().toast(t("清空失败：{e}", { e: String(e) }), "error");
    }
  };

  const total = stats ? totalBumps(stats) : 0;
  // 展示时间范围（2026-12-03 用户需求「统计数据支持切换展示时间」）：
  // 作用于热力图/趋势/Top 排行/处理成果四个时间敏感面板
  const range = useSettings((s) => s.toolStatsRange);
  const rangeDays = rangeDaysOf(range, keepDays);
  const cards = useMemo(() => {
    if (!stats) return [];
    const rangeLabel = range === 0 ? t2("窗口内全部") : t2("近 {n} 天", { n: range });
    return [
      { icon: MousePointerClick, label: t2("累计使用"), value: total, unit: t2("次") },
      { icon: CalendarDays, label: rangeLabel, value: rangeTotal(stats, rangeDays, today), unit: t2("次") },
      { icon: Activity, label: t2("活跃天数"), value: lastNDays(stats, rangeDays, today).filter((d) => d.count > 0).length, unit: t2("天") },
      { icon: Flame, label: t2("连续使用"), value: streakDays(stats, today), unit: t2("天") },
    ];
  }, [stats, today, total, t2, range, rangeDays]);

  const heat = stats ? heatGrid(stats.daily, rangeDays, today) : [];
  const agg = stats ? aggDailyTool(stats, rangeDays, today) : [];
  const tops = topFromAgg(agg, TOP_N);
  const maxTop = tops[0]?.c ?? 1;
  const outcome = outcomeFromAgg(agg);
  const trend = stats ? lastNDays(stats, rangeDays, today) : [];
  // 月份标签：列首（周一）跨月变化处标注（zh "12月" / en "Dec"，Intl 随语言）
  const monthMarks = useMemo(() => {
    // 月份轴：列首跨月标注；跨年列带年份（「2025年11月」/「Nov 2025」，
    // Intl 生成不入词条），避免长窗口跨年月份歧义
    const marks: (string | null)[] = [];
    let prevM = -1;
    let prevY = 0;
    const loc = lang === "en" ? "en-US" : "zh-CN";
    for (const col of heat) {
      const dt = new Date(col[0]!.date);
      const m = dt.getMonth() + 1;
      const y = dt.getFullYear();
      let label: string | null = null;
      if (m !== prevM) {
        label =
          prevY !== 0 && y !== prevY
            ? dt.toLocaleString(loc, { month: "short", year: "numeric" })
            : dt.toLocaleString(loc, { month: "short" });
      }
      marks.push(label);
      prevM = m;
      prevY = y;
    }
    return marks;
  }, [heat, lang]);

  const secTitle = (text: string, sub?: ReactNode) => (
    <div className="np-stats-sec-title">
      {text}
      {sub != null && <span className="np-stats-sec-sub">{sub}</span>}
    </div>
  );

  // Top 排行条生长（2026-12-10 动效整体优化 P2）：挂载下一帧再落目标宽度，
  // width 过渡（0.5s ease-out，index.css .np-glow-fill）从 0 长出；fxMotionOk
  // 不满足直接以终宽挂载（grown 初始 true），切换统计范围时宽度变化同享过渡
  const [grown, setGrown] = useState(!fxMotionOk());
  useEffect(() => {
    if (grown) return;
    const id = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(id);
  }, [grown]);

  return (
    <section className="np-menupage">
      <header className="np-menupage-head">
        <button className="np-menupage-back" data-tip={t2("返回主界面")} data-kbd="Esc" onClick={close}>
          <AppIcon icon={ArrowLeft} size={DENSITY.iconSm} />
          <span>{t2("返回主界面")}</span>
        </button>
        <span className="np-menupage-title">{t2("使用统计")}</span>
        {/* 管理区：开关 / 展示时间范围 / 保留天数 / 清空（数据本体在 settings.json toolStats） */}
        <div className="np-stats-manage">
          <Switch
            checked={statsEnabled}
            label={t2("记录工具使用")}
            onChange={(e) => {
              useSettings.getState().update({ toolStatsEnabled: e.currentTarget.checked });
              // 即时冲刷：防抖窗口内完成的工具会读磁盘旧档记账（审计口径）
              void settlePendingSave();
            }}
          />
          <NpSelect<number>
            value={range}
            data-tip={t2("切换统计数据的展示时间范围")}
            options={RANGE_OPTIONS.map((d) => ({
              value: d,
              label: d === 0 ? t2("窗口内全部") : t2("近 {n} 天", { n: d }),
            }))}
            onChange={(v) => {
              useSettings.getState().update({ toolStatsRange: v });
              void settlePendingSave();
            }}
          />
          <NpSelect<number>
            value={keepDays}
            data-tip={t2("按日趋势的保留窗口，超期数据自动清理")}
            options={KEEP_OPTIONS.map((d) => ({
              value: d,
              label: d === 0 ? t2("永久保留") : t2("保留 {n} 天", { n: d }),
            }))}
            onChange={(v) => {
              useSettings.getState().update({ toolStatsKeepDays: v });
              void settlePendingSave();
            }}
          />
          <Button
            minimal
            size="small"
            icon={ic(Trash2)}
            data-tip={t2("清空全部统计数据")}
            onClick={() => void clearAll()}
          />
        </div>
      </header>
      <div className="np-menupage-body">
        <div className="np-stats-wrap">
          {!statsEnabled ? (
            <div className="np-list-empty np-stats-empty">
              <span className="np-stats-card-chip np-stats-empty-chip">
                <AppIcon icon={SearchX} size={DENSITY.iconLg} />
              </span>
              <span>
                {t2("统计已关闭：打开「记录工具使用」后，工具箱与全局功能的使用情况将继续累计")}
              </span>
            </div>
          ) : !stats || total === 0 ? (
            <div className="np-list-empty np-stats-empty">
              <span className="np-stats-card-chip np-stats-empty-chip">
                <AppIcon icon={SearchX} size={DENSITY.iconLg} />
              </span>
              <span>
                {t2("暂无使用记录——开始使用右键菜单、窗格工具栏或功能库中的工具后，这里会展示你的使用习惯")}
              </span>
            </div>
          ) : (
            <>
              {/* 数字卡行：图标底座 + 大数 + 标签（hover 浮起） */}
              <div className="np-stats-cards">
                {cards.map((c) => (
                  <div key={c.label} className="np-stats-card">
                    <span className="np-stats-card-chip">
                      <AppIcon icon={c.icon} size={DENSITY.iconMd} />
                    </span>
                    <span className="np-stats-card-text">
                      <span className="np-stats-card-num">
                        <CountUp value={c.value} />
                        <span className="np-stats-card-unit">{c.unit}</span>
                      </span>
                      <span className="np-stats-card-label">{c.label}</span>
                    </span>
                  </div>
                ))}
              </div>
              {/* 双列网格（2026-12-03 用户反馈「图表都占满整个宽度没有必要，
                  热力图用一半宽度就够」）：宽列 = 热力图 / Top 排行，窄列 =
                  趋势 / 占比；容器 ≤840px 退化为单列 */}
              <div className="np-stats-grid">
              {/* 使用动态：GitHub 风格热力图（格子自绘 + heatGrid 纯函数算档；
                  格子列弹性铺满面板宽；少→多图例驻标题行右端不留底部空档） */}
              <div className="np-stats-panel np-stats-cell is-7">
                <div className="np-stats-sec-title">
                  {t2("使用动态")}
                  <span className="np-stats-sec-sub">
                    {t2("{n} 次", { n: rangeTotal(stats, rangeDays, today).toLocaleString() })}
                  </span>
                  <span className="np-heat-legend">
                    <span>{t2("少")}</span>
                    {[0, 1, 2, 3, 4].map((l) => (
                      <span key={l} className={`np-heat-cell is-l${l}`} />
                    ))}
                    <span>{t2("多")}</span>
                  </span>
                </div>
                <div className="np-heat-scroll">
                <div className="np-heat">
                  <div className="np-heat-wd" aria-hidden>
                    {["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((d) => (
                      <span key={d}>{t2(d)}</span>
                    ))}
                  </div>
                  <div className="np-heat-body">
                    <div className="np-heat-months">
                      {monthMarks.map((m, i) => (
                        <span key={i}>{m ?? ""}</span>
                      ))}
                    </div>
                    <div className="np-heat-grid">
                      {heat.map((col, ci) => (
                        <span key={ci} className="np-heat-col">
                          {col.map((cell) => (
                            <span
                              key={cell.date}
                              className={`np-heat-cell is-l${cell.level}${cell.future ? " is-future" : ""}`}
                              data-tip={`${cell.date} · ${t2("{n} 次", { n: cell.count })}`}
                            />
                          ))}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                </div>
              </div>
              {/* 近 30 天趋势：recharts 面积图（accent 渐变填充） */}
              <div className="np-stats-panel np-stats-cell is-5">
                {secTitle(
                  t2("近 {n} 天每日使用", { n: rangeDays }),
                  t2("{n} 次", { n: rangeTotal(stats, rangeDays, today).toLocaleString() }),
                )}
                <div className="np-stats-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trend} margin={{ top: 6, right: 4, bottom: 0, left: -22 }}>
                      <defs>
                        <linearGradient id="gs-area-fill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--np-accent)" stopOpacity={0.32} />
                          <stop offset="100%" stopColor="var(--np-accent)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid vertical={false} stroke="var(--np-border)" strokeDasharray="3 4" />
                      <XAxis
                        dataKey="day"
                        ticks={trend.filter((_, i) => i % 7 === 0 || i === trend.length - 1).map((d) => d.day)}
                        tickFormatter={(d: string) => d.slice(5)}
                        tickLine={false}
                        axisLine={{ stroke: "var(--np-border)" }}
                        tickMargin={6}
                      />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={46} />
                      <Tooltip formatter={fmtCount} />
                      <Area
                        type="monotone"
                        dataKey="count"
                        stroke="var(--np-accent)"
                        strokeWidth={2}
                        fill="url(#gs-area-fill)"
                        dot={false}
                        activeDot={{ r: 3, strokeWidth: 0 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
              {/* 最常用 Top 排行（2026-12-03 用户选定 HTML 预览方案一）：发光渐变
                  横条（方案一深色大屏样式的 token 化落地——渐变填充 + accent 淡光，
                  浅/深主题自适应），前三名徽标强调 */}
              <div className="np-stats-panel np-stats-cell is-7">
                {secTitle(
                  t2("最常用功能"),
                  t2("共 {n} 项用过", { n: Object.keys(stats.byTool).length }),
                )}
                <div className="np-glow-bars">
                  {tops.map((r, i) => (
                    <div
                      key={r.key}
                      className={`np-glow-row${i < 3 ? " is-top" : ""}`}
                      data-tip={t2(GROUP_LABELS[statDef(r.key)?.group ?? "global"])}
                    >
                      <span className="np-glow-rank">{i + 1}</span>
                      <span className="np-glow-name np-ellipsis">
                        {t2(statDef(r.key)?.label ?? r.key)}
                      </span>
                      <span className="np-glow-track">
                        <span
                          className="np-glow-fill"
                          style={{ width: grown ? `${Math.max(4, (r.c / maxTop) * 100)}%` : "0%" }}
                        />
                      </span>
                      <span className="np-glow-val">{r.c.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
              {/* 处理成果（2026-12-03 用户定案换最近使用清单）：范围内处理
                  文件数与字节总量 + 分工具明细（字节降序）——「用了多少次」
                  升级为「干了多少活、省了多少空间」 */}
              <div className="np-stats-panel np-stats-cell is-5">
                {secTitle(t2("处理成果"))}
                <div className="np-outcome-head">
                  <div className="np-outcome-kpi">
                    <span className="np-stats-card-num"><CountUp value={outcome.files} /></span>
                    <span className="np-stats-card-label">{t2("处理文件数")}</span>
                  </div>
                  <div className="np-outcome-kpi">
                    <span className="np-stats-card-num">{formatBytes(outcome.bytes)}</span>
                    <span className="np-stats-card-label">{t2("处理字节量")}</span>
                  </div>
                </div>
                <div className="np-recent-list">
                  {outcome.items.slice(0, TOP_N).map((r) => (
                    <div key={r.key} className="np-recent-row">
                      <span className="np-recent-name np-ellipsis">
                        {t2(statDef(r.key)?.label ?? r.key)}
                      </span>
                      <span className="np-recent-count">
                        {t2("{n} 个文件", { n: r.f.toLocaleString() })}
                      </span>
                      <span className="np-recent-when">{formatBytes(r.b)}</span>
                    </div>
                  ))}
                </div>
                {outcome.items.length === 0 && (
                  <div className="np-stats-foot">
                    {t2("所选时间范围内没有产生文件处理的记录")}
                  </div>
                )}
              </div>
              </div>
              {/* 首次使用轻引导（2026-12-03 用户点名场景）：数据尚少时一句
                  muted 提示替代图表空旷感 */}
              {total < 15 && (
                <div className="np-stats-foot">
                  {t2("刚开始记录——多用几天工具，这里的动态会越来越有意思")}
                </div>
              )}
              {/* 尾注：口径说明（辅助档 muted） */}
              <div className="np-stats-foot">
                {t2("统计口径：只记成功完成（取消与失败不计）；数据保存在集中配置 settings.json，随配置导出/导入迁移")}
                {stats.firstDay ? ` · ${t2("首次使用 {d}", { d: stats.firstDay })}` : ""}
                {` · ${t2("共 {n} 项功能在统计范围内", { n: STAT_DEFS.length })}`}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
