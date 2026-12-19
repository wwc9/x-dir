// 关于浮窗（顶栏信息钮 / 启动发现新版时自动弹出，Dialog 二级页按 §4.7）：
// 工具简介 + 开源地址 + 作者信息 + 更新检查（Gitee 优先，国内网络下载更快）。
// 更新数据流：lib/update.ts 拉仓库根 update.json 清单，结果存 useUi.updateCheck。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../lib/i18n";
import { Button, Dialog, DialogBody, DialogFooter } from "@blueprintjs/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Copy, Download, Info, Link2, RefreshCw } from "lucide-react";

import { RELEASE_URLS, REPO_URLS, checkForUpdate, groupNotes, isUpdateAvailable } from "../lib/update";
import { api, type SystemInfo } from "../lib/ipc";
import { UPDATE_HISTORY } from "../lib/updateHistory";
import { useUi } from "../stores/ui";
import { ic } from "./AppIcon";
import { BrandLogo } from "./BrandLogo";

const APP_INTRO =
  "轻量级多窗格文件管理器：单窗口自由分割出任意数量的窗格，支持 Everything 式全盘秒搜（拼音检索）、空格快速预览、批量重命名、PDF 与图片批处理等内置工具箱；绿色便携，免费开源。";

/** 运行环境探针（2026-11-05 远程排障引入）：UA 里的 Edg/ 即 WebView2 运行时
 *  版本（Evergreen 随系统更新，老版本是渲染异常的第一嫌疑项），Chrome/ 主版本
 *  决定 CSS 特性可用面（color-mix/oklch 需 ≥111）。排查异机渲染问题时先看这里 */
function engineInfo(): string {
  const ua = navigator.userAgent;
  const edg = /Edg\/([\d.]+)/.exec(ua)?.[1];
  const chrome = /Chrome\/(\d+)/.exec(ua)?.[1];
  if (edg && chrome) return `WebView2 ${edg} · Chromium ${chrome}`;
  if (chrome) return `Chromium ${chrome}`;
  return t("未知");
}

/** 设备配置（2026-11-06）：关于弹窗打开时拉一次——弱核显/内存紧张/老系统
 *  是渲染与性能类反馈的第一判断依据（截图卡顿/文字消失等案例的排障入口） */
function useSystemInfo(open: boolean): SystemInfo | null {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .systemInfo()
      .then((r) => {
        if (alive) setInfo(r);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open]);
  return info;
};

export function AboutDialog() {
  const open = useUi((s) => s.aboutOpen);
  const check = useUi((s) => s.updateCheck);
  const [busy, setBusy] = useState(false);
  // 一键覆盖更新（2026-11-11）：Tauri updater 插件——检查 latest.json → 下载
  // 签名安装包 → 静默安装同路径 → 自动重启（无卸载界面，配置/固定图标保留）。
  // latest.json 尚未随发布上传时本通道报错，回落手动下载按钮
  const [inPlace, setInPlace] = useState<null | {
    phase: "check" | "download" | "install";
    pct: number;
  }>(null);
  // 打开瞬间若尚未检查过（启动检查未跑完/失败残留 null），自动补一次
  const autoRan = useRef(false);
  const sys = useSystemInfo(open);

  const runCheck = () => {
    if (busy) return;
    setBusy(true);
    void checkForUpdate()
      .then((c) => useUi.getState().setUpdateCheck(c))
      .finally(() => setBusy(false));
  };

  const inPlaceUpdate = async (): Promise<void> => {
    setInPlace({ phase: "check", pct: 0 });
    try {
    const { check: checkUpdate } = await import("@tauri-apps/plugin-updater");
      const update = await checkUpdate();
      if (!update) {
        // 插件判「无更新」：一键更新钮只在版本卡片已有新版时出现，此处多为
        // raw CDN 旧缓存窗（插件清单尚未翻新，端点已带 appver 缓存穿透根治
        // 2026-12-18，残余窗口 = TTL 内重试自愈）
        useUi.getState().toast(t("更新通道数据延迟，请稍后重试或手动下载"), "error");
        setInPlace(null);
        return;
      }
      // 看门狗（2026-11-12 引入兜底；2026-11-15 installer.nsi 修正后正常路径 =
      // NSIS .onInstSuccess /R 自启，看门狗只兜 /R 也失败的底）：下载前先拉起
      // 分离进程，等安装器退出后确保新版重启（检测到实例即静默退出绝不多开），
      // 全程写 config/update-watchdog.log；重启后的「已更新到」回执由 app-updated
      // 事件（Rust 启动版本比对，App.tsx 监听）承担。失败静默——仅兜底，不阻断更新
      void api.spawnUpdateWatchdog(update.version).catch(() => undefined);
      let total = 0;
      let got = 0;
      setInPlace({ phase: "download", pct: 0 });
      await update.downloadAndInstall((ev) => {        if (ev.event === "Started") {
          total = ev.data.contentLength ?? 0;
        } else if (ev.event === "Progress") {
          got += ev.data.chunkLength;
          if (total > 0) {
            setInPlace({
              phase: "download",
              pct: Math.min(100, Math.round((got / total) * 100)),
            });
          }
        } else if (ev.event === "Finished") {
          setInPlace({ phase: "install", pct: 100 });
        }
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      useUi.getState().toast(t("自动更新失败：{e}", { e: String(e) }), "error");
      setInPlace(null);
    }
  };

  useEffect(() => {
    if (!open) return;
    if (useUi.getState().updateCheck === null && !autoRan.current) {
      autoRan.current = true;
      runCheck();
    }
  }, [open]);

  const hasNew = isUpdateAvailable(check);
  const manifest = check?.manifest ?? null;

  // 一键复制浮窗汇总信息（2026-11-23 用户需求「关于界面中的文字要支持复制」）：
  // 设备环境区本就是远程排障入口，整段复制贴进反馈最省事；文案与界面逐项同源
  const copyInfo = () => {
    const lines = [
      `X-Dir ${check?.current ? `v${check.current}` : ""}`,
      t(APP_INTRO),
      `${t("开发者")}：王文铖`,
      `${t("微信公众号")}：效率视界`,
      `${t("开源地址")}：${REPO_URLS.gitee} / ${REPO_URLS.github}`,
      `${t("运行环境")}：${engineInfo()}`,
    ];
    if (sys) {
      lines.push(
        `${t("操作系统")}：${sys.os}`,
        `${t("处理器")}：${sys.cpu}`,
        `${t("内存")}：${sys.memoryGb} GB`,
        `${t("显卡")}：${sys.gpus.join("、")}`,
      );
    }
    navigator.clipboard.writeText(lines.join("\n")).then(
      () => useUi.getState().toast(t("已复制")),
      () => useUi.getState().toast(t("复制失败"), "error"),
    );
  };

  return (
    <Dialog
      isOpen={open}
      onClose={() => useUi.getState().closeAbout()}
      title={t("关于 X-Dir")}
      icon={ic(Info)}
      canOutsideClickClose
      className="np-dialog"
      /* 宽度：≤125% 按 1/--np-ui-zoom 补偿，>125% 保底 640 CSS（2026-12-18
         用户需求「关于界面宽一点」升与设置浮窗同宽档：旧 680 基准在 125%
         缩放下落 560 保底、双栏各仅 258px，简介/开源地址 URL/设备环境值严重
         折行；880 基准 100% 档双栏 ~428、125% 档 704/338。92vw 兜底永不
         溢出窗口） */
      style={{ width: "min(max(640px, calc(880px / var(--np-ui-zoom, 1))), 92vw)" }}
    >
      <DialogBody>
        {/* 左右分栏（2026-11-06 用户需求）：左 = 身份/简介/固定信息/设备环境，
            右 = 更新区块——更新日志再长也只在右栏内滚动，不再撑爆弹窗高度 */}
        <div className="np-about">
          <div className="np-about-main">
            <div className="np-about-head">
              <span className="np-logo">
                <BrandLogo />
              </span>
              <div className="np-about-id">
                <span className="np-about-name">X-Dir</span>
                <span className="np-about-ver">
                  {check?.current ? `v${check.current}` : t("版本信息获取中…")}
                </span>
              </div>
            </div>
            <div className="np-dialog-muted">{t(APP_INTRO)}</div>

            {/* 固定信息：作者 / 公众号 / 开源地址（完整 URL，可点直达仓库主页） */}
            <div className="np-props np-about-props">
              <AboutProp k={t("开发者")} v="王文铖" />
              <AboutProp k={t("微信公众号")} v="效率视界" />
              <div className="np-prop-row">
                <span className="np-prop-key">{t("开源地址")}</span>
                <span className="np-prop-val np-about-srcs">
                  <button
                    type="button"
                    className="np-linkbtn is-url"
                    data-tip={t("在浏览器打开：{u}", { u: REPO_URLS.gitee })}
                    onClick={() => void openUrl(REPO_URLS.gitee)}
                  >
                    {REPO_URLS.gitee}
                  </button>
                  <button
                    type="button"
                    className="np-linkbtn is-url"
                    data-tip={t("在浏览器打开：{u}", { u: REPO_URLS.github })}
                    onClick={() => void openUrl(REPO_URLS.github)}
                  >
                    {REPO_URLS.github}
                  </button>
                </span>
              </div>
            </div>

            {/* 设备环境（2026-11-06 独立分区）：引擎 + OS/CPU/内存/GPU——异机排障
                （渲染异常/性能问题）先看这里判断配置档次；拉取失败静默隐藏整区
                （探针不阻塞主体），仅剩引擎行 */}
            <div className="np-about-sys">
              <div className="np-about-update-title">{t("设备环境")}</div>
              <div className="np-props np-about-props">
                <AboutProp k={t("运行环境")} v={engineInfo()} wrap />
                {sys && (
                  <>
                    <AboutProp k={t("操作系统")} v={sys.os} wrap />
                    <AboutProp k={t("处理器")} v={sys.cpu} wrap />
                    <AboutProp k={t("内存")} v={`${sys.memoryGb} GB`} wrap />
                    {/* 显卡逐行展示（多卡各占一行），不省略 */}
                    <AboutProp
                      k={t("显卡")}
                      v={sys.gpus.map((g) => <div key={g}>{g}</div>)}
                      wrap
                    />
                  </>
                )}
              </div>
            </div>
          </div>

          {/* 更新区块：检查中 / 已最新 / 检查失败 / 发现新版本（四态） */}
          <div className="np-about-side">
            {busy && <div className="np-dialog-muted">{t("正在检查更新…")}</div>}
            {!busy && !manifest && check !== null && (
              <div className="np-about-fail">
                <div>{t("检查更新失败（双源均不可达）：")}</div>
                <div className="np-about-errors">
                  {(check.errors.length ? check.errors : [t("原因未知")]).map((e) => (
                    <div key={e}>· {e}</div>
                  ))}
                </div>
                <div className="np-dialog-muted">
                  {t("可点左侧开源地址在浏览器验证网络后重试。")}
                </div>
              </div>
            )}
            {!busy && manifest && !hasNew && (
              <>
                <div className="np-dialog-muted">{t("当前已是最新版本。")}</div>
                {/* 已最新：展示当前版本的简介（生成物 UPDATE_HISTORY 里查本版） */}
                {(() => {
                  const sum = check?.current
                    ? UPDATE_HISTORY.find((v) => v.version === `v${check.current}`)?.summary
                    : undefined;
                  return sum ? <VersionSummary text={sum.zh} /> : null;
                })()}
              </>
            )}
            {!busy && manifest && hasNew && (
              <div className="np-about-update">
                {/* 方案 B「时间线式」notes + 方案 A「分区按钮」（2026-11-14 用户定案） */}
                <div className="np-cal-updhead">
                  <span className="np-about-ver-badge">v{manifest.version}</span>
                  {manifest.pubDate && (
                    <span className="np-about-ver-date">{manifest.pubDate}</span>
                  )}
                </div>
                {/* 版本简介（2026-12-19）：update.json summary 一句话，置于版本号与三段计数之间 */}
                {manifest.summary && <VersionSummary text={manifest.summary} />}
                {(() => {
                  const secs = groupNotes(manifest.notes);
                  if (!secs.length) return null;
                  const cntColor: Record<string, string> = {
                    "✨ 新增": "var(--np-success)",
                    "⚡ 改进": "var(--np-accent)",
                    "🐛 修复": "var(--np-danger)",
                  };
                  return (
                    <div className="np-cal-updmeta">
                      {secs.map((sec) => (
                        <span key={sec.title} style={{ color: cntColor[sec.title] ?? "var(--np-muted)" }}>
                          ● {sec.items.length} {t(sec.title).replace(/^[^ ]+ /, "")}
                        </span>
                      ))}
                    </div>
                  );
                })()}
                {(() => {
                  const secs = groupNotes(manifest.notes);
                  if (!secs.length) return null;
                  const secColor: Record<string, string> = {
                    "✨ 新增": "var(--np-success)",
                    "⚡ 改进": "var(--np-accent)",
                    "🐛 修复": "var(--np-danger)",
                  };
                  return (
                    <div className="np-cal-updtimeline">
                      {secs.map((sec) => (
                        <div key={sec.title} className="np-cal-updsec">
                          <span
                            className="np-cal-upddot"
                            style={{ background: secColor[sec.title] ?? "var(--np-muted)" }}
                          />
                          <div className="np-cal-updsec-body">
                            <div className="np-cal-updsec-head" style={{ color: secColor[sec.title] ?? "var(--np-fg)" }}>
                              {t(sec.title)}
                            </div>
                            <div className="np-cal-updsec-items">
                              {sec.items.map((n, i) => {
                                const dash = n.indexOf("——");
                                return (
                                  <div key={i} className="np-cal-upditem">
                                    {dash > 0 ? (
                                      <>
                                        <b>{n.slice(0, dash)}</b>
                                        {n.slice(dash)}
                                      </>
                                    ) : (
                                      n
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
                <div className="np-dialog-muted">
                  {t("Gitee 在国内网络环境下访问与下载更快，建议优先选择。")}
                </div>
                <div className="np-about-actions">
                  <Button
                    size="small"
                    intent="primary"
                    icon={ic(Download)}
                    loading={!!inPlace}
                    onClick={() => void inPlaceUpdate()}
                  >
                    {inPlace
                      ? inPlace.phase === "download"
                        ? t("下载中 {p}%", { p: inPlace.pct })
                        : inPlace.phase === "install"
                          ? t("安装中，完成后自动重启…")
                          : t("正在检查…")
                      : t("一键更新（自动安装）")}
                  </Button>
                  <div style={{ display: "flex", gap: "var(--np-gap)" }}>
                    <Button
                      size="small"
                      icon={ic(Download)}
                      onClick={() => void openUrl(RELEASE_URLS.gitee)}
                    >
                      {t("Gitee 下载")}
                    </Button>
                    <Button
                      size="small"
                      icon={ic(Link2)}
                      onClick={() => void openUrl(RELEASE_URLS.github)}
                    >
                      {t("GitHub 下载")}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </DialogBody>
      <DialogFooter
        actions={
          <>
            <Button size="small" icon={ic(Copy)} onClick={copyInfo}>
              {t("复制信息")}
            </Button>
            <Button
              size="small"
              icon={ic(RefreshCw)}
              disabled={busy}
              onClick={runCheck}
            >
              {t("检查更新")}
            </Button>
            <Button
              size="small"
              intent="primary"
              onClick={() => useUi.getState().closeAbout()}
            >
              {t("关闭")}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}

/** 信息行：复用属性对话框的 np-prop-* 布局（键定宽辅助色、值正文色）；
 *  wrap = 值折行完整展示不省略（设备环境排障信息截断即失效，2026-11-06） */
function AboutProp({ k, v, wrap }: { k: string; v: ReactNode; wrap?: boolean }) {
  return (
    <div className="np-prop-row">
      <span className="np-prop-key">{k}</span>
      {wrap ? (
        <div className="np-prop-val np-about-valwrap">{v}</div>
      ) : (
        <span className="np-prop-val np-ellipsis">{v}</span>
      )}
    </div>
  );
}

/** 版本简介行（2026-12-19）：发行说明头部「📌 本版简介」一句话摘要，
 *  有新版 = update.json summary；已最新 = 本版 UPDATE_HISTORY 摘要。
 *  样式与设置 → 更新历史的版本简介共用（np-versum，index.css） */
function VersionSummary({ text }: { text: string }) {
  return (
    <div className="np-versum">
      <span className="np-versum-tag">{t("本版简介")}</span>
      <span className="np-versum-text">{text}</span>
    </div>
  );
}

/** 顶栏关于钮的更新徽标（方案二定稿 2026-12-09）：有新版本时常驻
 *  accent「新」字小徽标（比旧 6px 圆点语义明确，悬浮 tip 两行明细） */
export function AboutBadge() {
  const hasNew = useUi((s) => s.aboutOpen === false && isUpdateAvailable(s.updateCheck));
  if (!hasNew) return null;
  return <span className="np-about-new">{t("新")}</span>;
}
