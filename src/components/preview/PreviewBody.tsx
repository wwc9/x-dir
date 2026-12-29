// 预览主体（容器无关渲染核心）：QuickPreview 大浮层与全盘搜索内嵌面板共用。
// 持有取数状态与 kind 路由（text/office/TIFF 经 Rust，其余 asset protocol 直读）；
// 外壳（header 动作条 / footer / 键盘 / 选中同步）由宿主负责。
// 单条目生命周期：切换即弃用上一条目数据（reqId 竞态守卫 + FontFace/media 自清理）。

import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
} from "react";
import { t } from "../../lib/i18n";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Spinner } from "@blueprintjs/core";

import {
  api,
  type FileEntry,
  type OfficeTextResult,
  type PreviewTextResult,
} from "../../lib/ipc";
import { extOf } from "../../lib/fileIcons";
import { previewKind } from "../../lib/previewKind";
import { useDocxRenderer } from "../../lib/docxRenderer";
import { DENSITY } from "../../lib/tokens";
import type { PreviewSearchCtl } from "../../lib/previewSearch";
import { ArchivePreview } from "./ArchivePreview";
import { DocPreview } from "./DocPreview";
import { FallbackPreview } from "./FallbackPreview";
import { FolderPreview } from "./FolderPreview";
import { FontPreview } from "./FontPreview";
import { ImagePreview } from "./ImagePreview";
import { MediaPreview } from "./MediaPreview";
import { SheetPreview } from "./SheetPreview";

// PDF 渲染器按需加载：pdf.js（~1.5MB）独立分包，只在预览 PDF 时取数。
// 不走 React.lazy + Suspense（2026-12-29 预览性能批）：Suspense 首挂必先提交回退
// （转圈）再受 React 回退节流（FALLBACK_THROTTLE_MS 300ms）才揭示内容——模块早已
// 就绪也要白等，预览窗每次建窗的首个 PDF 都中招（实机时间线：点击→首页出墨
// 390ms 里 315ms 是这段空等，主线程零长任务、worker 零消息）。改为模块级缓存 +
// 同步就绪判定：模块已载直接渲染；未载转圈到 import 落地（普通 setState 揭示，
// 无节流）。预览窗空闲预热（warmPdfPreview）会提前把模块载好
/** 按需模块槽：模块级缓存 + 同步就绪判定 */
function createModuleSlot<M, P extends object>(
  load: () => Promise<M>,
  pick: (m: M) => ComponentType<P>,
) {
  let mod: M | null = null;
  let pending: Promise<M> | null = null;
  const ensure = (): Promise<M> => {
    pending ??= load().then((m) => {
      mod = m;
      return m;
    });
    return pending;
  };
  function Lazy(props: P) {
    const [m, setM] = useState<M | null>(mod);
    useEffect(() => {
      if (m) return;
      let alive = true;
      void ensure().then((x) => {
        if (alive) setM(x);
      });
      return () => {
        alive = false;
      };
    }, [m]);
    if (!m)
      return (
        <div className="np-pv-loading">
          <Spinner size={DENSITY.iconMd} />
        </div>
      );
    const C = pick(m);
    return <C {...props} />;
  }
  return { ensure, Lazy };
}

type PdfModule = typeof import("./PdfPreview");
const pdfSlot = createModuleSlot<PdfModule, ComponentProps<PdfModule["default"]>>(
  () => import("./PdfPreview"),
  (m) => m.default,
);
export const loadPdfPreviewModule = pdfSlot.ensure;
const PdfLazy = pdfSlot.Lazy;

/** 预览窗空闲预热：渲染器模块 + pdf.js 主模块 + worker 一次备齐（boot.tsx 调）。
 *  lib/pdfjs 动态引——其资产 URL 表分包（~137KB 字符串）不进主窗启动路径 */
export function warmPdfPreview(): Promise<void> {
  return loadPdfPreviewModule()
    .then(() => import("../../lib/pdfjs"))
    .then((m) => m.warmPdfjs());
}

/** docx 高保真渲染器（docx-preview，2026-12-29）：同样按需加载；失败由宿主回落文本块 */
type DocxModule = typeof import("./DocxPreview");
const docxSlot = createModuleSlot<DocxModule, ComponentProps<DocxModule["default"]>>(
  () => import("./DocxPreview"),
  (m) => m.default,
);
const DocxLazy = docxSlot.Lazy;

export type PreviewLoad =
  | { stage: "loading" }
  | { stage: "error"; message: string }
  | { stage: "text"; data: PreviewTextResult }
  | { stage: "office"; data: OfficeTextResult };

/** 取数状态回传（宿主页脚 / 元信息展示用） */
export interface PreviewMeta {
  load: PreviewLoad;
  pdfPages: number | null;
  infoText: string | null;
}

/** 需要 Rust 取数据的类型；其余走 asset protocol 直读
 *  （email 复用 office 抽取管线；officeBinary 走专用转换通道不计入） */
export function needsPreviewLoad(kind: string): boolean {
  return (
    kind === "text" ||
    kind === "markdown" ||
    kind === "ofd" ||
    // officeBinary（doc/ppt/pps）：2026-11-03 起先走原生文本抽取（无 Office/WPS
    // 依赖）；抽取失败（加密/旧版/损坏）由 COM 转 PDF 通道兜底
    kind === "officeBinary" ||
    kind === "officeDoc" ||
    kind === "officeSheet" ||
    kind === "officeSlides" ||
    kind === "email" ||
    kind === "epub"
  );
}

export function PreviewBody({
  entry,
  rotateSignal = 0,
  onOpen,
  onReveal,
  onMeta,
  search,
  textWrap = true,
  jumpSlot = null,
  emptyHint = "选择文件以预览",
}: {
  entry: FileEntry | null;
  rotateSignal?: number;
  onOpen(en: FileEntry): void;
  onReveal(en: FileEntry): void;
  onMeta?: (m: PreviewMeta) => void;
  /** 预览内查找控制通道（宿主搜索条；不传 = 无查找 UI） */
  search?: PreviewSearchCtl;
  /** 文本自动换行开关（宿主按钮切换） */
  textWrap?: boolean;
  emptyHint?: string;
  /** 页码跳转槽（宿主 footer 中央；2026-11-25 用户定稿放 footer 不遮内容）。
   *  PDF 注入页码跳转条、表格注入行高三档 Seg（同槽按类型复用）；
   *  不传 = 各自回退（PdfPreview 底部悬浮 / SheetPreview 文档流工具行） */
  jumpSlot?: HTMLElement | null;
}) {
  // 文件夹不按扩展名路由（previewKind 是名称纯函数）：isDir 直取 folder 卡
  const kind = entry ? (entry.isDir ? "folder" : previewKind(entry.name)) : "fallback";

  const [load, setLoad] = useState<PreviewLoad>({ stage: "loading" });
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [pdfPages, setPdfPages] = useState<number | null>(null);
  const [infoText, setInfoText] = useState<string | null>(null);
  const [tiffSrc, setTiffSrc] = useState<{ loading: boolean; url: string | null }>({
    loading: false,
    url: null,
  });
  // officeBinary（doc/ppt/pps）→ COM 转 PDF 通道
  const [binPdf, setBinPdf] = useState<{ loading: boolean; path: string | null }>({
    loading: false,
    path: null,
  });
  const reqRef = useRef(0);
  const tiffReq = useRef(0);
  /** docx 高保真渲染失败的条目路径（按路径比对，换条目自动失效） */
  const [docxFail, setDocxFail] = useState<string | null>(null);
  const useDocx = !!entry && kind === "officeDoc" && useDocxRenderer(entry);
  const docxFailed = docxFail === entry?.path;

  // 条目切换淡入（2026-12-10 动效整体优化 P1）：path 变化时预览主体轻淡入
  // 示意内容已换（快速预览上一个/下一个与全盘搜索点选结果共用）；首挂不播
  // （开预览的进场由宿主 Dialog 承载）。重播用行内样式 none→reflow→复位
  // （同 FileList np-list-in 口径），html.nofx-anim 与系统减弱动效在 CSS 侧
  // 以 !important 禁用（index.css 动效统一段）
  const bodyRef = useRef<HTMLDivElement>(null);
  const seenPathRef = useRef<string | null>(null);
  useEffect(() => {
    const p = entry?.path ?? null;
    const prev = seenPathRef.current;
    seenPathRef.current = p;
    if (prev === null || p === null || p === prev) return;
    const el = bodyRef.current;
    if (!el) return;
    el.style.animation = "none";
    void el.offsetWidth;
    el.style.animation = "np-fade-in var(--np-dur-fast) ease-out";
  }, [entry?.path]);

  // onMeta 经 ref 中转：宿主回传 setState 会导致回调身份每渲染必变，进 deps 死循环
  const metaRef = useRef(onMeta);
  metaRef.current = onMeta;
  useEffect(() => {
    metaRef.current?.({ load, pdfPages, infoText });
  }, [load, pdfPages, infoText]);

  // 数据加载：文本/markdown → preview_read_text；office/email → preview_extract_office。
  // reqId 守卫：切换条目后旧响应直接丢弃
  useEffect(() => {
    setMediaError(null);
    setPdfPages(null);
    setInfoText(null);
    setTiffSrc({ loading: false, url: null });
    setBinPdf({ loading: false, path: null });
    setLoad({ stage: "loading" });
    // docx 高保真渲染器在场时不做 Rust 抽取（省一次解压 + IPC）；渲染失败
    // （加密 / 损坏 / 超限）置 docxFail 后才回落抽取
    if (!entry || !needsPreviewLoad(kind) || (useDocx && !docxFailed)) return;
    const req = ++reqRef.current;
    const p =
      kind === "text" || kind === "markdown"
        ? api
            .previewReadText(entry.path, DENSITY.previewTextMaxBytes)
            .then((data): PreviewLoad => {
              if (data.binary) throw new Error(t("二进制文件不支持按文本预览"));
              return { stage: "text", data };
            })
        : api
            .previewExtractOffice(entry.path)
            .then((data): PreviewLoad => ({ stage: "office", data }))
            // officeBinary 抽取失败静默收场：交给 COM 转 PDF 通道兜底
            .catch((err): PreviewLoad => {
              if (kind === "officeBinary") return { stage: "error", message: String(err) };
              throw err;
            });
    p.then((r) => {
      if (reqRef.current === req) setLoad(r);
    }).catch((err) => {
      if (reqRef.current === req) setLoad({ stage: "error", message: String(err) });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.path, entry?.mtimeMs, kind, useDocx, docxFailed]);

  // doc/ppt/pps → COM 转 PDF 兜底（2026-11-03 起仅当原生文本抽取失败时启用；
  // 缓存 %TEMP%/xdir_preview；需已装 Office/WPS）
  useEffect(() => {
    if (!entry || kind !== "officeBinary" || load.stage !== "error") return;
    const req = ++reqRef.current;
    setBinPdf({ loading: true, path: null });
    api
      .previewDocPdf(entry.path)
      .then((r) => {
        if (reqRef.current === req) setBinPdf({ loading: false, path: r.pdfPath });
      })
      .catch((err) => {
        if (reqRef.current === req) {
          setBinPdf({ loading: false, path: null });
          setMediaError(String(err));
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.path, entry?.mtimeMs, kind, load.stage]);

  // TIFF：WebView2 无内置解码，Rust 解码转 PNG data URL
  useEffect(() => {
    if (!entry || kind !== "image") return;
    const ext = extOf(entry.name);
    if (ext !== "tif" && ext !== "tiff") return;
    const req = ++tiffReq.current;
    setTiffSrc({ loading: true, url: null });
    api
      .previewTiffDataUrl(entry.path)
      .then((url) => {
        if (tiffReq.current === req) setTiffSrc({ loading: false, url });
      })
      .catch((err) => {
        if (tiffReq.current === req) {
          setTiffSrc({ loading: false, url: null });
          setMediaError(String(err));
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.path, kind]);

  const body = () => {
    if (!entry) {
      return <div className="np-pv-none">{t(emptyHint)}</div>;
    }
    // 错误兜底只认本条目的状态（load 在条目切换时已重置，无陈旧泄漏）；
    // officeBinary 的 error 阶段 = 原生抽取失败，COM 兜底即将接手，不算终态错误
    const errNote =
      mediaError ??
      (load.stage === "error" && kind !== "officeBinary"
        ? load.message || t("无法预览此文件")
        : undefined);
    if (errNote) {
      return (
        <FallbackPreview
          entry={entry}
          note={errNote}
          onOpen={() => onOpen(entry)}
          onReveal={() => onReveal(entry)}
        />
      );
    }
    // docx 高保真渲染（2026-12-29）：浏览器内还原 Word 版式；解析失败回落文本块
    // 模型（下方 officeDoc 分支 + Rust 抽取，docxFailed 置位后抽取才启动）
    if (useDocx && !docxFailed)
      return (
        <DocxLazy
          key={entry.path}
          path={entry.path}
          search={search}
          onError={() => setDocxFail(entry.path)}
        />
      );
    switch (kind) {
      case "folder":
        return (
          <FolderPreview
            key={entry.path}
            entry={entry}
            onOpen={() => onOpen(entry)}
            onReveal={() => onReveal(entry)}
            onInfo={setInfoText}
          />
        );
      case "image": {
        const ext = extOf(entry.name);
        if (ext === "tif" || ext === "tiff") {
          if (tiffSrc.loading)
            return (
              <div className="np-pv-loading">
                <Spinner size={DENSITY.iconMd} />
              </div>
            );
          if (!tiffSrc.url) return null; // 解码失败已置 mediaError → 兜底卡
          return (
            <ImagePreview
              key={entry.path}
              src={tiffSrc.url}
              alt={entry.name}
              rotateSignal={rotateSignal}
              onError={() => setMediaError(t("TIFF 渲染失败"))}
            />
          );
        }
        return (
          <ImagePreview
            key={entry.path}
            src={convertFileSrc(entry.path)}
            alt={entry.name}
            rotateSignal={rotateSignal}
            onError={() => setMediaError(t("图片解码失败，可能是不支持的格式"))}
          />
        );
      }
      case "video":
      case "audio":
        return (
          <MediaPreview
            src={convertFileSrc(entry.path)}
            isAudio={kind === "audio"}
            onError={() => setMediaError(t("媒体解码失败，可能缺少对应解码器"))}
          />
        );
      case "archive":
        return (
          <ArchivePreview
            key={entry.path}
            path={entry.path}
            onInfo={setInfoText}
            onError={(m) => setMediaError(m || t("压缩包解析失败（格式不支持或文件损坏）"))}
          />
        );
      case "font":
        return (
          <FontPreview
            src={convertFileSrc(entry.path)}
            onError={() => setMediaError(t("字体加载失败"))}
          />
        );
      case "text":
      case "markdown":
      case "ofd":
      case "officeDoc":
      case "officeSheet":
      case "officeSlides":
      case "email":
      case "epub": {
        if (load.stage === "loading")
          return (
            <div className="np-pv-loading">
              <Spinner size={DENSITY.iconMd} />
            </div>
          );
        // 表格走专用虚拟网格（整幅铺满，多 sheet 切换条）
        if (kind === "officeSheet" && load.stage === "office")
          return (
            <SheetPreview
              key={entry.path}
              sections={load.data.sections}
              search={search}
              jumpSlot={jumpSlot}
            />
          );
        return (
          <DocPreview
            kind={kind}
            text={load.stage === "text" ? load.data : undefined}
            office={load.stage === "office" ? load.data : undefined}
            fileName={entry.name}
            search={search}
            textWrap={textWrap}
          />
        );
      }
      case "officeBinary": {
        // 原生文本抽取成功（2026-11-03）：正文可读可搜，无需 Office/WPS
        if (load.stage === "office")
          return (
            <DocPreview
              kind={kind}
              office={load.data}
              fileName={entry.name}
              search={search}
              textWrap={textWrap}
            />
          );
        // 抽取失败 → COM 转 PDF 通道兜底（需已装 Office/WPS；结果缓存秒开）
        if (binPdf.loading)
          return (
            <div className="np-pv-none np-pv-converting">
              <Spinner size={DENSITY.iconMd} />
              <div>{t("正在转换为 PDF 预览…（首次转换需数秒，需已装 Office 或 WPS）")}</div>
            </div>
          );
        if (!binPdf.path) return null; // 失败已置 mediaError → 兜底卡
        return (
          <PdfLazy
            url={convertFileSrc(binPdf.path)}
            onDocInfo={setPdfPages}
            onError={(m) => setMediaError(m || t("转换后的 PDF 加载失败"))}
            search={search}
            rotateSignal={rotateSignal}
            jumpSlot={jumpSlot}
          />
        );
      }
      case "pdf":
        return (
          <PdfLazy
            // mtime 作查询参数缓存击穿：水印/压缩等旁写覆盖同名文件后，
            // 路径不变若 URL 也不变，pdf.js 会拿旧字节（改色不生效的假象）
            url={`${convertFileSrc(entry.path)}?v=${entry.mtimeMs}`}
            onDocInfo={setPdfPages}
            onError={(m) => setMediaError(m || t("PDF 加载失败（加密或损坏的文件不支持预览）"))}
            search={search}
            rotateSignal={rotateSignal}
            jumpSlot={jumpSlot}
          />
        );
      default:
        return (
          <FallbackPreview
            entry={entry}
            onOpen={() => onOpen(entry)}
            onReveal={() => onReveal(entry)}
          />
        );
    }
  };

  return <div ref={bodyRef} className="np-pv-body">{body()}</div>;
}
