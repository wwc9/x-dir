// docx 高保真渲染器适用判定（纯函数，配 vitest）
// 2026-12-29：docx / docm 走浏览器内 docx-preview 还原版式；其余 officeDoc（odt /
// rtf / wps）与超限文件走 Rust 文本抽取的结构化块模型

import { extOf } from "./fileIcons";
import type { FileEntry } from "./ipc";

/** 走浏览器内渲染的体积上限：JSZip 在 WebView 内整包解压，超大包占内存——超限
 *  回落 Rust 文本抽取（流式解压 + 字符封顶） */
export const DOCX_RENDER_MAX_BYTES = 50 * 1024 * 1024;

export function useDocxRenderer(entry: FileEntry): boolean {
  if (entry.isDir) return false;
  const ext = extOf(entry.name);
  return (ext === "docx" || ext === "docm") && entry.size <= DOCX_RENDER_MAX_BYTES;
}
