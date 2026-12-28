import { describe, expect, it } from "vitest";

import type { FileEntry } from "../ipc";
import {
  DEFAULT_RESULT_SORT,
  EMPTY_STREAM,
  GS_MAX_OPTIONS,
  anchorIndexOf,
  applyBatch,
  backendSortOf,
  composeTypeFilterQuery,
  focusIndexOf,
  GSEARCH_TYPE_PRESETS,
  highlightParts,
  isTraversalTruncated,
  naturalCompare,
  nextGlobalSearchReq,
  nextPaneSearchReq,
  nextSort,
  pathIndexOf,
  pinyinHighlightRange,
  pushSearchHistory,
  rangeOf,
  sanitizeGsMax,
  sanitizeGsType,
  sanitizeResultSort,
  sortResults,
} from "../searchStream";

function entry(partial: Partial<FileEntry>): FileEntry {
  return {
    name: "a.txt",
    path: "C:\\a.txt",
    isDir: false,
    size: 1,
    mtimeMs: 1000,
    ctimeMs: 0,
    attrs: { hidden: false, system: false, readonly: false, shared: false },
    py: null,
    ...partial,
  };
}

describe("reqId", () => {
  it("每次取号唯一递增", () => {
    const a = nextGlobalSearchReq();
    const b = nextPaneSearchReq("pane-a");
    const c = nextPaneSearchReq("pane-a");
    expect(new Set([a, b, c]).size).toBe(3);
  });
});

describe("applyBatch", () => {
  const mk = (reqId: number, names: string[], scanned: number) => ({
    reqId,
    entries: names.map((n) => entry({ name: n, path: `C:\\${n}` })),
    scanned,
  });

  it("累积归属当前请求的批次并更新 scanned", () => {
    let st = EMPTY_STREAM;
    st = applyBatch(st, mk(3, ["a", "b"], 100), 3);
    st = applyBatch(st, mk(3, ["c"], 150), 3);
    expect(st.entries.map((e) => e.name)).toEqual(["a", "b", "c"]);
    expect(st.scanned).toBe(150);
  });

  it("丢弃过期请求批次（不污染本窗格流）", () => {
    let st = EMPTY_STREAM;
    st = applyBatch(st, mk(3, ["a"], 10), 3);
    st = applyBatch(st, mk(9, ["x"], 999), 3);
    expect(st.entries.map((e) => e.name)).toEqual(["a"]);
    expect(st.scanned).toBe(10);
    // 无活跃请求时全部丢弃
    expect(applyBatch(st, mk(3, ["y"], 1), null).entries).toHaveLength(1);
  });
});

describe("naturalCompare", () => {
  it("数字按值比较", () => {
    expect(naturalCompare("a2", "a10")).toBeLessThan(0);
    expect(naturalCompare("a10", "a2")).toBeGreaterThan(0);
    expect(naturalCompare("A2", "a2")).toBe(0);
  });
  it("多段数字", () => {
    expect(naturalCompare("v1.2", "v1.10")).toBeLessThan(0);
    expect(naturalCompare("2026-1-2", "2026-1-10")).toBeLessThan(0);
  });
  it("中文按拼音序（对齐窗格 StrCmpLogicalW 中文系统；旧码点序「参数」排在「报表」前）", () => {
    expect(naturalCompare("安装包", "报表汇总")).toBeLessThan(0);
    expect(naturalCompare("报表汇总", "安装包")).toBeGreaterThan(0);
    expect(naturalCompare("图片文件", "文本文件")).toBeLessThan(0); // tu < wen
    expect(naturalCompare("配置", "拼图")).toBeLessThan(0); // pei < pin
  });
  it("西文段恒在中文段前（资源管理器口径；Intl zh 裸用会把汉字排在拉丁前）", () => {
    expect(naturalCompare("abc.txt", "安装包.txt")).toBeLessThan(0);
    expect(naturalCompare("PDF 文档", "图片文件")).toBeLessThan(0);
    expect(naturalCompare("v1.2版", "v1.2b")).toBeGreaterThan(0); // 段级分流：b 在 版 前
  });
});

describe("isTraversalTruncated", () => {
  it("仅遍历引擎的截断算「没扫完」；索引截断 / 未截断 / 空结果都不算", () => {
    expect(isTraversalTruncated({ engine: "scan", truncated: true })).toBe(true);
    expect(isTraversalTruncated({ engine: "scan", truncated: false })).toBe(false);
    expect(isTraversalTruncated({ engine: "index", truncated: true })).toBe(false);
    expect(isTraversalTruncated(null)).toBe(false);
    expect(isTraversalTruncated(undefined)).toBe(false);
  });
});

describe("后端真排序与持久化守卫（2026-12-28 第三批）", () => {
  it("backendSortOf：size/mtime 下发请求序，name/path/type 返回 null（客户端即全序）", () => {
    expect(backendSortOf({ key: "size", dir: "desc" })).toEqual({ key: "size", dir: "desc" });
    expect(backendSortOf({ key: "mtime", dir: "asc" })).toEqual({ key: "mtime", dir: "asc" });
    expect(backendSortOf({ key: "name", dir: "asc" })).toBeNull();
    expect(backendSortOf({ key: "path", dir: "desc" })).toBeNull();
    expect(backendSortOf({ key: "type", dir: "asc" })).toBeNull();
  });
  it("sanitizeGsMax：合法档原样，非法回落 500", () => {
    expect(sanitizeGsMax(2000)).toBe(2000);
    expect(sanitizeGsMax(5000)).toBe(5000);
    for (const bad of [undefined, null, 0, 999, 10000, "2000", NaN]) {
      expect(sanitizeGsMax(bad)).toBe(500);
    }
    expect(GS_MAX_OPTIONS).toEqual([500, 2000, 5000]);
  });
  it("sanitizeGsType：SEARCH_TYPE_OPTIONS 里的键原样，其余回落 all", () => {
    expect(sanitizeGsType("docs")).toBe("docs");
    expect(sanitizeGsType("files")).toBe("files");
    for (const bad of [undefined, null, "", "nope", 3]) {
      expect(sanitizeGsType(bad)).toBe("all");
    }
    // 键集与选项表一致（单一来源）
    const keys = ["all", "files", "dirs", ...GSEARCH_TYPE_PRESETS.filter((p) => p.exts).map((p) => p.key)];
    for (const k of keys) expect(sanitizeGsType(k)).toBe(k);
  });
});

describe("sortResults", () => {
  const files = [
    entry({ name: "b10.txt", path: "C:\\z\\b10.txt", mtimeMs: 300 }),
    entry({ name: "b2.txt", path: "C:\\a\\b2.txt", mtimeMs: 100 }),
    entry({ name: "目录", path: "C:\\dir", isDir: true, mtimeMs: 50 }),
  ];
  it("名称自然序 + 文件夹恒在前", () => {
    const out = sortResults(files, "name");
    expect(out[0].isDir).toBe(true);
    expect(out.slice(1).map((e) => e.name)).toEqual(["b2.txt", "b10.txt"]);
  });
  it("路径序", () => {
    const out = sortResults(files.filter((f) => !f.isDir), "path");
    expect(out.map((e) => e.name)).toEqual(["b2.txt", "b10.txt"]);
  });
  it("时间序", () => {
    const out = sortResults(files.filter((f) => !f.isDir), "mtime");
    expect(out.map((e) => e.mtimeMs)).toEqual([100, 300]);
  });
  it("大小序", () => {
    const files = [
      entry({ name: "big.bin", size: 900 }),
      entry({ name: "small.bin", size: 2 }),
    ];
    const out = sortResults(files, "size");
    expect(out.map((e) => e.name)).toEqual(["small.bin", "big.bin"]);
  });
  it("desc 反向；文件夹仍恒在前", () => {
    const files = [
      entry({ name: "b.txt", size: 10 }),
      entry({ name: "a.txt", size: 20 }),
      entry({ name: "目录", isDir: true, size: 1 }),
    ];
    const out = sortResults(files, "size", "desc");
    expect(out.map((e) => e.name)).toEqual(["目录", "a.txt", "b.txt"]);
  });
  it("大小 / 时间平局按名称兜底，同名再按路径收口（总序确定）", () => {
    const files = [
      entry({ name: "b.txt", path: "C:\\z\\b.txt", size: 5 }),
      entry({ name: "b.txt", path: "C:\\a\\b.txt", size: 5 }),
      entry({ name: "a10.txt", path: "C:\\q\\a10.txt", size: 5 }),
      entry({ name: "a2.txt", path: "C:\\q\\a2.txt", size: 5 }),
    ];
    expect(sortResults(files, "size").map((e) => e.path)).toEqual([
      "C:\\q\\a2.txt",
      "C:\\q\\a10.txt",
      "C:\\a\\b.txt",
      "C:\\z\\b.txt",
    ]);
    // 平局兜底随方向一并反转（与窗格 Rust 比较器同口径）
    expect(sortResults(files, "size", "desc").map((e) => e.path)).toEqual([
      "C:\\z\\b.txt",
      "C:\\a\\b.txt",
      "C:\\q\\a10.txt",
      "C:\\q\\a2.txt",
    ]);
    const dated = [
      entry({ name: "z.txt", mtimeMs: 7 }),
      entry({ name: "a.txt", mtimeMs: 7 }),
    ];
    expect(sortResults(dated, "mtime").map((e) => e.name)).toEqual(["a.txt", "z.txt"]);
  });
});

describe("sortResults · 类型列", () => {
  // 注入英文类型名：排序键 = 用户在列里看到的字（渲染端经 t() 翻译的那一串）
  const EN: Record<string, string> = {
    jpg: "Images",
    jpeg: "Images",
    png: "Images",
    pdf: "PDF",
    txt: "Text",
  };
  const en = (e: FileEntry) =>
    e.isDir ? "Folder" : (EN[e.name.split(".").pop() ?? ""] ?? "Unknown");
  const files = [
    entry({ name: "x.jpg", path: "C:\\1\\x.jpg" }),
    entry({ name: "a.pdf", path: "C:\\2\\a.pdf" }),
    entry({ name: "b.txt", path: "C:\\3\\b.txt" }),
    entry({ name: "y.png", path: "C:\\4\\y.png" }),
    entry({ name: "c.jpeg", path: "C:\\5\\c.jpeg" }),
    entry({ name: "dir", path: "C:\\dir", isDir: true }),
  ];
  it("按显示类型名归组，同类型内按扩展名再名称；文件夹恒在前", () => {
    const out = sortResults(files, "type", "asc", en);
    expect(out.map((e) => e.name)).toEqual(["dir", "c.jpeg", "x.jpg", "y.png", "a.pdf", "b.txt"]);
  });
  it("desc 组序反向、文件夹仍在前", () => {
    const out = sortResults(files, "type", "desc", en);
    expect(out.map((e) => e.name)).toEqual(["dir", "b.txt", "a.pdf", "y.png", "x.jpg", "c.jpeg"]);
  });
  it("同一类型名的不同扩展名相邻成组（按扩展名排会被打散夹进别的类型）", () => {
    // 缺省标签 = 中文源键：png / jpg = 图片文件、mp3 = 音频文件、pdf = PDF 文档。
    // 扩展名序是 jpg、mp3、pdf、png——两条图片文件被隔在首尾；类型名序下相邻
    const mixed = [
      entry({ name: "a.png" }),
      entry({ name: "b.mp3" }),
      entry({ name: "c.jpg" }),
      entry({ name: "d.pdf" }),
    ];
    expect(sortResults(mixed, "type").map((e) => e.name)).toEqual([
      "d.pdf",
      "c.jpg",
      "a.png",
      "b.mp3",
    ]);
  });
  it("未知扩展名走「{ext} 文件」模板，大写扩展名参与排序", () => {
    const unknown = [entry({ name: "a.xyz" }), entry({ name: "b.abc" })];
    expect(sortResults(unknown, "type").map((e) => e.name)).toEqual(["b.abc", "a.xyz"]);
  });
});

describe("排序态机（列头点击 / 持久化）", () => {
  it("同列再点反向", () => {
    expect(nextSort(DEFAULT_RESULT_SORT, "name")).toEqual({ key: "name", dir: "desc" });
    expect(nextSort({ key: "name", dir: "desc" }, "name")).toEqual({ key: "name", dir: "asc" });
  });
  it("异列切到起步方向：名称 / 类型 / 位置升序，修改时间最新在前、大小最大在前", () => {
    expect(nextSort(DEFAULT_RESULT_SORT, "type")).toEqual({ key: "type", dir: "asc" });
    expect(nextSort(DEFAULT_RESULT_SORT, "path")).toEqual({ key: "path", dir: "asc" });
    expect(nextSort(DEFAULT_RESULT_SORT, "mtime")).toEqual({ key: "mtime", dir: "desc" });
    expect(nextSort({ key: "mtime", dir: "asc" }, "size")).toEqual({ key: "size", dir: "desc" });
  });
  it("settings 脏档守卫：非对象 / 键非法整档回落默认，方向非法回落升序", () => {
    for (const bad of [undefined, null, "type", 3, { key: "foo" }, { key: 3 }, []]) {
      expect(sanitizeResultSort(bad)).toEqual(DEFAULT_RESULT_SORT);
    }
    expect(sanitizeResultSort({ key: "type" })).toEqual({ key: "type", dir: "asc" });
    expect(sanitizeResultSort({ key: "size", dir: "desc" })).toEqual({ key: "size", dir: "desc" });
    expect(sanitizeResultSort({ key: "path", dir: "up" })).toEqual({ key: "path", dir: "asc" });
  });
});

describe("焦点行 / Shift 锚点按路径解析", () => {
  const mk = (names: string[]) =>
    names.map((n) => entry({ name: n, path: `C:\\${n}` }));
  // 名称序 a / b / c / d；点「大小」后的新行序 d / b / a / c（同一批文件，只是行下标变了）
  const byName = mk(["a.txt", "b.txt", "c.txt", "d.txt"]);
  const bySize = mk(["d.txt", "b.txt", "a.txt", "c.txt"]);
  const idx = (es: FileEntry[]) => pathIndexOf(es);

  it("pathIndexOf：路径 → 当前行下标", () => {
    expect(idx(bySize).get("C:\\c.txt")).toBe(3);
    expect(idx(bySize).get("C:\\nope")).toBeUndefined();
  });
  it("重排后焦点行仍是同一个文件（旧版按下标存，旧下标在新序里已是别的文件）", () => {
    const oldIdx = idx(byName).get("C:\\c.txt")!;
    expect(bySize[oldIdx].name).toBe("a.txt"); // 按下标存 = 焦点漂到 a.txt
    expect(focusIndexOf("C:\\c.txt", idx(bySize), bySize.length)).toBe(3); // 按路径 = 仍是 c.txt
  });
  it("焦点文件被过滤隐藏 = 无焦点行（-1）；从未显式选中 = 默认首行", () => {
    const visible = bySize.filter((e) => e.name !== "c.txt");
    expect(focusIndexOf("C:\\c.txt", idx(visible), visible.length)).toBe(-1);
    expect(focusIndexOf(null, idx(visible), visible.length)).toBe(0);
    expect(focusIndexOf(null, idx([]), 0)).toBe(-1);
  });
  it("锚点在列表 = 其下标；锚点不在 = 回落焦点行；焦点行也无 = 回落目标行", () => {
    // visible = d(0) / b(1) / a(2)，c 已被过滤
    const visible = bySize.filter((e) => e.name !== "c.txt");
    const pi = idx(visible);
    expect(anchorIndexOf("C:\\a.txt", 0, 1, pi)).toBe(2);
    expect(anchorIndexOf("C:\\c.txt", 1, 0, pi)).toBe(1); // 锚点被过滤：回落焦点行
    expect(anchorIndexOf("C:\\c.txt", -1, 0, pi)).toBe(0); // 焦点行也无：回落目标行
    expect(anchorIndexOf(null, 3, 0, pi)).toBe(3);
    expect(anchorIndexOf(null, -1, 2, pi)).toBe(2);
  });
  it("rangeOf：闭区间升序", () => {
    expect(rangeOf(5, 2)).toEqual([2, 5]);
    expect(rangeOf(2, 5)).toEqual([2, 5]);
  });
});

describe("highlightParts", () => {
  it("命中段与非命中段交替", () => {
    expect(highlightParts("2026年度报表.xlsx", "报表")).toEqual([
      { text: "2026年度", hit: false },
      { text: "报表", hit: true },
      { text: ".xlsx", hit: false },
    ]);
  });
  it("多词都高亮；大小写不敏感", () => {
    const parts = highlightParts("Report-2026.txt", "report 2026");
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(["Report", "2026"]);
  });
  it("通配符/路径词跳过（不高亮）", () => {
    expect(highlightParts("a.txt", "*.txt")).toEqual([{ text: "a.txt", hit: false }]);
  });
  it("排除词与属性过滤词跳过；引号短语剥壳后高亮", () => {
    expect(highlightParts("报表-旧.xlsx", "报表 !旧")).toEqual([
      { text: "报表", hit: true },
      { text: "-旧.xlsx", hit: false },
    ]);
    expect(highlightParts("报告.pdf", "报告 dm:today size:>1mb")).toEqual([
      { text: "报告", hit: true },
      { text: ".pdf", hit: false },
    ]);
    expect(highlightParts("报表 2026版.docx", '"报表 2026"')).toEqual([
      { text: "报表 2026", hit: true },
      { text: "版.docx", hit: false },
    ]);
  });
  it("拼音首字母词标记对应汉字（py 命中）", () => {
    // 全串命中：wwc ↔ 王文铖
    expect(highlightParts("13489_王文铖", "wwc", ["13489_wwc"])).toEqual([
      { text: "13489_", hit: false },
      { text: "王文铖", hit: true },
    ]);
    // 部分命中：wc = 文铖（py 第 2~3 位）
    expect(highlightParts("13489_王文铖", "wc", ["13489_wwc"])).toEqual([
      { text: "13489_王", hit: false },
      { text: "文铖", hit: true },
    ]);
    // 混排：ascii 前缀 py 透传，词命中汉字段
    expect(highlightParts("forge请下这个txt文件", "qxz", ["forgeqxzgtxtwj"])).toEqual([
      { text: "forge", hit: false },
      { text: "请下这", hit: true },
      { text: "个txt文件", hit: false },
    ]);
    // 词已字面命中（13749 等）不再走拼音通道；py 不含该词也不额外标记
    expect(highlightParts("王文铖", "文", ["wwc"])).toEqual([
      { text: "王", hit: false },
      { text: "文", hit: true },
      { text: "铖", hit: false },
    ]);
    expect(highlightParts("13489_王文铖", "wwc", null)).toEqual([
      { text: "13489_王文铖", hit: false },
    ]);
  });

  describe("pinyinHighlightRange", () => {
    it("返回 py 命中对应的名称字符区间", () => {
      expect(pinyinHighlightRange("13489_王文铖", "13489_wwc", "wwc")).toEqual([6, 9]);
      expect(pinyinHighlightRange("王文铖", "wwc", "wc")).toEqual([1, 3]);
      expect(pinyinHighlightRange("王文铖", "wwc", "zz")).toBeNull();
      expect(pinyinHighlightRange("王文铖", "", "wwc")).toBeNull();
    });
    it("扩展区字符（emoji）按码元折算区间，不拆代理对（2026-11-19 回归）", () => {
      // 📁 = 2 码元：旧实现按码点计数返回 [1,5]，写进码元下标的 marks 会从
      // emoji 中间开始高亮并漏掉末字（渲染出孤立代理对）
      expect(pinyinHighlightRange("📁审计报告.txt", "📁sjbg.txt", "sjbg")).toEqual([2, 6]);
      // 端到端：分段高亮不产生孤立代理对
      expect(highlightParts("📁审计报告.txt", "sjbg", ["📁sjbg.txt"])).toEqual([
        { text: "📁", hit: false },
        { text: "审计报告", hit: true },
        { text: ".txt", hit: false },
      ]);
    });
  });
  it("无命中返回整段原文", () => {
    expect(highlightParts("abc", "xyz")).toEqual([{ text: "abc", hit: false }]);
  });
});

describe("pushSearchHistory", () => {
  it("去重置顶", () => {
    expect(pushSearchHistory(["a", "b"], "a")).toEqual(["a", "b"]);
    expect(pushSearchHistory(["a", "b"], "c")).toEqual(["c", "a", "b"]);
  });
  it("空查询不记录；上限截断", () => {
    expect(pushSearchHistory(["a"], "  ")).toEqual(["a"]);
    const full = Array.from({ length: 20 }, (_, i) => `q${i}`);
    expect(pushSearchHistory(full, "new")).toHaveLength(20);
    expect(pushSearchHistory(full, "new")[0]).toBe("new");
  });
});

describe("composeTypeFilterQuery", () => {
  it("预设追加 ext: 属性词；any 原样返回", () => {
    expect(composeTypeFilterQuery("报表", "docs")).toBe(
      `报表 ext:${GSEARCH_TYPE_PRESETS.find((p) => p.key === "docs")?.exts}`,
    );
    expect(composeTypeFilterQuery("报表", "any")).toBe("报表");
  });
  it("用户自带查询词保留（预设词与用户词 AND 叠加）", () => {
    const q = composeTypeFilterQuery("发票 ext:pdf", "images");
    expect(q.startsWith("发票 ext:pdf ext:")).toBe(true);
  });
  it("预设表结构：key 唯一且 any 无扩展名表", () => {
    const keys = GSEARCH_TYPE_PRESETS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(GSEARCH_TYPE_PRESETS[0].exts).toBe("");
  });
});
