import { describe, expect, it } from "vitest";

import type { FileEntry } from "../ipc";
import { isPrefetchableImage, prefetchNeighbors } from "../pvPrefetch";

const fe = (name: string, isDir = false): FileEntry => ({
  name,
  path: `C:/x/${name}`,
  isDir,
  size: 0,
  mtimeMs: 0,
  ctimeMs: 0,
  attrs: { hidden: false, system: false, readonly: false, cloudState: null, occupied: null, shared: false },
  py: null,
});

describe("pvPrefetch（相邻图片预取资格）", () => {
  it("原生可解码图片可预取（大小写扩展名不敏感）", () => {
    for (const n of ["a.png", "b.JPG", "c.jpeg", "d.webp", "e.gif", "f.avif", "g.bmp"])
      expect(isPrefetchableImage(fe(n))).toBe(true);
  });

  it("TIFF 走 Rust 解码通道，不预取", () => {
    expect(isPrefetchableImage(fe("a.tif"))).toBe(false);
    expect(isPrefetchableImage(fe("a.TIFF"))).toBe(false);
  });

  it("文件夹 / 非图片 / 未知扩展名不预取", () => {
    expect(isPrefetchableImage(fe("dir", true))).toBe(false);
    expect(isPrefetchableImage(fe("a.pdf"))).toBe(false);
    expect(isPrefetchableImage(fe("a.txt"))).toBe(false);
    expect(isPrefetchableImage(fe("noext"))).toBe(false);
  });

  it("单条目队列无邻居：不触发任何取数", () => {
    // jsdom 无真实加载：这里只锁「length ≤ 1 直接返回」的守卫（不碰 Image）
    expect(() => prefetchNeighbors([fe("only.png")], 0)).not.toThrow();
    expect(() => prefetchNeighbors([], 0)).not.toThrow();
  });
});
