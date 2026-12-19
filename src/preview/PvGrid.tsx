// 预览界面布局网格（2026-12-19 智能布局重设计「窗格四角/四边可拖拽调整尺
// 寸、邻居同步缩放」）：弃用 react-resizable-panels 递归渲染（库只提供相邻
// 面板间的分割线、无角拖能力），改为 LayoutNode 纯函数几何驱动——nodeRects
// 密铺绝对定位窗格，mergedSegments/mergedCorners 渲染拖拽热区：共线重叠的
// 分割线合并为一条多主段线（拖一条 = 全部归属 split 同步随动，3×3 等网格
// 整线联动），边拖 = 线随动（applyMergedDrag，两侧子树最小跨度钳制），角拖
// = 十字交点横竖两条线同时随动（applyMergedCornerDrag）；双击边均分该线全
// 部归属组、双击角智能重排。全部几何来自 lib/layoutTree 纯函数（配 vitest）。
// 拖到极限挤压消失（2026-12-19 用户需求「挤压消失的逻辑也要和文件窗格一致
// 」，主窗 LayoutView squeezeSession 同款语义）：线被最小格钳住（贴墙）后
// 继续同向拖满 SQUEEZE_ARM_PX 提交移除——贴线受害叶先入臂展态（分割线/交
// 点 accent 常亮 + np-victim-arm 淡化预告退场），反向回拖解除；提交 = 受害
// 叶 np-pane-exit 淡出（280ms）后 closePane 逐格折叠、邻居吞并空间。
// 交换动效同主窗（np-swap-content 内容淡入 + 落点 np-swap-ring accent 描边
// 脉冲，np-pvgrid-swapfx[-target] 挂格包裹层）。
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import {
  applyMergedCornerDrag,
  applyMergedDrag,
  mergedLinePos,
  dfsPanes,
  equalizeMerged,
  mergedCorners,
  mergedSegRange,
  mergedSegments,
  nodeRects,
  PV_GRID_GUTTER,
  SQUEEZE_ARM_PX,
  SQUEEZE_NEAR_MIN_PCT,
  squeezeVictims,
  type LayoutNode,
  type MergedSeg,
  type PaneNode,
} from "../lib/layoutTree";
import { usePvGrid } from "./pvGridStore";
import { PvPane } from "./PvPane";

/** 挤压臂展子会话（单轴，主窗 LayoutView SqueezeSession 同构）：sign = 挤
 *  压方向（+1 = 线正向移动、左/上侧被挤压），armPos = 进入臂展态时的沿轴位
 *  移（臂展确认窗口 SQUEEZE_ARM_PX 起点），atPin = 臂展发生在贴墙时（贴墙
 *  即臂展的典型档不享贴墙即收——提交恒需 24px 推进确认），victims = 贴线受
 *  害叶窗格（id + 根元素，np-victim-arm / np-pane-exit 类挂 .np-pvpane 根） */
interface SqueezeSub {
  sign: number;
  armPos: number;
  atPin: boolean;
  victims: { id: string; el: HTMLElement }[];
}

/** 边拖会话：合并线的全局可拖区间 + 起始树；sq = 挤压臂展态（未进入 = null）；
 *  lastLine/lastPtr = 上次线位与指针位（贴墙自校准：指针继续走而线位不动 =
 *  贴墙——lo/hi 是按下时刻的旧值，applyEdgeDrag 百分比写入 + DOM 取整后真
 *  实墙位可偏差 1-3px，旧 hi 阈值会永远够不到） */
interface EdgeSession {
  kind: "edge";
  seg: MergedSeg;
  origin: LayoutNode;
  start: number;
  segEl: HTMLElement;
  sq: SqueezeSub | null;
  lastLine?: number;
  lastPtr?: number;
}

/** 角拖会话：两条合并线各自独立钳制与独立臂展（任一轴提交即整会话收束） */
interface CornerSession {
  kind: "corner";
  v: MergedSeg;
  h: MergedSeg;
  origin: LayoutNode;
  startX: number;
  startY: number;
  cornerEl: HTMLElement;
  vSq: SqueezeSub | null;
  hSq: SqueezeSub | null;
  vLastLine?: number;
  vLastPtr?: number;
  hLastLine?: number;
  hLastPtr?: number;
}

export function PvGrid({ node }: { node: LayoutNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const dragRef = useRef<EdgeSession | CornerSession | null>(null);
  const exitTimerRef = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const { w, h } = size;
  // 格间间隔跟随用户度量设置（--np-gutter，与主窗窗格沟槽同源；缺省 6px）
  const gutter = useMemo(() => {
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--np-gutter"));
    return Number.isFinite(v) && v >= 0 ? v : PV_GRID_GUTTER;
  }, []);
  const rects = useMemo(() => nodeRects(node, w, h, gutter), [node, w, h, gutter]);
  const paneIds = useMemo(() => dfsPanes(node).map((p) => p.id), [node]);
  const segs = useMemo(() => (w > 0 && h > 0 ? mergedSegments(node, w, h, gutter) : []), [node, w, h, gutter]);
  const corners = useMemo(() => (w > 0 && h > 0 ? mergedCorners(node, w, h) : []), [node, w, h, gutter]);
  const swapFx = usePvGrid((s) => s.swapFx);
  const appendFx = usePvGrid((s) => s.appendFx);
  // 临时放大态（2026-12-19）：放大格覆盖式铺满、其余格隐藏（React 保活），
  // 分割线/交点热区一并隐藏；渲染守卫兜陈旧 id（store 已在布局改写时清位）
  const zoomedId = usePvGrid((s) => s.zoomedPaneId);
  const zoomActive = zoomedId !== null && paneIds.includes(zoomedId);
  const segsOut = zoomActive ? [] : segs;
  const cornersOut = zoomActive ? [] : corners;

  // 按下起点同样取网格本地坐标（与 onMove 的本地化口径一致，见其注释）
  const localXY = (e: React.PointerEvent) => {
    const base = ref.current?.getBoundingClientRect();
    return { x: e.clientX - (base?.left ?? 0), y: e.clientY - (base?.top ?? 0) };
  };

  const beginEdge = useCallback(
    (seg: MergedSeg, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragRef.current = {
        kind: "edge",
        seg,
        origin: node,
        start: seg.dir === "v" ? localXY(e).x : localXY(e).y,
        segEl: e.currentTarget as HTMLElement,
        sq: null,
      };
    },
    [node],
  );

  const beginCorner = useCallback(
    (v: MergedSeg, h: MergedSeg, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const pt = localXY(e);
      dragRef.current = {
        kind: "corner",
        v,
        h,
        origin: node,
        startX: pt.x,
        startY: pt.y,
        cornerEl: e.currentTarget as HTMLElement,
        vSq: null,
        hSq: null,
      };
    },
    [node],
  );

  useEffect(() => {
    /** 提交挤压移除（主窗 LayoutView commitClose 同款）：清会话 → 被挤压窗
     *  格 np-pane-exit 淡出微缩放（forwards 定格防回闪）→ 280ms 后 closePane
     *  逐格折叠（邻居吞并空间；守卫跳过已被其他路径关闭的格；动效关/系统减
     *  动效立即移除不等待） */
    const commitSqueeze = (victims: { id: string; el: HTMLElement }[]) => {
      // @ts-ignore 临时诊断（回归完成后删除）
      console.log("[sq-commit]", JSON.stringify({ ids: victims.map((v) => v.id) }));
      dragRef.current = null;
      const ids = victims.map((v) => v.id);
      const closeIds = () => {
        const g = usePvGrid.getState();
        for (const id of ids) {
          if (!dfsPanes(g.tree).some((p) => p.id === id)) continue;
          g.closePane(id);
        }
      };
      if (
        document.documentElement.classList.contains("nofx-anim") ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        closeIds();
        return;
      }
      for (const v of victims) {
        v.el.classList.remove("np-victim-arm");
        v.el.classList.add("np-pane-exit");
      }
      exitTimerRef.current = window.setTimeout(closeIds, 280);
    };

    /** 挤压臂展状态机（单轴步进；主窗 LayoutView squeezeSession.onMove 同款
     *  语义）：反向回拖解除；未臂展时占比降到 SQUEEZE_NEAR_MIN_PCT 或线已被
     *  最小格钳住（贴墙）进入臂展态；臂展后同向满 SQUEEZE_ARM_PX 提交，臂
     *  展发生在开放区（大窗小钳位占比档）时贴墙同样即收——与主窗的差异仅在
     *  典型档：预览最小格是固定 px（220×150，占格轴比例随窗宽浮动）无主窗
     *  8% 地板之下的贴墙带，贴墙即臂展时「贴墙即收」收敛为「贴墙后继续同
     *  向推满 24px 臂展」（预览格关闭无撤销栈，多一道推进确认防误删；快速
     *  划过同样会瞬间攒满臂展，手感一致）。sub/setSub = 当前轴臂展态及其回
     *  写（边拖单轴 / 角拖两轴各自独立持有） */
    const stepSqueeze = (
      markerEl: HTMLElement,
      seg: MergedSeg,
      sub: SqueezeSub | null,
      setSub: (s: SqueezeSub | null) => void,
      delta: number,
      pos: number,
      axisSpan: number,
      lastLine?: number,
      lastPtr?: number,
    ) => {
      const ss = dragRef.current;
      if (!delta || !ss) return;
      const sign = delta > 0 ? 1 : -1;
      if (sub && sign !== sub.sign) {
        // 反向回拖 = 放弃移除意图，解除臂展态重新按占比/贴墙判定
        for (const v of sub.victims) v.el.classList.remove("np-victim-arm");
        setSub(null);
        markerEl.classList.remove(ss.kind === "edge" ? "np-sep-arm" : "np-corner-arm");
        return;
      }
      const { lo, hi } = mergedSegRange(seg);
      // 贴墙判定双路（2026-12-19）：①旧 lo/hi ±0.5px 容差（可行态即命中）；
      // ②自校准——指针沿轴继续走 ≥2px 而实际线位不动（<0.5px）= 贴墙。②为
      // 主判据：lo/hi 是按下时刻的旧值，applyEdgeDrag 百分比写入 + DOM 取整
      // 后真实墙位可偏差 1-3px，旧阈值会永远够不到（回归实测：挤压永不触发，
      // 线冻在真实墙位上） */
      const frozen =
        lastLine !== undefined &&
        Math.abs(pos - lastLine) < 0.5 &&
        Math.abs(delta - (lastPtr ?? 0)) >= 2;
      const pinned =
        (sign > 0 ? pos >= hi - 0.5 : pos <= lo + 0.5) || frozen;
      if (!sub) {
        const el = ref.current;
        if (!el) return;
        const W = el.clientWidth;
        const H = el.clientHeight;
        const hits = squeezeVictims(usePvGrid.getState().tree, seg, sign, W, H, seg.gutter, pos);
        if (!hits.length) return;
        const maxPct = Math.max(...hits.map((v) => (v.span / axisSpan) * 100));
        if (!pinned && maxPct > SQUEEZE_NEAR_MIN_PCT) return;
        const victims = hits
          .map((v) => ({
            id: v.id,
            el: document.querySelector<HTMLElement>(`.np-pvpane[data-pane-id="${v.id}"]`),
          }))
          .filter((v): v is { id: string; el: HTMLElement } => v.el !== null);
        if (!victims.length) return;
        setSub({ sign, armPos: delta, atPin: pinned, victims });
        // @ts-ignore 临时诊断（回归完成后删除）
        console.log("[sq-arm]", JSON.stringify({ delta, pinned, ids: victims.map((v) => v.id) }));
        for (const v of victims) v.el.classList.add("np-victim-arm");
        markerEl.classList.add(ss.kind === "edge" ? "np-sep-arm" : "np-corner-arm");
        return;
      }
      // 贴墙即收（仅限开放区臂展档，「拖到极限」的极限即是墙本身）或臂展
      // 确认窗口内同向满 SQUEEZE_ARM_PX 提交移除
      if (
        (!sub.atPin && pinned) ||
        Math.abs(delta - sub.armPos) >= SQUEEZE_ARM_PX
      ) {
        markerEl.classList.remove(ss.kind === "edge" ? "np-sep-arm" : "np-corner-arm");
        commitSqueeze(sub.victims);
      }
    };

    const onMove = (ev: PointerEvent) => {
      const ss = dragRef.current;
      if (!ss) return;
      const g = usePvGrid.getState();
      const el = ref.current;
      if (!el) return;
      // 指针视口坐标 → 网格本地坐标（网格上缘有窗格顶栏 ~41px，2026-12-19
      // 修复：旧实现把 clientY 直接当网格坐标，横线/角拖落点恒偏下 41px；
      // x 方向网格原点 ≈ 0 掩盖了同源问题）
      const base = el.getBoundingClientRect();
      const xLocal = ev.clientX - base.left;
      const yLocal = ev.clientY - base.top;
      if (ss.kind === "edge") {
        const seg = ss.seg;
        const pos = seg.dir === "v" ? xLocal : yLocal;
        const delta = pos - ss.start;
        if (!delta) return;
        g.applyTree(applyMergedDrag(ss.origin, seg, pos));
        // 实际线位（贴墙被钳回后 ≠ 指针位）：臂展 victim 命中与贴墙判定用
        const linePos =
          mergedLinePos(usePvGrid.getState().tree, seg.dir, seg.owners, el.clientWidth, el.clientHeight, seg.gutter) ??
          pos;
        const prevLine = ss.lastLine;
        const prevPtr = ss.lastPtr;
        ss.lastLine = linePos;
        ss.lastPtr = delta;
        stepSqueeze(
          ss.segEl,
          seg,
          ss.sq,
          (s) => {
            ss.sq = s;
          },
          delta,
          linePos,
          (seg.dir === "v" ? el.clientWidth : el.clientHeight) || 1,
          prevLine,
          prevPtr,
        );
      } else {
        g.applyTree(applyMergedCornerDrag(ss.origin, ss.v, ss.h, xLocal, yLocal));
        const treeNow = usePvGrid.getState().tree;
        const vLine =
          mergedLinePos(treeNow, "v", ss.v.owners, el.clientWidth, el.clientHeight, ss.v.gutter) ?? xLocal;
        const hLine =
          mergedLinePos(treeNow, "h", ss.h.owners, el.clientWidth, el.clientHeight, ss.h.gutter) ?? yLocal;
        const vPrevLine = ss.vLastLine;
        const vPrevPtr = ss.vLastPtr;
        ss.vLastLine = vLine;
        ss.vLastPtr = xLocal - ss.startX;
        stepSqueeze(
          ss.cornerEl,
          ss.v,
          ss.vSq,
          (s) => {
            ss.vSq = s;
          },
          xLocal - ss.startX,
          vLine,
          el.clientWidth || 1,
          vPrevLine,
          vPrevPtr,
        );
        if (!dragRef.current) return; // v 轴已提交收束，h 轴不再步进
        const hPrevLine = ss.hLastLine;
        const hPrevPtr = ss.hLastPtr;
        ss.hLastLine = hLine;
        ss.hLastPtr = yLocal - ss.startY;
        stepSqueeze(
          ss.cornerEl,
          ss.h,
          ss.hSq,
          (s) => {
            ss.hSq = s;
          },
          yLocal - ss.startY,
          hLine,
          el.clientHeight || 1,
          hPrevLine,
          hPrevPtr,
        );
      }
    };
    const finish = () => {
      const ss = dragRef.current;
      if (ss) {
        const subs = ss.kind === "edge" ? [ss.sq] : [ss.vSq, ss.hSq];
        for (const s of subs) {
          for (const v of s?.victims ?? []) v.el.classList.remove("np-victim-arm");
        }
        if (ss.kind === "edge") ss.segEl.classList.remove("np-sep-arm");
        else ss.cornerEl.classList.remove("np-corner-arm");
      }
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.clearTimeout(exitTimerRef.current);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, []);

  return (
    <div ref={ref} className="np-pvgrid">
      {w > 0 &&
        h > 0 &&
        paneIds.map((id, idx) => {
          const r = rects.get(id);
          if (!r) return null;
          // 动效类组合：交换（淡入+落点环）与追加新格（淡入+环）可叠加
          const parts: string[] = [];
          if (swapFx !== null && (swapFx.ids[0] === id || swapFx.ids[1] === id)) {
            parts.push(
              swapFx.ids[1] === id
                ? "np-pvgrid-swapfx np-pvgrid-swapfx-target"
                : "np-pvgrid-swapfx",
            );
          }
          if (appendFx !== null && appendFx.ids.includes(id)) {
            parts.push("np-pvgrid-appendfx");
          }
          const fx = parts.length ? parts.join(" ") : undefined;
          const style: CSSProperties = zoomActive
            ? id === zoomedId
              ? { left: 0, top: 0, width: w, height: h, zIndex: 60 }
              : { display: "none" }
            : { left: r.x, top: r.y, width: r.w, height: r.h };
          return (
            <div key={id} className="np-pvgrid-cell" style={style}>
              <div className={fx}>
                <PvGridPane id={id} loadDelay={Math.min(idx * 80, 400)} />
              </div>
            </div>
          );
        })}
      {segsOut.map((s) => {
        const style: CSSProperties =
          s.dir === "v"
            ? { left: s.pos - 5, top: s.from, width: 10, height: s.to - s.from }
            : { left: s.from, top: s.pos - 5, width: s.to - s.from, height: 10 };
        return (
          <div
            key={`${s.dir}:${s.pos}:${s.from}`}
            className={`np-pvgrid-seg ${s.dir === "v" ? "np-pvgrid-seg-v" : "np-pvgrid-seg-h"}`}
            style={style}
            onPointerDown={(e) => beginEdge(s, e)}
            onDoubleClick={() => usePvGrid.getState().applyTree(equalizeMerged(node, s))}
          />
        );
      })}
      {cornersOut.map((c) => (
        <div
          key={`${c.v.pos}@${c.h.pos}`}
          className="np-pvgrid-corner"
          style={{ left: c.x - 9, top: c.y - 9 }}
          onPointerDown={(e) => beginCorner(c.v, c.h, e)}
          onDoubleClick={() => usePvGrid.getState().relayout()}
        />
      ))}
    </div>
  );
}

/** 当前树中按 id 取窗格（矩形渲染器按 id 查内容；≤9 格线性查足够）。
 *  loadDelay = 交错加载延迟（2026-12-19 用户需求「提高多文件同时预览的打
 *  开速度」——N 格同时挂载会并发 N 路 IPC 取数 + 解码互相挤兑，按格序错峰
 *  80ms 起步、上限 400ms，首格即时渲染） */
function PvGridPane({ id, loadDelay = 0 }: { id: string; loadDelay?: number }) {
  const pane = usePvGrid((s) => dfsPanes(s.tree).find((p) => p.id === id) as PaneNode | undefined);
  const [bodyReady, setBodyReady] = useState(loadDelay <= 0);
  useEffect(() => {
    if (loadDelay <= 0) {
      setBodyReady(true);
      return;
    }
    const t = window.setTimeout(() => setBodyReady(true), loadDelay);
    return () => window.clearTimeout(t);
  }, [loadDelay]);
  if (!pane) return null;
  return bodyReady ? <PvPane pane={pane} /> : <div className="np-pvgrid-cell-defer" />;
}
