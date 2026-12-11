// shell overlay 角标「挨个问」的前端缓存（铁律 3：只请求可见行）。本表存
// 处理器角标图（一次/会话）与逐路径角标身份；真正的重活（注册表枚举/
// COM 询问/图标提取与拉黑护栏）在 Rust 端。null 是合法结果（无人认领），
// 与 icons 的 miss 负缓存语义不同——不设复活重试。已知角标在换目录数据
// 到达时强制重问（revalidateBadges），滚动窗口走去重增量（requestBadges）。

import { create } from "zustand";

import { api, type OverlayBadge } from "../lib/ipc";

/** 前端侧表上限（超限整批清空；Rust 端另有护栏） */
const BADGES_MAX = 600;
/** 单次批量请求上限（对齐可见行窗口 + overscan） */
const BATCH_MAX = 48;
/** 合并抖动窗口：快速滚动时合并为一次 IPC */
const FLUSH_MS = 60;

interface OverlaysStore {
  /** 处理器 id → 32×32 角标图（data URL；提取失败的处理器无键） */
  handlers: Record<string, string>;
  /** 处理器角标图已拉取过（一次/会话） */
  handlersLoaded: boolean;
  /** path → 询问结果（overlay = 角标处理器 id | null；states = 状态列
   *  组合徽章）。未问过的路径无键 */
  badges: Record<string, OverlayBadge>;
  /** 可见窗口增量请求：跳过已问过的路径（滚动防抖去重） */
  requestBadges(paths: string[], immediate?: boolean): void;
  /** 强制重问（换目录数据到达时）：已知角标也重问——占用/同步/共享态
   *  随客户端变化， Explorer 同款「视图出现即现问」新鲜度 */
  revalidateBadges(paths: string[]): void;
  /** 处理器角标图拉取（一次/会话，重复调用幂等） */
  ensureHandlers(): void;
}

const pending = new Set<string>();
let timer: number | undefined;
let handlersRequested = false;

function flush() {
  const batch = [...pending].slice(0, BATCH_MAX);
  for (const p of batch) pending.delete(p);
  if (!batch.length) return;
    api
    .getOverlayBadges(batch)
    .then((list) => {
      const s = useOverlays.getState();
      const merged = { ...s.badges };
      for (const b of list) merged[b.path] = b;
      const keys = Object.keys(merged);
      if (keys.length > BADGES_MAX) {
        for (const k of keys.slice(0, keys.length - BADGES_MAX)) delete merged[k];
      }
      useOverlays.setState({ badges: merged });
    })
    .catch(() => undefined)
    .finally(() => {
      if (pending.size) {
        window.clearTimeout(timer);
        timer = window.setTimeout(flush, FLUSH_MS);
      }
    });
}

function schedule(paths: string[], force: boolean, immediate: boolean) {
  const known = useOverlays.getState().badges;
  for (const p of paths) {
    if (pending.has(p)) continue;
    if (!force && p in known) continue;
    pending.add(p);
  }
  if (immediate) {
    window.clearTimeout(timer);
    flush();
    return;
  }
  window.clearTimeout(timer);
  timer = window.setTimeout(flush, FLUSH_MS);
}

export const useOverlays = create<OverlaysStore>()(() => ({
  handlers: {},
  handlersLoaded: false,
  badges: {},

  requestBadges(paths, immediate = false) {
    schedule(paths, false, immediate);
  },

  revalidateBadges(paths) {
    schedule(paths, true, true);
  },

  ensureHandlers() {
    if (handlersRequested) return;
    handlersRequested = true;
    api
      .getOverlayHandlers()
      .then((hs) => {
        const handlers: Record<string, string> = {};
        for (const h of hs) if (h.png) handlers[h.id] = h.png;
        useOverlays.setState({ handlers, handlersLoaded: true });
      })
      .catch(() => {
        handlersRequested = false;
      });
  },
}));
