// 诊断日志页（设置 → 诊断日志，2026-12-29 用户需求「在工具里面增加一个日志
// 功能，记录一下用户出现出错的一些问题，方便用户把这些问题或者异常的记录
// 返回给我分析」）：Rust 诊断时间线（src-tauri/src/diag.rs）的查看 / 筛选 /
// 用户标记 / 一键导出报告。导出 = 单份纯文本（事件 + 标记 + 环境 + 主日志
// 尾部，可选遮蔽用户名）经原生保存框落盘，用户发给开发者即可离线分析——
// 「分块卡顿 / 界面自己刷新 / 刷新后云状态消失」的根因只在用户机上现形，
// 没有现场数据只能靠推测。
// 布局 = 固定区（说明 + 动作钮 / 标记行 / 筛选行）+ 独立内滚列表（更新历史页
// 同款结构性布局，ui-standards §4.7 对话框内 backdrop-filter 陷阱的规避口径）。

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, InputGroup, Switch } from "@blueprintjs/core";
import { getVersion } from "@tauri-apps/api/app";
import { Copy, Download, Flag, FolderOpen, Search, Trash2 } from "lucide-react";

import { api, type DiagLevelName, type DiagLine, type DiagStorage } from "../lib/ipc";
import { useT } from "../lib/i18n";
import {
  buildFeEnv,
  diagCats,
  diagFileName,
  DIAG_KEEP_OPTIONS,
  diagSendFailed,
  filterDiag,
  flushDiag,
  fmtDiagBytes,
  fmtDiagClock,
  setDiagVerbose,
} from "../lib/diag";
import { dfsPanes } from "../lib/layoutTree";
import { useLayout } from "../stores/layout";
import { settlePendingSave, useSettings } from "../stores/settings";
import { confirmDialog, useUi } from "../stores/ui";
import { ic } from "./AppIcon";
import { Seg } from "./ImgDialogs";
import { NpSelect } from "./NpSelect";

/** 轮询周期（页面打开期间）：1s——实时感够用，IPC 开销可忽略 */
const POLL_MS = 1000;
/** 页内保留 / 渲染条数上限（环形缓冲 4000 条；页面只渲染最近一批） */
const MAX_KEEP = 4000;
const MAX_SHOW = 1500;

/** 行内级别标记（与落盘文本列同字母） */
const LV_TAG: Record<DiagLevelName, string> = {
  debug: "D",
  info: "I",
  warn: "W",
  error: "E",
  mark: "M",
};

/** 前端环境与关键设置（报告「前端环境」段）：与刷新链路 / 状态列相关的设置
 *  全部带上——状态列显隐、图标角标、性能档、皮肤与毛玻璃都影响该链路 */
async function buildEnv(): Promise<string> {
  const st = useSettings.getState();
  const tree = useLayout.getState().tree;
  const mem = (
    performance as Performance & { memory?: { usedJSHeapSize: number } }
  ).memory;
  let appVersion = "?";
  try {
    appVersion = await getVersion();
  } catch {
    appVersion = "?";
  }
  return buildFeEnv({
    appVersion,
    userAgent: navigator.userAgent,
    language: navigator.language,
    dpr: window.devicePixelRatio,
    viewport: [window.innerWidth, window.innerHeight],
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory:
      (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
    jsHeapUsedMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null,
    uptimeSec: Math.round(performance.now() / 1000),
    visibility: document.visibilityState,
    settings: {
      lang: st.lang,
      theme: st.theme,
      skin: st.skin,
      windowGlass: st.windowGlass,
      glassBg: st.glassBg,
      realIcons: st.realIcons,
      overlayBadges: st.overlayBadges,
      statusTextVisible: st.statusTextVisible,
      showFolderSize: st.showFolderSize,
      perfMode: st.perfMode,
      uiZoom: st.uiZoom,
      restoreLastSession: st.restoreLastSession,
      rememberSelection: st.rememberSelection,
      navTreeVisible: st.navTreeVisible,
      diagKeepDays: st.diagKeepDays,
    },
    openPanes: tree
      ? dfsPanes(tree).map((p) => ({
          pane: p.id,
          path: p.tabs[p.activeTab]?.path ?? null,
          tabs: p.tabs.length,
        }))
      : [],
  });
}

export function DiagLogPage() {
  const t = useT();
  const [lines, setLines] = useState<DiagLine[]>([]);
  const [dropped, setDropped] = useState(0);
  const [dir, setDir] = useState<string | null>(null);
  const [storage, setStorage] = useState<DiagStorage | null>(null);
  const keepDays = useSettings((s) => s.diagKeepDays);
  const [verbose, setVerboseOn] = useState(false);
  const [sendFail, setSendFail] = useState(0);
  const [minLevel, setMinLevel] = useState<DiagLevelName>("info");
  const [cat, setCat] = useState("");
  const [query, setQuery] = useState("");
  const [follow, setFollow] = useState(true);
  const [maskUser, setMaskUser] = useState(true);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const lastSeqRef = useRef(0);
  const feVerboseRef = useRef(false);
  const followRef = useRef(follow);
  followRef.current = follow;
  const listRef = useRef<HTMLDivElement>(null);

  // 增量轮询 Rust 环形缓冲（sinceSeq 只取新增）：页面打开期间持续追加
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const page = await api.diagRead(lastSeqRef.current);
        if (!alive) return;
        lastSeqRef.current = page.lastSeq;
        setDropped(page.dropped);
        setDir(page.dir);
        setVerboseOn(page.verbose);
        setSendFail(diagSendFailed());
        if (page.verbose !== feVerboseRef.current) {
          feVerboseRef.current = page.verbose;
          setDiagVerbose(page.verbose);
        }
        if (page.lines.length) {
          setLines((prev) => {
            const next = prev.concat(page.lines);
            return next.length > MAX_KEEP ? next.slice(next.length - MAX_KEEP) : next;
          });
        }
      } catch {
        // 页面切换在途 / IPC 瞬时失败：下一拍重试
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  // 日志目录占用（保存期限旁展示）：进页取一次；清空 / 改期限后重取
  const refreshStorage = () => {
    api.diagStorage().then(setStorage).catch(() => undefined);
  };
  useEffect(refreshStorage, []);

  // 保存期限（2026-12-29 用户定案「默认保存 7 天内，可选更长」）：设置 store 落
  // settings.json（Rust 启动清理读它）+ 即时冲刷，再通知 Rust 按新期限清理
  const changeKeepDays = (days: number) => {
    useSettings.getState().update({ diagKeepDays: days });
    void settlePendingSave();
    api
      .diagSetKeepDays(days)
      .then((st) => {
        setStorage(st);
        if (st.keepDays !== days) useSettings.getState().update({ diagKeepDays: st.keepDays });
      })
      .catch((e) => useUi.getState().toast(t("操作失败：{e}", { e: String(e) }), "error"));
  };

  const visible = useMemo(() => {
    const v = filterDiag(lines, { minLevel, cat, text: query });
    return v.length > MAX_SHOW ? v.slice(v.length - MAX_SHOW) : v;
  }, [lines, minLevel, cat, query]);

  const cats = useMemo(() => diagCats(lines), [lines]);

  // 自动滚动到底部（新行到达时）；用户上滚即暂停，滚回底部恢复
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [visible.length]);

  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
    if (atBottom !== followRef.current) setFollow(atBottom);
  };

  const rows = useMemo(
    () =>
      visible.map((l) => (
        <div key={l.seq} className={`np-diag-row is-${l.level}`} title={l.msg}>
          <span className="np-diag-time">{fmtDiagClock(l.ms)}</span>
          <span className="np-diag-lv">{LV_TAG[l.level]}</span>
          <span className="np-diag-src">{l.src}</span>
          <span className="np-diag-cat">{l.cat}</span>
          <span className="np-diag-msg">{l.msg}</span>
        </div>
      )),
    [visible],
  );

  // 报告：先冲刷前端缓冲（标记前 / 导出前的最后一批事件不漏），再取文本
  const buildReport = async (): Promise<string> => {
    await flushDiag();
    return api.diagReport(maskUser, await buildEnv());
  };

  const exportReport = async () => {
    setBusy(true);
    try {
      const text = await buildReport();
      const { save } = await import("@tauri-apps/plugin-dialog");
      const target = await save({
        title: t("导出诊断报告"),
        defaultPath: diagFileName(Date.now()),
        filters: [{ name: "Text", extensions: ["txt"] }],
      });
      if (!target) return;
      await api.saveTextFile(target, text);
      useUi.getState().toast(t("诊断报告已导出：{p}", { p: target }));
    } catch (e) {
      useUi.getState().toast(t("导出失败：{e}", { e: String(e) }), "error");
    } finally {
      setBusy(false);
    }
  };

  const copyReport = async () => {
    setBusy(true);
    try {
      await api.setClipboardText(await buildReport());
      useUi.getState().toast(t("诊断报告已复制到剪贴板"));
    } catch (e) {
      useUi.getState().toast(t("复制失败：{e}", { e: String(e) }), "error");
    } finally {
      setBusy(false);
    }
  };

  const mark = async () => {
    try {
      await flushDiag();
      await api.diagMark(note.trim() || undefined);
      setNote("");
      setFollow(true);
      useUi.getState().toast(t("已标记当前位置"));
    } catch (e) {
      useUi.getState().toast(t("标记失败：{e}", { e: String(e) }), "error");
    }
  };

  const clear = async () => {
    const ok = await confirmDialog({
      title: t("清空日志"),
      message: t("将清空内存与磁盘上的全部诊断记录，此操作不可撤销。"),
      kind: "warn",
    });
    if (!ok) return;
    try {
      await api.diagClear();
      lastSeqRef.current = 0;
      setLines([]);
      refreshStorage();
      useUi.getState().toast(t("日志已清空"));
    } catch (e) {
      useUi.getState().toast(t("清空失败：{e}", { e: String(e) }), "error");
    }
  };

  const openFolder = async () => {
    try {
      const p = await api.diagOpenFolder();
      useUi.getState().toast(t("日志目录：{p}", { p }));
    } catch (e) {
      useUi.getState().toast(t("打开失败：{e}", { e: String(e) }), "error");
    }
  };

  const toggleVerbose = (on: boolean) => {
    setVerboseOn(on);
    setDiagVerbose(on);
    void api.diagVerbose(on).catch(() => undefined);
  };

  const levelOptions: { value: DiagLevelName; label: string }[] = [
    { value: "debug", label: t("全部") },
    { value: "info", label: t("信息") },
    { value: "warn", label: t("警告") },
    { value: "error", label: t("错误") },
  ];

  return (
    <div className="np-diag">
      {/* 布局（2026-12-29 用户反馈「有点凌乱」整理）：说明一行 / 动作钮一行
          （导出·复制居左，目录·清空居右）/ 标记行 / 筛选行（级别·类别·搜索）/
          开关行（三开关）/ 列表 / 页脚（隐私说明 + 目录·占用·保存期限状态条）。
          一行一件事，不再混装换行 */}
      <div className="np-diag-intro">
        {t("自动记录目录刷新、云同步状态与报错；出现异常后「标记问题位置」，再导出报告发给开发者。")}
      </div>
      <div className="np-diag-actions">
        <Button
          size="small"
          intent="primary"
          icon={ic(Download)}
          text={t("导出诊断报告")}
          disabled={busy}
          onClick={() => void exportReport()}
        />
        <Button
          minimal
          size="small"
          icon={ic(Copy)}
          data-tip={t("复制报告")}
          disabled={busy}
          onClick={() => void copyReport()}
        />
        {/* 弹性分隔：存储管理钮（目录 / 清空）推到行尾，与报告钮分组 */}
        <span className="np-diag-actsep" />
        <Button
          minimal
          size="small"
          icon={ic(FolderOpen)}
          data-tip={t("打开日志目录")}
          onClick={() => void openFolder()}
        />
        <Button
          minimal
          size="small"
          icon={ic(Trash2)}
          data-tip={t("清空日志")}
          className="np-diag-del"
          onClick={() => void clear()}
        />
      </div>
      <div className="np-diag-mark">
        <InputGroup
          small
          placeholder={t("描述问题（可选），如：状态列又消失了")}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void mark();
          }}
        />
        <Button size="small" icon={ic(Flag)} text={t("标记问题位置")} onClick={() => void mark()} />
      </div>
      <div className="np-diag-filter">
        <Seg<DiagLevelName> value={minLevel} options={levelOptions} onChange={(v) => setMinLevel(v)} />
        <NpSelect<string>
          value={cat}
          onChange={setCat}
          title={t("按类别筛选")}
          options={[
            { value: "", label: t("全部类别") },
            ...cats.map((c) => ({ value: c.cat, label: `${c.cat} (${c.n})` })),
          ]}
        />
        <InputGroup
          small
          leftElement={ic(Search)}
          className="np-diag-search"
          placeholder={t("搜索日志")}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
      </div>
      <div className="np-diag-opts">
        <Switch
          checked={verbose}
          label={t("详细模式")}
          onChange={(e) => toggleVerbose(e.currentTarget.checked)}
        />
        <Switch checked={follow} label={t("自动滚动")} onChange={(e) => setFollow(e.currentTarget.checked)} />
        <Switch
          checked={maskUser}
          label={t("隐藏用户名")}
          onChange={(e) => setMaskUser(e.currentTarget.checked)}
        />
      </div>
      <div className="np-diag-list" ref={listRef} onScroll={onListScroll}>
        {rows.length ? (
          rows
        ) : (
          <div className="np-diag-empty">
            {lines.length ? t("没有符合条件的记录") : t("暂无记录")}
          </div>
        )}
      </div>
      <div className="np-diag-foot">
        <div>
          {t(
            "报告包含您浏览过的文件夹路径与文件名（定位问题所需），发送前请自行确认；开启「隐藏用户名」可遮蔽路径中的系统用户名。",
          )}
          {dropped > 0 ? ` ${t("早期 {d} 条已被覆盖", { d: dropped })}` : ""}
          {sendFail > 0 ? ` ${t("{n} 条前端记录未送达", { n: sendFail })}` : ""}
        </div>
        {/* 状态条：日志目录（悬停全文）| 占用 · 最早日期 | 保存期限（与占用同属存储策略） */}
        <div className="np-diag-bar">
          <span className="np-diag-dir" title={dir ?? undefined}>
            {dir ?? ""}
          </span>
          {storage && storage.files > 0 ? (
            <span className="np-diag-stat">
              {t("占用 {size} · {n} 个文件 · 最早 {date}", {
                size: fmtDiagBytes(storage.bytes),
                n: storage.files,
                date: storage.oldest ?? "-",
              })}
            </span>
          ) : null}
          <span className="np-diag-keeplabel">{t("保存期限")}</span>
          <NpSelect<number>
            className="np-diag-keep"
            value={keepDays}
            data-tip={t("日志按天保存，超过保存期限的日期自动清理；每天最多 6 MB")}
            options={DIAG_KEEP_OPTIONS.map((d) => ({
              value: d,
              label: t("保留 {n} 天", { n: d }),
            }))}
            onChange={changeKeepDays}
          />
        </div>
      </div>
    </div>
  );
}
