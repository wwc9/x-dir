import { beforeEach, describe, expect, it } from "vitest";

import { useClipboard } from "../clipboard";

/** clearIfCut（2026-12-10 用户需求「刷新后把剪切变淡的条目恢复正常颜色」）：
 *  仅 cut 模式清空（连系统剪贴板——api.clearClipboard 在 node 下 reject 被
 *  store 内 .catch 吞掉，断言只看 store 状态）；copy 与空态不受扰 */
describe("clipboard.clearIfCut", () => {
  beforeEach(() => {
    useClipboard.setState({ clip: null });
  });

  it("cut 模式：清空为无剪贴板", () => {
    useClipboard.getState().set("cut", ["E:\\a\\x.txt"]);
    expect(useClipboard.getState().clip?.mode).toBe("cut");
    useClipboard.getState().clearIfCut();
    expect(useClipboard.getState().clip).toBeNull();
  });

  it("copy 模式：不受扰", () => {
    useClipboard.getState().set("copy", ["E:\\a\\x.txt"]);
    useClipboard.getState().clearIfCut();
    expect(useClipboard.getState().clip?.mode).toBe("copy");
    expect(useClipboard.getState().clip?.paths).toEqual(["E:\\a\\x.txt"]);
  });

  it("空剪贴板：no-op", () => {
    useClipboard.getState().clearIfCut();
    expect(useClipboard.getState().clip).toBeNull();
  });
});
