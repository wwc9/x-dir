// 右键菜单视口钳制（lib/contextMenu.clampMenuPos）：尺寸为渲染后实测值，
// 落点四周保底 edge 边距收回视口内。回归锚点 = 2026-12-04 用户实拍反馈
// 「右键菜单过长时顶部看不到」——旧实现按 items.length × 行高估高，长定制
// 菜单估高超视口时 y 被钳成负数、菜单头部整段飞出窗顶。
import { describe, expect, it } from "vitest";

import { clampMenuPos } from "../contextMenu";

const E = 24; // DENSITY.menuEdge

describe("clampMenuPos", () => {
  it("视口内放得下时原样锚定光标", () => {
    expect(clampMenuPos(300, 200, 220, 300, 1920, 1080, E)).toEqual({ x: 300, y: 200 });
  });

  it("右溢出回推（右缘留 edge 边距）", () => {
    expect(clampMenuPos(1800, 200, 220, 300, 1920, 1080, E).x).toBe(1920 - 220 - 24);
  });

  it("下溢出上移（底缘留 edge 边距）", () => {
    expect(clampMenuPos(300, 900, 220, 300, 1920, 1080, E).y).toBe(1080 - 300 - 24);
  });

  it("超高菜单钳到上缘（回归：旧估高钳出负 y 飞出窗顶）", () => {
    // h=2000 远超 vh=800：菜单高度由调用方 max-height 限高滚动，落点贴上缘
    const { y } = clampMenuPos(400, 700, 220, 2000, 1000, 800, E);
    expect(y).toBe(E);
    expect(y).toBeGreaterThanOrEqual(0);
  });

  it("锚点过近左/上缘时钳入 edge 边距内", () => {
    expect(clampMenuPos(5, 5, 220, 300, 1920, 1080, E)).toEqual({ x: E, y: E });
  });

  it("窄视口极端尺寸也不产生负落点", () => {
    const { x, y } = clampMenuPos(0, 0, 500, 900, 500, 900, E);
    expect(x).toBe(E);
    expect(y).toBe(E);
  });
});
