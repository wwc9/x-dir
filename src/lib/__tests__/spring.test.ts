// lib/spring 单测：收敛性 / 双向 / 中断速度继承 / 过冲有界 / 大 dt 稳定。
// 岛 morph 手感由这几条物理性质锁定（方案 C 定案，2026-12-17）。
import { describe, expect, it } from "vitest";
import {
  makeSpring,
  springReset,
  springRetarget,
  springStep,
} from "../spring";

// IslandPill 同款参数（横向近临界 / 纵向带回弹）
const KX = 110,
  CX = 17,
  KY = 170,
  CY = 19;

/** 以固定 60fps 步进 n 帧，返回末帧活跃态 */
function run(s: ReturnType<typeof makeSpring>, frames: number, dt = 1 / 60) {
  let active = false;
  for (let i = 0; i < frames; i++)
    active = springStep(s, KX, CX, KY, CY, dt);
  return active;
}

describe("lib/spring", () => {
  it("从 0 展开到 1 后收敛（双向）", () => {
    const s = makeSpring();
    springRetarget(s, 1);
    expect(run(s, 600)).toBe(false); // ≤10s 必收敛，继续步进恒 false
    expect(s.x.p).toBeCloseTo(1, 2);
    expect(s.y.p).toBeCloseTo(1, 2);
    springRetarget(s, 0);
    run(s, 600);
    expect(s.x.p).toBeCloseTo(0, 2);
    expect(s.y.p).toBeCloseTo(0, 2);
  });

  it("纵向轴轻过冲（果冻感）且有界，横向过冲显著更小", () => {
    const s = makeSpring();
    springRetarget(s, 1);
    let maxY = 0;
    let maxX = 0;
    for (let i = 0; i < 240; i++) {
      springStep(s, KX, CX, KY, CY, 1 / 60);
      maxY = Math.max(maxY, s.y.p);
      maxX = Math.max(maxX, s.x.p);
    }
    expect(maxY).toBeGreaterThan(1.01); // 纵向确有过冲（带回弹，ζ≈0.73 → ~3.5%）
    expect(maxY).toBeLessThan(1.15); // 过冲有界（不甩穿）
    expect(maxX).toBeLessThan(1.05); // 横向近临界（ζ≈0.81 → ~1.3%）
    expect(maxX).toBeLessThan(maxY); // 果冻感：纵向回弹强于横向
  });

  it("中断续速：中途反向从当前状态续跑，与瞬置速度归零的轨迹不同", () => {
    const a = makeSpring();
    springRetarget(a, 1);
    run(a, 12); // 展开到中途
    expect(a.y.p).toBeGreaterThan(0.05);
    springRetarget(a, 0); // 中途收起：p/v 保留
    run(a, 600);
    expect(a.y.p).toBeCloseTo(0, 2);

    // 同一中断时刻的两组状态：c 速度继承续跑；d 同位置但速度归零（bezier
    // 重启的等价物）——此后 40 帧轨迹必然分叉
    const c = makeSpring();
    springRetarget(c, 1);
    run(c, 12);
    const midP = c.y.p;
    const midV = c.y.v;
    const d = makeSpring();
    d.y.p = midP;
    d.x.p = c.x.p;
    springRetarget(c, 0);
    springRetarget(d, 0);
    expect(midV).not.toBe(0);
    let differs = false;
    for (let i = 0; i < 40; i++) {
      springStep(c, KX, CX, KY, CY, 1 / 60);
      springStep(d, KX, CX, KY, CY, 1 / 60);
      if (Math.abs(c.y.p - d.y.p) > 1e-4) differs = true;
    }
    expect(differs).toBe(true); // 速度继承 ≠ 从头重跑
  });

  it("大 dt 被钳制不爆炸", () => {
    const s = makeSpring();
    springRetarget(s, 1);
    for (let i = 0; i < 10; i++) springStep(s, KX, CX, KY, CY, 10); // 后台标签回来
    expect(Math.abs(s.x.p)).toBeLessThan(10);
    expect(Math.abs(s.y.p)).toBeLessThan(10);
    run(s, 600);
    expect(s.y.p).toBeCloseTo(1, 2);
  });

  it("springReset 瞬置清速度", () => {
    const s = makeSpring();
    springRetarget(s, 1);
    run(s, 30);
    springReset(s, 0);
    expect(s.x.p).toBe(0);
    expect(s.x.v).toBe(0);
    expect(s.y.p).toBe(0);
    run(s, 60);
    expect(s.y.p).toBe(0); // 停在目标不再运动
  });
});
