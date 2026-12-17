// 阻尼弹簧积分器（半隐式欧拉 + 子步）：灵动岛展开/收起 morph 的驱动引擎
//（2026-12-17 方案 C「rAF 物理弹簧」定案，用户三案比选）。与 CSS bezier
// 的本质差异：动画中断（收起中再展开）时速度继承、从当前状态续跑，而非
// 从当前值重新出发（bezier 重启感根除）；双轴独立参数给横向近临界、纵向
// 带回弹的果冻感。纯数值无 DOM，配单测。

/** 单轴弹簧状态：p = 位置（0 = 胶囊盒，1 = 卡盒），v = 速度（位置/秒），
 *  t = 目标位置 */
export interface SpringAxis {
  p: number;
  v: number;
  t: number;
}

export interface SpringState {
  x: SpringAxis;
  y: SpringAxis;
}

/** 全零静止弹簧（p = v = t = 0 胶囊态） */
export function makeSpring(): SpringState {
  return { x: { p: 0, v: 0, t: 0 }, y: { p: 0, v: 0, t: 0 } };
}

/** 单帧积分：dt 钳 1/30s 防后台标签回来大步长跳变，4 子步保证稳定性。
 *  返回是否仍活跃（任一轴未收敛到目标）——false 即可停 rAF */
export function springStep(
  s: SpringState,
  kx: number,
  cx: number,
  ky: number,
  cy: number,
  dt: number,
): boolean {
  const h = Math.min(dt, 1 / 30) / 4;
  let active = false;
  const axes = [
    [s.x, kx, cx],
    [s.y, ky, cy],
  ] as const;
  for (const [a, K, C] of axes) {
    for (let i = 0; i < 4; i++) {
      a.v += (K * (a.t - a.p) - C * a.v) * h;
      a.p += a.v * h;
    }
    if (Math.abs(a.t - a.p) > 0.0008 || Math.abs(a.v) > 0.004) active = true;
  }
  return active;
}

/** 重瞄准（中断续速：只改目标，p/v 原样保留） */
export function springRetarget(s: SpringState, t: 0 | 1) {
  s.x.t = t;
  s.y.t = t;
}

/** 瞬置（绕过动画直切终值：fxMotionOk 守卫 false / 收敛复位用） */
export function springReset(s: SpringState, t: 0 | 1) {
  s.x.p = t;
  s.x.v = 0;
  s.x.t = t;
  s.y.p = t;
  s.y.v = 0;
  s.y.t = t;
}
