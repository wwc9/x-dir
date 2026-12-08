import { Fragment, useCallback, useEffect, useRef } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";

import {
  SQUEEZE_ARM_PX,
  SQUEEZE_NEAR_MIN_PCT,
  paneIds,
  squeezeVictimIndex,
  type LayoutNode,
  type SplitNode,
} from "../lib/layoutTree";
import { useLayout } from "../stores/layout";
import { useUi } from "../stores/ui";
import { Pane } from "./Pane";

/** 挤压会话态：x/y = 按下起点，sign = 臂展方向（沿轴位移符号），armPos =
 *  进入待移除态时的位移（此后同向满 SQUEEZE_ARM_PX 提交移除） */
interface SqueezeSession {
  dir: "horizontal" | "vertical";
  sepIndex: number;
  childCount: number;
  groupEl: HTMLElement;
  x: number;
  y: number;
  sign: number;
  armed: boolean;
  armPos: number;
  victimId: string | null;
}

function NodeView({ node }: { node: LayoutNode }) {
  const onLayoutChanged = useCallback(
    (layout: { [panelId: string]: number }) => {
      if (node.type !== "split") return;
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
  //    close（库自身把 Panel 钳在 minSize 8%，越过即用户在明确要求消失）；
  //    反向回拖解除臂展态。实时占比读 DOM（树内 sizes 拖拽中不更新）──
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
        squeezeRef.current = null;
        return;
      }
      const child = split.children[idx];
      if (child.type !== "pane") {
        squeezeRef.current = null; // 非叶邻居（嵌套组）不参与移除
        return;
      }
      const sign = delta > 0 ? 1 : -1;
      // 反向回拖 = 放弃移除意图，解除臂展态重新按占比判定
      if (ss.armed && sign !== ss.sign) {
        ss.armed = false;
        ss.victimId = null;
        ss.sign = 0;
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
        }
        return;
      }
      if (Math.abs(delta - ss.armPos) >= SQUEEZE_ARM_PX) {
        const victim = ss.victimId;
        squeezeRef.current = null; // 先清会话：close 重排树后旧 DOM 全部失效
        if (!victim) return;
        // 消失动效（2026-12-08 用户需求「挤压消失时增加消失动效」）：先播
        // np-pane-exit 退场（淡出+微缩放 0.24s），播毕延时提交 close 从树中
        // 移除；等待期间窗格若已被其他路径关闭则守卫跳过。动效关（nofx-anim）
        // /系统减动效时立即移除不等待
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
      }
    };
    const finish = () => {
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
      onLayoutChanged={onLayoutChanged}
    >
      {node.children.map((c, i) => (
        <Fragment key={c.id}>
          {i > 0 && (
            <Separator
              className={`np-separator ${
                node.dir === "horizontal" ? "np-sep-v" : "np-sep-h"
              }`}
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
            defaultSize={node.sizes?.[i] ?? 100 / node.children.length}
            minSize={8}
          >
            <NodeView node={c} />
          </Panel>
        </Fragment>
      ))}
    </Group>
  );
}

export function LayoutView({ node }: { node: LayoutNode }) {
  return <NodeView node={node} />;
}
