// 顶栏灵动岛（2026-10-15）：中央动态信息位，默认回落为活动窗格路径。
// 仲裁规则在 lib/island（纯函数配单测），本组件只做订阅、渲染与点击行为：
// 任务 → 展开任务面板（进度条 + 暂停/继续 + 取消，原 JobCenter 已并入）；
// 交换模式 → 取消；全盘搜索 → 唤起面板；回执 → 点击消去。
// 剪贴板持有为纯指示（不响应点击，粘贴仍走 Ctrl+V / 右键菜单）。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  CircleX,
  ClipboardCopy,
  Copy,
  Info,
  Pin,
  PinOff,
  Scissors,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";

import { THIS_PC } from "../lib/ipc";
import { fileNameOf } from "../lib/path";
import { shouldExpandReceipt, type IslandReceipt } from "../lib/island";
import { DENSITY } from "../lib/tokens";
import {
  resolveIsland,
  summarizeJobs,
  type IslandView,
} from "../lib/island";
import { useClipboard } from "../stores/clipboard";
import { useIsland } from "../stores/island";
import { useJobs } from "../stores/jobs";
import { useLayout } from "../stores/layout";
import { usePanes } from "../stores/panes";
import { useUi } from "../stores/ui";
import { AppIcon, type IconComponent } from "./AppIcon";
import { JobList } from "./JobList";

/** 回执 tone → 图标/色单源（岛胶囊与展笺共用）。alert = 删除完成等需注视的
 *  特殊成功（2026-12-10 用户需求「删除、文件占用等特殊提示展示为红色更明
 *  显」）：红染与 fail 同源（CSS），图标用警示三角与失败叉区分 */
const TONE_ICONS: Record<
  IslandReceipt["tone"],
  { icon: IconComponent; colorVar?: string }
> = {
  ok: { icon: Check, colorVar: "--np-success" },
  fail: { icon: CircleX, colorVar: "--np-danger" },
  alert: { icon: TriangleAlert, colorVar: "--np-danger" },
  info: { icon: Info },
};

export function IslandPill({ path }: { path: string }) {
  const order = useJobs((s) => s.order);
  const jobs = useJobs((s) => s.jobs);
  const expanded = useJobs((s) => s.expanded);
  const swap = useUi((s) => s.swapFrom !== null);
  const receipts = useIsland((s) => s.receipts);
  const gsearch = useIsland((s) => s.gsearch);
  const clip = useClipboard((s) => s.clip);
  // 活动窗格选中数（默认路径态后缀：「已选 N 项」）
  const activeTabId = useLayout(
    (s) => s.activePane()?.tabs[s.activePane()!.activeTab]?.id ?? "",
  );
  const selected = usePanes((s) =>
    activeTabId ? (s.tabs[activeTabId]?.selected.length ?? 0) : 0,
  );

  // 1s 心跳：驱动回执过期（组件极小，1fps 重渲染可忽略）；holdRef = 悬停中的
  // 回执（展笺方案 A：悬停续期，渲染期镜像进 ref 供定时器闭包读取）
  const [, tick] = useState(0);
  const holdRef = useRef<string | null>(null);
  // 悬停态：展开回执展笺（仅回执通道且长文本，见 longReceipt）
  const [hover, setHover] = useState(false);
  useEffect(() => {
    const t = window.setInterval(() => {
      useIsland.getState().prune(Date.now(), holdRef.current ?? undefined);
      tick((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, []);

  const view: IslandView = resolveIsland({
    now: Date.now(),
    job: summarizeJobs(jobs, order),
    swap,
    gsearch,
    receipts,
    clip: clip ? { count: clip.paths.length, cut: clip.mode === "cut" } : null,
    path,
    selected,
  });

  // ── 任务卡挂载 + 原位生长 FLIP（2026-12-16 方案 A「原位生长」定案）──
  // 卡随 expanded 条件挂载（mountFlipRef 区分翻转来源）；宽高 auto↔固定值
  // 不可过渡，FLIP 双帧驱动：翻转 commit 先锁旧盒 inline（上一帧 paint 的
  // 盒），卡挂载/卸载后的下一帧测新盒 → 从旧盒过渡到新盒，transitionend 交
  // 还自适应（后续进度重渲染/多任务增减不被锁死）。宽度目标由
  // .np-island.is-expanded 的 width 提供（清 inline 后按类测量）
  const islandRef = useRef<HTMLDivElement | null>(null);
  const [cardMounted, setCardMounted] = useState(false);
  const mountFlipRef = useRef(false);
  const expandedJob = expanded && view.kind === "job";
  // 回执大胶囊展开（2026-12-16 用户需求「报错文本较长/按钮确认文本点击胶囊
  // 展开」）：长文本回执点击 = 展开切换（完整文本 + 确认按钮），短文本 =
  // 消去（原语义）。组件本地态——回执过期即自然卸载
  const [expandedReceipt, setExpandedReceipt] = useState(false);
  const isReceipt = view.kind === "receipt";
  const longReceipt = isReceipt && shouldExpandReceipt(view.receipt.text);
  const expandedReceiptOn = isReceipt && longReceipt && expandedReceipt;
  // 统一展开卡：任务详情（进度）或长回执（全文+按钮），同一大胶囊形态
  const expandedCard = expandedJob || expandedReceiptOn;
  useLayoutEffect(() => {
    const el = islandRef.current;
    if (!el) return;
    if (expandedCard === cardMounted) return;
    // 翻转前锁当前盒（测量发生在 DOM 翻转前 = 上一帧 paint 的真实盒）
    mountFlipRef.current = true;
    el.style.width = `${el.offsetWidth}px`;
    el.style.height = `${el.offsetHeight}px`;
    setCardMounted(expandedCard);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedCard]);
  useLayoutEffect(() => {
    if (!mountFlipRef.current) return;
    mountFlipRef.current = false;
    const el = islandRef.current;
    if (!el) return;
    // 同帧 FLIP（两个 layout effect 同一 React 任务内先后执行，paint 前完成
    // 全部重排）：起点 = 上一帧 paint 的旧盒（inline 锁），终点 = 翻转后内容
    // 的自适应盒（类已切换——展开按 is-expanded 的宽度上限测，胶囊按内容收缩）
    const w0 = el.style.width;
    const h0 = el.style.height;
    el.style.width = "";
    el.style.height = "";
    const w1 = `${el.offsetWidth}px`;
    const h1 = `${el.offsetHeight}px`;
    el.style.width = w0;
    el.style.height = h0;
    el.offsetWidth; // 强制 reflow：确立过渡起点
    el.style.width = w1;
    el.style.height = h1;
    // 动画终点交还自适应：进度重渲染/任务增减不被锁死（0.46s morph + 余量）
    const t = window.setTimeout(() => {
      el.style.width = "";
      el.style.height = "";
    }, 520);
    return () => window.clearTimeout(t);
  }, [cardMounted]);

  // 各通道的点击行为（path/clipboard 默认态为静态，事件透传给外层拖拽区拖动窗口）
  function onClick() {
    switch (view.kind) {
      case "job":
        useJobs.getState().toggleExpanded();
        break;
      case "swap":
        useUi.getState().cancelSwap();
        break;
      case "gsearch":
        useUi.getState().openGlobalSearch();
        break;
      case "receipt":
        // 长文本 = 大胶囊展开切换（2026-12-16 用户需求「报错文本较长/按钮
        // 确认文本点击胶囊展开」）；短文本 = 消去（原语义）
        if (longReceipt) setExpandedReceipt((v) => !v);
        else useIsland.getState().dismissReceipt(view.receipt.id);
        break;
    }
  }

  const interactive =
    view.kind === "job" ||
    view.kind === "swap" ||
    view.kind === "gsearch" ||
    view.kind === "receipt";
  // 心跳闭包经 ref 读当前悬停回执 id（渲染期镜像；固定态永不过期无需续期；
  // 大胶囊展开期间同样续期——展示中不因自动过期中途消失）
  holdRef.current =
    isReceipt && (hover || expandedReceiptOn) && !view.receipt.pinned
      ? view.receipt.id
      : null;
  // 原位生长（2026-12-16 方案 A）：任务卡在岛本体上 morph，expandedJob 且卡
  // 已挂载时岛呈展开卡面（类驱动表面/圆角/阴影，尺寸由 FLIP inline 驱动）
  const cls = [
    "np-island",
    interactive ? "is-clickable" : "is-static",
    view.kind === "receipt" ? `is-${view.receipt.tone}` : "",
    view.kind === "job" || view.kind === "swap" || view.kind === "gsearch"
      ? "is-live"
      : "",
    expandedCard && cardMounted ? "is-expanded" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // 通道身份 key（2026-12-10 动效整体优化 P1）：回执带 id 级粒度，其余按通道
  // ——key 变化即重挂按钮，重播 np-island-in 进场（进度百分比重渲染 key 不变
  // 不重播）；同键续渲染（同一条回执过期心跳）不重挂
  const channelKey = view.kind === "receipt" ? `receipt:${view.receipt.id}` : view.kind;

  const inner = (() => {
    switch (view.kind) {
      case "job": {
        const j = view.job;
        const pctText =
          j.percent === null
            ? j.anyQueued
              ? t("排队中")
              : "…"
            : `${Math.round(j.percent * 100)}%`;
        const state = j.anyPaused ? t(" · 已暂停") : "";
        return (
          <>
            {/* 迷你进度条：不确定态（排队/无总量）降透明度示意 */}
            <span
              className={`np-island-bar${j.percent === null ? " is-und" : ""}`}
              aria-hidden="true"
            >
              <span
                style={{ width: `${Math.round((j.percent ?? 0.35) * 100)}%` }}
              />
            </span>
            <span className="np-ellipsis">
              {t(j.label)}
              {j.count > 1 ? ` ×${j.count}` : ""} {pctText}
              {state}
            </span>
          </>
        );
      }
      case "swap":
        return (
          <>
            <AppIcon icon={ArrowLeftRight} size={DENSITY.iconXs} />
            <span>{t("点选目标窗格 · Esc 取消")}</span>
          </>
        );
      case "gsearch":
        return (
          <>
            <AppIcon icon={Search} size={DENSITY.iconXs} />
            <span>{t("全盘搜索… {n} 项", { n: view.matched })}</span>
          </>
        );
      case "receipt": {
        return (
          <>
            {/* 胶囊内图标不显式染 colorVar：随胶囊文字色（fail/alert 红染见
                index.css .np-island.is-fail / .is-alert） */}
            <AppIcon icon={TONE_ICONS[view.receipt.tone].icon} size={DENSITY.iconXs} />
            <span className="np-ellipsis">{view.receipt.text}</span>
            {longReceipt && <AppIcon icon={ChevronDown} size={DENSITY.iconXs} />}
            {view.receipt.action && (
              <button
                className="np-island-act"
                onClick={(e) => {
                  e.stopPropagation();
                  view.receipt.action?.run();
                  useIsland.getState().dismissReceipt(view.receipt.id);
                }}
              >
                {view.receipt.action.label}
              </button>
            )}
          </>
        );
      }
      case "clipboard":
        return (
          <>
            <AppIcon
              icon={view.cut ? Scissors : ClipboardCopy}
              size={DENSITY.iconXs}
            />
            <span>
              {view.cut
                ? t("已剪切 {n} 项", { n: view.count })
                : t("已复制 {n} 项", { n: view.count })}
            </span>
          </>
        );
      case "path":
        return (
          <>
            <span>{path === THIS_PC ? t("此电脑") : fileNameOf(path)}</span>
            {view.selected > 0 && (
              <span className="np-island-sel">{t("已选 {n} 项", { n: view.selected })}</span>
            )}
          </>
        );
    }
  })();

  return (
    <span
      className="np-island-wrap"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {/* 岛本体 div（原 button）：任务卡内嵌 JobRow 的操作按钮后 button 嵌套
          非法会被浏览器解析器拆散——div role=button + Enter/Space 键处理等价 */}
      <div
        ref={islandRef}
        role="button"
        tabIndex={0}
        key={channelKey}
        className={cls}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onClick();
          }
        }}
        data-tip={longReceipt ? "" : islandTitle(view, expandedCard && cardMounted)}
      >
        <span className="np-island-pill">{inner}</span>
        {/* 任务卡（原位生长方案 A）：随 expandedJob 挂载/延迟收起，FLIP 见上 */}
        {expandedJob && cardMounted && (
          <span className="np-island-card">
            <JobList />
          </span>
        )}
        {expandedReceiptOn && cardMounted && (
          <span className="np-island-card">
            {/* 长回执大胶囊：完整文本（可换行）+ 确认按钮 + 复制/收起 */}
            <div className={`np-island-rec is-${view.receipt.tone}`}>
                <div className="np-island-rec-text">
                  <AppIcon
                    icon={TONE_ICONS[view.receipt.tone].icon}
                    size={DENSITY.iconSm}
                    colorVar={TONE_ICONS[view.receipt.tone].colorVar}
                  />
                  <span>{view.receipt.text}</span>
                </div>
                <div className="np-island-rec-foot">
                  {view.receipt.action && (
                    <button
                      className="np-island-act"
                      onClick={(e) => {
                        e.stopPropagation();
                        view.receipt.action?.run();
                        useIsland.getState().dismissReceipt(view.receipt.id);
                      }}
                    >
                      {view.receipt.action.label}
                    </button>
                  )}
                  <button
                    className="np-island-sheet-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigator.clipboard
                        .writeText(view.receipt.text)
                        .then(() => useUi.getState().toast(t("已复制详情")))
                        .catch(() => undefined);
                    }}
                  >
                    <AppIcon icon={Copy} size={DENSITY.iconXs} />
                    {t("复制详情")}
                  </button>
                  <span style={{ flex: 1 }} />
                  <button
                    className="np-island-sheet-x"
                    data-tip={t("收起")}
                    aria-label={t("收起")}
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedReceipt(false);
                    }}
                  >
                    <AppIcon icon={X} size={DENSITY.iconXs} />
                  </button>
                </div>
              </div>
            </span>
        )}
      </div>
      {/* 展笺：锚定岛下方（与任务面板同锚点语义），全文 + 复制/固定/消去。
          仅回执通道且长文本、悬停期间渲染；固定后展笺随时可再展开查看 */}
      {isReceipt && longReceipt && hover && (
        <div
          className={`np-island-sheet is-${view.receipt.tone}${
            view.receipt.pinned ? " is-pinned" : ""
          }`}
        >
          <div className="np-island-sheet-body">
            <AppIcon
              icon={TONE_ICONS[view.receipt.tone].icon}
              size={DENSITY.iconSm}
              colorVar={TONE_ICONS[view.receipt.tone].colorVar}
            />
            <span>{view.receipt.text}</span>
          </div>
          <div className="np-island-sheet-foot">
            {view.receipt.action && (
              <button
                className="np-island-act"
                onClick={() => {
                  view.receipt.action?.run();
                  useIsland.getState().dismissReceipt(view.receipt.id);
                }}
              >
                {view.receipt.action.label}
              </button>
            )}
            <button
              className="np-island-sheet-btn"
              onClick={() => {
                navigator.clipboard
                  .writeText(view.receipt.text)
                  .then(() => useUi.getState().toast(t("已复制详情")))
                  .catch(() => undefined);
              }}
            >
              <AppIcon icon={Copy} size={DENSITY.iconXs} />
              {t("复制详情")}
            </button>
            <button
              className="np-island-sheet-btn"
              onClick={() =>
                useIsland.getState().pinReceipt(view.receipt.id, !view.receipt.pinned)
              }
            >
              <AppIcon icon={view.receipt.pinned ? PinOff : Pin} size={DENSITY.iconXs} />
              {view.receipt.pinned ? t("取消固定") : t("固定不自动消失")}
            </button>
            <span style={{ flex: 1 }} />
            <button
              className="np-island-sheet-x"
              data-tip={t("收起")}
              aria-label={t("收起")}
              onClick={() => useIsland.getState().dismissReceipt(view.receipt.id)}
            >
              <AppIcon icon={X} size={DENSITY.iconXs} />
            </button>
          </div>
          <span className="np-island-sheet-line" aria-hidden />
        </div>
      )}
    </span>
  );
}

function islandTitle(view: IslandView, expanded = false): string {
  switch (view.kind) {
    case "job":
      return expanded
        ? t("点击收起任务面板")
        : t("点击展开任务面板（暂停/继续/取消）");
    case "swap":
      return t("点击取消交换（Esc 同效）");
    case "gsearch":
      return t("点击打开全盘搜索");
    case "receipt":
      return view.receipt.text;
    case "clipboard":
      return "";
    case "path":
      return "";
  }
}
