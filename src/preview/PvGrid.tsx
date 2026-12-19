// 预览界面布局网格（2026-12-19 智能布局重设计「窗格四角/四边可拖拽调整尺
// 寸、邻居同步缩放」）：弃用 react-resizable-panels 递归渲染（库只提供相邻
// 面板间的分割线、无角拖能力），改为 LayoutNode 纯函数几何驱动——nodeRects
// 密铺绝对定位窗格，mergedSegments/mergedCorners 渲染拖拽热区：共线重叠的
// 分割线合并为一条多主段线（拖一条 = 全部归属 split 同步随动，3×3 等网格
// 整线联动），边拖 = 线随动（applyMergedDrag，两侧子树最小跨度钳制），角拖
// = 十字交点横竖两条线同时随动（applyMergedCornerDrag）；双击边均分该线全
// 部归属组、双击角智能重排。全部几何来自 lib/layoutTree 纯函数（配 vitest）。
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import {
  applyMergedCornerDrag,
  applyMergedDrag,
  dfsPanes,
  equalizeMerged,
  mergedCorners,
  mergedSegments,
  nodeRects,
  type LayoutNode,
  type MergedSeg,
  type PaneNode,
} from "../lib/layoutTree";
import { usePvGrid } from "./pvGridStore";
import { PvPane } from "./PvPane";

/** 边拖会话：合并线的全局可拖区间 + 起始树 */
interface EdgeSession {
  kind: "edge";
  seg: MergedSeg;
  origin: LayoutNode;
}

/** 角拖会话：两条合并线各自独立钳制 */
interface CornerSession {
  kind: "corner";
  v: MergedSeg;
  h: MergedSeg;
  origin: LayoutNode;
}

export function PvGrid({ node }: { node: LayoutNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const dragRef = useRef<EdgeSession | CornerSession | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const { w, h } = size;
  const rects = useMemo(() => nodeRects(node, w, h), [node, w, h]);
  const paneIds = useMemo(() => dfsPanes(node).map((p) => p.id), [node]);
  const segs = useMemo(() => (w > 0 && h > 0 ? mergedSegments(node, w, h) : []), [node, w, h]);
  const corners = useMemo(() => (w > 0 && h > 0 ? mergedCorners(node, w, h) : []), [node, w, h]);

  const beginEdge = useCallback(
    (seg: MergedSeg, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragRef.current = { kind: "edge", seg, origin: node };
    },
    [node],
  );

  const beginCorner = useCallback(
    (v: MergedSeg, h: MergedSeg, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragRef.current = { kind: "corner", v, h, origin: node };
    },
    [node],
  );

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const ss = dragRef.current;
      if (!ss) return;
      if (ss.kind === "edge") {
        const pos = ss.seg.dir === "v" ? ev.clientX : ev.clientY;
        usePvGrid.getState().applyTree(applyMergedDrag(ss.origin, ss.seg, pos));
      } else {
        usePvGrid.getState().applyTree(applyMergedCornerDrag(ss.origin, ss.v, ss.h, ev.clientX, ev.clientY));
      }
    };
    const finish = () => {
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, []);

  return (
    <div ref={ref} className="np-pvgrid">
      {w > 0 &&
        h > 0 &&
        paneIds.map((id) => {
          const r = rects.get(id);
          if (!r) return null;
          return (
            <div key={id} className="np-pvgrid-cell" style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
              <PvGridPane id={id} />
            </div>
          );
        })}
      {segs.map((s) => {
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
      {corners.map((c) => (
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

/** 当前树中按 id 取窗格（矩形渲染器按 id 查内容；≤9 格线性查足够） */
function PvGridPane({ id }: { id: string }) {
  const pane = usePvGrid((s) => dfsPanes(s.tree).find((p) => p.id === id) as PaneNode | undefined);
  if (!pane) return null;
  return <PvPane pane={pane} />;
}
