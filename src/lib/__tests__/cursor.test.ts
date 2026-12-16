// 鼠标位置追踪（lib/cursor）：Ctrl+K 功能库「跟随鼠标」锚位数据源——
// mousemove/mousedown 更新、未移动过返回 null（纯键盘回落窗格锚位的依据）
import { afterEach, describe, expect, it, vi } from "vitest";

import { initCursorTracking, lastMousePos, resetCursorForTests } from "../cursor";

type Listener = (e: { clientX: number; clientY: number }) => void;

function install(): Map<string, Listener> {
  const listeners = new Map<string, Listener>();
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
  });
  return listeners;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetCursorForTests();
});

describe("cursor 追踪", () => {
  it("mousemove / mousedown 更新最近位置", () => {
    const listeners = install();
    initCursorTracking();
    listeners.get("mousemove")!({ clientX: 321, clientY: 123 });
    expect(lastMousePos()).toEqual({ x: 321, y: 123 });
    listeners.get("mousedown")!({ clientX: 5, clientY: 6 });
    expect(lastMousePos()).toEqual({ x: 5, y: 6 });
  });

  it("从未移动过返回 null（纯键盘用户回落窗格锚位）", () => {
    install();
    initCursorTracking();
    expect(lastMousePos()).toBeNull();
  });
});
