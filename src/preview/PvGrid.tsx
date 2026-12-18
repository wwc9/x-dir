// 预览界面布局网格（2026-12-18 多窗格预览界面）：LayoutNode 递归渲染器，
// react-resizable-panels 与主窗 LayoutView 同款 API 口径（字符串百分比
// defaultSize、onLayoutChanged 松手写回树、双击分割线均分）；窗格渲染
// PvPane。不搬主窗挤压删除会话（预览格的删除走窗格关闭钮，防误删）。
import { Fragment, useCallback } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";

import type { LayoutNode } from "../lib/layoutTree";
import { usePvGrid } from "./pvGridStore";
import { PvPane } from "./PvPane";

function NodeView({ node }: { node: LayoutNode }) {
  const onLayoutChanged = useCallback(
    (layout: { [panelId: string]: number }) => {
      if (node.type !== "split") return;
      const sizes = node.children.map((c) => layout[c.id] ?? 100 / node.children.length);
      if (
        node.sizes &&
        node.sizes.length === sizes.length &&
        node.sizes.every((s, i) => Math.abs(s - sizes[i]) < 0.01)
      ) {
        return; // 同对齐组回声防循环
      }
      usePvGrid.getState().setSizes(node.id, sizes);
    },
    [node],
  );
  if (node.type === "pane") return <PvPane pane={node} />;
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
              className={`np-separator ${node.dir === "horizontal" ? "np-sep-v" : "np-sep-h"}`}
              onDoubleClick={() =>
                usePvGrid
                  .getState()
                  .setSizes(node.id, node.children.map(() => 100 / node.children.length))
              }
            />
          )}
          <Panel
            id={c.id}
            defaultSize={`${node.sizes?.[i] ?? 100 / node.children.length}`}
            minSize="8%"
          >
            <NodeView node={c} />
          </Panel>
        </Fragment>
      ))}
    </Group>
  );
}

export function PvGrid({ node }: { node: LayoutNode }) {
  return <NodeView node={node} />;
}
