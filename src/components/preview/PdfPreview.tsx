// PDF 预览（M2 → 2026-10-18 增强）：pdf.js 渲染，TanStack Virtual 只画可见页
// （铁律：DOM 只有可见行）。本组件经 React.lazy 动态加载——pdf.js（~1.5MB）独立
// 分包，不影响冷启动；文件经 asset protocol 直读，文档销毁随组件生命周期。
// 增强：文本层（textLayer，页面文字可选中复制）、页码跳转输入、预览内查找
// （整册文本抽取 → 命中列表 → 滚动定位 + 页内 CSS Highlight 高亮）。
// 加载器与二进制资产自供（CMap/字体/wasm）已抽出至 lib/pdfjs.ts（2026-11-11
// PDF 转图片管线共用同一套）。

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../lib/i18n";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { PDFDocumentProxy, RenderTask, TextLayer } from "pdfjs-dist";
import { Spinner } from "@blueprintjs/core";

import { DENSITY } from "../../lib/tokens";
import { pdfjsDocParams } from "../../lib/pdfjs";
import {
  collectTextNodes,
  findMatches,
  mapRanges,
  setGroupHighlights,
  clearGroupHighlights,
  type PreviewSearchCtl,
} from "../../lib/previewSearch";

const loadPdfjs = () => import("../../lib/pdfjs").then((m) => m.loadPdfjs());

/** 查找文本抽取页数上限（更大文档仅搜索前 N 页） */
const SEARCH_PAGE_CAP = 400;
/** 文本抽取每批页数：批间让出，渲染与输入优先 */
const EXTRACT_BATCH = 10;
/** 命中总数上限（命中列表 + 页内高亮同口径）；抽取每批后校验，达上限即停——
 *  常见词命中早早封顶，余下页不必再抽；换词后续抽 */
const MATCH_TOTAL_CAP = 2000;

/** 已抽页的命中合计是否达上限（纯计数，供抽取泵提前收束） */
function matchCapped(texts: string[], term: string): boolean {
  let n = 0;
  for (const tx of texts) {
    n += findMatches(tx, term, MATCH_TOTAL_CAP - n).length;
    if (n >= MATCH_TOTAL_CAP) return true;
  }
  return false;
}

export default function PdfPreview({
  url,
  onDocInfo,
  onError,
  search,
  rotateSignal = 0,
  /** 页码跳转的宿主挂载槽（2026-11-25 用户定稿「直接嵌入预览底栏」中央，
   *  infoot 态去药丸外观 = 状态条原生控件）；不传（无 footer 宿主，如全盘
   *  搜索内嵌）= 回退滚动容器底部居中悬浮 */
  jumpSlot,
}: {
  url: string;
  /** 文档就绪后回报总页数（footer 展示） */
  onDocInfo(pages: number): void;
  onError(message: string): void;
  search?: PreviewSearchCtl;
  /** 宿主"旋转"按钮的递增信号：每 +1 顺时针转 90°（内部跳过初始值） */
  rotateSignal?: number;
  jumpSlot?: HTMLElement | null;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [ratio, setRatio] = useState(1.414); // 首页宽高比估算（A4 竖版），measureElement 修正
  const [width, setWidth] = useState(0);
  /** 内容缩放（2026-12-08 用户需求「预览按住 Ctrl 放大，别放大整个软件」）：
   *  Ctrl+滚轮步进，0.4–4；经 --np-pv-pdf-zoom 放大内容列宽，页面按渲染宽
   *  重绘、横向超宽走滚动容器既有的 overflow:auto；换文档归零 */
  const [zoom, setZoom] = useState(1);
  const [jump, setJump] = useState("");
  /** 预览旋转角（0/90/180/270，叠加在页面自带 /Rotate 之上；换文档归零） */
  const [rot, setRot] = useState(0);
  const rotPrev = useRef(0);
  /** 旋转前首屏页码：尺寸剧变滚动锚点必漂，翻转后跳回原页 */
  const keepPage = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  /** 每页拍平文本（搜索用；null = 尚未抽取完成） */
  const pageTextsRef = useRef<string[] | null>(null);
  const [searchReady, setSearchReady] = useState(0);
  const term = search?.term ?? "";

  // 文档加载：asset protocol URL 直读；destroy 随生命周期
  useEffect(() => {
    let alive = true;
    let task: { destroy(): void } | null = null;
    setDoc(null);
    setRot(0);
    setZoom(1);
    rotPrev.current = rotateSignal;
    pageTextsRef.current = null;
    setSearchReady(0);
    (async () => {
      const pdfjs = await loadPdfjs();
      if (!alive) return;
      // CMap/标准字体/wasm 走 ViteAssetBinaryFactory；基址仅占位（工厂忽略），
      // cMapPacked 必须为 true（pdfjs-dist 发行的是压缩 .bcmap）
      const loading = pdfjs.getDocument(pdfjsDocParams({ url }));
      task = loading;
      const d = await loading.promise;
      if (!alive) return; // 已卸载：cleanup 里的 loading.destroy() 会连带销毁文档
      const p1 = await d.getPage(1);
      const vp = p1.getViewport({ scale: 1 });
      setRatio(vp.height / vp.width);
      setDoc(d);
      onDocInfo(d.numPages);
    })().catch((err) => {
      if (alive) onError(String(err));
    });
    return () => {
      alive = false;
      task?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  // 查找文本抽取：懒触发 + 分批让出（2026-12-29 预览性能批）。此前文档一开
  // 就抽到 SEARCH_PAGE_CAP 页——不查找也白耗 worker（400 页册 = 数秒后台
  // 计算，与首屏/滚动渲染抢同一个 pdf.js worker）；现仅当查找词非空才抽，
  // 每批 EXTRACT_BATCH 页、批间让出（渲染与输入优先），已抽页即发布——命中
  // 随批增长、搜索条标「索引中」。清空查找词停在批边界，已抽页保留，再输入
  // 从断点续抽；换文档归零。单泵复用：换词不打断在途批次（wanted 恒真）
  const searchRef = useRef(search);
  searchRef.current = search;
  // cur = 当前文档（换文档/清空即切，旧泵在途批次据此刻作废）
  const pump = useRef({ cur: null as PDFDocumentProxy | null, active: false, wanted: false });
  const [indexing, setIndexing] = useState(false);
  useEffect(() => {
    searchRef.current?.onIndexing?.(indexing);
  }, [indexing]);

  async function runTextPump(d: PDFDocumentProxy) {
    const p = pump.current;
    p.active = true;
    setIndexing(true);
    let errored = false;
    let capped = false;
    try {
      const cap = Math.min(d.numPages, SEARCH_PAGE_CAP);
      const texts = pageTextsRef.current ? [...pageTextsRef.current] : [];
      // 已发布页数（-1 = 尚无，与「ref 为空」同编码）；发布前比对，ref 被换文档
      // 归零/改写即作废本批
      let published = pageTextsRef.current ? pageTextsRef.current.length : -1;
      while (texts.length < cap && p.wanted && p.cur === d) {
        const end = Math.min(cap, texts.length + EXTRACT_BATCH);
        for (let i = texts.length + 1; i <= end; i++) {
          const page = await d.getPage(i);
          const tc = await page.getTextContent();
          texts.push(
            tc.items
              .map((it) =>
                "str" in it ? it.str + ("hasEOL" in it && it.hasEOL ? "\n" : "") : "",
              )
              .join(""),
          );
        }
        if (p.cur !== d || !p.wanted) return;
        if ((pageTextsRef.current ? pageTextsRef.current.length : -1) !== published) return;
        pageTextsRef.current = texts.slice();
        published = texts.length;
        setSearchReady((n) => n + 1);
        const nowTerm = searchRef.current?.term;
        if (nowTerm && matchCapped(pageTextsRef.current, nowTerm)) {
          capped = true;
          return;
        }
        await new Promise((r) => window.setTimeout(r, 0));
      }
    } catch {
      errored = true; // 文档销毁/单页损坏：已抽页保留即可；出错不自动重启（防坏文档死循环）
    } finally {
      p.active = false;
      // 收尾时仍「想要」且未抽完（在途换了文档 / 清词后瞬间再输入）→ 接续新目标
      const cur = p.cur;
      const incomplete = !!cur && (pageTextsRef.current?.length ?? 0) < Math.min(cur.numPages, SEARCH_PAGE_CAP);
      if (!errored && !capped && p.wanted && incomplete && cur) void runTextPump(cur);
      else setIndexing(false);
    }
  }
  useEffect(() => {
    const p = pump.current;
    p.wanted = !!term;
    p.cur = doc;
    if (doc && term && !p.active) void runTextPump(doc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, term]);
  useEffect(
    () => () => {
      pump.current.wanted = false;
      searchRef.current?.onIndexing?.(false);
    },
    [],
  );

  // 宽度测量：页面渲染宽 = 内容列宽
  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [doc]);

  // Ctrl+滚轮缩放内容（非 passive 才能 preventDefault）；stopPropagation 阻断
  // App 级全局界面缩放——悬停预览时 Ctrl+滚轮语义让位给预览内容（同图片预览）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      setZoom((z) => Math.min(4, Math.max(0.4, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [doc]);

  // 宿主旋转信号：递增即顺时针 90°（跳过挂载时的初始值）；记下当前首屏页，
  // 翻转后跳回——页高随旋转剧变，不锚定会漂到别的页
  useEffect(() => {
    if (rotateSignal !== rotPrev.current) {
      rotPrev.current = rotateSignal;
      const first = virtualizer.getVirtualItems()[0];
      keepPage.current = first ? first.index + 1 : 1;
      setRot((r) => (r + 90) % 360);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotateSignal]);

  // 翻转落定后跳回原首屏页（键含 rot 触发行重挂重测，此处按新尺寸定位）
  useEffect(() => {
    if (doc && rot !== 0)
      virtualizer.scrollToIndex(keepPage.current - 1, { align: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rot]);

  // 命中列表：每页文本匹配 + 页前缀累计（全局活动序号 → 页 + 页内序号）
  const matches = useMemo(() => {
    void searchReady; // 文本抽取完成后重算
    const texts = pageTextsRef.current;
    if (!term || !texts) return [] as { page: number; occ: number }[];
    const out: { page: number; occ: number }[] = [];
    for (let p = 0; p < texts.length && out.length < MATCH_TOTAL_CAP; p++) {
      for (const _ of findMatches(texts[p], term, MATCH_TOTAL_CAP - out.length)) {
        out.push({ page: p + 1, occ: out.length });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, searchReady]);

  useEffect(() => {
    search?.onTotal(matches.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches.length]);

  // 旋转 90°/270° 时页高估算用宽高比互换（首页比值为估算，measureElement 修正）
  const swapped = rot % 180 !== 0;
  const virtualizer = useVirtualizer({
    count: doc?.numPages ?? 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (width || 760) * (swapped ? 1 / ratio : ratio) + PAGE_GAP,
    overscan: 2,
    // 键含 rot：旋转即整列重挂 → measureElement 重测新尺寸（沿用旧键会吃陈旧测量）
    getItemKey: (i) => `${rot}:${i + 1}`,
  });

  // 活动命中 → 跳页
  const activeMatch =
    search && matches.length ? matches[Math.min(search.active, matches.length - 1)] : null;
  useEffect(() => {
    if (!activeMatch) return;
    virtualizer.scrollToIndex(activeMatch.page - 1, { align: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMatch?.page, search?.active]);

  function jumpTo() {
    const n = Number.parseInt(jump, 10);
    if (!Number.isFinite(n) || !doc) return;
    const target = Math.min(Math.max(n, 1), doc.numPages);
    virtualizer.scrollToIndex(target - 1, { align: "start" });
    setJump("");
  }

  // 命中的页前缀（页 → 该页之前累计命中数），页内高亮判定活动命中用
  const pageOffsets = useMemo(() => {
    const offsets = new Map<number, number>();
    let prev = -1;
    for (let i = 0; i < matches.length; i++) {
      if (matches[i].page !== prev) {
        offsets.set(matches[i].page, i);
        prev = matches[i].page;
      }
    }
    return offsets;
  }, [matches]);

  // 页码跳转（2026-11-25 用户三轮定稿「直接嵌入预览底栏」）：宿主传槽时
  // portal 进 footer 中央槽（np-pv-pdf-jump-infoot 去药丸外观，与 footer 同层
  // 排布）；无槽宿主（全盘搜索内嵌）回退滚动容器外底部居中悬浮。输入页码
  // Enter 直达
  const jumpUi = doc ? (
    <div
      className={
        jumpSlot ? "np-pv-pdf-jump np-pv-pdf-jump-infoot" : "np-pv-pdf-jump"
      }
      data-tip={t("输入页码后按 Enter 跳转")}
      aria-label={t("输入页码后按 Enter 跳转")}
    >
      <input
        className="np-pv-pdf-jump-input"
        value={jump}
        placeholder={t("跳转")}
        aria-label={t("跳转页码")}
        onChange={(e) => setJump(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter") jumpTo();
          e.stopPropagation();
        }}
      />
      <span>/ {doc.numPages}</span>
    </div>
  ) : null;

  return (
    <div className="np-pv-pdf-wrap">
      <div ref={scrollRef} className="np-pv-pdf">
      {!doc ? (
        <div className="np-pv-loading">
          <Spinner size={DENSITY.iconMd} />
        </div>
      ) : (
        <>
          <div
            ref={innerRef}
            className="np-pv-pdf-inner"
            style={{
              height: virtualizer.getTotalSize(),
              // 缩放经 CSS 变量放大内容列宽（calc 乘法，宽超容器走 overflow:auto
              // 横滚）；ResizeObserver 实测新宽 → 页面按新渲染宽重绘
              width: `calc(min(820px, 100% - 20px) * ${zoom})`,
            }}
          >
            {virtualizer.getVirtualItems().map((row) => (
              <div
                key={row.key}
                data-index={row.index}
                ref={virtualizer.measureElement}
                className="np-pv-pdf-page"
                style={{ position: "absolute", insetInline: 0, transform: `translateY(${row.start}px)` }}
              >
                <PdfCanvas
                  doc={doc}
                  pageNum={row.index + 1}
                  width={width || 760}
                  rot={rot}
                  term={term}
                  globalOffset={pageOffsets.get(row.index + 1) ?? -1}
                  activeGlobal={search && matches.length ? Math.min(search.active, matches.length - 1) : -1}
                />
                {/* 页码隔断（2026-10-17 定稿放页尾）：第 N 页，共 M 页 */}
                <div className="np-pv-pdf-pagemark">
                  <span className="np-pv-pdf-pagemark-line" />
                  第 {row.index + 1} 页，共 {doc.numPages} 页
                  <span className="np-pv-pdf-pagemark-line" />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      </div>
      {jumpSlot && jumpUi
        ? createPortal(jumpUi, jumpSlot, "np-pv-pdf-jump")
        : jumpUi}
    </div>
  );
}

const PAGE_GAP = 10;
/** 宽度落定后再重绘的静置等待（Ctrl+滚轮缩放 / 窗口拖拽期间） */
const RENDER_SETTLE_MS = 150;
/** 持续变化中的最长等待：不让「一直拖」整段停在过渡态 */
const RENDER_MAX_WAIT_MS = 500;

function PdfCanvas({
  doc,
  pageNum,
  width,
  rot,
  term,
  globalOffset,
  activeGlobal,
}: {
  doc: PDFDocumentProxy;
  pageNum: number;
  width: number;
  /** 预览旋转角（0/90/180/270，叠加在页面自带 /Rotate 之上） */
  rot: number;
  term: string;
  /** 本页首个命中的全局序号（-1 = 本页无命中） */
  globalOffset: number;
  activeGlobal: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [layerReady, setLayerReady] = useState(0);
  /** 画布当前位图对应的列宽/旋转（已渲染） */
  const [rendered, setRendered] = useState<{ w: number; rot: number } | null>(null);
  /** 待渲染目标（渲染完成前与 rendered 之间的差 = 过渡期） */
  const [pendingW, setPendingW] = useState(0);
  const [pendingRot, setPendingRot] = useState(0);
  const firstChange = useRef(0);

  // 渲染调度（2026-12-29 预览性能批）：此前宽度每变一次（滚轮一格 / 窗口拖拽
  // 一帧）全部可见页立即清空重绘——10 格缩放主线程忙 60%、画布反复闪白。现：
  // 首挂与旋转立即渲染；纯宽度变化防抖——静置 RENDER_SETTLE_MS 或持续变化满
  // RENDER_MAX_WAIT_MS 才重绘一次，其间页面以 CSS zoom 整体缩放旧位图过渡
  // （见下方 zoomK），落定后一次重绘到位
  useEffect(() => {
    if (!rendered || rendered.rot !== rot) {
      // 首挂 / 旋转：立即（旋转没有零成本的过渡画法）
      firstChange.current = 0;
      setPendingW(width);
      setPendingRot(rot);
      return;
    }
    if (Math.abs(rendered.w - width) < 0.5) {
      firstChange.current = 0;
      return;
    }
    if (!firstChange.current) firstChange.current = Date.now();
    const wait = Math.min(
      RENDER_SETTLE_MS,
      Math.max(0, RENDER_MAX_WAIT_MS - (Date.now() - firstChange.current)),
    );
    const h = window.setTimeout(() => {
      firstChange.current = 0;
      setPendingW(width);
      setPendingRot(rot);
    }, wait);
    return () => window.clearTimeout(h);
  }, [width, rot, rendered]);

  // 渲染本体：离屏画布画好再整幅换上——位图未就绪前旧图一直在（快速滚动离屏
  // 取消 / 防抖期重复目标都不再闪白）；画布出图后才铺文本层（选中复制不拖慢
  // 首图）
  useEffect(() => {
    if (pendingW <= 0) return;
    let task: RenderTask | null = null;
    let tl: TextLayer | null = null;
    let alive = true;
    const target = { w: pendingW, rot: pendingRot };
    setLayerReady(0);
    (async () => {
      const pdfjs = await loadPdfjs();
      const page = await doc.getPage(pageNum);
      const canvas = canvasRef.current;
      const layer = layerRef.current;
      if (!alive || !canvas || !layer) return;
      const base = page.getViewport({ scale: 1 });
      // getViewport 的 rotation 是绝对角（缺省 = 页面 /Rotate），预览旋转叠加其上；
      // 显示宽恒 = 内容列宽，90°/270° 时旋转后视口的宽来自原页高
      const rotation = (base.rotation + target.rot) % 360;
      const swapped = target.rot % 180 !== 0;
      const scale = target.w / (swapped ? base.height : base.width);
      // 画布按 devicePixelRatio 放大保证清晰，CSS 尺寸 = 逻辑宽高
      const viewport = page.getViewport({ scale: scale * window.devicePixelRatio, rotation });
      const off = document.createElement("canvas");
      off.width = Math.max(1, Math.floor(viewport.width));
      off.height = Math.max(1, Math.floor(viewport.height));
      task = page.render({ canvas: off, viewport });
      await task.promise;
      if (!alive) return;
      if (canvas.width !== off.width || canvas.height !== off.height) {
        canvas.width = off.width;
        canvas.height = off.height;
      }
      canvas.getContext("2d")?.drawImage(off, 0, 0);
      canvas.style.width = `${Math.floor((swapped ? base.height : base.width) * scale)}px`;
      canvas.style.height = `${Math.floor((swapped ? base.width : base.height) * scale)}px`;
      setRendered(target);

      // 文本层：页面文字可选中复制；滚动离屏随组件销毁
      layer.textContent = "";
      tl = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: layer,
        viewport: page.getViewport({ scale, rotation }),
      });
      await tl.render();
      if (alive) setLayerReady((n) => n + 1);
    })().catch(() => {
      /* 取消（滚动离屏/卸载）或单页损坏：保持现状即可 */
    });
    return () => {
      alive = false;
      task?.cancel();
      tl?.cancel();
    };
  }, [doc, pageNum, pendingW, pendingRot]);

  // 过渡缩放系数：目标宽 ≠ 已渲染宽且旋转未变时，把旧位图按比例 zoom 到目标宽
  // （模糊但即时；文本层同缩，选中位置一致）。旋转变化不过渡——等新位图
  const zoomK =
    rendered && rendered.rot === rot && rendered.w > 0 && Math.abs(rendered.w - width) >= 0.5
      ? width / rendered.w
      : 1;

  // 页内查找高亮：文本层节点扫描 + CSS Highlight API（按页分组，页间不互覆盖）；
  // 活动命中单独色
  useEffect(() => {
    const layer = layerRef.current;
    const group = `pdf-${pageNum}`;
    if (!layer) return;
    if (!term || globalOffset < 0) {
      clearGroupHighlights(group);
      return;
    }
    const nodes = collectTextNodes(layer);
    const nodeTexts = nodes.map((n) => n.nodeValue ?? "");
    const hits = findMatches(nodeTexts.join(""), term);
    const ranges = mapRanges(nodeTexts, hits, term);
    const normal: Range[] = [];
    const active: Range[] = [];
    for (const r of ranges) {
      const range = document.createRange();
      range.setStart(nodes[r.node], r.start);
      range.setEnd(nodes[r.node], r.end);
      (globalOffset + r.match === activeGlobal ? active : normal).push(range);
    }
    setGroupHighlights(group, normal, active);
    return () => clearGroupHighlights(group);
    // rendered?.w：文本层随每次实际渲染重建（layerReady 同步变化），目标宽
    // 在防抖期连续变化不触发重扫
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, globalOffset, activeGlobal, layerReady, rendered?.w, pageNum]);

  return (
    <div className="np-pv-pdf-viewport" style={zoomK !== 1 ? { zoom: zoomK } : undefined}>
      <canvas ref={canvasRef} />
      <div ref={layerRef} className="textLayer" />
    </div>
  );
}
