// 设置浮窗（TitleBar 齿轮唤起，Dialog 浮窗样式，2026-10-14 定案）：左侧分类导航 +
// 右侧内容页（自滚动）。分类：外观 / 浏览 / 文件操作 / 全盘搜索 / 着色规则 / 快捷键 /
// 配置；取值统一走 settings.update()（settings.json 集中化）；控件与行布局按 §4.7。
// 右键菜单已独立为整页（MenuEditorPage），不再归属设置分类。
// 2026-12-21 用户需求「设置项越来越多，每个 tab 内梳理二级分类分组展示 + 说明
// 文字迁 tooltips」：各 tab 内容按 SetGroup 分组卡重排（surface-2 凹陷卡，配置页
// np-set-area 同款单源样式）；行说明不再平铺，由 SetRow 行标题旁问号图标的
// data-tip 悬浮提示承载。
import { useEffect, useState, Fragment, useRef, type CSSProperties, type ReactNode } from "react";
import { t, useT } from "../lib/i18n";
import {
  Button,
  Dialog,
  DialogBody,
  InputGroup,
  Slider,
  Switch,
} from "@blueprintjs/core";
import {
  CalendarDays,
  Camera,
  CircleHelp,
  ClipboardList,
  Copy,
  Download,
  Files,
  Gauge,
  FolderOpen,
  History,
  Keyboard,
  ImagePlus,
  Palette,
  Plus,
  Search,
  Settings,
  Tag,
  Terminal,
  X,
} from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";

import { api, type ColorRule, type SortKey, type SystemInfo, type TagColor, type ViewMode } from "../lib/ipc";
import { backupCreateNow, replayAfterConfigSwap } from "../lib/backupFlow";

/** 导入配置：选择导出 JSON → 确认覆盖 → 后端整体替换 settings.json + workspaces → 前端热重载 */
async function onImportConfig() {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open({
    title: t("导入 X-Dir 配置"),
    multiple: false,
    directory: false,
    filters: [{ name: "X-Dir 配置", extensions: ["json"] }],
  });
  if (typeof path !== "string" || !path) return;
  const ok = await confirmDialog({
    title: t("导入配置"),
    message: t("导入将覆盖当前全部设置与同名布局方案（不可撤销），确定继续吗？"),
    kind: "warn",
    okText: t("导入"),
  });
  if (!ok) return;
  try {
    // 丢弃挂起的防抖批量（导入整体覆盖语义）：挂起旧态若落在「导入已覆盖
    // 磁盘、load 未读到」窗口内会把导入整体回滚（2026-11-26 审计修复）
    await settlePendingSave(true);
    const r = await api.importConfig(path);
    // 热重载：设置重读（主题/缩放/右键菜单即时生效），布局方案列表经事件刷新
    await useSettings.getState().load();
    window.dispatchEvent(new Event("xdir-workspaces-changed"));
    replayAfterConfigSwap();
    useUi
      .getState()
      .toast(t("配置已导入（含 {n} 个布局方案）", { n: r.workspaces }));
  } catch (e) {
    useUi.getState().toast(t("导入失败：{e}", { e: String(e) }), "error");
  }
}
import { ZOOM_STEPS } from "../lib/zoom";
import { DENSITY } from "../lib/tokens";
import { SHORTCUT_GROUPS } from "../lib/shortcuts";
import { CLI_ARG_GROUPS, cliExampleArgs } from "../lib/cliArgs";
import { UPDATE_HISTORY, splitNoteCredit, splitNoteHeadDesc } from "../lib/updateHistory";
import { REPO_URLS } from "../lib/update";
import { hotkeySpecs } from "../lib/hotkey";
import { setThemeWithFx, settlePendingSave, useSettings, fxMotionOk } from "../stores/settings";
import { confirmDialog, useUi } from "../stores/ui";
import { AppIcon, GiteeIcon, GithubIcon, ic } from "./AppIcon";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { HotkeyRecorder } from "./HotkeyRecorder";
import { Seg } from "./ImgDialogs";
import { PERF_TABLE, detectTier, type PerfTier } from "../lib/perf";
import { ACCENT_PRESETS } from "../lib/accent";
import { FontPicker } from "./FontPicker";
import { searchSettings } from "../lib/settingsSearch";
import { NpSelect } from "./NpSelect";
import { GLASS_BGS, FONT_UI, TAG_COLORS, BACKUP_KEEP } from "../stores/settings";
import { SKINS, type Skin } from "../lib/skin";

const VIEW_LABELS: Record<ViewMode, string> = {
  list: "列表",
  details: "详细信息",
  grid: "缩略图",
};
const SORT_LABELS: Record<SortKey, string> = {
  name: "名称",
  size: "大小",
  mtime: "修改时间",
  type: "类型",
};

/** 截图热键（旧版 5 个预设下拉已退役 2026-10-30：改 HotkeyRecorder 按键录制，
 *  支持任意 Ctrl/Alt/Shift 组合——预设只是无录制器时的权宜） */

const TABS = [
  { id: "appearance", label: "外观", icon: Palette },
  { id: "perf", label: "性能", icon: Gauge },
  { id: "browse", label: "浏览", icon: FolderOpen },
  { id: "ops", label: "文件操作", icon: Files },
  { id: "search", label: "全盘搜索", icon: Search },
  { id: "shot", label: "截图", icon: Camera },
  { id: "clip", label: "剪贴板", icon: ClipboardList },
  { id: "calendar", label: "工作日历", icon: CalendarDays },
  { id: "rules", label: "着色规则", icon: Tag },
  { id: "keys", label: "快捷键", icon: Keyboard },
  { id: "config", label: "配置与备份", icon: Download },
  { id: "uhist", label: "更新历史", icon: History },
  { id: "cli", label: "命令参数", icon: Terminal },
] as const;
type TabId = (typeof TABS)[number]["id"];
/** 顶栏按钮直达某分类（如"自定义右键命令"钮 → commands） */
export type SettingsTabId = TabId;

/** 设备判定一次性拉取（模块级缓存）：外观页毛玻璃行与性能 tab 共用，每会话只拉一次 */
let perfInfoCache: { info: SystemInfo; remote: boolean } | null = null;
type PerfDetected = { tier: PerfTier; info: SystemInfo; remote: boolean };

/** 档位探测 hook：system_info + 远程会话一票判定（resolvePerf 的输入） */
function usePerfDetect(): PerfDetected | null {
  const [detected, setDetected] = useState<PerfDetected | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!perfInfoCache) {
        try {
          const [info, remote] = await Promise.all([
            api.systemInfo(),
            api.isRemoteSession(),
          ]);
          perfInfoCache = { info, remote };
        } catch {
          return;
        }
      }
      if (!alive || !perfInfoCache) return;
      setDetected({
        tier: detectTier(perfInfoCache.info, perfInfoCache.remote),
        info: perfInfoCache.info,
        remote: perfInfoCache.remote,
      });
    })();
    return () => {
      alive = false;
    };
  }, []);
  return detected;
}

/** 设备判定信息行（性能 tab）：展示硬件信号与自动判定结果 */
function PerfDeviceRow() {
  const t = useT();
  const detected = usePerfDetect();
  if (!detected) {
    return (
      <div className="np-set-row np-perf-device">
        <span className="np-set-label">{t("正在读取设备信息…")}</span>
      </div>
    );
  }
  // 设备摘要：CPU 主名（cpu 字符串自带「· N 线程」后缀，与独立线程数重复，裁掉）；
  // 全量文本流式换行展示，任何宽度都不截断
  const cpuName = detected.info.cpu.split(" · ")[0];
  const specs = [
    `${detected.info.cpuThreads} ${t("线程")}`,
    `${Math.round(detected.info.memoryGb)}GB ${t("内存")}`,
    detected.info.gpus[0] ?? t("未检出独立显卡"),
    cpuName,
    ...(detected.remote ? [t("远程会话")] : []),
  ].join(" · ");
  const tierText = detected.remote
    ? t("低性能档 · 远程会话")
    : detected.tier === "low"
      ? t("低性能档")
      : t("高性能档");
  return (
    <div className="np-set-row np-perf-device">
      <span className={`np-perf-tier is-${detected.remote ? "low" : detected.tier}`}>
        {tierText}
      </span>
      <span className="np-perf-specs">{specs}</span>
    </div>
  );
}

/** 统一行：左侧 标题（+问号提示承载完整说明）、右侧控件（分隔线由 .np-set-row
 *  相邻规则绘制）。2026-12-21 用户需求「说明文字用 tooltips 展示」：desc 不再
 *  平铺为行内小字，迁移到行标题旁问号图标的 data-tip（全局 np-tip 单例）。 */
function SetRow({ label, desc, children, className }: { label: string; desc?: string; children: ReactNode; className?: string }) {
  return (
    <div className={className ? `np-set-row ${className}` : "np-set-row"}>
      <div className="np-set-info">
        <span className="np-set-labelrow">
          <span className="np-set-label">{label}</span>
          {desc && (
            <span className="np-set-help" data-tip={desc}>
              <AppIcon icon={CircleHelp} size={DENSITY.iconXs} />
            </span>
          )}
        </span>
      </div>
      {children}
    </div>
  );
}

/** 二级分类分组卡（2026-12-21 用户需求「每个设置 tab 里面梳理二级分类，分组
 *  展示」）：每组 = surface-2 凹陷卡（复用配置页 np-set-area 单源样式）+
 *  组标题（正文 13px 加重）+ 可选说明行；组内设置行沿用 np-set-row，末行分隔线
 *  由 .np-set-area 作用域规则去除（卡缘收口） */
function SetGroup({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="np-set-area">
      <div className="np-set-area-title">{title}</div>
      {note && <div className="np-set-area-note">{note}</div>}
      {children}
    </section>
  );
}

/** 快捷键行标题拆解（2026-12-21 统一设置行高度）：SHORTCUT_GROUPS 清单标题
 *  尾部的括号说明 = 用途描述（55/100 条），迁移到 SetRow 问号提示（与全应用
 *  「说明迁 tooltips」同口径），行回到单行 40px 基线——zh 全角（/en 半角 (
 *  都拆（split 作用在 t() 译文之上，词条不动）；无括号整条作标题 */
function splitShortcutLabel(text: string): { label: string; desc?: string } {
  const i = text.search(/（| \(/);
  if (i < 0) return { label: text };
  const desc =
    text
      .slice(i)
      .replace(/^[（(]/, "")
      .replace(/[)）]\s*$/, "")
      .trim() || undefined;
  return { label: text.slice(0, i).trimEnd(), desc };
}

export function SettingsPanel() {
  const t = useT();
  const s = useSettings();
  /** 选背景图片（2026-12-18 从「选择图片」钮提取共用）：选「自定义图片」
   *  图案且尚未选图时自动唤起（用户反馈选完图案全白还找不到选图入口），
   *  取消 = 不改动，停留极光回退画布可稍后再选 */
  const pickBgImage = async (): Promise<void> => {
    const sel = await openFileDialog({
      title: t("选择背景图片"),
      multiple: false,
      directory: false,
      filters: [
        {
          name: t("图片"),
          extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"],
        },
      ],
    });
    if (typeof sel === "string")
      s.update({ glassBgCustom: sel, glassBgVeil: s.glassBgVeil });
  };
  /** 浮窗开合与直达分类状态在 useUi；打开时同步当前 tab（顶栏/其余入口只 set 状态） */
  const settingsTab = useUi((st) => st.settingsTab);
  const [tab, setTab] = useState<TabId>(settingsTab ?? "appearance");
  /** 内容页滚动容器（窗口毛玻璃开启后自动滚到页底亮出参数行，见开关 onChange） */
  const pageRef = useRef<HTMLDivElement | null>(null);
  const [quickRule, setQuickRule] = useState("");
  /** 字体大小输入缓冲（外观页，2026-12-08）：聚焦回显当前值，失焦/回车提交钳制 */
  const [fontText, setFontText] = useState("");
  /** 本地自动备份间隔输入缓冲（配置页，2026-12-12）：同备份保留上限输入模式 */
  const [abMinText, setAbMinText] = useState("");
  /** 云端自动备份间隔输入缓冲（配置页，2026-12-13）：同本地自动备份输入模式 */
  const [davAbMinText, setDavAbMinText] = useState("");
  /** 备份保留上限输入缓冲（配置页，2026-12-09）：同字体大小输入模式 */
  const [bkKeepText, setBkKeepText] = useState("");
  /** WebDAV 云端备份（配置页，2026-12-12）：密码输入缓冲（失焦提交到
   *  cloud-dav.secret，不回显）+ 已存凭据标记 + 连接测试状态 */
  const [davPassText, setDavPassText] = useState("");
  const [hasDavPass, setHasDavPass] = useState(false);
  const [davTest, setDavTest] = useState<{
    state: "idle" | "testing" | "ok" | "err";
    msg: string;
  }>({ state: "idle", msg: "" });
  useEffect(() => {
    api
      .cloudBackupStatus()
      .then((st) => setHasDavPass(st.hasPassword))
      .catch(() => undefined);
  }, []);
  /** 清理历史条目的天数输入（设置 → 剪贴板，2026-11-12 用户需求；0 = 全部） */
  const [clipClearDays, setClipClearDays] = useState(3);
  /** 设置搜索（2026-11-25）：非空时左栏导航切换为跨分类命中清单 */
  const [navQuery, setNavQuery] = useState("");
  /** 当前运行版本（更新历史 tab 标记「当前版本」行；node 测试环境 getVersion 缺失静默跳过） */
  const [curVer, setCurVer] = useState<string | null>(null);
  useEffect(() => {
    getVersion()
      .then(setCurVer)
      .catch(() => undefined);
  }, []);
  /** 界面语言（更新历史 notes 双语行选择，2026-12-07 用户需求） */
  const lang = useSettings((s) => s.lang);
  /** 工作日历分类新增（设置 → 日历，2026-11-13 增强批） */
  useEffect(() => {
    if (settingsTab) {
      setTab(settingsTab);
      // 每次打开设置重置搜索词（2026-11-26 用户需求），否则下次打开仍停留在上次命中清单
      setNavQuery("");
    }
  }, [settingsTab]);

  /** CLI 示例用的当前 exe 路径（设置 → 命令参数，2026-12-07）：进该页才拉取一次 */
  const [cliExe, setCliExe] = useState<string | null>(null);
  useEffect(() => {
    if (tab !== "cli" || cliExe) return;
    api
      .cliExePath()
      .then(setCliExe)
      .catch(() => undefined);
  }, [tab, cliExe]);


  /** 清空最近 N 天剪贴板条目：确认弹窗 → 命令（置顶/收藏豁免）→ 回执条数 */
  const clearRecentClips = async () => {
    const days = Math.max(0, Math.min(3650, Math.floor(clipClearDays || 0)));
    const ok = await confirmDialog({
      title: t("清理历史条目"),
      message:
        days === 0
          ? t("确定清空全部非置顶、非收藏条目吗？删除后不可恢复。")
          : t("确定删除最近 {n} 天的非置顶、非收藏条目吗？删除后不可恢复。", { n: days }),
      kind: "warn",
      okText: t("清空"),
    });
    if (!ok) return;
    try {
      const n = await api.cliphistClearRecent(days);
      useUi
        .getState()
        .toast(n > 0 ? t("已清理 {n} 条历史条目", { n }) : t("没有可清理的条目"));
    } catch (e) {
      useUi.getState().toast(t("清理失败：{e}", { e: String(e) }), "error");
    }
  };

  const setRule = (i: number, patch: Partial<ColorRule>) => {
    const rules = s.colorRules.map((r, j) => (j === i ? { ...r, ...patch } : r));
    s.update({ colorRules: rules });
  };

  /** 截图热键/开关变更：落盘并即时重注册（冲突经灵动岛回执提示）。
   *  系统热键为全量重建（§3.7 hotkeys_sync）：任一热键变更都重发全部 */
  const applyShotHotkey = (enabled: boolean, hotkey: string) => {
    s.update({ shotEnabled: enabled, shotHotkey: hotkey });
    api.hotkeysSync(hotkeySpecs(useSettings.getState())).catch((e) =>
      useUi.getState().toast(t("截图热键未生效：{e}", { e: String(e) }), "error"),
    );
  };

  /** 剪贴板历史总开关：落盘 + 热键重注册 + 监听启停；关闭时收起剪贴板浮窗 */
  const applyClipEnabled = (enabled: boolean) => {
    s.update({ cliphistEnabled: enabled });
    const st = useSettings.getState();
    if (!enabled) void api.cliphistHide().catch(() => undefined);
    void api
      .hotkeysSync(hotkeySpecs(st))
      .catch((e) => useUi.getState().toast(t("剪贴板热键未生效：{e}", { e: String(e) }), "error"));
    void api.cliphistConfigure(enabled, st.cliphistCapacity, st.cliphistKeepDays).catch(
      () => undefined,
    );
  };

  /** 剪贴板呼出热键变更：落盘并全量重注册 */
  const applyClipHotkey = (hotkey: string) => {
    s.update({ cliphistHotkey: hotkey });
    api.hotkeysSync(hotkeySpecs(useSettings.getState())).catch((e) =>
      useUi.getState().toast(t("剪贴板热键未生效：{e}", { e: String(e) }), "error"),
    );
  };

  /** 工作日历启用开关：落盘并全量重注册（2026-11-13 新功能） */
  const applyCalendarEnabled = (enabled: boolean) => {
    s.update({ calendarEnabled: enabled });
    api.hotkeysSync(hotkeySpecs(useSettings.getState())).catch((e) =>
      useUi.getState().toast(t("日历热键未生效：{e}", { e: String(e) }), "error"),
    );
  };

  /** 工作日历呼出热键变更：落盘并全量重注册 */
  const applyCalendarHotkey = (hotkey: string) => {
    s.update({ calendarHotkey: hotkey });
    api.hotkeysSync(hotkeySpecs(useSettings.getState())).catch((e) =>
      useUi.getState().toast(t("日历热键未生效：{e}", { e: String(e) }), "error"),
    );
  };

  /** 全盘搜索呼出热键变更：落盘并全量重注册（2026-11-25 新功能；功能常驻
   *  无开关，热键恒注册） */
  const applyGsearchHotkey = (hotkey: string) => {
    s.update({ gsearchHotkey: hotkey });
    api.hotkeysSync(hotkeySpecs(useSettings.getState())).catch((e) =>
      useUi.getState().toast(t("全盘搜索热键未生效：{e}", { e: String(e) }), "error"),
    );
  };

  /** 容量/天数护栏变更：落盘并推送后端 */
  const applyClipLimits = (
    capacity: number,
    keepDays: number,
    excludeApps?: string,
    richText?: boolean,
  ) => {
    if (excludeApps !== undefined) s.update({ cliphistExcludeApps: excludeApps });
    else if (richText !== undefined) s.update({ cliphistRichText: richText });
    else s.update({ cliphistCapacity: capacity, cliphistKeepDays: keepDays });
    const st = useSettings.getState();
    void api
      .cliphistConfigure(
        st.cliphistEnabled,
        excludeApps !== undefined || richText !== undefined ? st.cliphistCapacity : capacity,
        excludeApps !== undefined || richText !== undefined ? st.cliphistKeepDays : keepDays,
        excludeApps ?? st.cliphistExcludeApps,
        richText ?? st.cliphistRichText,
      )
      .catch(() => undefined);
  };

  return (
    <Dialog
      isOpen={settingsTab !== null}
      onClose={() => useUi.getState().closeSettings()}
      title={t("设置")}
      icon={ic(Settings)}
      canOutsideClickClose
      className="np-dialog np-settingsdlg"
      /* 宽度：≤125% 按 1/--np-ui-zoom 补偿（占窗比例恒定）；>125% 起保底
         640 CSS（2026-12-07 用户反馈「175% 时设置页不能看了」——恒比外框
         在高缩放档会把内容区压瘪，下限保内容可用；92vw 兜底永不溢出窗口）。
         2026-12-08 用户需求「放大 100% 缩放时的默认尺寸」：基准 720 → 880
         （高度基准同批 520 → 640，见 index.css .np-settingsdlg .np-settings），
         下限随之 560 → 640（高倍档内容区同步加宽） */
      style={{ width: "min(max(640px, calc(880px / var(--np-ui-zoom, 1))), 92vw)" }}
    >
      <DialogBody>
        <div className="np-settings">
      <nav className="np-settings-nav">
        {/* 设置搜索（2026-11-25）：跨分类行索引命中清单，点击直跳对应分类页 */}
        <InputGroup
          small
          leftElement={ic(Search)}
          className="np-settings-search"
          placeholder={t("搜索设置")}
          value={navQuery}
          onChange={(e) => setNavQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setNavQuery("");
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        {navQuery.trim() ? (
          (() => {
            const hits = searchSettings(
              navQuery,
              Object.fromEntries(TABS.map((x) => [x.id, x.label] as const)),
            );
            if (!hits.length)
              return <div className="np-settings-nohit">{t("没有匹配的设置项")}</div>;
            return hits.map((h) => {
              const tabMeta = TABS.find((x) => x.id === h.tab);
              return (
                <button
                  key={`${h.tab}:${h.title}`}
                  className={`np-settings-hit ${tab === h.tab ? "is-on" : ""}`}
                  onClick={() => setTab(h.tab)}
                >
                  <span className="np-ellipsis">{t(h.title)}</span>
                  <span className="np-settings-hit-tab">{t(tabMeta?.label ?? "")}</span>
                </button>
              );
            });
          })()
        ) : (
          TABS.map((tb) => (
            <button
              key={tb.id}
              className={`np-settings-nav-item ${tab === tb.id ? "is-on" : ""}`}
              onClick={() => setTab(tb.id)}
              /* 窄框折叠态（@container 导航收成图标列）标签隐藏，提示承载可发现性 */
              data-tip={t(tb.label)}
            >
              <AppIcon icon={tb.icon} size={DENSITY.iconSm} />
              <span className="np-ellipsis">{t(tb.label)}</span>
            </button>
          ))
        )}
      </nav>
      {/* key = tab（2026-12-10 动效整体优化 P2）：切分类整页重挂即播 np-page-in
          进场（页内状态都在本组件层级，重挂无状态丢失；页内容本就随 tab 条件
          渲染全量换血，重挂只是给了进场动画一个触发点） */}
      <div className="np-settings-page" key={tab} ref={pageRef}>
        {tab === "appearance" && (
          <>
            {/* ── 二级分类分组（2026-12-21）：主题与语言 / 字体与缩放 / 文件图标 /
                面板外观 / 窗口毛玻璃 ── */}
            <SetGroup title={t("主题与语言")}>
            <SetRow label={t("主题")} desc={t("跟随 Windows 深浅色自动切换，或固定浅色 / 深色")}>
              {/* 共享 Seg（滑块层供 accent 胶囊）；揭示特效取选中按钮圆心 */}
              <Seg
                value={s.theme}
                options={(["system", "light", "dark"] as const).map((th) => ({
                  value: th,
                  label: th === "system" ? t("跟随系统") : th === "light" ? t("浅色") : t("深色"),
                }))}
                onChange={(th, e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setThemeWithFx(th, {
                    x: r.left + r.width / 2,
                    y: r.top + r.height / 2,
                  });
                }}
              />
            </SetRow>
            {/* 界面风格皮肤（2026-12-26 科技主题比选定案 F「蓝图」）：default =
                出厂极简现代 / blueprint = 工程图纸线框风；只切 CSS 作用域类，
                与窗口毛玻璃互斥（下方毛玻璃行说明随切） */}
            <SetRow
              label={t("界面风格")}
              desc={t("整套界面的视觉风格：蓝图 = 工程图纸线框风（深色晒图蓝 / 浅色白图），选中为红铅笔斜线")}
            >
              <Seg<Skin>
                value={s.skin}
                options={SKINS.map((x) => ({ value: x.key, label: t(x.label) }))}
                onChange={(skin) => s.update({ skin })}
              />
            </SetRow>
            <SetRow label={t("语言")} desc={t("界面显示语言，切换即时生效")}>
              {/* 专属字面量「中文」：不得复用尺寸档的 t("中")（其 EN 词条是 Medium）；
                  与标题栏快捷设置浮窗的语言行同款控件 */}
              <Seg<"zh" | "en">
                value={lang}
                options={[
                  { value: "zh", label: t("中文") },
                  { value: "en", label: "EN" },
                ]}
                onChange={(l) => useSettings.getState().update({ lang: l })}
              />
            </SetRow>
            {/* 强调色（2026-11-25 用户需求）：预设色板一键换 --np-accent 全链，
                default = 回到出厂蓝；圆点取值随浅/深主题切预设对应档 */}
            <SetRow label={t("强调色")} desc={t("选中态、按钮与高亮的主题色，浅深主题各自适配")}>
              <div className="np-accent-swatches" role="group" aria-label={t("强调色")}>
                {ACCENT_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    className={`np-accent-swatch ${s.accent === p.id ? "is-on" : ""}`}
                    data-tip={t(p.label)}
                    aria-label={t(p.label)}
                    aria-pressed={s.accent === p.id}
                    onClick={() => s.update({ accent: p.id })}
                  >
                    <span
                      className="np-accent-dot"
                      style={
                        { "--sw": p.light, "--sw-d": p.dark } as CSSProperties
                      }
                    />
                  </button>
                ))}
              </div>
            </SetRow>
            </SetGroup>
            <SetGroup title={t("字体与缩放")}>
            <SetRow label={t("界面缩放")} desc={t("Ctrl +/−/0 或 Ctrl+滚轮，作用于全部界面")}>
              <NpSelect
                value={s.uiZoom}
                options={ZOOM_STEPS.map((z) => ({ value: z, label: `${Math.round(z * 100)}%` }))}
                onChange={(z) => s.update({ uiZoom: z })}
              />
            </SetRow>
            {/* 字体大小（2026-12-08 用户需求「只放大字体，不放大窗口」）：
                自定义输入（11–18px，默认 13）——区别于界面缩放的等比全局放大，
                经 --np-font-scale 只缩放文字 token，行高/控件高不随 */}
            <SetRow label={t("字体大小")} desc={t("只放大界面文字（11–18，默认 13），窗口与控件尺寸不变；留空或非法值回落 13")}>
              <div className="np-fontsz">
                <input
                  className="bp6-input np-fontsz-input"
                  inputMode="numeric"
                  value={fontText}
                  placeholder={String(s.fontUi)}
                  aria-label={t("正文字号（px）")}
                  data-tip={t("输入 11–18 的字号值，回车或失焦生效；留空回落 13")}
                  onChange={(e) => setFontText(e.target.value.replace(/\D/g, "").slice(0, 2))}
                  onFocus={(e) => {
                    setFontText(String(s.fontUi));
                    e.target.select();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  onBlur={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    s.update({
                      fontUi:
                        Number.isFinite(v) && v >= FONT_UI.min && v <= FONT_UI.max
                          ? v
                          : FONT_UI.def,
                    });
                    setFontText("");
                  }}
                />
                <span className="np-fontsz-unit">px</span>
              </div>
            </SetRow>
            {/* 字体族（2026-12-14 界面友好度批；2026-12-15 用户需求「只要展示
                同时支持中英文的字体」）：DirectWrite 枚举系统字体，清单只列
                cjk 探针命中的中英双语字体（含简体特有字探针，日韩字体排除）；
                经 --np-font-face-user 内联覆写 body 回退链 */}
            <SetRow label={t("字体族")} desc={t("界面字体（系统已装、支持中文的字体，可搜索预览）；切换即时生效")}>
              <FontPicker value={s.fontFace} onChange={(v) => s.update({ fontFace: v })} />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("文件图标与角标")}>
            <SetRow label={t("真实文件图标")} desc={t("提取文件关联的系统图标，替代内置线性图标")}>
              <Switch
                checked={s.realIcons}
                onChange={(e) => s.update({ realIcons: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("文件角标（同步/共享/加密）")}
              desc={t(
                "逐文件询问系统注册的网盘、加密软件等角标处理器，自动显示各软件的文件状态角标",
              )}
            >
              <Switch
                checked={s.overlayBadges}
                onChange={(e) => s.update({ overlayBadges: e.currentTarget.checked })}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("圆角与间隔")}>
            <SetRow
              label={t("面板圆角")}
              desc={
                // 蓝图皮肤面板恒为直角（工程图纸语言），滑杆值保留待切回默认风格生效
                s.skin === "blueprint"
                  ? t("蓝图风格下面板恒为直角，此值切回默认风格后生效")
                  : t("窗格、侧栏卡片、导航树、对话框等所有面板的统一圆角半径")
              }
            >
              <div className="np-set-slider">
                <Slider
                  min={0}
                  max={24}
                  stepSize={1}
                  labelValues={[]}
                  value={s.uiRadius}
                  onChange={(v) => s.update({ uiRadius: Array.isArray(v) ? v[0] : v })}
                />
                <span className="np-set-slider-val">{s.uiRadius} px</span>
              </div>
            </SetRow>
            <SetRow
              label={t("组件间隔")}
              desc={t("窗格之间及各卡片组件的间隔（设为 0 时窗格贴合，分隔条热区悬跨缝隙仍可拖拽）")}
            >
              <div className="np-set-slider">
                <Slider
                  min={0}
                  max={24}
                  stepSize={1}
                  labelValues={[]}
                  value={s.uiGap}
                  onChange={(v) => s.update({ uiGap: Array.isArray(v) ? v[0] : v })}
                />
                <span className="np-set-slider-val">{s.uiGap} px</span>
              </div>
            </SetRow>
            </SetGroup>
            <SetGroup title={t("窗口毛玻璃")}>
            <SetRow
              label={t("窗口毛玻璃")}
              desc={
                // 与蓝图皮肤互斥：皮肤在位时毛玻璃暂停（设置值保留）
                s.skin === "blueprint"
                  ? t("蓝图风格下毛玻璃暂停生效，切回默认风格后恢复")
                  : t("画布铺柔和渐变，窗格与浮层实时模糊透出底色；低性能档默认关，可手动开启")
              }
            >
              {/* 2026-11-18 用户定案：与上方真实文件图标行同为开关（Switch），
                  替代关/开分段。2026-11-18 二次定案：放开低性能档禁用——
                  档位点击按预设切换（低配默认关），手动开关随时可用 */}
              <Switch
                checked={s.windowGlass === "on"}
                onChange={(e) => {
                  const m = e.currentTarget.checked ? "on" : "off";
                  s.update({ windowGlass: m });
                  useUi
                    .getState()
                    .toast(`${t("窗口毛玻璃")}：${m === "off" ? t("关") : t("开")}`);
                  if (m === "on") {
                    // 开启瞬间本组下方即刻展开 7 行玻璃参数（背景图案/自定义图片/
                    // 蒙版/四参数），而开关常停在视口底部——新行全部在折叠线下
                    // 看不到存在（2026-12-21 用户实报）：滚到页底亮出全部参数。
                    // 双 rAF 等条件行挂载完成再滚；动效走 fxMotionOk 统一闸
                    requestAnimationFrame(() =>
                      requestAnimationFrame(() => {
                        const page = pageRef.current;
                        if (page) page.scrollTo({ top: page.scrollHeight, behavior: fxMotionOk() ? "smooth" : "auto" });
                      }),
                    );
                  }
                }}
              />
            </SetRow>
                        {/* 玻璃背景图案（2026-11-18 收敛：极光基座+自定义图片）：仅毛玻璃模式生效 */}
            {s.windowGlass === "on" && (
              <>
                <SetRow label={t("背景图案")} desc={t("毛玻璃画布的背景图案，任意图案下弹窗与霜面均可读")}>
                  <NpSelect
                    value={s.glassBg}
                    options={GLASS_BGS.map((x) => ({ value: x.key, label: t(x.label) }))}
                    onChange={(v) => {
                      s.update({ glassBg: v });
                      // 选「自定义图片」而尚未选图：立即唤起选图器（2026-12-18
                      // 用户反馈「没有选择背景图片的窗口」——选完图案全白，
                      // 不知晓需另点下方「选择图片」钮）
                      if (v === "custom" && !s.glassBgCustom) void pickBgImage();
                    }}
                  />
                </SetRow>
                {/* 自定义图片+蒙版浓度紧跟背景图案（2026-12-21 用户需求两行
                    一起上移）：选「自定义图片」后下一项即选图与蒙版 */}
                {s.glassBg === "custom" && (
                  <>
                    <SetRow
                      label={t("自定义图片")}
                      desc={t("选择本机图片作为毛玻璃画布；路径持久化，移动原文件后需重新选择")}
                    >
                      <div className="np-set-pathline">
                        <span className="np-set-path">
                          {/* 反斜杠后插零宽空格：换行优先发生在路径分隔处，
                             扩展名不被截断（jpg 不再切成 j/pg） */}
                          {s.glassBgCustom
                            ? s.glassBgCustom.split("\\").join("\\\u200b")
                            : t("未选择图片")}
                        </span>
                        <Button
                          minimal
                          size="small"
                          icon={ic(ImagePlus)}
                          data-tip={t("选择背景图片")}
                          onClick={() => void pickBgImage()}
                        >
                          {t("选择图片")}
                        </Button>
                      </div>
                    </SetRow>
                    <SetRow
                      label={t("蒙版浓度")}
                      desc={t("叠加在自定义图片上的可读性蒙版（浅色蒙白雾、深色蒙夜幕）")}
                    >
                      <div className="np-set-slider">
                        <Slider
                          min={0}
                          max={60}
                          stepSize={1}
                          labelValues={[]}
                          value={s.glassBgVeil}
                          onChange={(v) => s.update({ glassBgVeil: Array.isArray(v) ? v[0] : v })}
                        />
                        <span className="np-set-slider-val">{s.glassBgVeil} %</span>
                      </div>
                    </SetRow>
                  </>
                )}
                <SetRow
                  label={t("模糊强度")}
                  desc={t("玻璃卡片与浮层的实时模糊半径；0 = 不模糊，弹窗恒 40 保可读性")}
                >
                  <div className="np-set-slider">
                    <Slider
                      min={0}
                      max={48}
                      stepSize={1}
                      labelValues={[]}
                      value={s.glassBlur}
                      onChange={(v) => s.update({ glassBlur: Array.isArray(v) ? v[0] : v })}
                    />
                    <span className="np-set-slider-val">{s.glassBlur} px</span>
                  </div>
                </SetRow>
                <SetRow
                  label={t("霜面浓度")}
                  desc={t("玻璃卡片霜面的不透明度，越高越实、越低越透；弹窗与菜单恒强霜保可读性")}
                >
                  <div className="np-set-slider">
                    <Slider
                      min={20}
                      max={80}
                      stepSize={1}
                      labelValues={[]}
                      value={s.glassFrost}
                      onChange={(v) => s.update({ glassFrost: Array.isArray(v) ? v[0] : v })}
                    />
                    <span className="np-set-slider-val">{s.glassFrost} %</span>
                  </div>
                </SetRow>
                <SetRow
                  label={t("弹层模糊")}
                  desc={t("弹窗与菜单等浮层的模糊半径；菜单随弹窗按比例联动，8px 下限保可读")}
                >
                  <div className="np-set-slider">
                    <Slider
                      min={0}
                      max={64}
                      stepSize={1}
                      labelValues={[]}
                      value={s.glassPopBlur}
                      onChange={(v) => s.update({ glassPopBlur: Array.isArray(v) ? v[0] : v })}
                    />
                    <span className="np-set-slider-val">{s.glassPopBlur} px</span>
                  </div>
                </SetRow>
                <SetRow
                  label={t("弹层浓度")}
                  desc={t("弹窗与菜单等浮层的霜面浓度，越高越实；弹窗染色渐变按比例缩放")}
                >
                  <div className="np-set-slider">
                    <Slider
                      min={40}
                      max={95}
                      stepSize={1}
                      labelValues={[]}
                      value={s.glassPopFrost}
                      onChange={(v) => s.update({ glassPopFrost: Array.isArray(v) ? v[0] : v })}
                    />
                    <span className="np-set-slider-val">{s.glassPopFrost} %</span>
                  </div>
                </SetRow>
              </>
            )}
            </SetGroup>
          </>
        )}
        {tab === "perf" && (
          <>
            <SetGroup title={t("性能模式")}>
            <SetRow
              className="np-set-wrap"
              label={t("性能模式")}
              desc={t("「自动」按设备判定（远程会话/CPU/内存/显卡），切换即应用下表差异，可随时改回")}
            >
              <Seg<"auto" | "high" | "low">
                value={s.perfMode}
                onChange={(mode) => {
                  s.update({ perfMode: mode });
                  s.applyPerfMode(mode === "auto" ? s.perfTier : mode);
                }}
                options={[
                  { value: "auto", label: t("自动") },
                  { value: "high", label: t("高性能") },
                  { value: "low", label: t("低性能") },
                ]}
              />
            </SetRow>
            <PerfDeviceRow />
            <div className="np-perf-table" role="table">
              <div className="np-perf-tr np-perf-th" role="row">
                <span>{t("设置项")}</span>
                <span>{t("高性能")}</span>
                <span>{t("低性能")}</span>
              </div>
              {PERF_TABLE.map((row) => (
                <div className="np-perf-tr" role="row" key={row.label}>
                  <span className="np-perf-k">{t(row.label)}</span>
                  <span>{t(row.high)}</span>
                  <span>{t(row.low)}</span>
                </div>
              ))}
            </div>
            <div className="np-dialog-muted" style={{ marginTop: 10 }}>
              {t("切换模式会立即应用上表全部差异；自动档只按设备决定默认，之后各项仍可在对应设置页手动调整。")}
            </div>
            </SetGroup>
          </>
        )}
        {tab === "browse" && (
          <>
            {/* ── 二级分类分组（2026-12-21）：标签与会话 / 文件列表 / 预览 / 外部程序 ── */}
            <SetGroup title={t("标签与会话")}>
            <SetRow label={t("新标签默认视图")} desc={t("新开标签页进入的显示模式")}>
              <NpSelect
                value={s.defaultView}
                options={(["details", "list", "grid"] as ViewMode[]).map((v) => ({
                  value: v,
                  label: t(VIEW_LABELS[v]),
                }))}
                onChange={(v) => s.update({ defaultView: v })}
              />
            </SetRow>
            <SetRow label={t("新标签默认排序")} desc={t("新开标签页的排序字段与方向")}>
              <span className="np-set-sort">
                <NpSelect
                  value={s.defaultSort.key}
                  options={(Object.keys(SORT_LABELS) as SortKey[]).map((k) => ({
                    value: k,
                    label: t(SORT_LABELS[k]),
                  }))}
                  onChange={(k) => s.update({ defaultSort: { ...s.defaultSort, key: k } })}
                />
                <NpSelect
                  value={s.defaultSort.dir}
                  options={[
                    { value: "asc", label: t("升序") },
                    { value: "desc", label: t("降序") },
                  ]}
                  onChange={(dir) => s.update({ defaultSort: { ...s.defaultSort, dir } })}
                />
              </span>
            </SetRow>
            <SetRow label={t("启动时恢复上次会话")} desc={t("重启后还原窗格、标签与路径")}>
              <Switch
                checked={s.restoreLastSession}
                onChange={(e) => s.update({ restoreLastSession: e.currentTarget.checked })}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("文件列表")}>
            <SetRow label={t("显示隐藏文件")} desc={t("列出带隐藏属性与点开头的文件")}>
              <Switch
                checked={s.showHidden}
                onChange={(e) => s.update({ showHidden: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("云状态显示文字")}
              desc={t("云同步目录状态列在图标旁显示「仅联机/本地可用/始终保留」文字，默认仅图标")}
            >
              <Switch
                checked={s.statusTextVisible}
                onChange={(e) => s.update({ statusTextVisible: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("是否展示文件夹的大小")}
              desc={t("开启后文件夹行异步计算并显示递归体积（大文件夹稍后补齐，单文件夹上限 20 万文件）；关闭后大小列留空")}
            >
              <Switch
                checked={s.showFolderSize}
                onChange={(e) => s.update({ showFolderSize: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("记忆目录选中集")}
              desc={t("离开目录时快照勾选，回到该目录自动恢复（Ctrl+A / Esc 等显式操作不受影响）")}
            >
              <Switch
                checked={s.rememberSelection}
                onChange={(e) => s.update({ rememberSelection: e.currentTarget.checked })}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("预览")}>
            <SetRow
              label={t("预览模式")}
              desc={t("空格与「预览」的唤起口径：独立窗口 = 每次预览开一个可拖动/缩放/置顶的独立窗口，可多开并存，Esc 逐个关闭（同一文件自动聚焦已开窗口）；窗格独立 = 恒开活动窗格右侧预览栏（每窗格独立）；自动 = 有窗格预览栏在场时预览开在窗格右侧，否则开独立窗口")}
            >
              <Seg<"window" | "pane" | "auto">
                value={s.pvMode}
                onChange={(mode) => s.update({ pvMode: mode })}
                options={[
                  { value: "window", label: t("独立窗口") },
                  { value: "pane", label: t("窗格独立") },
                  { value: "auto", label: t("自动") },
                ]}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("终端")}>
            <SetRow label={t('“在终端打开”使用')} desc={t("右键菜单终端项调用的 Shell")}>
              <NpSelect
                value={s.terminal}
                options={[
                  { value: "powershell", label: "PowerShell" },
                  { value: "cmd", label: t("CMD（命令提示符）") },
                ]}
                onChange={(t) => s.update({ terminal: t })}
              />
            </SetRow>
            </SetGroup>
          </>
        )}
        {tab === "ops" && (
          <>
            {/* ── 二级分类分组（2026-12-21）：确认提示 / 复制与移动 ── */}
            <SetGroup title={t("确认提示")}>
            <SetRow
              label={t("删除前确认")}
              desc={t("删除到回收站前弹出确认框（默认直删；弹窗内勾选「以后不再确认」即关闭本开关）")}
            >
              <Switch
                checked={s.confirmDelete}
                onChange={(e) => s.update({ confirmDelete: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("关闭窗格前确认")}
              desc={t("关闭含标签的窗格前弹出确认框（弹窗内勾选「以后不再确认」即关闭本开关）")}
            >
              <Switch
                checked={s.confirmClosePane}
                onChange={(e) => s.update({ confirmClosePane: e.currentTarget.checked })}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("复制与移动")}>
            <SetRow
              label={t("系统进度与冲突框")}
              desc={t("复制 / 移动走 Windows 原生 IFileOperation（进度/冲突由系统承担，快操作系统不弹进度窗；关闭 = 灵动岛字节级进度 + 应用内冲突框）")}
            >
              <Switch
                checked={s.nativeFileOps}
                onChange={(e) => s.update({ nativeFileOps: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("覆盖前旧文件移入回收站")}
              desc={t("覆盖同名文件前先把目标位置的旧文件移入回收站，误覆盖可从回收站找回；开启后传输走应用内引擎使本设置生效")}
            >
              <Switch
                checked={s.overwriteToRecycleBin}
                onChange={(e) => s.update({ overwriteToRecycleBin: e.currentTarget.checked })}
              />
            </SetRow>
            </SetGroup>
          </>
        )}
        {tab === "search" && (
          <>
            {/* ── 二级分类分组（2026-12-21）：呼出 / 结果展示 ── */}
            <SetGroup title={t("热键")}>
            <SetRow
              label={t("呼出热键（自定义）")}
              desc={t("系统级全局热键，任意界面可按：聚焦主窗并打开全盘搜索，光标直达搜索框；点击后直接按下组合键录制，更改即时生效")}
            >
              <HotkeyRecorder
                value={s.gsearchHotkey}
                onApply={(h) => applyGsearchHotkey(h)}
                notify={(msg) => useUi.getState().toast(msg, "error")}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("结果展示")}>
            <SetRow label={t("预览面板")} desc={t("结果右侧内嵌文件预览，分隔条可拖宽")}>
              <Switch
                checked={s.gsearchPreview}
                onChange={(e) => s.update({ gsearchPreview: e.currentTarget.checked })}
              />
            </SetRow>
            </SetGroup>
            <div className="np-set-hint">
              {t("索引模式（NTFS 秒搜）开关已移至「全盘搜索」面板底部状态条，点击指示签即可管理。")}
            </div>
          </>
        )}
        {tab === "shot" && (
          <>
            {/* ── 二级分类分组（2026-12-21）：启用与热键 / 框选 ── */}
            <SetGroup title={t("启用与热键")}>
            <SetRow label={t("启用截图")} desc={t("关闭后停用截图功能：全局热键失效，顶栏入口隐藏")}>
              <Switch
                checked={s.shotEnabled}
                onChange={(e) => applyShotHotkey(e.currentTarget.checked, s.shotHotkey)}
              />
            </SetRow>
            <SetRow
              label={t("热键键位（自定义）")}
              desc={t("点击后直接按下组合键录制；需含 Ctrl / Alt / Shift 修饰键（或单独 F1-F12），更改即时生效")}
            >
              <HotkeyRecorder
                value={s.shotHotkey}
                disabled={!s.shotEnabled}
                onApply={(h) => applyShotHotkey(s.shotEnabled, h)}
                notify={(msg) => useUi.getState().toast(t("截图热键未生效：{e}", { e: String(msg) }), "error")}
              />
            </SetRow>
            <SetRow label={t("立即试一次")} desc={t("直接开始一次截图（等同按下全局热键）")}>
              <Button
                minimal
                size="small"
                disabled={!s.shotEnabled}
                onClick={() => void api.shotBegin().catch(() => undefined)}
              >
                {t("截图…")}
              </Button>
            </SetRow>
            </SetGroup>
            <SetGroup title={t("框选")}>
            <SetRow
              label={t("十字辅助线")}
              desc={t(
                "框选时跟随光标的水平/垂直全屏细线（确认选区后自动隐藏）；低配置电脑关闭可减少覆盖层的合成开销",
              )}
            >
              <Switch
                checked={s.shotCrosshair}
                onChange={(e) => s.update({ shotCrosshair: e.currentTarget.checked })}
              />
            </SetRow>
            </SetGroup>
            <div className="np-set-hint">
              {t(
                "截图支持框选 / 窗口识别 / 矩形·椭圆·箭头·画笔·马克笔·文字标注 / 马赛克与模糊 / 序号标记 / 滚动长截图 / 贴图（钉在屏幕上）/ 复制与保存；关闭 X-Dir 后热键失效。",
              )}
            </div>
          </>
        )}
        {tab === "clip" && (
          <>
            {/* ── 二级分类分组（2026-12-21）：启用与热键 / 记录 / 容量与清理 / 备份 ── */}
            <SetGroup title={t("启用与热键")}>
            <SetRow
              label={t("启用剪贴板历史")}
              desc={t("后台记录复制/剪切的文本·图片·文件，存本地 clipboard.db（不上传；关闭 X-Dir 后监听停止，历史保留）")}
            >
              <Switch
                checked={s.cliphistEnabled}
                onChange={(e) => applyClipEnabled(e.currentTarget.checked)}
              />
            </SetRow>
            <SetRow
              label={t("呼出热键（自定义）")}
              desc={t("系统级全局热键，任意界面可按；点击后直接按下组合键录制，更改即时生效")}
            >
              <HotkeyRecorder
                value={s.cliphistHotkey}
                disabled={!s.cliphistEnabled}
                onApply={(h) => applyClipHotkey(h)}
                notify={(msg) => useUi.getState().toast(msg, "error")}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("记录与粘贴")}>
            <SetRow
              label={t("选中后直接粘贴")}
              desc={t("回写剪贴板后自动切回原窗口并模拟 Ctrl+V；对管理员权限窗口等场景失败时降级为仅复制")}
            >
              <Switch
                checked={s.cliphistDirectPaste}
                onChange={(e) => s.update({ cliphistDirectPaste: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("富文本保真")}
              desc={t("记录文本条目的 HTML 格式，粘贴回 Word/浏览器/邮件保留加粗与颜色（纯文本粘贴不受影响）")}
            >
              <Switch
                checked={s.cliphistRichText}
                onChange={(e) =>
                  applyClipLimits(s.cliphistCapacity, s.cliphistKeepDays, undefined, e.currentTarget.checked)
                }
              />
            </SetRow>
            <SetRow
              label={t("排除应用")}
              desc={t("这些程序复制的内容不入库（进程名，逗号分隔，写 excel 或 excel.exe 均可）")}
            >
              <input
                className="np-set-quickadd-input"
                style={{ width: "240px" }}
                value={s.cliphistExcludeApps}
                spellCheck={false}
                onChange={(e) =>
                  applyClipLimits(s.cliphistCapacity, s.cliphistKeepDays, e.target.value)
                }
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("容量与清理")}>
            <SetRow label={t("历史容量")} desc={t("超过上限自动删除最旧的未置顶条目")}>
              <NpSelect
                value={s.cliphistCapacity}
                options={[200, 500, 1000, 2000].map((v) => ({
                  value: v,
                  label: t("{n} 条", { n: v }),
                }))}
                onChange={(v) => applyClipLimits(v, s.cliphistKeepDays)}
              />
            </SetRow>
            <SetRow label={t("保留天数")} desc={t("到期自动清理（置顶条目豁免）")}>
              <NpSelect
                value={s.cliphistKeepDays}
                options={[
                  { value: 7, label: t("7 天") },
                  { value: 30, label: t("30 天") },
                  { value: 90, label: t("90 天") },
                  { value: 0, label: t("永不清") },
                ]}
                onChange={(v) => applyClipLimits(s.cliphistCapacity, v)}
              />
            </SetRow>
            <SetRow
              label={t("清理历史条目")}
              desc={t("删除最近 N 天的非置顶、非收藏条目（不可恢复）；填 0 = 清空全部")}
            >
              {/* 控件打包 np-btnrow（2026-12-21 统一行高体检）：避免三 flex 兄弟
                  布局把 space-between 中间档让给 .np-filext（width:100% 吃满
                  剩余空间）挤标题折行——打包后行回到 [标题][控件组] 两段 */}
              <span className="np-btnrow">
                <span className="np-filext">
                  <input
                    className="np-set-quickadd-input"
                    style={{ width: "64px" }}
                    value={clipClearDays}
                    inputMode="numeric"
                    onChange={(e) => {
                      const n = Number(e.target.value.replace(/\D/g, ""));
                      setClipClearDays(Number.isFinite(n) ? n : 0);
                    }}
                  />
                  <span style={{ fontSize: "var(--np-font-sm)", color: "var(--np-muted)" }}>
                    {t("天")}
                  </span>
                </span>
                {/* 危险操作 = danger 实心白字（§4.7 定案）——不配 minimal：
                    Blueprint minimal intent 规则 (0,3,0) 会把它翻成红字幽灵钮 */}
                <Button
                  size="small"
                  intent="danger"
                  disabled={!s.cliphistEnabled}
                  onClick={() => void clearRecentClips()}
                >
                  {t("清空")}
                </Button>
              </span>
            </SetRow>
            </SetGroup>
            <SetGroup title={t("备份")}>
            <SetRow label={t("备份导出")} desc={t("全部历史条目导出为 JSON（含图片/收藏/富文本）")}>
              <Button minimal size="small" onClick={() => void onCliphistExport()}>
                {t("导出…")}
              </Button>
            </SetRow>
            <SetRow label={t("备份导入")} desc={t("从备份 JSON 追加导入（保留收藏与时间戳）")}>
              <Button minimal size="small" onClick={() => void onCliphistImport()}>
                {t("导入…")}
              </Button>
            </SetRow>
            </SetGroup>
            <div className="np-set-hint">
              {t(
                "浮窗内 ↑↓ 选择、Enter 直接粘贴、Ctrl+Enter 仅复制、Ctrl+P 置顶、Del 删除、Space 勾选多条合并粘贴、1-9 取条；≥3 字全文搜索、拼音首字母可查中文。",
              )}
            </div>
          </>
        )}
                {tab === "calendar" && (
          <>
            {/* ── 二级分类分组（2026-12-21）：启用与热键 / 显示 ── */}
            <SetGroup title={t("启用与热键")}>
            <SetRow
              label={t("启用工作日历")}
              desc={t("月视图记录每天的工作条目（待办/已完成），可按月度/年度/自定义范围导出 Markdown；数据存本地 worklog.json")}
            >
              <Switch
                checked={s.calendarEnabled}
                onChange={(e) => applyCalendarEnabled(e.currentTarget.checked)}
              />
            </SetRow>
            <SetRow
              label={t("呼出热键（自定义）")}
              desc={t("系统级全局热键，任意界面可按：聚焦主窗并打开工作日历；点击后直接按下组合键录制，更改即时生效")}
            >
              <HotkeyRecorder
                value={s.calendarHotkey}
                disabled={!s.calendarEnabled}
                onApply={(h) => applyCalendarHotkey(h)}
                notify={(msg) => useUi.getState().toast(msg, "error")}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("显示")}>
            <SetRow
              label={t("显示农历与节气")}
              desc={t("格子里日期旁以小字显示农历；传统节日与节气以彩色文字替代农历显示（法定节假日的班/休角标不受影响）")}
            >
              <Switch
                checked={s.calendarShowLunar}
                onChange={(e) => s.update({ calendarShowLunar: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("格子着色维度")}
              desc={t("按状态 = 绿/灰表达 已完成/待办；按分类 = 竖条改用任务分类的颜色")}
            >
              <Seg<"status" | "category">
                value={s.calendarColorBy}
                options={[
                  { value: "status", label: t("按状态") },
                  { value: "category", label: t("按分类") },
                ]}
                onChange={(v) => s.update({ calendarColorBy: v })}
              />
            </SetRow>
            </SetGroup>
            <div className="np-set-hint">
              {t(
                "工作记录按日保存在程序目录 config/worklog.json（不上传，自动保留最近 3 份 .bak 备份），随「配置 → 导出/导入配置」打包迁移；关闭 X-Dir 后热键失效。",
              )}
            </div>
          </>
        )}
{tab === "rules" && (
          <>
            <div className="np-set-hint">
              {t("按规则给文件名着色，自上而下首个命中的规则生效（支持 *.ext 或名称包含）。")}
            </div>
            <div className="np-set-quickadd">
              <input
                className="np-set-quickadd-input"
                value={quickRule}
                spellCheck={false}
                placeholder={t("快速添加：输入规则文本回车确认（如 *.pdf 或 合同）")}
                onChange={(e) => setQuickRule(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  const pattern = quickRule.trim();
                  if (!pattern) return;
                  const palette: TagColor[] = [
                    "red",
                    "orange",
                    "yellow",
                    "green",
                    "blue",
                    "purple",
                  ];
                  const color = palette[s.colorRules.length % palette.length];
                  s.update({ colorRules: [...s.colorRules, { pattern, color }] });
                  setQuickRule("");
                }}
              />
            </div>
            <div className="np-set-rules">
              {s.colorRules.map((r, i) => (
                <div key={i} className="np-set-rule">
                  <InputGroup
                    size="small"
                    value={r.pattern}
                    placeholder="*.zip"
                    spellCheck={false}
                    onChange={(e) => setRule(i, { pattern: e.target.value })}
                  />
                  <NpSelect
                    value={r.color}
                    options={TAG_COLORS.map((c) => ({ value: c.key, label: t(c.label) }))}
                    onChange={(color) => setRule(i, { color })}
                  />
                  <span
                    className="np-rule-dot"
                    style={{ background: `var(--np-tag-${r.color})` }}
                  />
                  <button
                    className="np-rule-del"
                    data-tip={t("删除规则")}
                    onClick={() =>
                      s.update({ colorRules: s.colorRules.filter((_, j) => j !== i) })
                    }
                  >
                    <AppIcon icon={X} size={DENSITY.iconXs} />
                  </button>
                </div>
              ))}
              {!s.colorRules.length && (
                <div className="np-set-rules-empty">{t("暂无规则")}</div>
              )}
            </div>
            <Button
              size="small"
              minimal
              icon={ic(Plus)}
              text={t("添加规则")}
              onClick={() =>
                s.update({
                  // 默认值（2026-10-22）：*.pdf + 红（审计场景高频起点）
                  colorRules: [...s.colorRules, { pattern: "*.pdf", color: "red" }],
                })
              }
            />
          </>
        )}
        {tab === "keys" &&
          SHORTCUT_GROUPS.map((g) => (
            <SetGroup key={g.title} title={t(g.title)}>
              {g.items.map((it) => {
                // 可自定义的系统级热键（截图/剪贴板/全盘搜索/日历）：清单里的键位
                // 是默认值，实际以设置当前值为准（有 Enabled 门控的关闭时显示未
                // 启用）——否则清单页与录制器、顶栏键帽三处各说各话（2026-11-27
                // 用户报告「三处快捷键都不统一」）
                const dynamicKeys: Record<string, () => string[]> = {
                  "shot-open": () => [s.shotEnabled ? s.shotHotkey : t("未启用")],
                  "cliphist-open": () => [s.cliphistEnabled ? s.cliphistHotkey : t("未启用")],
                  "gsearch-sys-open": () => [s.gsearchHotkey],
                  "calendar-open": () => [s.calendarHotkey],
                };
                const keys = dynamicKeys[it.id]?.() ?? it.keys;
                const { label: itemLabel, desc: itemDesc } = splitShortcutLabel(t(it.label));
                return (
                  <SetRow key={it.id} label={itemLabel} desc={itemDesc}>
                    <span className="np-kbds">
                      {keys.map((combo) => (
                        <span key={combo} className="np-kbd-combo">
                          {combo.split("+").map((seg, j) => (
                            <Fragment key={j}>
                              {j > 0 && <span className="np-kbd-plus">+</span>}
                              <kbd className="np-kbd">{seg}</kbd>
                            </Fragment>
                          ))}
                        </span>
                      ))}
                    </span>
                  </SetRow>
                );
              })}
            </SetGroup>
          ))}
        {tab === "config" && (
          <>
            {/* ── 二级分类分组（2026-12-21）：通用 / 通用备份设置 / 本地备份设置 /
                云端备份设置 / 其他 ── */}
            <SetGroup title={t("程序启动")}>
            <SetRow label={t("开机自启")} desc={t("登录 Windows 后自动启动 X-Dir（写入当前程序路径，移动程序后需重新开启一次）")}>
              <Switch
                checked={s.autostart}
                onChange={async (e) => {
                  const on = e.currentTarget.checked;
                  s.update({ autostart: on });
                  try {
                    await api.autostartSet(on);
                  } catch (err) {
                    // 注册表写入失败（权限/杀软拦截）：回滚开关并提示
                    s.update({ autostart: !on });
                    useUi
                      .getState()
                      .toast(t("开机自启设置失败：{e}", { e: String(err) }), "error");
                  }
                }}
              />
            </SetRow>
            </SetGroup>
            <SetGroup title={t("配置文件")}>
            <SetRow
              label={t("打开配置保存位置")}
              desc={t("settings.json、布局方案与工作日志所在的集中配置文件夹（在资源管理器中定位）")}
            >
              <Button minimal size="small" onClick={() => void onOpenConfigFolder()}>
                {t("打开…")}
              </Button>
            </SetRow>
            <SetRow label={t("导出配置文件")} desc={t("打包设置与全部布局方案为单个 JSON")}>
              <Button minimal size="small" onClick={() => void onExportConfig()}>
                {t("导出…")}
              </Button>
            </SetRow>
            <SetRow label={t("导入配置文件")} desc={t("从导出的 JSON 恢复（覆盖当前设置与同名布局方案）")}>
              <Button minimal size="small" onClick={() => void onImportConfig()}>
                {t("导入…")}
              </Button>
            </SetRow>
            </SetGroup>
            {/* ── 备份三区（2026-12-12 用户需求「本地备份和云端备份共性的配置
                可以放在通用的位置」）：通用（内容说明 + 共用保留上限）/
                本地（配置备份 + 自动备份）/ 云端（WebDAV 表单 + 管理）；
                2026-12-21 分组改版：三区改用 SetGroup 分组卡（同类同源样式）── */}
            <SetGroup
              title={t("通用备份设置")}
              note={t("备份内容：settings.json（全部设置项、右键菜单/工具栏定制、日历分类与定期任务模板等设置、统计、收藏夹）· workspaces 布局方案 · 工作日志 worklog.json（工作日历全部条目，含轮换备份）；不含剪贴板历史库、全盘索引、日志与云端备份凭据")}
            >
            {/* 保留上限 = 本地/云端共性配置（2026-12-09 用户需求「默认 20 份，
                可以在设置中修改」；2026-12-12 移入通用区）：存 settings.json
                backupMaxKeep，Rust 端备份发生时读档同口径钳制 */}
            <SetRow label={t("备份保留上限")} desc={t("本地备份超过该数量时自动淘汰最旧（1–100，默认 20）；留空或非法值回落 20；云端备份不限数量，完整保留历史")}>
              <div className="np-fontsz">
                <input
                  className="bp6-input np-fontsz-input"
                  inputMode="numeric"
                  value={bkKeepText}
                  placeholder={String(s.backupMaxKeep)}
                  aria-label={t("备份保留上限（份）")}
                  data-tip={t("输入 1–100 的保留份数，回车或失焦生效；留空回落 20")}
                  onChange={(e) => setBkKeepText(e.target.value.replace(/\D/g, "").slice(0, 3))}
                  onFocus={(e) => {
                    setBkKeepText(String(s.backupMaxKeep));
                    e.target.select();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  onBlur={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    s.update({
                      backupMaxKeep:
                        Number.isFinite(v) && v >= BACKUP_KEEP.min && v <= BACKUP_KEEP.max
                          ? v
                          : BACKUP_KEEP.def,
                    });
                    setBkKeepText("");
                  }}
                />
                <span className="np-fontsz-unit">{t("份")}</span>
              </div>
            </SetRow>
            </SetGroup>
            {/* ── 本地备份设置区域 ── */}
            <SetGroup title={t("本地备份设置")}>
            <SetRow label={t("配置备份")} desc={t("升级版本时自动备份；也可手动创建、备份管理中恢复/删除")}>
              <div className="np-btnrow">
                <Button minimal size="small" onClick={() => void backupCreateNow()}>
                  {t("立即备份")}
                </Button>
                <Button minimal size="small" onClick={() => useUi.getState().openDialog({ type: "backupManager" })}>
                  {t("备份管理…")}
                </Button>
              </div>
            </SetRow>
            <SetRow
              label={t("自动备份")}
              desc={t("开启后按下方间隔在 X-Dir 运行期间自动创建本地备份（计入备份保留上限轮换）；默认关闭")}
            >
              <Switch
                checked={s.autoBackupEnabled}
                onChange={(e) => s.update({ autoBackupEnabled: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("自动备份间隔")}
              desc={t("自动备份的间隔分钟数（180 分钟 = 3 小时；最小 3 分钟，最大 1440 分钟 = 24 小时）；改动即时生效，应用运行期间计时")}
              className={s.autoBackupEnabled ? undefined : "is-off"}
            >
              <div className="np-fontsz">
                <input
                  className="bp6-input np-fontsz-input"
                  inputMode="numeric"
                  disabled={!s.autoBackupEnabled}
                  value={abMinText}
                  placeholder={String(s.autoBackupMinutes)}
                  aria-label={t("自动备份间隔（分钟）")}
                  data-tip={t("输入 3–1440 的分钟数（180 分钟 = 3 小时），回车或失焦生效")}
                  onChange={(e) => setAbMinText(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  onFocus={(e) => {
                    setAbMinText(String(s.autoBackupMinutes));
                    e.target.select();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  onBlur={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    s.update({
                      autoBackupMinutes:
                        Number.isFinite(v) && v >= 3 && v <= 1440 ? v : 180,
                    });
                    setAbMinText("");
                  }}
                />
                <span className="np-fontsz-unit">{t("分钟")}</span>
              </div>
            </SetRow>
            </SetGroup>
            {/* ── 云端备份设置区域（2026-12-12 用户需求「参考 Cherry Studio 做
                一个通用的 WebDAV 云端备份的功能」）：任意 WebDAV 网盘（坚果云
                预填端点 = 最常见目标）；密码独立存 config/cloud-dav.secret，
                不进 settings.json（其本身会被打进备份 zip）── */}
            <SetGroup
              title={t("云端备份设置")}
              note={t("开启后手动与定时备份上传到任意 WebDAV 网盘（坚果云 / 群晖 / InfiniCloud 等），云端副本在「云端备份管理」中恢复与删除，云端不限数量、完整保留历史；可与本地备份同时启用，互不影响。")}
            >
            <SetRow
              label={t("云端备份")}
              desc={t("手动与本地定时备份产出时顺路上传云端（升级/恢复前快照仅本地；开启下方「云端自动备份」后定时上传由其接管）；默认关闭")}
            >
              <Switch
                checked={s.webDavEnabled}
                onChange={(e) => s.update({ webDavEnabled: e.currentTarget.checked })}
              />
            </SetRow>
            {/* 云端定时备份（2026-12-13 用户需求「云端备份也要支持设置自动备份
                和间隔时间」）：独立于本地自动备份的计时器，到期先在本地产出
                auto 备份再上传（本地份计入本地保留上限轮换；云端不限数量）；
                需云端备份开关与凭据在场，缺失时调度轮空 */}
            <SetRow
              label={t("云端自动备份")}
              desc={t("开启后按下方间隔自动创建备份并上传云端（先在本地产出备份再上传；云端不限数量，本地份计入保留上限轮换）；需先开启云端备份并配置账号密码；默认关闭")}
            >
              <Switch
                checked={s.cloudAutoBackupEnabled}
                onChange={(e) => s.update({ cloudAutoBackupEnabled: e.currentTarget.checked })}
              />
            </SetRow>
            <SetRow
              label={t("云端自动备份间隔")}
              desc={t("云端自动备份的间隔分钟数（180 分钟 = 3 小时；最小 3 分钟，最大 1440 分钟 = 24 小时）；改动即时生效，应用运行期间计时")}
              className={s.cloudAutoBackupEnabled ? undefined : "is-off"}
            >
              <div className="np-fontsz">
                <input
                  className="bp6-input np-fontsz-input"
                  inputMode="numeric"
                  disabled={!s.cloudAutoBackupEnabled}
                  value={davAbMinText}
                  placeholder={String(s.cloudAutoBackupMinutes)}
                  aria-label={t("云端自动备份间隔（分钟）")}
                  data-tip={t("输入 3–1440 的分钟数（180 分钟 = 3 小时），回车或失焦生效")}
                  onChange={(e) => setDavAbMinText(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  onFocus={(e) => {
                    setDavAbMinText(String(s.cloudAutoBackupMinutes));
                    e.target.select();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  onBlur={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    s.update({
                      cloudAutoBackupMinutes:
                        Number.isFinite(v) && v >= 3 && v <= 1440 ? v : 180,
                    });
                    setDavAbMinText("");
                  }}
                />
                <span className="np-fontsz-unit">{t("分钟")}</span>
              </div>
            </SetRow>
            <SetRow label={t("服务器地址")} desc={t("WebDAV 端点；坚果云为 https://dav.jianguoyun.com/dav/（已预填），其他网盘按其帮助页填写")}>
              <input
                className="bp6-input np-set-input"
                value={s.webDavUrl}
                placeholder="https://dav.jianguoyun.com/dav/"
                aria-label={t("服务器地址")}
                onChange={(e) => s.update({ webDavUrl: e.target.value })}
                onBlur={(e) => s.update({ webDavUrl: e.target.value.trim() })}
              />
            </SetRow>
            <SetRow label={t("账号")} desc={t("坚果云填登录邮箱；其他网盘按其 WebDAV 说明填写")}>
              <input
                className="bp6-input np-set-input"
                value={s.webDavUser}
                placeholder="you@example.com"
                aria-label={t("账号")}
                onChange={(e) => s.update({ webDavUser: e.target.value })}
                onBlur={(e) => s.update({ webDavUser: e.target.value.trim() })}
              />
            </SetRow>
            <SetRow label={t("应用密码")} desc={t("坚果云：网页端 → 账户信息 → 安全选项 → 第三方应用管理 生成（不是登录密码）；仅保存在本机 config/cloud-dav.secret，不进备份文件、不上传")}>
              <input
                className="bp6-input np-set-input"
                type="password"
                value={davPassText}
                placeholder={hasDavPass ? t("已保存——输入可覆盖") : t("坚果云「应用密码」")}
                aria-label={t("应用密码")}
                onChange={(e) => setDavPassText(e.target.value)}
                onBlur={(e) => {
                  const v = e.target.value;
                  setDavPassText("");
                  api
                    .cloudBackupPasswordSet(v ? v : null)
                    .then((has) => setHasDavPass(has))
                    .catch(() => undefined);
                }}
              />
            </SetRow>
            <SetRow label={t("远程文件夹")} desc={t("网盘根下的专用备份文件夹，缺失时自动创建；留空用默认 X-Dir-Backup")}>
              <input
                className="bp6-input np-set-input"
                value={s.webDavDir}
                placeholder="X-Dir-Backup"
                aria-label={t("远程文件夹")}
                onChange={(e) => s.update({ webDavDir: e.target.value })}
                onBlur={(e) => s.update({ webDavDir: e.target.value.trim() })}
              />
            </SetRow>
            <SetRow label={t("测试连接")} desc={t("验证服务器地址、账号与密码（密码留空时使用已保存的凭据），并自动创建远程文件夹")}>
              <div className="np-btnrow">
                <Button
                  minimal
                  size="small"
                  disabled={davTest.state === "testing"}
                  onClick={() => {
                    setDavTest({ state: "testing", msg: "" });
                    api
                      .cloudBackupTest({
                        url: s.webDavUrl,
                        user: s.webDavUser,
                        password: davPassText,
                        dir: s.webDavDir,
                      })
                      .then(() => setDavTest({ state: "ok", msg: "" }))
                      .catch((e) => setDavTest({ state: "err", msg: String(e) }));
                  }}
                >
                  {t("测试连接")}
                </Button>
                {davTest.state === "testing" && (
                  <span className="np-cloud-test">{t("测试中…")}</span>
                )}
                {davTest.state === "ok" && (
                  <span className="np-cloud-test np-cloud-ok">{t("连接成功")}</span>
                )}
                {davTest.state === "err" && (
                  <span className="np-cloud-test np-cloud-err">{davTest.msg}</span>
                )}
              </div>
            </SetRow>
            <SetRow label={t("云端备份管理")} desc={t("查看云端备份清单与数量，恢复 / 删除云端副本（云端不限数量；本地轮换上限在通用区设置）")}>
              <Button minimal size="small" onClick={() => useUi.getState().openDialog({ type: "cloudBackupManager" })}>
                {t("云端备份管理…")}
              </Button>
            </SetRow>
            </SetGroup>
            <SetGroup title={t("其他")}>
            <SetRow
              label={t("欢迎引导")}
              desc={t("重新查看首次启动的功能亮点介绍（多窗格 / 快速预览 / 全盘搜索 / 菜单定制）")}
            >
              <Button minimal size="small" onClick={() => useUi.getState().openWelcome()}>
                {t("查看…")}
              </Button>
            </SetRow>
            <SetRow
              label={t("使用统计")}
              desc={t("仅上报随机安装 ID、应用版本与系统平台，帮助我们改进功能；文件与个人隐私永不上报")}
            >
              <Switch
                checked={s.telemetryEnabled === true}
                onChange={(e) => {
                  s.update({ telemetryEnabled: e.currentTarget.checked });
                }}
              />
            </SetRow>
            </SetGroup>
          </>
        )}
        {tab === "uhist" && (
          <div className="np-uhist">
            {/* 目录区域结构性固定（2026-12-07 用户需求「版本目录区域固定住」）：
                说明行 + 版本目录不参与滚动（定制页「页面本体不滚动」同款），
                版本清单在下方独立内滚容器滚动——内容永不经过目录下方，
                规避对话框内 backdrop-filter 采样失效的穿透陷阱 */}
            <div className="np-uhist-top">
              <div className="np-uhist-intro">
                {t("每个版本发布的更新内容，新版本在最上")}
                {/* 仓库跳转（2026-12-07 用户需求）：Gitee / GitHub 开源地址钮随说明行居左 */}
                <span className="np-uhist-srcs">
                  <Button
                    minimal
                    size="small"
                    icon={ic(GiteeIcon)}
                    data-tip={t("Gitee 开源地址")}
                    onClick={() => void openUrl(REPO_URLS.gitee).catch(() => undefined)}
                  />
                  <Button
                    minimal
                    size="small"
                    icon={ic(GithubIcon)}
                    data-tip={t("GitHub 开源地址")}
                    onClick={() => void openUrl(REPO_URLS.github).catch(() => undefined)}
                  />
                </span>
              </div>
              {/* 版本目录：chip 行点击平滑跳转到对应版本块 */}
              <nav className="np-uhist-toc">
                {UPDATE_HISTORY.map((v) => {
                  const cur = curVer != null && v.version.replace(/^v/, "") === curVer.replace(/^v/, "");
                  return (
                    <button
                      key={v.version}
                      className={`np-uhist-toc-item${cur ? " is-cur" : ""}`}
                      data-tip={`${v.version} · ${v.date}`}
                      onClick={() =>
                        document
                          .getElementById(`uhist-${v.version}`)
                          ?.scrollIntoView({ behavior: "smooth", block: "start" })
                      }
                    >
                      {v.version}
                    </button>
                  );
                })}
              </nav>
            </div>
            <div className="np-uhist-list">
              {UPDATE_HISTORY.map((v) => {
                const cur = curVer != null && v.version.replace(/^v/, "") === curVer.replace(/^v/, "");
                return (
                  <section key={v.version} id={`uhist-${v.version}`} className="np-uhist-ver">
                    <div className="np-uhist-head">
                      <span className="np-uhist-tag">{v.version}</span>
                      {cur && <span className="np-uhist-cur">{t("当前版本")}</span>}
                      <span className="np-uhist-date">{v.date}</span>
                    </div>
                    {/* 版本简介（2026-12-19）：发行说明头部「📌 本版简介」一句话，
                        与关于浮窗更新区共用 np-versum 样式；早期版本无此字段不渲染 */}
                    {v.summary && (
                      <div className="np-versum">
                        <span className="np-versum-tag">{t("本版简介")}</span>
                        <span className="np-versum-text">{lang === "en" ? v.summary.en : v.summary.zh}</span>
                      </div>
                    )}
                  <ul className="np-uhist-notes">
                    {v.notes.map((n, i) => {
                      const text = lang === "en" ? n.en : n.zh;
                      const { head, desc } = splitNoteHeadDesc(text);
                      return (
                        <li key={i}>
                          <div className="np-uhist-note-title">
                            {splitNoteCredit(head).map((p, j) =>
                              p.credit ? (
                                <span key={j} className="np-uhist-credit">
                                  {p.text}
                                </span>
                              ) : (
                                <span key={j}>{p.text}</span>
                              ),
                            )}
                          </div>
                          {desc && <div className="np-uhist-note-desc">{desc}</div>}
                        </li>
                      );
                    })}
                  </ul>
                  </section>
                );
              })}
            </div>
          </div>
        )}
        {tab === "cli" && (
          <div className="np-cli-top">
            <span className="np-cli-cmd">
              {cliExe
                ? `${t("当前程序路径（示例中的 X-Dir.exe 即此程序）")}：${cliExe}`
                : t("正在读取程序路径…")}
            </span>
            <Button
              minimal
              size="small"
              icon={ic(Terminal)}
              text={t("打开终端")}
              data-tip={t("打开 cmd 窗口（已定位到程序目录，简写示例可直接运行）")}
              onClick={() => {
                void api
                  .cliOpenTerminal()
                  .catch((err) =>
                    useUi.getState().toast(t("运行失败：{e}", { e: String(err) }), "error"),
                  );
              }}
            />
          </div>
        )}
        {tab === "cli" &&
          CLI_ARG_GROUPS.map((g) => (
            <SetGroup key={g.title} title={t(g.title)}>
              {g.items.map((it) => {
                // {dir} = 程序目录：示例路径按当前 exe 位置替换为真实路径
                const exeDir = cliExe?.replace(/[\\/]+[^\\/]+$/, "");
                const shown = it.example && exeDir ? it.example.split("{dir}").join(exeDir) : null;
                const resolved =
                  cliExe && it.example
                    ? `${cliExe} ${cliExampleArgs(it.example, exeDir ?? undefined)}`
                    : null;
                return (
                  <div className="np-set-row" key={it.id}>
                    <div className="np-set-info">
                      {it.showDesc ? (
                        <>
                          <span className="np-set-label">{t(it.name)}</span>
                          {/* 协议操作行：说明直接可见（2026-12-22 用户需求），不设问号 */}
                          <div className="np-cli-desc">{t(it.desc)}</div>
                        </>
                      ) : (
                        <span className="np-set-labelrow">
                          <span className="np-set-label">{t(it.name)}</span>
                          {/* 说明迁悬浮提示（2026-12-21 用户需求，同 SetRow 口径） */}
                          <span className="np-set-help" data-tip={t(it.desc)}>
                            <AppIcon icon={CircleHelp} size={DENSITY.iconXs} />
                          </span>
                        </span>
                      )}
                      {shown && <span className="np-cli-cmd">{shown}</span>}
                    </div>
                    {resolved && (
                      <Button
                        minimal
                        size="small"
                        icon={ic(Copy)}
                        text={t("复制")}
                        data-tip={t("复制完整命令")}
                        onClick={() => {
                          navigator.clipboard.writeText(resolved).then(
                            () => useUi.getState().toast(t("已复制")),
                            () => useUi.getState().toast(t("复制失败"), "error"),
                          );
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </SetGroup>
          ))}
        {tab === "cli" && (
          <div className="np-set-hint">
            {t("定位/选中速记：--locate = 当前标签+选中；--select = 新标签+选中；--set-selection = 仅选中不导航；--goto = 仅跳转不选中。前缀 --x / /x / -x 等价；未知参数报错（退出码 1）；查询类需 X-Dir 正在运行（否则退出码 2）。详见 docs/cli-interface.md")}
          </div>
        )}
        {tab === "cli" && (
          <div className="np-set-hint">
            {t("Quicker 对接：--quicker-fm describe 输出协议能力声明；--quicker-fm call --request-file <请求文件> 执行单次协议调用（openFolder / reveal / context / views），X-Dir 未运行时自动冷启动。协议细则见 Quicker 第三方文件管理器接入规范")}
          </div>
        )}
        </div>
      </div>
      </DialogBody>
    </Dialog>
  );
}

/** 剪贴板历史导出（T3-3）：原生保存框 → cliphist_export */
async function onCliphistExport() {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({
    title: t("导出剪贴板备份"),
    defaultPath: "xdir-clipboard-backup.json",
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (!path) return;
  try {
    const n = await api.cliphistExport(path);
    useUi.getState().toast(t("已导出 {n} 条剪贴板历史", { n }));
  } catch (e) {
    useUi.getState().toast(t("导出失败：{e}", { e: String(e) }), "error");
  }
}

/** 剪贴板历史导入（T3-3）：原生打开框 → cliphist_import（追加） */
async function onCliphistImport() {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open({
    title: t("导入剪贴板备份"),
    multiple: false,
    directory: false,
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (typeof path !== "string" || !path) return;
  try {
    const n = await api.cliphistImport(path);
    useUi.getState().toast(t("已导入 {n} 条（追加）", { n }));
  } catch (e) {
    useUi.getState().toast(t("导入失败：{e}", { e: String(e) }), "error");
  }
}

/** 在资源管理器中定位集中配置文件夹（2026-11-15）：Rust 侧 opener reveal settings.json */
async function onOpenConfigFolder() {
  try {
    await api.openConfigFolder();
    useUi.getState().toast(t("已在资源管理器中定位配置文件（settings.json）"));
  } catch (e) {
    useUi.getState().toast(t("打开失败：{e}", { e: String(e) }), "error");
  }
}

/** 导出配置：原生保存对话框选路径 → Rust 打包 settings.json + 全部工作区 */
async function onExportConfig() {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({
    title: t("导出 X-Dir 配置"),
    defaultPath: "X-Dir-config.json",
    filters: [{ name: "X-Dir 配置", extensions: ["json"] }],
  });
  if (!path) return;
  try {
    // 导出读磁盘：先冲刷防抖窗内的待写批量，最新改动才进导出包（2026-11-26 审计修复）
    await settlePendingSave();
    const r = await api.exportConfig(path);
    useUi
      .getState()
      .toast(t("配置已导出：{path}（含 {n} 个布局方案）", { path, n: r.workspaces }));
  } catch (e) {
    useUi.getState().toast(t("导出失败：{e}", { e: String(e) }), "error");
  }
}

