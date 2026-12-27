// shot-session-end 只收自己那一场（2026-12-27 就地重拍被迟到收场事件杀掉的事故）
import { describe, expect, it } from "vitest";

import { endAppliesTo } from "../session";

describe("endAppliesTo（收场事件是否卸载当前会话）", () => {
  it("普通收场：事件 seq = 当前会话 seq → 卸载", () => {
    expect(endAppliesTo({ seq: 100 }, 100)).toBe(true);
  });

  it("就地重拍：迟到的旧场收场（seq 更小）→ 新会话保留", () => {
    expect(endAppliesTo({ seq: 101 }, 100)).toBe(false);
  });

  it("当前会话比事件旧（不应出现的乱序）→ 仍卸载，不让僵死会话滞留", () => {
    expect(endAppliesTo({ seq: 99 }, 100)).toBe(true);
  });

  it("没有会话时收到收场 → 结果仍为空", () => {
    expect(endAppliesTo(null, 100)).toBe(true);
    expect(endAppliesTo(null, undefined)).toBe(true);
  });

  it("载荷缺 seq（旧版无载荷事件）→ 无条件卸载", () => {
    expect(endAppliesTo({ seq: 100 }, undefined)).toBe(true);
  });
});
