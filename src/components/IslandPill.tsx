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
  makeSpring,
  springReset,
  springRetarget,
  springStep,
  type SpringState,
} from "../lib/spring";
import { fxMotionOk } from "../stores/settings";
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

/** 展开弹簧参数（2026-12-17 方案 C「rAF 物理弹簧」定案）：横向近临界
 *  （ζ≈0.81 几乎无过冲）、纵向带回弹（ζ≈0.73 轻过冲 ~5%）——双轴独立
 *  给果冻感；刚度定收敛 ~0.5s，与旧 0.46s morph 档同级。物理口径锁定见
 *  lib/__tests__/spring.test.ts */
const SPRING_KX = 110;
const SPRING_CX = 17;
const SPRING_KY = 170;
const SPRING_CY = 19;

const clampUnit = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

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

  // ── 展开卡挂载 + rAF 物理弹簧 morph（2026-12-17 方案 C 定案，用户三案
  // 比选替换 2026-12-16 方案 A FLIP 锁盒）──卡顿根因 = 旧 width/height 过渡
  // 逐帧触发整条顶栏重排；弹簧方案全程只写 transform/opacity（合成器动画
  // 零重排），中断续速（收起中再点展开速度不归零，bezier 重启感根除）。
  // 几何口径：卡翻转时岛本体挂 is-expanded（展开）/is-collapsing（收起中）
  // 锚定类 = absolute + 卡盒尺寸，弹簧把整盒从胶囊尺寸 scale 长出/缩回；
  // 收起途中卡保持挂载随盒缩小，弹簧收敛才卸卡摘锚定（行内 transform 留
  // 到卸卡 render 的 layout effect 清，防满宽闪帧）；展开收敛行内样式清空
  // 交还类值（同名值无跳变，后续进度重渲染/任务增减自适应不受锁）。积分
  // 器纯函数见 lib/spring（配单测）；fxMotionOk（性能模式关动效 + 系统减弱
  // 动效）false 时瞬置直切不走动画
  const islandRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const cardRef = useRef<HTMLSpanElement | null>(null);
  const [cardMounted, setCardMounted] = useState(false);
  // 卡内容快照：收起动画期间通道可能已切换（任务完成→回执接管等），卡随
  // 快照渲染到最后；快照回执在展开期间被新回执顶替时跟随同步（见下方 effect）
  const [cardData, setCardData] = useState<
    { kind: "job" } | { kind: "receipt"; receipt: IslandReceipt } | null
  >(null);
  const expandedJob = expanded && view.kind === "job";
  // 回执大胶囊展开（2026-12-16 用户需求「报错文本较长/按钮确认文本点击胶囊
  // 展开」）：长文本回执点击 = 展开切换（完整文本 + 确认按钮），短文本 =
  // 消去（原语义）。组件本地态——回执过期经弹簧收起后自然卸载
  const [expandedReceipt, setExpandedReceipt] = useState(false);
  const isReceipt = view.kind === "receipt";
  const longReceipt = isReceipt && shouldExpandReceipt(view.receipt.text);
  const expandedReceiptOn = isReceipt && longReceipt && expandedReceipt;
  // 统一展开卡：任务详情（进度）或长回执（全文+按钮），同一大胶囊形态
  const expandedCard = expandedJob || expandedReceiptOn;
  // 弹簧状态与帧循环全部走 ref：rAF 闭包跨渲染有效，重渲染不重置物理态
  const springRef = useRef<SpringState>(makeSpring());
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  const mountMarkRef = useRef(false);
  const pillBoxRef = useRef({ w: 0, h: 0 });
  const scale0Ref = useRef({ sx: 0.3, sy: 0.25 });

  // 逐帧写表面：transform（盒长出/缩回）+ 胶囊/卡两层内容的相位透明度。
  // 只碰合成器属性，零重排
  function springApply() {
    const el = islandRef.current;
    if (!el) return;
    const s = springRef.current;
    const sx = scale0Ref.current.sx + (1 - scale0Ref.current.sx) * s.x.p;
    const sy = scale0Ref.current.sy + (1 - scale0Ref.current.sy) * s.y.p;
    el.style.transform = `translateX(-50%) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    if (pillRef.current) {
      // 收起全程隐胶囊内容（2026-12-17 用户实测「收起中间有点突兀」）：
      // 文字活在被缩放的盒里，显形窗口内先纵向压扁、落位瞬跳全尺寸 =
      // 二段突兀；改为收起全程盒内无内容（内容消解先于缩小，iOS 同款），
      // 落位后经 CSS opacity 过渡淡入（行内 transition:none 压住逐帧期）。
      // 展开侧保持相位快退场
      pillRef.current.style.transition = 'none';
      pillRef.current.style.opacity =
        s.y.t === 0 ? '0' : `${1 - clampUnit(s.y.p / 0.2)}`;
    }
    if (cardRef.current) {
      cardRef.current.style.opacity = `${clampUnit((s.y.p - 0.5) / 0.32)}`;
      cardRef.current.style.transform = `translateY(${((1 - clampUnit(s.y.p)) * 8).toFixed(2)}px)`;
    }
  }

  // 收敛帧：行内样式清空交还类值（同名值无跳变）。展开终态=稳态交还；
  // 收起终态=卸卡摘锚定（transform 留给卸卡 layout effect 清，此刻盒子
  // 仍按 scale(sx0,sy0) 呈胶囊尺寸，摘锚定与清 transform 同帧生效）
  function springSettle() {
    const s = springRef.current;
    // 胶囊 transition 同帧交还 CSS（收起落位后 opacity 0→1 走 0.15s 淡入）
    if (pillRef.current) {
      pillRef.current.style.transition = "";
      pillRef.current.style.opacity = "";
    }
    if (cardRef.current) {
      cardRef.current.style.opacity = "";
      cardRef.current.style.transform = "";
    }
    if (s.x.t === 1) {
      if (islandRef.current) islandRef.current.style.transform = "";
    } else {
      springReset(s, 0);
      setCardMounted(false);
      setCardData(null);
    }
  }

  function springWake() {
    if (rafRef.current) return;
    if (!fxMotionOk()) {
      // 性能模式关动效 / 系统减弱动效：瞬置直切（与 CSS nofx-anim 同口径）
      const s = springRef.current;
      springReset(s, s.x.t === 1 ? 1 : 0);
      springApply();
      springSettle();
      return;
    }
    lastTsRef.current = 0;
    rafRef.current = requestAnimationFrame(springFrame);
  }

  function springFrame(now: number) {
    rafRef.current = 0;
    const s = springRef.current;
    if (!lastTsRef.current) lastTsRef.current = now;
    const active = springStep(
      s,
      SPRING_KX,
      SPRING_CX,
      SPRING_KY,
      SPRING_CY,
      (now - lastTsRef.current) / 1000,
    );
    lastTsRef.current = now;
    springApply();
    if (active) {
      rafRef.current = requestAnimationFrame(springFrame);
    } else {
      lastTsRef.current = 0;
      springSettle();
    }
  }

  // 组件卸载：掐掉在途帧循环
  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  // 展开目标翻转：起步测胶囊盒（翻转 commit 前 = 上一帧 paint 的真实盒）→
  // 挂卡；收起中途折返（卡仍在场）只重瞄准，速度继承不重测不重挂
  useLayoutEffect(() => {
    const el = islandRef.current;
    if (!el) return;
    const s = springRef.current;
    if (expandedCard) {
      if (cardMounted) {
        springRetarget(s, 1);
        springWake();
        return;
      }
      pillBoxRef.current = { w: el.offsetWidth, h: el.offsetHeight };
      mountMarkRef.current = true;
      if (view.kind === "receipt") setCardData({ kind: "receipt", receipt: view.receipt });
      else setCardData({ kind: "job" });
      setCardMounted(true);
    } else if (cardMounted) {
      // 收起步：同帧测胶囊目标盒 → 重瞄准 0。测量前暂隐卡面——卡仍挂载，
      // 摘锚定类后它在流内把岛撑到卡尺寸，测出的"胶囊盒"会被毒化（实测
      // sx0 ≈ 卡宽/540、sy0 = 1，弹簧收进一个半大盒子）。起止盒测量后还原
      const cw = el.offsetWidth;
      const ch = el.offsetHeight;
      el.classList.remove("is-collapsing");
      el.style.visibility = "hidden";
      if (cardRef.current) cardRef.current.style.display = "none";
      const pw = el.offsetWidth;
      const ph = el.offsetHeight;
      if (cardRef.current) cardRef.current.style.display = "";
      el.style.visibility = "";
      el.classList.add("is-collapsing");
      void el.offsetWidth;
      scale0Ref.current = {
        sx: Math.min(1, pw / cw),
        sy: Math.min(1, ph / ch),
      };
      springApply();
      springRetarget(s, 0);
      springWake();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedCard]);

  // 卡挂/卸翻转：挂载帧（is-expanded 已应用）测卡盒配平起始缩放并点火；
  // 卸载帧（is-collapsing 已随本次 render 摘除）清残留行内 transform
  useLayoutEffect(() => {
    const el = islandRef.current;
    if (!el) return;
    if (mountMarkRef.current) {
      mountMarkRef.current = false;
      const cw = el.offsetWidth;
      const ch = el.offsetHeight;
      scale0Ref.current = {
        sx: Math.min(1, pillBoxRef.current.w / cw),
        sy: Math.min(1, pillBoxRef.current.h / ch),
      };
      springReset(springRef.current, 0);
      springApply();
      springRetarget(springRef.current, 1);
      springWake();
    } else if (!cardMounted) {
      el.style.transform = "";
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardMounted]);

  // 展开大胶囊期间通道内新回执顶替（旧 id 失效）：卡快照跟随，全文同源
  useLayoutEffect(() => {
    if (
      expandedCard &&
      view.kind === "receipt" &&
      cardData?.kind === "receipt" &&
      cardData.receipt.id !== view.receipt.id
    ) {
      setCardData({ kind: "receipt", receipt: view.receipt });
    }
  });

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
  // 原位生长（方案 C 弹簧版）：卡翻转期间岛本体挂锚定类——展开期
  // is-expanded（卡面语言），收起弹簧途中 is-collapsing（仅锚定，面/影交还
  // 胶囊语言），收敛卸卡后双类皆摘回流胶囊
  const cls = [
    "np-island",
    interactive ? "is-clickable" : "is-static",
    view.kind === "receipt" ? `is-${view.receipt.tone}` : "",
    view.kind === "job" || view.kind === "swap" || view.kind === "gsearch"
      ? "is-live"
      : "",
    expandedCard && cardMounted
      ? "is-expanded"
      : cardMounted
        ? "is-collapsing"
        : "",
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
        <span className="np-island-pill" ref={pillRef}>{inner}</span>
        {/* 展开卡（原位生长方案 C）：随快照挂载，收起弹簧途中保持在场，
            收敛后由 springSettle 卸卡（弹簧机制见上） */}
        {cardMounted && cardData?.kind === "job" && (
          <span className="np-island-card" ref={cardRef}>
            <JobList />
          </span>
        )}
        {cardMounted && cardData?.kind === "receipt" && (
          <span className="np-island-card" ref={cardRef}>
            {/* 长回执大胶囊：完整文本（可换行）+ 确认按钮 + 复制/收起。
                内容读快照（cardData.receipt）——收起途中通道可能已切走 */}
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
