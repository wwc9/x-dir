// 截图会话事件判定（纯函数，供 boot.tsx 与 vitest）。
import type { ShotBoot } from "./ShotOverlay";

/** `shot-session-end` 是否应卸载当前会话：收场只作用于不比当前会话新的场。
 *
 *  载荷 seq = 要收的那一场（Rust `end_session` 记下当时的会话序号，80ms 后发出）。
 *  就地重拍（会话中再按热键）时 Rust 先收旧场、再下发新场——静屏快路径下捕获
 *  仅几毫秒，新会话事件 ~45ms 即达，早于旧场 80ms 的延迟收场事件；无条件卸载
 *  会把刚重拍的新会话杀掉（2026-12-27 v0.10.0 私包验收：覆盖层闪没 → 5s 看门狗
 *  连记「未就绪」→ 误销毁覆盖窗）。载荷缺 seq（旧版事件）= 无条件收场。 */
export function endAppliesTo(
  cur: Pick<ShotBoot, "seq"> | null,
  endSeq: number | undefined,
): boolean {
  if (!cur) return true;
  return endSeq === undefined || endSeq >= cur.seq;
}
