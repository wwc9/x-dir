import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Group,
  Panel,
  Separator,
  type GroupImperativeHandle,
} from "react-resizable-panels";

import {
  SQUEEZE_ARM_PX,
  SQUEEZE_AT_WALL_PCT,
  SQUEEZE_NEAR_MIN_PCT,
  PANE_MIN_PCT,
  crossPoints,
  expandAxisSegs,
  mergeAxisSegs,
  paneIds,
  sepShift,
  squeezeVictimIndex,
  type AxisSeg,
  type LayoutNode,
  type SplitNode,
} from "../lib/layoutTree";
import { useLayout } from "../stores/layout";
import { useUi } from "../stores/ui";
import { Pane } from "./Pane";

/** 角拖会话进行中标记（模块级跨递归层共享）：命令式 setLayout 会即时触发库
 *  onLayoutChanged 回声，拖拽中写回 store = 每帧整树重渲染打断拖拽（与分割
 *  线挤压「拖拽中不 setLayout」同一规避口径），松手统一落盘 */
let cornerDragActive = false;

/** split id → Group 命令式句柄注册表：角拖会话据此 getLayout 快照 + setLayout
 *  逐归属组联动；LayoutView 根持有，NodeView 递归层挂 groupRef 注册 */
const GroupHandlesContext = createContext<Map<string, GroupImperativeHandle> | null>(
  null,
);

/** 角把手渲染记录：单轴合并线 = 分隔条 DOM 实测段合并（mergeAxisSegs 纯函
 *  数），members = 归属分隔条元素（携带 data-split-id / data-sep-index）；
 *  band = 该分隔条正交厚度（分隔带 max(gutter, 6px)，外扩量换算用） */
interface SegRec extends AxisSeg {
  el: Element;
  band: number;
}

interface MergedRec {
  pos: number;
  from: number;
  to: number;
  members: SegRec[];
}

interface CornerRec {
  x: number;
  y: number;
  v: MergedRec;
  h: MergedRec;
}

/** 角拖会话单轴归属组：一次 setLayout = 该组两个孩子占比一步转移（sepShift
 *  纯函数钳制，地板 = Panel minSize 8%）；base = 按下时 getLayout 快照（DOM
 *  事实源，指针绝对定位换算不累计误差），origin/span = 组主轴起点与跨度
 *  （像素 → 百分比换算） */
interface CornerAxisOwner {
  splitId: string;
  handle: GroupImperativeHandle;
  ids: string[];
  base: number[];
  sepIndex: number;
  origin: number;
  span: number;
}

interface CornerSession {
  v: CornerAxisOwner[];
  h: CornerAxisOwner[];
}

/** 挤压会话态：x/y = 按下起点，sign = 臂展方向（沿轴位移符号），armPos =
 *  进入待移除态时的位移（此后同向满 SQUEEZE_ARM_PX 提交移除）；sepEl/victimEl
 *  = 臂展态可视化载体（分割线常亮 + 被挤压窗格淡化，np-sep-arm/np-victim-arm） */
interface SqueezeSession {
  dir: "horizontal" | "vertical";
  sepIndex: number;
  childCount: number;
  groupEl: HTMLElement;
  sepEl: HTMLElement;
  victimEl: HTMLElement | null;
  x: number;
  y: number;
  sign: number;
  armed: boolean;
  armPos: number;
  victimId: string | null;
}

/** 臂展态可视化开关（分割线 accent 常亮 + victim 淡化）；会话结束/解除/提交
 *  移除三路都必须回收，防止类残留 */
function setArmFx(ss: SqueezeSession, on: boolean) {
  ss.sepEl.classList.toggle("np-sep-arm", on);
  ss.victimEl?.classList.toggle("np-victim-arm", on);
}

function NodeView({ node }: { node: LayoutNode }) {
  const handles = useContext(GroupHandlesContext);
  // 注册表句柄回调按 splitId 记忆化（id 跨 sizes 改写稳定）——避免每渲染换
  // 新回调触发 React 先 null 后实例的重挂调用链
  const patchHandle = useCallback(
    (h: GroupImperativeHandle | null) => {
      if (!handles) return;
      if (h) handles.set(node.id, h);
      else handles.delete(node.id);
    },
    [handles, node.id],
  );
  const onLayoutChanged = useCallback(
    (layout: { [panelId: string]: number }) => {
      if (node.type !== "split") return;
      // 角拖会话中的回声：setLayout 的落点会在松手时统一写回 store
      if (cornerDragActive) return;
      const sizes = node.children.map(
        (c) => layout[c.id] ?? 100 / node.children.length,
      );
      // 与现值一致时跳过（同对齐组其他列 setLayout 后的回声，防循环）
      if (
        node.sizes &&
        node.sizes.length === sizes.length &&
        node.sizes.every((s, i) => Math.abs(s - sizes[i]) < 0.01)
      ) {
        return;
      }
      // 松手后才写回 store：store 会经命令式 setLayout 同步同对齐组
      // 的其他列（拖拽进行中 setLayout 会打断拖拽，故不能在拖拽中同步）
      useLayout.getState().setSizes(node.id, sizes);
    },
    [node],
  );

  // ── 分割线拖到极限，邻居窗格完全移除（2026-12-08 用户需求「工作区拖着放大
  //    缩小，拖到极限边缘，滑动方向上的其他工作区挤压消失」）：
  //    挤压方向邻居（叶窗格限定——嵌套 split 组不做整组移除防误删多窗格）
  //    实时占比降到 SQUEEZE_NEAR_MIN_PCT 后继续同向拖满 SQUEEZE_ARM_PX 才
  //    close（防快速划过误删）；触 SQUEEZE_AT_WALL_PCT 贴墙线（地板上沿）
  //    立即 close——贴墙后分割线被钳住，用户自然停手，行进臂展永远差口气；
  //    反向回拖解除臂展态。实时占比读 DOM（树内 sizes 拖拽中不更新）。
  //    ⚠ react-resizable-panels v4 尺寸口径：数字 = 像素、无单位字符串 =
  //    百分比——下方 minSize/defaultSize 必须传字符串百分比，传数字 8 曾被
  //    当 8px 地板，窗格被压成贴边细缝且静止态永不消失（2026-12-08 用户
  //    实测「宽度拉到这种程度右边的窗格还没有消失」根因）──
  const squeezeRef = useRef<SqueezeSession | null>(null);

  const beginSqueeze = useCallback(
    (e: React.PointerEvent, split: SplitNode, sepIndex: number) => {
      if (e.button !== 0) return;
      const groupEl = (e.currentTarget as HTMLElement).parentElement;
      if (!groupEl) return;
      squeezeRef.current = {
        dir: split.dir,
        sepIndex,
        childCount: split.children.length,
        groupEl,
        sepEl: e.currentTarget as HTMLElement,
        victimEl: null,
        x: e.clientX,
        y: e.clientY,
        sign: 0,
        armed: false,
        armPos: 0,
        victimId: null,
      };
    },
    [],
  );

  const squeezeSession = useCallback((split: SplitNode) => {
    const onMove = (ev: PointerEvent) => {
      const ss = squeezeRef.current;
      if (!ss) return;
      const delta = ss.dir === "horizontal" ? ev.clientX - ss.x : ev.clientY - ss.y;
      if (!delta) return;
      const idx = squeezeVictimIndex(ss.childCount, ss.sepIndex, delta);
      if (idx === null) {
        setArmFx(ss, false);
        squeezeRef.current = null;
        return;
      }
      const child = split.children[idx];
      if (child.type !== "pane") {
        setArmFx(ss, false);
        squeezeRef.current = null; // 非叶邻居（嵌套组）不参与移除
        return;
      }
      const sign = delta > 0 ? 1 : -1;
      // 反向回拖 = 放弃移除意图，解除臂展态重新按占比判定
      if (ss.armed && sign !== ss.sign) {
        ss.armed = false;
        ss.victimId = null;
        ss.sign = 0;
        setArmFx(ss, false);
        return;
      }
      const panels = ss.groupEl.querySelectorAll<HTMLElement>(":scope > [data-panel]");
      const victimEl = panels[idx];
      if (!victimEl) return;
      const g = ss.groupEl.getBoundingClientRect();
      const v = victimEl.getBoundingClientRect();
      const pct =
        (ss.dir === "horizontal" ? v.width / g.width : v.height / g.height) * 100;
      if (!ss.armed) {
        if (pct <= SQUEEZE_NEAR_MIN_PCT) {
          ss.armed = true;
          ss.sign = sign;
          ss.armPos = delta;
          ss.victimId = child.id;
          ss.victimEl = victimEl;
          setArmFx(ss, true);
        }
      }
      if (!ss.armed) return;
      // 贴墙即收：地板（8%）把分割线钳住后用户自然停手松开，24px 行进臂展
      // 永远差口气（同日三度实测「这么窄了还是没有消失」）——「拖到极限」
      // 的极限即是墙本身，臂展态触贴墙线 = 移除意图成立，无需继续位移
      if (pct <= SQUEEZE_AT_WALL_PCT) {
        commitClose(ss);
        return;
      }
      if (Math.abs(delta - ss.armPos) >= SQUEEZE_ARM_PX) {
        commitClose(ss);
      }
    };
    // 提交移除（消失动效，2026-12-08 用户需求「挤压消失时增加消失动效」）：
    // 先播 np-pane-exit 退场（淡出+微缩放 0.24s），播毕延时提交 close 从树中
    // 移除；等待期间窗格若已被其他路径关闭则守卫跳过。动效关（nofx-anim）
    // /系统减动效时立即移除不等待。提交即清会话（close 重排树后旧 DOM 失效）
    const commitClose = (ss: SqueezeSession) => {
      const victim = ss.victimId;
      setArmFx(ss, false);
      squeezeRef.current = null;
      if (!victim) return;
      const skipFx =
        document.documentElement.classList.contains("nofx-anim") ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (skipFx) {
        useLayout.getState().close(victim);
        return;
      }
      useUi.getState().firePaneFx("close", [victim]);
      window.setTimeout(() => {
        const st = useLayout.getState();
        if (st.tree && paneIds(st.tree).includes(victim)) st.close(victim);
      }, 280);
    };
    const finish = () => {
      const ss = squeezeRef.current;
      if (ss) setArmFx(ss, false);
      squeezeRef.current = null;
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

  // 挤压会话监听（split 节点挂载；会话未激活时 move 回调零成本直返）
  useEffect(() => {
    if (node.type !== "split") return;
    return squeezeSession(node);
  }, [squeezeSession, node]);

  if (node.type === "pane") return <Pane pane={node} />;
  return (
    <Group
      orientation={node.dir === "horizontal" ? "horizontal" : "vertical"}
      className="!min-h-0"
      groupRef={patchHandle}
      onLayoutChanged={onLayoutChanged}
    >
      {node.children.map((c, i) => (
        <Fragment key={c.id}>
          {i > 0 && (
            <Separator
              className={`np-separator ${
                node.dir === "horizontal" ? "np-sep-v" : "np-sep-h"
              }`}
              // 角把手锚定标记：splitId 定位归属组命令式句柄、sepIndex 定位
              // 分隔线（children[sepIndex-1] 与 children[sepIndex] 之间，与
              // beginSqueeze 的 sepIndex 同口径）
              data-split-id={node.id}
              data-sep-index={i}
              onPointerDown={(e) => beginSqueeze(e, node, i)}
              onDoubleClick={() =>
                useLayout
                  .getState()
                  .setSizes(
                    node.id,
                    node.children.map(() => 100 / node.children.length),
                  )
              }
            />
          )}
          <Panel
            id={c.id}
            defaultSize={`${node.sizes?.[i] ?? 100 / node.children.length}`}
            // 占比地板与角拖钳制（layoutTree.sepShift 默认 floor）同源单值
            minSize={`${PANE_MIN_PCT}%`}
          >
            <NodeView node={c} />
          </Panel>
        </Fragment>
      ))}
    </Group>
  );
}

/** 主窗文件窗格四角顶点拖拽把手层（2026-12-19 用户需求「给文件窗格增加四
 *  角顶点拖拽调整宽度高度，拖拽的把手也是圆形」——预览格 np-pvgrid-corner
 *  同脸复用）：挂在 np-main 上的全域透明覆盖层，圆形把手压在分隔条十字交
 *  点。锚点几何取分隔条 DOM 实测矩形（像素真值），共线段合并（mergeAxis-
 *  Segs）+ 十字相交（crossPoints）纯函数计算——等宽预设下跨行竖线几何重合
 *  合并为一条多主段线，拖一条 = 全部归属组同步随动（同预览网格「整线联动」
 *  语义）；拖拽经 Group 命令式 setLayout 逐归属组联动（getLayout 按下快照
 *  + sepShift 纯函数钳制，拖拽中零 React 重渲染），松手统一写回 store。
 *  库分隔条拖拽期间整层隐藏（库实时改 DOM、树松手才写回，把手跟随会滞后） */
function CornerLayer({ handles }: { handles: Map<string, GroupImperativeHandle> }) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [corners, setCorners] = useState<CornerRec[]>([]);
  const [suppressed, setSuppressed] = useState(false);
  const dragRef = useRef<CornerSession | null>(null);
  const rafRef = useRef(0);

  const recompute = useCallback(() => {
    const layerEl = layerRef.current;
    const host = layerEl?.parentElement;
    if (!layerEl || !host) return;
    const base = host.getBoundingClientRect();
    const vs: SegRec[] = [];
    const hs: SegRec[] = [];
    for (const el of host.querySelectorAll(".np-separator[data-split-id]")) {
      const r = el.getBoundingClientRect();
      const v = el.classList.contains("np-sep-v");
      const rec: SegRec = v
        ? {
            pos: r.left + r.width / 2 - base.left,
            from: r.top - base.top,
            to: r.bottom - base.top,
            band: r.height,
            el,
          }
        : {
            pos: r.top + r.height / 2 - base.top,
            from: r.left - base.left,
            to: r.right - base.left,
            band: r.width,
            el,
          };
      (v ? vs : hs).push(rec);
    }
    // 外扩量 = 正交分隔带半厚 + 0.25：相邻行列的分隔段之间隔着分隔带（实测
    // 段互不重叠），外扩后几何重合段才能合并成整线、横竖段才能交出角点——
    // 同预览网格「以无沟槽模型计算角点几何」的口径
    const padOf = (list: SegRec[]) => Math.max(...list.map((s) => s.band), 0) / 2 + 0.25;
    const merged = (list: SegRec[], pad: number): MergedRec[] =>
      mergeAxisSegs(expandAxisSegs(list, pad)).map(({ seg, members }) => ({
        pos: seg.pos,
        from: seg.from,
        to: seg.to,
        members: members.map((i) => list[i]),
      }));
    const mv = merged(vs, padOf(hs));
    const mh = merged(hs, padOf(vs));
    const pts = crossPoints(mv, mh);
    setCorners(pts.map((p) => ({ x: p.x, y: p.y, v: mv[p.vi], h: mh[p.hi] })));
  }, []);

  // 拖拽中的把手跟随经 rAF 批量重算（每次 pointermove 一次矩形读，不逐帧堆积）
  const scheduleRecompute = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      recompute();
    });
  }, [recompute]);

  // 锚点跟随三路：挂载首发 / 宿主尺寸变化（窗口·侧栏开合）/ 树变化（预设·
  // 分裂·关闭·均分·角拖落盘都会改分隔条几何）
  useEffect(() => {
    recompute();
    const host = layerRef.current?.parentElement;
    const ro = new ResizeObserver(recompute);
    if (host) ro.observe(host);
    const unsub = useLayout.subscribe(recompute);
    return () => {
      ro.disconnect();
      unsub();
    };
  }, [recompute]);

  // 库分隔条拖拽期间隐藏把手：分隔条实时改 DOM 而树松手才写回，把手跟随
  // 必滞后闪烁——按下即藏、抬起恢复（capture 捕获，角把手自身的按下不命中
  // .np-separator 不受影响）
  useEffect(() => {
    const host = layerRef.current?.parentElement;
    if (!host) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest(".np-separator")) setSuppressed(true);
    };
    const onUp = () => setSuppressed(false);
    host.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      host.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  const beginCorner = useCallback(
    (c: CornerRec, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const axisOwners = (m: MergedRec, axis: "x" | "y"): CornerAxisOwner[] => {
        const out: CornerAxisOwner[] = [];
        for (const mem of m.members) {
          const splitId = mem.el.getAttribute("data-split-id");
          const handle = splitId ? handles.get(splitId) : undefined;
          const groupEl = mem.el.closest("[data-group]");
          const sepIndex = Number(mem.el.getAttribute("data-sep-index"));
          if (!splitId || !handle || !groupEl || !Number.isFinite(sepIndex) || sepIndex < 1)
            continue;
          // Panel 元素 id = 树孩子 id 且 DOM 序 = 孩子序（库契约）
          const ids = Array.from(
            groupEl.querySelectorAll(":scope > [data-panel]"),
            (el) => el.id,
          );
          if (ids.length < 2) continue;
          const n = Math.max(ids.length, 1);
          const lay = handle.getLayout();
          const base = ids.map((id) => lay[id] ?? 100 / n);
          const r = groupEl.getBoundingClientRect();
          out.push({
            splitId,
            handle,
            ids,
            base,
            sepIndex,
            origin: axis === "x" ? r.left : r.top,
            span: Math.max(axis === "x" ? r.width : r.height, 1),
          });
        }
        return out;
      };
      const ss: CornerSession = {
        v: axisOwners(c.v, "x"),
        h: axisOwners(c.h, "y"),
      };
      if (!ss.v.length && !ss.h.length) return;
      dragRef.current = ss;
      cornerDragActive = true;
      const applyAxis = (list: CornerAxisOwner[], posPx: number) => {
        for (const o of list) {
          const pair = sepShift(o.base, o.sepIndex, ((posPx - o.origin) / o.span) * 100);
          if (!pair) continue;
          const next = o.base.slice();
          next[o.sepIndex - 1] = pair[0];
          next[o.sepIndex] = pair[1];
          o.handle.setLayout(Object.fromEntries(o.ids.map((id, j) => [id, next[j]])));
        }
      };
      const onMove = (ev: PointerEvent) => {
        const s = dragRef.current;
        if (!s) return;
        applyAxis(s.v, ev.clientX);
        applyAxis(s.h, ev.clientY);
        scheduleRecompute();
      };
      const finish = () => {
        dragRef.current = null;
        cornerDragActive = false;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        // 松手统一写回 store（getLayout = 库 minSize 验证后的真实占比）：
        // 同挤压会话「松手后才写回」口径，拖拽全程零整树重渲染
        const st = useLayout.getState();
        const seen = new Set<string>();
        for (const o of [...ss.v, ...ss.h]) {
          if (seen.has(o.splitId)) continue;
          seen.add(o.splitId);
          const lay = o.handle.getLayout();
          st.setSizes(
            o.splitId,
            o.ids.map((id) => lay[id] ?? 100 / Math.max(o.ids.length, 1)),
          );
        }
        scheduleRecompute();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [handles, scheduleRecompute],
  );

  return (
    <div ref={layerRef} className="np-corner-layer">
      {!suppressed &&
        corners.map((c) => (
          <div
            key={`${c.x}@${c.y}`}
            className="np-pane-corner"
            style={{ left: c.x - 9, top: c.y - 9 }}
            onPointerDown={(e) => beginCorner(c, e)}
          />
        ))}
    </div>
  );
}

export function LayoutView({ node }: { node: LayoutNode }) {
  const handlesRef = useRef<Map<string, GroupImperativeHandle>>(new Map());
  return (
    <GroupHandlesContext.Provider value={handlesRef.current}>
      <NodeView node={node} />
      {node.type === "split" && <CornerLayer handles={handlesRef.current} />}
    </GroupHandlesContext.Provider>
  );
}
