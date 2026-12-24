// 顶栏灵动岛（2026-10-15）：中央动态信息位，默认回落为活动窗格路径。
// 仲裁规则在 lib/island（纯函数配单测），本组件只做订阅、渲染与点击行为：
// 任务 → 展开任务面板（进度条 + 暂停/继续 + 取消，原 JobCenter 已并入）；
// 交换模式 → 取消；全盘搜索 → 唤起面板；回执 → 点击消去。
// 剪贴板持有为纯指示（不响应点击，粘贴仍走 Ctrl+V / 右键菜单）。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
 *  特殊成功（2026-12-10 用户需求「删除、文件占用等特殊提示展示为红色更
 *  明显」）：红染与 fail 同源（CSS），图标用警示三角与失败叉区分 */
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

  // ── 同肤展开（2026-12-17 方案①「原地生长」定案，用户三案比选替换方案 C
  // 弹簧 transform）──展开态与折叠态同一套样式：岛本体恒为胶囊皮肤（同底
  // 色/圆角/阴影，无换肤层），胶囊行 = 卡第一行恒在场，任务体在头行下方以
  // 网格行高 0fr↔1fr 展开（内容折页全程可见，无交接空窗）。岛本体恒绝对
  // 定位（top = 空白区中心半高垂直居中锚定 + translateX(-50%) 水平居中，
  // 顶栏 flex 链不参与任何重排），尺寸动画只重排岛
  // 自身小子树。宽度起止无法同源（折叠态包内容、展开态 400 档），起止各
  // 测一次一次到位（FLIP-lite：折叠宽 = 头行 offsetWidth + 内距，头行恒在
  // 场 = 测点稳定无毒化问题），落位帧清行内宽交还类值（进度重渲染/任务
  // 增减自适应不受锁）；网格行高由 is-open 类驱动随内容自适应
  const islandRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLSpanElement | null>(null);
  // 内容体挂载保持：展开当帧即挂（与 is-open 同 render，网格行有内容可展），
  // 收起折页全程保持在场，落位超时再卸——若随 expandedCard 即卸 = 空壳折页
  // = 「中间空白」（2026-12-17 用户实测教训）
  const [holdBody, setHoldBody] = useState(false);
  const [cardData, setCardData] = useState<
    { kind: "job" } | { kind: "receipt"; receipt: IslandReceipt } | null
  >(null);
  const expandedJob = expanded && view.kind === "job";
  // 回执大胶囊展开（2026-12-16 用户需求「报错文本较长/按钮确认文本点击胶囊
  // 展开」）：长文本回执点击 = 展开切换（完整文本 + 确认按钮），短文本 =
  // 消去（原语义）。组件本地态
  const [expandedReceipt, setExpandedReceipt] = useState(false);
  const isReceipt = view.kind === "receipt";
  const longReceipt = isReceipt && shouldExpandReceipt(view.receipt.text);
  const expandedReceiptOn = isReceipt && longReceipt && expandedReceipt;
  // 统一展开体：任务详情（进度）或长回执（全文+按钮），同一胶囊形态
  const expandedCard = expandedJob || expandedReceiptOn;
  const settleRef = useRef(0);
  // 展开起点宽捕获（点击处理内、状态翻转前锁定——翻转 render 会把宽度档位
  // 切到 is-open 的 400，布局效果里再读就只剩目标宽，宽度过渡会空转）
  const w0Ref = useRef(0);

  // 展开目标翻转 → 宽度 FLIP-lite：起宽锁当前盒（中断续跑天然支持），
  // 目标宽与 .is-open 类宽 min(400px,46vw) 同源，落位帧清行内交还类值
  useLayoutEffect(() => {
    const el = islandRef.current;
    if (!el) return;
    clearTimeout(settleRef.current);
    if (expandedCard) {
      const w0 = w0Ref.current || el.offsetWidth;
      el.style.width = `${w0}px`;
      void el.offsetWidth;
      el.style.width = `${Math.min(400, Math.round(window.innerWidth * 0.46))}px`;
      settleRef.current = window.setTimeout(() => {
        if (islandRef.current) islandRef.current.style.width = "";
      }, 560);
    } else if (holdBody) {
      // 折叠宽 = 头行包络 + 内距（头行 align-self:flex-start 收缩包裹，
      // is-closing 锚定下岛仍 400 宽时测点依旧是真包络宽，无毒化）。
      // 单进度条口径补充：展开期头行 条与隙已坍到 0（见 index.css 头行段），
      // 折叠目标宽须补回基态胶囊的 条 72 + 隙 6（任务通道；中断折返时条/隙
      // 正在半途——先从实测包络里剥掉现值再补基态，两态都精确）；回执通道
      // 头行无条，包络即所测
      const cs = getComputedStyle(el);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const head = headRef.current;
      let w1 = (head ? head.offsetWidth : 120) + padX;
      if (cardData?.kind === "job" && head) {
        const bar = head.querySelector(".np-island-bar");
        const barW = bar instanceof HTMLElement ? bar.offsetWidth : 0;
        const gapNow = parseFloat(getComputedStyle(head).columnGap) || 0;
        w1 += 72 + 6 - barW - gapNow;
      }
      el.style.width = `${el.offsetWidth}px`;
      void el.offsetWidth;
      el.style.width = `${w1}px`;
      settleRef.current = window.setTimeout(() => {
        if (islandRef.current) islandRef.current.style.width = "";
        setHoldBody(false);
        setCardData(null);
        // 顺带复位遗留展开态（前一回执展开中途被顶掉时本地开关残留 true，
        // 下一次长回执点击会误判为「收起」——修复顺手带上）
        setExpandedReceipt(false);
      }, 560);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedCard]);

  // 组件卸载：掐掉落位定时器
  useEffect(() => () => clearTimeout(settleRef.current), []);

  // 展开大胶囊期间通道内新回执顶替（旧 id 失效）：卡快照跟随，全文同源；
  // pinned 翻转同步（2026-12-24 复测发现：卡内点固定后按钮文案滞留旧快照
  // 不翻转——id 不变时 setCardData 不触发，补 pinned 比对）
  useLayoutEffect(() => {
    if (
      expandedCard &&
      view.kind === "receipt" &&
      cardData?.kind === "receipt" &&
      (cardData.receipt.id !== view.receipt.id ||
        cardData.receipt.pinned !== view.receipt.pinned)
    ) {
      setCardData({ kind: "receipt", receipt: view.receipt });
    }
  });

  // 任务完成瞬间 order 清空 → JobList 渲染 null → 折页空壳收拢 = 「中间空
  // 白」复发（2026-12-17 用户实测「压缩 100% 只有头行」）。收起折页途中
  // 卡快照为任务时，监听任务/回执两店：任务清空即把卡快照切换到完成回执
  // （§1.4 完成回执必达，内容天然衔接：头行与折页同步换成回执文案再收拢）
  useEffect(() => {
    if (!holdBody || expandedCard || cardData?.kind !== "job") return;
    const swapToReceipt = () => {
      if (
        !useJobs.getState().order.length &&
        cardData?.kind === "job" &&
        !expandedCard
      ) {
        const rc = useIsland.getState().receipts;
        const last = rc[rc.length - 1];
        if (last) setCardData({ kind: "receipt", receipt: last });
      }
    };
    const unsubJobs = useJobs.subscribe(swapToReceipt);
    const unsubIsland = useIsland.subscribe(swapToReceipt);
    return () => {
      unsubJobs();
      unsubIsland();
    };
  });

  // 各通道的点击行为（path/clipboard 默认态为静态，事件透传给外层拖拽区拖动窗口）。
  // 内容体挂载标记与展开开关同批置位（React 事件内自动批处理）——保证网格行
  // 开始展开的同一 render 内容已在场
  function onClick() {
    // 展开起点宽捕获：必须在此处（状态翻转前布局未变）锁定，翻转后读数
    // 只剩目标宽导致宽度过渡空转（真机验收实测）
    const el = islandRef.current;
    if (el) w0Ref.current = el.offsetWidth;
    switch (view.kind) {
      case "job":
        setCardData({ kind: "job" });
        setHoldBody(true);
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
        if (longReceipt) {
          setCardData({ kind: "receipt", receipt: view.receipt });
          setHoldBody(true);
          setExpandedReceipt((v) => !v);
        } else useIsland.getState().dismissReceipt(view.receipt.id);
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
  // 同肤方案①：is-open = 展开档位（宽度 + 网格行）；is-closing = 收起途中
  // 锚定（保持 540 宽作为收起起点，落位定时器后摘除）——皮肤两态恒同款
  // （tone 红染/is-live 语义色不受影响）；sheet-open = 悬停展笺在场（2026-12-24
  // 展笺 portal 出顶栏后替代 :has(.np-island-sheet) 选择器：胶囊隐藏与顶栏
  // 45 档均按此类联动，见 index.css 单信息面段）
  const sheetMounted = isReceipt && longReceipt && hover && !expandedCard && !holdBody;
  const cls = [
    "np-island",
    interactive ? "is-clickable" : "is-static",
    sheetMounted ? "sheet-open" : "",
    view.kind === "receipt" ? `is-${view.receipt.tone}` : "",
    view.kind === "job" || view.kind === "swap" || view.kind === "gsearch"
      ? "is-live"
      : "",
    expandedCard ? "is-open" : holdBody ? "is-closing" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // 通道身份 key（2026-12-10 动效整体优化 P1）：回执带 id 级粒度，其余按通道
  // ——key 变化即重挂按钮，重播 np-island-in 进场（进度百分比重渲染 key 不变
  // 不重播）；同键续渲染（同一条回执过期心跳）不重挂。
  // 同肤方案①补充（真机逐帧验收实测）：展开期次（is-open/is-closing）内 key
  // 恒定「episode」——任务完成 job→回执的通道切换若发生在收起途中，重挂会
  // 丢掉收起中的行内宽（新节点回落 540 锚定宽）并重播进场 = 幽灵跳变；
  // 落位后 key 回归通道身份，空闲态通道切换照常重播进场
  const baseKey = view.kind === "receipt" ? `receipt:${view.receipt.id}` : view.kind;
  const channelKey = expandedCard || holdBody ? "episode" : baseKey;

  // 展笺 portal 定位（2026-12-24 穿透病修复）：glasswin 下顶栏自身
  // backdrop-filter = backdrop root，展笺留在其子树内则毛玻璃只能取到顶栏
  // 画布——盖到内容区的部分只剩半透明底稀释 = 锐利穿透（违反强霜家族
  // 「穿透病」审计意图）。portal 到 body 根层后 backdrop-filter 取真实全量
  // 合成（与菜单/Blueprint 弹层同构）。坐标取定位上下文（tb-mid = 岛的
  // offsetParent）中轨：岛恒 left:50% 居中于中轨且 offsetTop 不随胶囊显隐
  // 变化（sheet-open 时胶囊隐藏、岛宽塌缩，但中心与槽位锚点恒定）——每次
  // 展笺挂载测一次，悬停期内不重测（心跳重渲染不抖动）
  const [sheetPos, setSheetPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (sheetMounted) {
      const el = islandRef.current;
      const parent = (el?.offsetParent ?? null) as HTMLElement | null;
      if (el && parent) {
        const pr = parent.getBoundingClientRect();
        setSheetPos({
          left: Math.round(pr.left + pr.width / 2),
          top: Math.round(pr.top + el.offsetTop),
        });
      }
    } else setSheetPos(null);
  }, [sheetMounted]);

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
              {j.count > 1 ? ` ×${j.count}` : ""}
              {/* 单进度条口径：展开档位头行只留 标签+计数，pct/状态由任务
                  行单源承载（收起途中 expandedCard 已翻 false 即回填） */}
              {!expandedJob ? ` ${pctText}${state}` : ""}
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
        data-tip={longReceipt ? "" : islandTitle(view, expandedCard)}
      >
        <span className="np-island-pill" ref={headRef}>{inner}</span>
        {/* 展开体（同肤方案①）：头行下方的网格折页，展开/收起全程内容恒
            在场；挂载窗口 = expandedCard ‖ holdBody（见上注释） */}
        {(expandedCard || holdBody) && cardData && (
          <span className="np-island-body" aria-hidden={!expandedCard}>
            <span className="np-island-body-in">
              {cardData.kind === "job" ? (
                <JobList />
              ) : (
                <div className={`np-island-rec is-${cardData.receipt.tone}`}>
                  <div className="np-island-rec-text">
                    <AppIcon
                      icon={TONE_ICONS[cardData.receipt.tone].icon}
                      size={DENSITY.iconSm}
                      colorVar={TONE_ICONS[cardData.receipt.tone].colorVar}
                    />
                    <span>{cardData.receipt.text}</span>
                  </div>
                  <div className="np-island-rec-foot">
                    {cardData.receipt.action && (
                      <button
                        className="np-island-act"
                        onClick={(e) => {
                          e.stopPropagation();
                          cardData.receipt.action?.run();
                          useIsland.getState().dismissReceipt(cardData.receipt.id);
                        }}
                      >
                        {cardData.receipt.action.label}
                      </button>
                    )}
                    <button
                      className="np-island-sheet-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigator.clipboard
                          .writeText(cardData.receipt.text)
                          .then(() => useUi.getState().toast(t("已复制详情")))
                          .catch(() => undefined);
                      }}
                    >
                      <AppIcon icon={Copy} size={DENSITY.iconXs} />
                      {t("复制详情")}
                    </button>
                    {/* 固定/取消固定（2026-12-24 用户实测「灵动岛展示内容有
                        问题」补齐）：此前只有悬停展笺有固定钮，展开卡缺失 =
                        长报错想钉住必须先收起再悬停，口径与展笺对齐 */}
                    <button
                      className="np-island-sheet-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        useIsland
                          .getState()
                          .pinReceipt(cardData.receipt.id, !cardData.receipt.pinned);
                      }}
                    >
                      <AppIcon
                        icon={cardData.receipt.pinned ? PinOff : Pin}
                        size={DENSITY.iconXs}
                      />
                      {cardData.receipt.pinned ? t("取消固定") : t("固定不自动消失")}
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
              )}
            </span>
          </span>
        )}
      </div>
      {/* 展笺：全文 + 复制/固定/消去。仅回执通道且长文本、悬停期间渲染；
          固定后展笺随时可再展开查看。展开卡在场（含收起途中）不渲染（2026-12-24
          用户实测「报错提示与灵动岛重叠」）：展开卡已载全文+全按钮，展笺 z 85 >
          岛 z 6 会整个压在卡上成「双份报错」；收起途中同样回避，落位后才可悬停唤起。
          2026-12-24 portal 出顶栏挂 body 根层（穿透病修复，见 sheetPos 注释）：
          fixed 定位坐标由 sheetPos 提供，React 树上仍是 wrap 子节点——悬停
          enter/leave 语义经 React 树照常工作，点击透传/按钮逻辑不变 */}
      {sheetMounted && sheetPos && createPortal(
        <div
          className={`np-island-sheet is-${view.receipt.tone}${
            view.receipt.pinned ? " is-pinned" : ""
          }`}
          style={{ left: sheetPos.left, top: sheetPos.top }}
          /* 单信息面后胶囊在悬停期隐藏，点击展笺 = 点击胶囊（复用同一
              onClick：长文本 = 展开大胶囊）；展笺内按钮各自 stopPropagation
              防冒泡误触展开（2026-12-24 用户单信息面定案配套） */
          onClick={onClick}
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
            <button
              className="np-island-sheet-btn"
              onClick={(e) => {
                e.stopPropagation();
                useIsland.getState().pinReceipt(view.receipt.id, !view.receipt.pinned);
              }}
            >
              <AppIcon icon={view.receipt.pinned ? PinOff : Pin} size={DENSITY.iconXs} />
              {view.receipt.pinned ? t("取消固定") : t("固定不自动消失")}
            </button>
            <span style={{ flex: 1 }} />
            <button
              className="np-island-sheet-x"
              data-tip={t("收起")}
              aria-label={t("收起")}
              onClick={(e) => {
                e.stopPropagation();
                useIsland.getState().dismissReceipt(view.receipt.id);
              }}
            >
              <AppIcon icon={X} size={DENSITY.iconXs} />
            </button>
          </div>
          <span className="np-island-sheet-line" aria-hidden />
        </div>,
        document.body,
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
