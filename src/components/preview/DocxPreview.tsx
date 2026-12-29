// docx 高保真预览（2026-12-29 用户需求「对 doc 和 docx 等文档类格式的预览效果有什么
// 优化增强方案」+ 定案「不希望用 COM 转，有点慢」）：浏览器内还原 Word 版式——分页
// 纸张 / 标题样式 / 粗体·斜体·下划线·颜色·高亮 / 多级编号与项目符号 / 合并单元格
// 表格 / 内嵌图片 / 页眉页脚 / 脚注尾注 / 超链接。零外部进程、零转换等待：纯前端
// docx-preview（Apache-2.0）+ JSZip 解包，样张实测与 Edge 无头渲染一致。
// 此前 docx 只走 Rust 文本抽取的结构化块（纯文本标题/列表/表格/段落）——那条链路
// 保留为回退：解析失败 / 超限文件回落文本块模型（PreviewBody 路由）。
// - 类前缀逐实例唯一（xdxN）：docx-preview 把文档样式以 <style> 注入页面全局，
//   多窗格同时开两份 docx 时同前缀的 .x_title / .x-num-N 会互相覆盖
// - 样式容器自持：卸载即连 <style> 一并移除，不留全局残留
// - 纸宽自适应：页面按 pt 定宽（A4 ≈ 794px），容器更窄时整体 zoom 缩到贴宽；
//   Ctrl+滚轮在贴宽基础上 0.5–3 倍（与文本预览同手势，App 级界面缩放让位）
// - 不给纸张挂 content-visibility:auto：其 style containment 会让列表编号的
//   counter-increment 逐段实例化（编号恒为 1）；长文档全量排版实测可接受
// - 版面分页：渲染后对超高各节按版面贪心拆页（lib/docxPaginate），无分页标记的
//   文档（WPS / LibreOffice / 库生成）也有分页效果
// - 外链：点击拦截后交系统浏览器（opener），WebView 不离开预览页；外链图片被
//   CSP img-src 拦下（文档不能让预览向外发请求）
// - 预览内查找：复用 CSS Custom Highlight（previewSearch.highlightInContainer）
// - 修订按终稿显示（renderChanges 关）：与 Word「无标记」视图同口径

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { renderAsync } from "docx-preview";
import { Spinner } from "@blueprintjs/core";

import { DENSITY } from "../../lib/tokens";
import { paginateDocxPages } from "../../lib/docxPaginate";
import {
  clearGroupHighlights,
  highlightInContainer,
  type PreviewSearchCtl,
} from "../../lib/previewSearch";

/** 页面四周留白 / 页间距（px，微间距布点） */
const PAGE_PAD = 10;
/** 贴宽缩放下限：容器窄于纸宽 1/5 不再缩 */
const MIN_FIT = 0.2;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;

let instSeq = 0;

export default function DocxPreview({
  path,
  search,
  onError,
}: {
  path: string;
  search?: PreviewSearchCtl;
  onError(message: string): void;
}) {
  const [inst] = useState(() => `xdx${++instSeq}`);
  const rootRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const styleRef = useRef<HTMLDivElement>(null);
  const [pageW, setPageW] = useState(0);
  const [boxW, setBoxW] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [ready, setReady] = useState(0);

  // onError 经 ref 中转：宿主回调身份随渲染变化，进 deps 会重跑渲染
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // 渲染：asset protocol 取字节 → docx-preview 解包渲染
  useEffect(() => {
    const pages = pagesRef.current;
    const styleBox = styleRef.current;
    if (!pages || !styleBox) return;
    let alive = true;
    (async () => {
      const res = await fetch(convertFileSrc(path));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      await renderAsync(buf, pages, styleBox, {
        className: inst,
        // 保留库的包层：编号列表的 counter-reset 挂在包层上——去掉包层每条列表项各自
        // 实例化计数器，编号恒为 1（2026-12-29 实测）；包层自带的灰底 / 30px 内距 /
        // 页阴影 / 30px 页距由 index.css .np-pv-docx 段覆写
        inWrapper: true,
        breakPages: true,
        ignoreLastRenderedPageBreak: false,
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        // 修订按终稿；批注不画标记（无批注气泡 UI，只留高亮反而费解）
        renderChanges: false,
        renderComments: false,
        // altChunk = 嵌入的外部文档引用，可能牵出额外内容：不展开
        renderAltChunks: false,
        useBase64URL: true,
        experimental: true,
        debug: false,
      });
      if (!alive) return;
      // 版面分页（2026-12-29 用户反馈「好像没有分页效果」）：库只在显式分页符 /
      // lastRenderedPageBreak 标记 / 节分隔处断页——WPS / LibreOffice / 库生成的文档
      // 没有这些标记就是一张无限高的纸；超高各节按版面贪心拆页
      const wrapper = pages.firstElementChild;
      if (wrapper) paginateDocxPages(wrapper as HTMLElement);
      // 纸宽取 section 行内样式的 pt 值（1pt = 96/72 px），不受 zoom 影响
      const sec = pages.querySelector<HTMLElement>("section");
      const pt = parseFloat(sec?.style.width ?? "");
      setPageW(Number.isFinite(pt) && pt > 0 ? (pt * 96) / 72 : (sec?.offsetWidth ?? 0));
      setReady((n) => n + 1);
    })().catch((err) => {
      if (alive) onErrorRef.current(String(err));
    });
    return () => {
      alive = false;
      pages.replaceChildren();
      styleBox.replaceChildren();
    };
  }, [path, inst]);

  // 容器宽测量 → 贴宽系数
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setBoxW(el.clientWidth);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const fit =
    pageW > 0 && boxW > 0 ? Math.max(MIN_FIT, Math.min(1, (boxW - PAGE_PAD * 2) / pageW)) : 1;

  // Ctrl+滚轮缩放内容（非 passive 才能 preventDefault）；stopPropagation 阻断
  // App 级全局界面缩放——悬停预览时 Ctrl+滚轮语义让位给预览内容（同文本/图片预览）
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // 外链：点击拦截后交系统浏览器
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest("a[href]");
    const href = a?.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) return;
    e.preventDefault();
    void openUrl(href).catch(() => undefined);
  };

  // 预览内查找：容器扫描 + CSS Highlight API 高亮（分组名逐实例唯一）
  const group = `docx-${inst}`;
  useEffect(() => {
    const el = pagesRef.current;
    if (!el || !search) return;
    const total = highlightInContainer(el, group, search.term, search.active);
    search.onTotal(total);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search?.term, search?.active, ready]);
  useEffect(() => () => clearGroupHighlights(group), [group]);

  const k = fit * zoom;
  return (
    <div ref={rootRef} className="np-pv-docx" onClick={onClick}>
      <div ref={styleRef} className="np-pv-docx-styles" />
      {ready === 0 && (
        <div className="np-pv-loading">
          <Spinner size={DENSITY.iconMd} />
        </div>
      )}
      <div
        ref={pagesRef}
        className="np-pv-docx-pages"
        style={Math.abs(k - 1) > 0.001 ? { zoom: k } : undefined}
      />
    </div>
  );
}
