// 工具使用统计整页（2026-12-03 用户需求「为工具增加一个统计功能，让用户了解
// 自己使用工具的情况」；指标与图表定案经用户四选：范围 = 工具箱 + 全局功能；
// 指标 = 次数与 Top 排行 / 近 30 天每日趋势 / 分组占比与活跃度；图表 = 零依赖
// 自绘 np-token；入口 = 二级整页 + 顶栏「更多」菜单）。
// np-menupage 壳（与定制页/日历页同构，整页互斥）。数据 = settings.json
// toolStats（Rust 端独有写权）：挂载 api.statsGet 拉取；页头管理区 = 开关 /
// 保留天数（普通设置字段，走 settings store）+ 清空（stats_reset，二次确认）。
import { useEffect, useMemo, useState } from "react";
import { Button, Switch } from "@blueprintjs/core";
import { ArrowLeft, SearchX, Trash2 } from "lucide-react";

import { api, type ToolStats } from "../lib/ipc";
import { useSettings } from "../stores/settings";
import { confirmDialog, useUi } from "../stores/ui";
import { t, useT } from "../lib/i18n";
import {
  activeDays,
  GROUP_COLORS,
  groupTotals,
  lastNDays,
  rangeTotal,
  daysAgo,
  STAT_DEFS,
  streakDays,
  type StatGroup,
  topTools,
  totalBumps,
  dayKey,
} from "../lib/toolStats";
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

const TREND_DAYS = 30;
const TOP_N = 8;

export function StatsPage() {
  const t2 = useT();
  const close = useUi((s) => s.closeStatsPage);
  const statsEnabled = useSettings((s) => s.toolStatsEnabled);
  const keepDays = useSettings((s) => s.toolStatsKeepDays);
  const [stats, setStats] = useState<ToolStats | null>(null);
  // 今日键取整页挂载时刻（常驻应用跨零点后重开页面即刷新，同日历页口径）
  const today = useMemo(() => dayKey(new Date()), []);

  useEffect(() => {
    api
      .statsGet()
      .then(setStats)
      .catch((e) => useUi.getState().toast(t("统计读取失败：{e}", { e: String(e) }), "error"));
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
  const cards = useMemo(() => {
    if (!stats) return [];
    return [
      { label: t2("累计使用"), value: total },
      { label: t2("近 30 天"), value: rangeTotal(stats, 30, today) },
      { label: t2("活跃天数"), value: activeDays(stats) },
      { label: t2("连续使用"), value: streakDays(stats, today) },
    ];
  }, [stats, today, total, t2]);

  const tops = stats ? topTools(stats, TOP_N) : [];
  const trend = stats ? lastNDays(stats, TREND_DAYS, today) : [];
  const trendMax = Math.max(1, ...trend.map((d) => d.count));
  const groups = stats ? groupTotals(stats) : [];
  const now = Date.now();

  return (
    <section className="np-menupage">
      <header className="np-menupage-head">
        <button className="np-menupage-back" data-tip={t2("返回主界面")} data-kbd="Esc" onClick={close}>
          <AppIcon icon={ArrowLeft} size={DENSITY.iconSm} />
          <span>{t2("返回主界面")}</span>
        </button>
        <span className="np-menupage-title">{t2("使用统计")}</span>
        {/* 管理区：开关 / 保留天数 / 清空（数据本体在 settings.json toolStats） */}
        <div className="np-stats-manage">
          <Switch
            checked={statsEnabled}
            label={t2("记录工具使用")}
            onChange={(e) => useSettings.getState().update({ toolStatsEnabled: e.currentTarget.checked })}
          />
          <NpSelect<number>
            value={keepDays}
            data-tip={t2("按日趋势的保留窗口，超期数据自动清理")}
            options={KEEP_OPTIONS.map((d) => ({
              value: d,
              label: d === 0 ? t2("永久保留") : t2("保留 {n} 天", { n: d }),
            }))}
            onChange={(v) => useSettings.getState().update({ toolStatsKeepDays: v })}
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
        {!statsEnabled ? (
          <div className="np-list-empty np-stats-empty">
            <AppIcon icon={SearchX} size={DENSITY.iconLg} />
            <span>{t2("统计已关闭：打开「记录工具使用」后，工具箱与全局功能的使用情况将继续累计")}</span>
          </div>
        ) : !stats || total === 0 ? (
          <div className="np-list-empty np-stats-empty">
            <AppIcon icon={SearchX} size={DENSITY.iconLg} />
            <span>
              {t2("暂无使用记录——开始使用右键菜单、窗格工具栏或功能库中的工具后，这里会展示你的使用习惯")}
            </span>
          </div>
        ) : (
          <>
            {/* 数字卡行：总量 / 窗口 / 活跃 / 连续 */}
            <div className="np-stats-cards">
              {cards.map((c) => (
                <div key={c.label} className="np-stats-card">
                  <span className="np-stats-card-num">{c.value.toLocaleString()}</span>
                  <span className="np-stats-card-label">{c.label}</span>
                </div>
              ))}
            </div>
            {/* 最常用 Top 排行：零依赖横向条形（accent 填充，宽度 = 次数占比） */}
            <div className="np-stats-sec">
              <div className="np-stats-sec-title">{t2("最常用功能")}</div>
              <div className="np-stats-top">
                {tops.map((r) => {
                  const max = tops[0]?.count || 1;
                  const d = daysAgo(r.last, now);
                  return (
                    <div key={r.key} className="np-stats-top-row" data-tip={t2(GROUP_LABELS[r.group])}>
                      <span className="np-stats-top-label np-ellipsis">{t2(r.label)}</span>
                      <span className="np-stats-top-bar">
                        <span
                          className="np-stats-top-fill"
                          style={{ width: `${Math.max(4, Math.round((r.count / max) * 100))}%` }}
                        />
                      </span>
                      <span className="np-stats-top-count">{r.count.toLocaleString()}</span>
                      <span className="np-stats-top-last">
                        {d === null ? "—" : d === 0 ? t2("今天") : d === 1 ? t2("昨天") : t2("{n} 天前", { n: d })}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            {/* 近 30 天每日趋势：零依赖迷你柱状（悬停回显日期与次数） */}
            <div className="np-stats-sec">
              <div className="np-stats-sec-title">
                {t2("近 30 天每日使用")}
                <span className="np-stats-sec-sub">
                  {t2("{n} 次", { n: rangeTotal(stats, TREND_DAYS, today).toLocaleString() })}
                </span>
              </div>
              <div className="np-stats-trend">
                {trend.map((d) => (
                  <span
                    key={d.day}
                    className={`np-stats-trend-col${d.count > 0 ? "" : " is-zero"}`}
                    style={{ height: `${Math.max(4, Math.round((d.count / trendMax) * 100))}%` }}
                    data-tip={`${d.day} · ${t2("{n} 次", { n: d.count })}`}
                  />
                ))}
              </div>
            </div>
            {/* 功能分组占比：零依赖堆叠条 + 图例（色 = --np-tag-* 六色） */}
            <div className="np-stats-sec">
              <div className="np-stats-sec-title">{t2("功能分组占比")}</div>
              <div className="np-stats-share">
                {groups.map((g) => (
                  <span
                    key={g.group}
                    className="np-stats-share-seg"
                    style={{
                      flexGrow: g.count,
                      background: GROUP_COLORS[g.group],
                    }}
                    data-tip={`${t2(GROUP_LABELS[g.group])} · ${t2("{n} 次", { n: g.count })}`}
                  />
                ))}
              </div>
              <div className="np-stats-legend">
                {groups.map((g) => (
                  <span key={g.group} className="np-stats-legend-item">
                    <span className="np-stats-legend-dot" style={{ background: GROUP_COLORS[g.group] }} />
                    {t2(GROUP_LABELS[g.group])}
                    <span className="np-stats-legend-num">
                      {t2("{n} 次", { n: g.count.toLocaleString() })} · {g.pct}%
                    </span>
                  </span>
                ))}
              </div>
            </div>
            {/* 尾注：口径说明（辅助档 muted） */}
            <div className="np-stats-foot">
              {t2("统计口径：只记成功完成（取消与失败不计）；数据保存在集中配置 settings.json，随配置导出/导入迁移")}
              {stats && stats.firstDay ? ` · ${t2("首次使用 {d}", { d: stats.firstDay })}` : ""}
              {` · ${t2("共 {n} 项功能在统计范围内", { n: STAT_DEFS.length })}`}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
