import { describe, expect, it } from "vitest";

import { DOCX_RENDER_MAX_BYTES, useDocxRenderer } from "../docxRenderer";
import type { FileEntry } from "../ipc";

const fe = (name: string, size = 1024, isDir = false): FileEntry => ({
  name,
  path: `C:/x/${name}`,
  isDir,
  size,
  mtimeMs: 0,
  ctimeMs: 0,
  attrs: { hidden: false, system: false, readonly: false, cloudState: null, occupied: null, shared: false },
  py: null,
});

describe("docxRenderer（docx 高保真渲染器适用判定）", () => {
  it("docx / docm 走浏览器内渲染（扩展名大小写不敏感）", () => {
    expect(useDocxRenderer(fe("报告.docx"))).toBe(true);
    expect(useDocxRenderer(fe("a.DOCX"))).toBe(true);
    expect(useDocxRenderer(fe("b.docm"))).toBe(true);
  });

  it("其余 officeDoc 类型与文件夹不走（保持 Rust 文本抽取）", () => {
    for (const n of ["a.doc", "a.odt", "a.rtf", "a.wps", "a.pdf", "a.xlsx"]) expect(useDocxRenderer(fe(n))).toBe(false);
    expect(useDocxRenderer(fe("dir.docx", 10, true))).toBe(false);
  });

  it("体积上限：恰好等于上限仍可渲染，超 1 字节回落文本抽取", () => {
    expect(useDocxRenderer(fe("big.docx", DOCX_RENDER_MAX_BYTES))).toBe(true);
    expect(useDocxRenderer(fe("big.docx", DOCX_RENDER_MAX_BYTES + 1))).toBe(false);
  });
});
