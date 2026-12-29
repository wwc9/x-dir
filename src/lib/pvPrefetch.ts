// 预览相邻图片预取（2026-12-29 预览性能批）：图库目录里 ↑↓ / 上一张下一张连看时，
// 下一张总要现取现解。宿主在当前条目变化时把「将要看的」图片条目交来，这里用
// Image 预先取数解码并留引用（Chromium 内存缓存按 URL 复用——真正渲染时同 URL
// 的 <img> 直接命中，免一次 asset protocol 取数与解码等待）。LRU 上限
// PREFETCH_MAX 张，超出即放掉最旧引用——不囤整目录位图（性能铁律 2「缓存有
// 上限」）。仅 WebView2 原生可解码的图片格式；TIFF 走 Rust 解码通道不在此列。

import { convertFileSrc } from "@tauri-apps/api/core";

import { extOf } from "./fileIcons";
import type { FileEntry } from "./ipc";
import { previewKind } from "./previewKind";

const PREFETCH_MAX = 4;
const cache = new Map<string, HTMLImageElement>();

/** 能否预取：原生可解码的图片文件（TIFF 除外） */
export function isPrefetchableImage(entry: FileEntry): boolean {
  if (entry.isDir || previewKind(entry.name) !== "image") return false;
  const ext = extOf(entry.name);
  return ext !== "tif" && ext !== "tiff";
}

/** 预取若干图片条目（LRU 留引用；非图片条目忽略） */
export function prefetchPreviewImages(entries: (FileEntry | null | undefined)[]): void {
  for (const en of entries) {
    if (!en || !isPrefetchableImage(en)) continue;
    // 已在缓存：挪到队尾刷新 LRU 序
    const hit = cache.get(en.path);
    if (hit) {
      cache.delete(en.path);
      cache.set(en.path, hit);
      continue;
    }
    const img = new Image();
    img.decoding = "async";
    img.src = convertFileSrc(en.path);
    cache.set(en.path, img);
  }
  while (cache.size > PREFETCH_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** 预取队列中 index 位的前后邻居（循环语义与快速预览 ↑↓ 一致） */
export function prefetchNeighbors(queue: FileEntry[], index: number): void {
  const n = queue.length;
  if (n <= 1) return;
  prefetchPreviewImages([queue[(index + 1) % n], queue[(index - 1 + n) % n]]);
}
