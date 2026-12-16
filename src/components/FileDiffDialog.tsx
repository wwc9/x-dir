// 文件对比对话框（2026-12-16 §3.3 V3「窗格间文件对比」）：双栏并排行级差异
// ——数据 = preview_read_text 通道（编码探测 BOM→UTF-8→GB18030 + 2MB 截断，
// 二进制拒显）；对齐序列 = lib/fileDiff 纯函数；长文件走 TanStack Virtual
// 虚拟化（铁律 1 口径，行高固定 20px）。染色口径：del 左 danger 淡染 /
// add 右 success 淡染 / mod 双染，token 全部 color-mix 派生（无裸值）。
import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { TriangleAlert } from "lucide-react";

import { api, type PreviewTextResult } from "../lib/ipc";
import { fileNameOf } from "../lib/path";
import { buildDiffRows, type DiffRow } from "../lib/fileDiff";
import { t } from "../lib/i18n";
import { AppIcon } from "./AppIcon";
import { DENSITY } from "../lib/tokens";

const READ_MAX_BYTES = 2 * 1024 * 1024; // 与预览文本通道护栏同源
const ROW_H = 20;

interface SideText {
  text: string;
  truncated: boolean;
}

export function FileDiffDialog({ a, b }: { a: string; b: string }) {
  const [loaded, setLoaded] = useState<
    | { state: "loading" }
    | { state: "error"; message: string }
    | { state: "ready"; aText: SideText; bText: SideText }
  >({ state: "loading" });

  useEffect(() => {
    let dead = false;
    setLoaded({ state: "loading" });
    void (async () => {
      const read = async (path: string): Promise<PreviewTextResult> =>
        api.previewReadText(path, READ_MAX_BYTES);
      try {
        const [ra, rb] = await Promise.all([read(a), read(b)]);
        for (const r of [ra, rb]) {
          if (r.binary) throw new Error(t("二进制文件不支持文本对比"));
          if (r.encoding === "binary") throw new Error(t("二进制文件不支持文本对比"));
        }
        if (!dead) {
          setLoaded({
            state: "ready",
            aText: { text: ra.content, truncated: ra.truncated },
            bText: { text: rb.content, truncated: rb.truncated },
          });
        }
      } catch (e) {
        if (!dead) setLoaded({ state: "error", message: String(e) });
      }
    })();
    return () => {
      dead = true;
    };
  }, [a, b]);

  const rows = useMemo<DiffRow[]>(() => {
    if (loaded.state !== "ready") return [];
    return buildDiffRows(loaded.aText.text, loaded.bText.text);
  }, [loaded]);

  const changed = useMemo(() => rows.filter((r) => r.type !== "same").length, [rows]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 24,
  });

  return (
    <div className="np-diff">
      <div className="np-diff-heads">
        {/* A/B 中性标签（按选择序，非新旧语义——右侧对比无天然新旧顺序） */}
        <div className="np-diff-head">
          <span className="np-diff-tag">A</span>
          <span className="np-diff-path np-ellipsis" title={a}>
            {fileNameOf(a)}
          </span>
        </div>
        <div className="np-diff-head">
          <span className="np-diff-tag is-b">B</span>
          <span className="np-diff-path np-ellipsis" title={b}>
            {fileNameOf(b)}
          </span>
        </div>
      </div>
      {loaded.state === "loading" && (
        <div className="np-dialog-muted">{t("正在读取文件…")}</div>
      )}
      {loaded.state === "error" && (
        <div className="np-diff-error">
          <AppIcon icon={TriangleAlert} size={DENSITY.iconMd} />
          <span>{loaded.message}</span>
        </div>
      )}
      {loaded.state === "ready" && (
        <>
          <div className="np-dialog-muted">
            {t("共 {n} 行差异（{total} 行）", { n: changed, total: rows.length })}
            {(loaded.aText.truncated || loaded.bText.truncated) &&
              ` · ${t("超长文件已截断（前 2MB）")}`}
          </div>
          <div className="np-diff-body" ref={scrollRef}>
            <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
              {virtualizer.getVirtualItems().map((vi) => {
                const r = rows[vi.index];
                return (
                  <div
                    key={vi.key}
                    className={`np-diff-row is-${r.type}`}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: vi.size,
                      transform: `translateY(${vi.start}px)`,
                    }}
                  >
                    <span className="np-diff-no">{r.aNo ?? ""}</span>
                    <span className="np-diff-cell">
                      {r.type === "add" ? "" : r.left}
                    </span>
                    <span className="np-diff-no">{r.bNo ?? ""}</span>
                    <span className="np-diff-cell">
                      {r.type === "del" ? "" : r.right}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
