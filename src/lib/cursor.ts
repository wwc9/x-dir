// 最近鼠标位置（客户端坐标）：Ctrl+K 功能库面板「跟随鼠标」锚位（2026-12-16
// 用户需求）。passive 监听只写模块级变量，零重渲染成本；mousemove 覆盖移动、
// mousedown 兜底触屏/无 hover 场景。initCursorTracking 在 App 挂载时调用一次。
let mx = 0;
let my = 0;

export function initCursorTracking(): void {
  window.addEventListener(
    "mousemove",
    (e) => {
      mx = e.clientX;
      my = e.clientY;
    },
    { passive: true },
  );
  window.addEventListener(
    "mousedown",
    (e) => {
      mx = e.clientX;
      my = e.clientY;
    },
    { passive: true },
  );
}

/** 最近一次鼠标客户端坐标；从未移动过（纯键盘用户）返回 null——调用方回落
 *  窗格锚位，面板不莫名出现在屏幕左上角 */
export function lastMousePos(): { x: number; y: number } | null {
  return mx === 0 && my === 0 ? null : { x: mx, y: my };
}

/** 测试复位：模块级坐标跨用例残留会污染「未移动返回 null」断言 */
export function resetCursorForTests(): void {
  mx = 0;
  my = 0;
}
