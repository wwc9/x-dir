// 索引模式（NTFS 秒搜）控件：状态轮询 hook + 状态条控制组（chip + 常驻开关）+ 进度弹层。
// 2026-10-16 从设置面板移入全盘搜索界面（AGENTS §4.3）；开关打开即弹出建立进度，
// 阶段归约在 lib/indexPhase.ts（纯函数配单测），完成/失败经灵动岛回执播报。
// 开启 = UAC 拉起提权守护（一次授权，后台常驻）；关闭 = 写停止文件优雅退出。
import { useEffect, useRef, useState } from "react";
import { Button, PopoverNext, Switch } from "@blueprintjs/core";
import { Check, Info, LoaderCircle, X } from "lucide-react";

import { api, type IndexStatus } from "../lib/ipc";
import {
  analyzeIndexPhase,
  errorSummary,
  readySummary,
  type IndexPhase,
} from "../lib/indexPhase";
import { DENSITY } from "../lib/tokens";
import { t } from "../lib/i18n";
import { useSettings } from "../stores/settings";
import { useUi } from "../stores/ui";
import { AppIcon, ic } from "./AppIcon";

/** 索引状态轮询：active 期间 2s 一次（index_status 读本地状态文件，开销可忽略） */
export function useIndexStatus(active: boolean): IndexStatus | null {
  const [status, setStatus] = useState<IndexStatus | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const tick = () =>
      api
        .indexStatus()
        .then((s) => {
          if (alive) setStatus(s);
        })
        .catch(() => undefined);
    tick();
    const t = window.setInterval(tick, 2000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [active]);
  return status;
}

/** 开关流程：先落偏好再调命令，失败回滚并提示；onOk = 开启成功后的回调（弹进度层） */
function toggleIndexMode(enabled: boolean, onToggle: (v: boolean) => void, onOk?: () => void) {
  onToggle(enabled);
  if (enabled) {
    api
      .enableIndexMode()
      .then(() => {
        useUi.getState().toast(t("已拉起索引守护进程，后台建索引中…"));
        onOk?.();
      })
      .catch((e) => {
        useUi.getState().toast(t("开启索引模式失败：{e}", { e: String(e) }), "error");
        onToggle(false);
      });
  } else {
    api
      .disableIndexMode()
      .then(() => useUi.getState().toast(t("已发送停止请求，守护进程保存索引后退出")))
      .catch((e) => {
        // 与开启分支对称：失败必须提示并回滚开关，不能吞成 unhandledrejection
        useUi.getState().toast(t("关闭索引模式失败：{e}", { e: String(e) }), "error");
        onToggle(true);
      });
  }
}

/** 开启索引的共用入口（2026-12-28 导出）：全盘搜索页的遍历截断补全按钮复用
 *  同一条 UAC 链路（开关落偏好 → enableIndexMode → 失败回滚 toast）；indexReady
 *  翻转后搜索 effect 自动重发，索引通道毫秒级出全量结果 */
export function enableIndexFlow() {
  toggleIndexMode(true, (v) => useSettings.getState().update({ nameIndex: { enabled: v } }));
}

const PHASE_LABEL: Record<IndexPhase, string> = {
  off: "索引模式",
  starting: "启动中…",
  building: "建索引中",
  ready: "索引模式",
  error: "索引错误",
  down: "守护离线",
};

/** 各卷进度行：状态小图标 + 盘符 + 条目数/错误 */
function VolumeRows({
  vols,
}: {
  vols: ReturnType<typeof analyzeIndexPhase>["vols"];
}) {
  if (!vols.length) return null;
  return (
    <div className="np-gsearch-idx-vols">
      {vols.map((v) => (
        <span key={v.letter} className="np-gsearch-idx-vol">
          {v.state === "building" ? (
            <span className="np-spin">
              <AppIcon icon={LoaderCircle} size={DENSITY.iconXs} />
            </span>
          ) : v.state === "error" ? (
            <AppIcon icon={X} size={DENSITY.iconXs} colorVar="--np-danger" />
          ) : (
            <AppIcon icon={Check} size={DENSITY.iconXs} colorVar="--np-accent" />
          )}
          <span className="np-gsearch-idx-vol-letter">{v.letter}:</span>
          <span className="np-gsearch-idx-vol-text">
            {v.state === "building"
              ? t("初建中（MFT 枚举）…")
              : v.state === "error"
                ? v.error
                : t("{n} 项", { n: v.entries.toLocaleString() })}
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * 状态条左端索引模式控制组：[dot+标签 chip] + [Switch 常驻开关]。
 * 开关直接可切；打开后自动弹出进度浮层，阶段（启动中/初建中/就绪/失败/离线）2s 刷新；
 * 全部就绪 / 出错时经灵动岛回执播报一次。dot 语义：accent=运行中 building 时脉冲、
 * muted=未开启、danger=离线/错误。
 */
export function IndexModeBar({ status }: { status: IndexStatus | null }) {
  const [open, setOpen] = useState(false);
  const enabled = useSettings((s) => s.nameIndex.enabled);
  const setEnabled = (v: boolean) => useSettings.getState().update({ nameIndex: { enabled: v } });
  const enabledAtRef = useRef<number | null>(null);
  const { phase, vols, totalEntries } = analyzeIndexPhase(
    status,
    enabled,
    enabledAtRef.current,
    Date.now(),
  );
  // 阶段心跳：分钟级轮询里驱动"启动中…"宽限超时回落离线（Date.now() 非响应式，补 1s tick）
  const [, forceTick] = useState(0);
  useEffect(() => {
    if (phase !== "starting") return;
    const t = window.setInterval(() => forceTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [phase]);

  // 成败回执：进入就绪/错误时播报一次（仅在建索引周期内：prev 为 starting/building）
  const prevPhaseRef = useRef<IndexPhase | null>(null);
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = phase;
    if (prev !== "starting" && prev !== "building") return;
    if (phase === "ready") {
      const s = readySummary(vols, totalEntries);
      if (s) useUi.getState().toast(t("索引已就绪：{s}", { s }));
    } else if (phase === "error") {
      const s = errorSummary(vols);
      if (s) useUi.getState().toast(t("索引建立失败：{s}", { s }), "error");
    }
    // vols/totalEntries 随轮询变化，但回执只在阶段翻转时发一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const onToggle = (v: boolean) => {
    if (v) enabledAtRef.current = Date.now();
    else enabledAtRef.current = null;
    toggleIndexMode(v, setEnabled, () => setOpen(true)); // 开启即弹进度层
  };

  return (
    <span className="np-gsearch-idxwrap">
      <PopoverNext
        isOpen={open}
        onInteraction={setOpen}
        placement="top-start"
        arrow={false}
        content={
          <div className="np-gsearch-idx-pop">
            {/* key = phase（2026-12-10 动效整体优化 P3）：阶段切换标题重挂
                即播 np-fade-in 淡入（index.css 动效统一段） */}
            <div className="np-gsearch-idx-title" key={phase}>
              {phase === "ready"
                ? t("索引已就绪（NTFS 秒搜生效中）")
                : phase === "building" || phase === "starting"
                  ? t("索引建立中…")
                  : phase === "error"
                    ? t("索引建立失败")
                    : phase === "down"
                      ? t("守护进程未运行")
                      : t("索引模式（NTFS 秒搜）")}
            </div>
            {phase === "starting" && (
              <div className="np-gsearch-idx-vols">
                <span className="np-gsearch-idx-vol">
                  <span className="np-spin">
                    <AppIcon icon={LoaderCircle} size={DENSITY.iconXs} />
                  </span>
                  <span className="np-gsearch-idx-vol-text">
                    {t("等待守护进程拉起（UAC 授权后自动进行）…")}
                  </span>
                </span>
              </div>
            )}
            <VolumeRows vols={vols} />
            {phase === "error" && (
              <div className="np-gsearch-idx-hint">
                {t("USN 日志重置类错误守护会自动重建并恢复；若该盘持续失败，重新开关一次索引模式可重试。")}
              </div>
            )}
            {phase === "down" && (
              <>
                <div className="np-gsearch-idx-hint">
                  {t("上次启动未成功或守护已退出（重启电脑后常见）；重新授权拉起即可恢复秒搜。")}
                </div>
                <Button
                  size="small"
                  intent="primary"
                  onClick={() => onToggle(true)}
                >
                  {t("重新启用索引")}
                </Button>
              </>
            )}
            {phase === "off" && (
              <div className="np-gsearch-idx-hint">
                {t("打开开关建立索引：毫秒级出结果并实时同步文件变更（开启时弹一次 UAC 授权）。")}
              </div>
            )}
            <div className="np-gsearch-idx-hint">
              {t("未提权 / 非 NTFS 盘自动回退实时遍历。索引存于程序目录 config\index，删除目录即卸载。")}
            </div>
          </div>
        }
      >
        <button
          className={`np-gsearch-idx np-gsearch-idx-${phase}`}
          data-tip={t("索引建立进度，点击查看详情")}
        >
          <span className="np-gsearch-idx-dot" />
          <span>{t(PHASE_LABEL[phase])}</span>
        </button>
      </PopoverNext>
      <Switch
        checked={enabled}
        data-tip={t("索引模式：借助 NTFS 索引毫秒级出结果，文件变动实时同步")}
        onChange={(e) => onToggle(e.currentTarget.checked)}
      />
    </span>
  );
}

/**
 * 全盘搜索页顶部的索引模式说明条（2026-11-24 用户需求「普通用户不知道索引模式
 * 的用处」）：索引未生效（开关未开 / 守护离线）时显示一行说明 + 开启入口；
 * 索引就绪或建立中不显示（开关已在干活，无需说教）。可关闭，关闭仅本页面
 * 生命周期——瞬态提示不属用户偏好，不落 settings.json（§12.6）。
 */
export function IndexModeNote({ status }: { status: IndexStatus | null }) {
  const [dismissed, setDismissed] = useState(false);
  const enabled = useSettings((s) => s.nameIndex.enabled);
  // status 未回执前不渲染（防首帧闪现后立刻消失的抖动）
  if (dismissed || status === null || (enabled && status.daemonAlive)) return null;
  const setEnabled = (v: boolean) =>
    useSettings.getState().update({ nameIndex: { enabled: v } });
  return (
    <div className="np-gsearch-idxnote">
      <AppIcon icon={Info} size={DENSITY.iconSm} colorVar="--np-accent" />
      <span
        className="np-gsearch-idxnote-text"
        data-tip={t(
          "当前为实时遍历扫描（大目录秒级起）；开启索引模式后，NTFS 名称索引让全盘搜索毫秒级出结果，文件变动实时同步。",
        )}
      >
        {t(
          "当前为实时遍历扫描（大目录秒级起）；开启索引模式后，NTFS 名称索引让全盘搜索毫秒级出结果，文件变动实时同步。",
        )}
      </span>
      <Button
        size="small"
        intent="primary"
        onClick={() => toggleIndexMode(true, setEnabled)}
      >
        {t("开启索引模式")}
      </Button>
      <Button
        minimal
        size="small"
        icon={ic(X)}
        aria-label={t("关闭提示")}
        data-tip={t("知道了")}
        onClick={() => setDismissed(true)}
      />
    </div>
  );
}
