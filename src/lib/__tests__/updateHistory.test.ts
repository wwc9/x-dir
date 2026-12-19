// 更新历史数据与致谢拆分（设置 → 更新历史）：数据源为生成物
// （tools/gen-update-history.mjs），此处锁定数据健全性与致谢标注拆分行为——
// 条目内「（感谢@名字）」/(Thanks @名字) 由渲染端以主题色单独标记；
// notes = { zh, en } 双语行，随界面语言选择（2026-12-07 用户需求）。
import { describe, expect, it } from "vitest";
import { UPDATE_HISTORY, splitNoteCredit, splitNoteHeadDesc } from "../updateHistory";

describe("updateHistory 数据", () => {
  it("版本新在前且互相不重复（结构性断言，不锁死首版——发布流水线重跑生成器后首版随版本推进）", () => {
    const cmp = (a: string, b: string): number => {
      const [ax, ay, az] = a.slice(1).split(".").map(Number);
      const [bx, by, bz] = b.slice(1).split(".").map(Number);
      return ax - bx || ay - by || az - bz;
    };
    expect(UPDATE_HISTORY.length).toBeGreaterThan(0);
    for (let i = 1; i < UPDATE_HISTORY.length; i++) {
      expect(UPDATE_HISTORY[i - 1].version).not.toBe(UPDATE_HISTORY[i].version);
      // 新在前：前条版本号必须 ≥ 后条
      expect(
        cmp(UPDATE_HISTORY[i - 1].version, UPDATE_HISTORY[i].version),
        `版本序倒置：${UPDATE_HISTORY[i - 1].version} → ${UPDATE_HISTORY[i].version}`,
      ).toBeGreaterThanOrEqual(0);
    }
  });

  it("每版本字段齐备：日期格式 + 双语 notes 均非空", () => {
    for (const v of UPDATE_HISTORY) {
      expect(v.version).toMatch(/^v\d+\.\d+\.\d+$/);
      expect(v.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(v.notes.length).toBeGreaterThan(0);
      for (const n of v.notes) {
        expect(n.zh.trim()).not.toBe("");
        expect(n.en.trim()).not.toBe("");
      }
    }
  });

  it("版本简介 summary（2026-12-19 全历史补齐）：全部版本携带且双语非空", () => {
    expect(UPDATE_HISTORY.length).toBeGreaterThan(0);
    for (const v of UPDATE_HISTORY) {
      const s = v.summary;
      expect(s, `${v.version} 缺版本简介`).toBeDefined();
      if (!s) continue; // 仅供 tsc 收窄；运行时缺字段已被上行断言拦截
      expect(s.zh.trim()).not.toBe("");
      expect(s.en.trim()).not.toBe("");
    }
  });

  it("EN 行语言口径：分类前缀英文，早期版本摘要为英文专行", () => {
    for (const n of UPDATE_HISTORY.flatMap((v) => v.notes)) {
      expect(
        /^✨ Added |^⚡ Improved |^🐛 Fixed |^Early releases /.test(n.en),
        `EN 行缺英文口径：${n.en.slice(0, 40)}`,
      ).toBe(true);
    }
  });
});

describe("splitNoteCredit 致谢拆分", () => {
  it("无致谢：原样返回单段非致谢", () => {
    expect(splitNoteCredit("✨ 新增 功能A —— 描述")).toEqual([
      { text: "✨ 新增 功能A —— 描述", credit: false },
    ]);
  });

  it("中文致谢：标题与描述之间的（感谢@名字）拆为致谢段", () => {
    expect(splitNoteCredit("✨ 新增 功能X（感谢@雪之下 路漫漫） —— 描述文本")).toEqual([
      { text: "✨ 新增 功能X", credit: false },
      { text: "（感谢@雪之下 路漫漫）", credit: true },
      { text: " —— 描述文本", credit: false },
    ]);
  });

  it("英文致谢：(Thanks @名字) 同样拆为致谢段", () => {
    expect(splitNoteCredit("✨ Added Feature X (Thanks @Yo) — desc")).toEqual([
      { text: "✨ Added Feature X ", credit: false },
      { text: "(Thanks @Yo)", credit: true },
      { text: " — desc", credit: false },
    ]);
  });

  it("多个致谢全部拆出，拼接后与原文逐字一致", () => {
    const note = "标题甲（感谢@a）中段（感谢@b c）尾段";
    const parts = splitNoteCredit(note);
    expect(parts.filter((p) => p.credit)).toHaveLength(2);
    expect(parts.map((p) => p.text).join("")).toBe(note);
  });

  it("空串兜底：返回单个空段", () => {
    expect(splitNoteCredit("")).toEqual([{ text: "", credit: false }]);
  });
});

describe("splitNoteHeadDesc 标题/描述拆行", () => {
  it("中文条目按「——」拆分", () => {
    expect(splitNoteHeadDesc("✨ 新增 功能X（感谢@a） —— 描述文本")).toEqual({
      head: "✨ 新增 功能X（感谢@a）",
      desc: "描述文本",
    });
  });

  it("英文条目按「— 」拆分", () => {
    expect(splitNoteHeadDesc("✨ Added Feature X (Thanks @Yo) — desc text")).toEqual({
      head: "✨ Added Feature X (Thanks @Yo)",
      desc: "desc text",
    });
  });

  it("无分隔符：整条作为标题，描述为空", () => {
    expect(splitNoteHeadDesc("早期版本")).toEqual({ head: "早期版本", desc: "" });
  });
});
