import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";

import { onGlobalKeyDown } from "./lib/keyboard";
import { registerTextCopyMenu } from "./lib/contextMenu";
import { getList } from "./lib/listRegistry";
import { hotkeySpecs } from "./lib/hotkey";
import { initOleDnd } from "./lib/oleDispatch";
import { installMouseNav } from "./lib/mouseNav";
import { setupAutoScrollbar } from "./lib/autoScrollbar";
import { zoomStep } from "./lib/zoom";
import {
  UPDATE_PROMPT_DELAY_MS,
  checkForUpdate,
  isUpdateAvailable,
} from "./lib/update";
import { api, THIS_PC, type Settings, type SystemInfo } from "./lib/ipc";
import {
  applyPreset,
  dfsPanes,
  mkPane,
  mkSplit,
  type LayoutNode,
} from "./lib/layoutTree";

// --bench 基准模式下跳过会话恢复/自动保存（内存验收专用）
let benchMode = false;
import { useClipboard } from "./stores/clipboard";
import { useDrives } from "./stores/drives";
import { useJobs } from "./stores/jobs";
import { transfer } from "./lib/operations";
import { initCursorTracking } from "./lib/cursor";
import { installPvActionHandler, installPvFollowForwarder } from "./lib/pvBus";
import { useLayout } from "./stores/layout";
import { usePanes } from "./stores/panes";
import { usePreview } from "./stores/preview";
import { useUi } from "./stores/ui";
import { useIsland } from "./stores/island";
import { applyTheme, useSettings } from "./stores/settings";
import { initTooltip } from "./lib/tooltip";
import { t } from "./lib/i18n";
import { detectTier, resolvePerf } from "./lib/perf";
import { AboutDialog } from "./components/AboutDialog";
import { WelcomeDialog } from "./components/WelcomeDialog";
import { lazy, Suspense } from "react";
import { ContextMenu } from "./components/ContextMenu";
import { CommandPalette } from "./components/CommandPalette";
import { ShortcutSheet } from "./components/ShortcutSheet";
import { DialogHost } from "./components/DialogHost";
// 次级整页/浮窗懒加载（2026-12-24 首屏优化）：设置面板/全盘搜索页/菜单编辑页/
// 日历页/统计页五块重组件不再进主包——主包 2.6MB 的解析是窗口可见后列表首帧
// 的主要滞后（_bench §13 首屏 ~780ms vs Arke ~160ms）。挂载点全在条件分支内，
// Suspense fallback=null（整页/浮窗首次打开的 chunk 加载 ≤百毫秒级，后台完成）；
// 启动空闲 3s 预热（下方 prewarm effect），日常打开无感
const GlobalSearchPage = lazy(() =>
  import("./components/GlobalSearch").then((m) => ({ default: m.GlobalSearchPage })),
);
const MenuEditorPage = lazy(() =>
  import("./components/MenuEditorPage").then((m) => ({ default: m.MenuEditorPage })),
);
const CalendarPage = lazy(() =>
  import("./components/CalendarPage").then((m) => ({ default: m.CalendarPage })),
);
const StatsPage = lazy(() =>
  import("./components/StatsPage").then((m) => ({ default: m.StatsPage })),
);
const SettingsPanel = lazy(() =>
  import("./components/SettingsPanel").then((m) => ({ default: m.SettingsPanel })),
);
import { LayoutView } from "./components/LayoutView";
import { NavTree } from "./components/NavTree";
import { QuickPreviewHost } from "./components/QuickPreview";
import { PvBadge } from "./components/PvBadge";
import { Sidebar } from "./components/Sidebar";
import { SchemeStrip } from "./components/SchemeStrip";
import { TitleBar } from "./components/TitleBar";
import { BlueprintFrame } from "./components/BlueprintFrame";
import { initCliBridge } from "./lib/cliBridge";

export default function App() {
  const tree = useLayout((s) => s.tree);
  // 收藏夹/暂存卡独立显隐（2026-12-08 用户需求「开关是独立的」）：任一在场
  // 即渲染侧栏（Side 内部只渲染在场卡）
  const favVisible = useSettings((s) => s.favVisible);
  const shelfVisible = useSettings((s) => s.shelfVisible);
  // 独立页（占满顶栏以下整区）：打开时替换侧栏 + 导航树 + 窗格区
  const menuPage = useUi((s) => s.menuPage);
  const gsearchOpen = useUi((s) => s.globalSearch);
  const calendarOpen = useUi((s) => s.calendarOpen);
  const statsOpen = useUi((s) => s.statsOpen);

  // 懒加载块预热（2026-12-24 首屏优化配套）：启动 3s 后台预取五个次级页面
  // chunk——主包首帧不解析它们，用户日常打开设置/全盘搜索等无首次加载感。
  // StrictMode 双挂载重复预热无害（同 chunk 幂等）
  useEffect(() => {
    const t = window.setTimeout(() => {
      void import("./components/SettingsPanel");
      void import("./components/GlobalSearch");
      void import("./components/MenuEditorPage");
      void import("./components/CalendarPage");
      void import("./components/StatsPage");
    }, 3000);
    return () => window.clearTimeout(t);
  }, []);

  // 启动：加载设置 → 恢复上次会话（--bench 模式则开 2×5 压测布局）→ 初始化布局/事件/快捷键（§6.9）
  useEffect(() => {
    // StrictMode 卸载-重挂：首次运行的 async 链在 cleanup 之后才走到注册监听的
    // 行上（unsubJobs 等此时还是 undefined，cleanup 拦不住）——每个 await 后核对
    // disposed，晚了就当场反注册，绝不留下双份 Tauri 事件/OLE 监听
    let disposed = false;
    const offAutoScrollbar = setupAutoScrollbar();
    const offMouseNav = installMouseNav();
    let unsubJobs: (() => void) | undefined;
    let unsubDrives: (() => void) | undefined;
    let unsubOle: (() => void) | undefined;
    let unsubSettings: (() => void) | undefined;
    let unsubPastePane: (() => void) | undefined;
    let unsubPasteFiles: (() => void) | undefined;
    let unsubCalendar: (() => void) | undefined;
    let unsubGsearch: (() => void) | undefined;
    let unsubCli: (() => void) | undefined;
    let unsubPvAction: (() => void) | undefined;
    let unsubPvChanged: (() => void) | undefined;
    let unsubPvFollow: (() => void) | undefined;
    (async () => {
      try {
        // 启动链并行化（2026-12-24 首屏优化第二批）：设置加载 / 硬件探针 /
        // 启动参数三者互不依赖，并行发出——此前串行排队各付一个 IPC 往返
        // （窗口已可见，首屏 rows 在此链 + 工作区恢复之后才渲染）。设置仍是
        // 性能档解析的前置，探针/参数在 await 设置后取并行结果即可。
        // boot:* 三枚 performance.mark = 引导链耗时诊断位（CDP 可读，零成本）
        performance.mark("boot:chain-start");
        const settingsP = useSettings.getState().load();
        const infoP = api.systemInfo().catch(() => null);
        const remoteP = api.isRemoteSession().catch(() => false);
        const argsP = api.getLaunchArgs().catch<string[]>(() => []);
        await settingsP;
        // 性能模式（2026-11-17 性能 tab 定案）：首启硬件判定（结果缓存
        // perfTier）→ 解析生效档 → 与 perfApplied 不同才应用预设（幂等）。
        // 必须先于 hotkeys/cliphistConfigure，保证按应用后的偏好配置服务
        let info: SystemInfo | null = null;
        let remote = false;
        try {
          [info, remote] = await Promise.all([infoP, remoteP]);
        } catch {
          // 检测失败保守按高性能档（默认值即高性能预设）
        }
        {
          const st0: Settings = useSettings.getState();
          const tier = info !== null ? detectTier(info, remote) : st0.perfTier;
          if (st0.perfMode === "auto" && st0.perfTier !== tier) {
            useSettings.getState().update({ perfTier: tier });
          }
          const resolved = resolvePerf(st0.perfMode, tier);
          // 幂等门禁只能守在启动调用点：applyPerfMode 本体守卫已按
          // 2026-11-18「点击档位切换相应设置项」定案移除（同档重按须覆盖
          // 手动改动），若启动也无条件重应用，用户改回的项（如手动关闭
          // 窗口毛玻璃）每次重启都被预设改回去（features.md §12.8）
          if (resolved !== st0.perfApplied) {
            const firstLow = resolved === "low" && st0.perfApplied !== "low";
            useSettings.getState().applyPerfMode(resolved);
            if (firstLow) {
              useIsland
                .getState()
                .pushReceipt("info", t("已按低配置优化视觉效果（可在设置 → 性能中调整）"));
            }
          }
        }
        const st: Settings = useSettings.getState();

        // 系统级全局热键（§3.7）：全部热键单点全量注册（截图 + 剪贴板历史），
        // 失败静默（设置页改动时会重新注册并经灵动岛回执提示冲突）
        void api
          .hotkeysSync(hotkeySpecs(st))
          .catch(() => undefined);
        // 剪贴板历史监听（§3.7）：启停 + 护栏推送
        void api
          .cliphistConfigure(
            st.cliphistEnabled,
            st.cliphistCapacity,
            st.cliphistKeepDays,
            st.cliphistExcludeApps,
            st.cliphistRichText,
          )
          .catch(() => undefined);

        const args = await argsP;
        const benchIdx = args.indexOf("--bench");
        let restored: LayoutNode | null = null;
        if (benchIdx >= 0 && args[benchIdx + 1]) {
          benchMode = true;
          const base = args[benchIdx + 1].replace(/[\\/]+$/, "");
          const cells = Array.from({ length: 10 }, (_, i) =>
            mkPane(`${base}\\pane-${String(i + 1).padStart(2, "0")}`),
          );
          // A/B 内存诊断：--bench-single 只开 1 窗格（临时，勿提交正式流程）
          if (args.includes("--bench-single")) {
            restored = cells[0];
          } else if (args.includes("--bench-3")) {
            restored = mkSplit("vertical", cells.slice(0, 3));
          } else {
            restored = mkSplit("horizontal", [
              mkSplit("vertical", cells.slice(0, 5)),
              mkSplit("vertical", cells.slice(5)),
            ]);
          }
        } else {
          // 工作区回退链并行化（2026-12-24 启动链并行化第二批）：上次会话/
          // 选中方案/默认方案三档此前串行读（档缺失时最多三次串行 IPC，基准
          // 隔离配置 = 每次冷启动都全走满），现在一次并发读、按优先级取用——
          // 优先序不变：上次会话（开关开启时）→ 选中方案 → 默认方案 → 出厂 2×2
          const lastP = st.restoreLastSession
            ? api.loadWorkspace("上次会话").catch(() => null)
            : Promise.resolve(null);
          const schemeP =
            st.activeScheme && st.activeScheme !== "默认方案"
              ? api.loadWorkspace(st.activeScheme).catch(() => null)
              : Promise.resolve(null);
          const defP = api.loadWorkspace("默认方案").catch(() => null);
          const [last, scheme, def] = await Promise.all([lastP, schemeP, defP]);
          // tree 字段在 IPC 契约里是 unknown（前端按 LayoutNode 解释）：
          // 先 ?? null 归一缺档，再断言；取用优先序 = 上次会话 → 选中方案 → 默认
          const pickTree = (ws: { tree: unknown } | null): LayoutNode | null =>
            (ws?.tree ?? null) as LayoutNode | null;
          const lastTree = st.restoreLastSession ? pickTree(last) : null;
          const schemeTree = pickTree(scheme);
          restored = lastTree ?? schemeTree ?? pickTree(def);
        }
        if (disposed) return;
        performance.mark("boot:workspaces");
        useLayout.getState().init(restored ?? applyPreset(mkPane(THIS_PC), "2x2"));
        performance.mark("boot:layout-init");
        // 恢复回执：灵动岛轻播报（首启无会话不播报）
        if (restored && st.restoreLastSession) {
          useIsland
            .getState()
            .pushReceipt("info", t("已恢复上次会话 · {n} 个窗格", { n: dfsPanes(restored).length }));
        }
        // 首启合并弹窗（2026-12-08 两弹窗合一）：门闸 = 引导未看过 或 遥测未
        // 询问（升级用户只看紧凑「使用统计」卡，组件内按需分段渲染），
        // 延迟让首屏目录先渲染；已有浮层占用时跳过（同更新提示的占位守卫口径）
        if (
          !useSettings.getState().welcomeSeen ||
          useSettings.getState().telemetryEnabled === null
        ) {
          window.setTimeout(() => {
            const ui = useUi.getState();
            if (
              ui.dialog ||
              ui.settingsTab ||
              ui.menuPage ||
              ui.globalSearch ||
              ui.calendarOpen ||
              ui.statsOpen ||
              ui.aboutOpen
            )
              return;
            ui.openWelcome();
          }, 900);
        }
        // 全局鼠标位置追踪（2026-12-16）：Ctrl+K 功能库面板「跟随鼠标」锚位
        initCursorTracking();
        // 下载文件夹归一键解析（2027-01-01 日期分组默认开）：启动一次，解析
        // 到达即经 panes store 通知订阅者（FileList 默认态 / Pane 查看菜单）
        usePanes.getState().resolveDownloads();
        unsubJobs = await useJobs.getState().init();
        // 盘符插拔感知（2026-11-27）：drive_watch(WM_DEVICECHANGE) → 重拉
        // 盘符清单，导航树/收藏/面包屑卷标共享同一份 useDrives
        const unsubDrives = await useDrives.getState().init();
        if (disposed) {
          unsubDrives();
          unsubJobs();
          unsubJobs = undefined;
          return;
        }
        if (disposed) {
          unsubJobs();
          unsubJobs = undefined;
          return;
        }
        // 剪贴板浮窗顶栏「设置」钮 → 唤起主窗直达设置「剪贴板」页（§3.7，
        // 2026-10-31 用户定案：直达来源功能对应的分类页）
        const unSettings = await listen("cliphist-open-settings", () => {
          useUi.getState().openSettings("clip");
        });
        // 工作日历系统热键（Ctrl+Alt+D 默认）：Rust 已 show+focus 主窗，这里开日历整页
        const unCalendar = await listen("calendar-open", () => {
          useUi.getState().openCalendar();
        });
        // 全盘搜索系统热键（Ctrl+Alt+F 默认，2026-11-25）：Rust 已 show+focus
        // 主窗，这里开全盘搜索整页——组件挂载即自动聚焦搜索框；页面已开时由
        // GlobalSearch 自身的同名事件监听把光标定位回搜索框
        const unGsearch = await listen("gsearch-open", () => {
          useUi.getState().openGlobalSearch();
        });
        // 浮窗文件条目「粘贴到当前窗格」（T1-2）：Rust 已把 CF_HDROP 写回
        // 系统剪贴板，这里走 Ctrl+V 同款路由（活动窗格 FileList.onPaste →
        // doPaste 会先 syncFromSystem 再 transfer）
        const unPastePane = await listen("cliphist-paste-to-pane", () => {
          const { tree, activePaneId } = useLayout.getState();
          if (!tree || !activePaneId) return;
          const pane = dfsPanes(tree).find((p) => p.id === activePaneId);
          const tabId = pane?.tabs[pane.activeTab]?.id ?? null;
          getList(tabId)?.onPaste();
        });
        // 剪贴板文件条目直投活动窗格（2026-12-16 §3.7 P1）：呼出目标 = 主窗时
        // Rust 不再模拟 Ctrl+V（焦点恢复失败降级/输入框焦点误吞/60ms 时序三处
        // 脆弱面），直接 emit 事件交 transfer()——复用冲突流程/撤销栈/任务卡。
        // 系统剪贴板已同步写入（Rust 侧 set_files），跨应用粘贴不受影响
        const unPasteFiles = await listen<{ paths: string[]; cut: boolean }>(
          "cliphist-paste-files",
          ({ payload }) => {
            const pane = useLayout.getState().activePane();
            const dir = pane?.tabs[pane.activeTab]?.path;
            if (!dir) return;
            void transfer(payload.paths, dir, payload.cut ? "move" : "copy");
          },
        );
        if (disposed) {
          unSettings();
          unCalendar();
          unGsearch();
          unPastePane();
          unPasteFiles();
        } else {
          unsubSettings = unSettings;
          unsubPastePane = unPastePane;
          unsubPasteFiles = unPasteFiles;
          unsubCalendar = unCalendar;
          unsubGsearch = unGsearch;
        }
        unsubOle = await initOleDnd();
        if (disposed) {
          unsubOle();
          unsubOle = undefined;
          return;
        }
        // CLI 桥（命令行接口 §8.2）：布局树 init 之后注册——冷启动指令拉取 +
        // 热转发 cli-open / 查询 cli-query 事件
        unsubCli = await initCliBridge();
        if (disposed) {
          unsubCli();
          unsubCli = undefined;
          return;
        }
        // 预览独立窗跨窗动作总线（2026-12-18 独立窗口模式）：pv-* 窗发起的
        // 定位/任务删除/应用剪贴板/选中同步/固定到窗格路由到主窗执行
        unsubPvAction = await installPvActionHandler();
        // 跟随选中转发器（2026-12-19 预览界面跟随模式）：活动窗格选中变化
        // 防抖推送给 pv-main（开关关/无预览窗/停靠栏在场时静默）
        unsubPvFollow = await installPvFollowForwarder();
        // 存活预览窗数同步（Rust 注册表口径）：keyboard.ts Esc 分支同步判定
        // 「有无窗可逐关」，=0 时 Esc 完整落回原阶梯
        unsubPvChanged = await listen<number>("pv-changed", ({ payload }) => {
          usePreview.getState().setWindowCount(payload);
        });
        window.addEventListener("keydown", onGlobalKeyDown);
        window.addEventListener("wheel", onZoomWheel, { passive: false });
        // 预览界面收回后台（2026-12-19 弹出/收回节奏）：主窗任意**点击**（列
        // 表/导航等窗格内容）→ 预览窗退到主窗之后不再挡内容；下次空格重弹。
        // 无预览窗时 pv_recede 幂等空转。⚠ 只挂 pointerdown 不挂 focus——
        // pv_ready 上屏后会把焦点还给主窗，挂 focus 会在弹出的同一瞬间把预览
        // 窗又收回（自相矛盾，实测复现）
        window.addEventListener("pointerdown", onPvRecede);
        // V2：从 Explorer 复制后切回本窗口时同步系统剪贴板（CF_HDROP）
        window.addEventListener("focus", onFocusSyncClipboard);
        // 预览/对话框文本选区的右键「复制」菜单开启器（lib/contextMenu 经注册器
        // 间接调用——shot/clip 轻量窗共用该拦截，不注册即行为不变）
        registerTextCopyMenu((text, x, y) => {
          useUi.getState().openMenu(
            [
              {
                label: t("复制"),
                action: () =>
                  navigator.clipboard.writeText(text).then(
                    () => useUi.getState().toast(t("已复制")),
                    () => useUi.getState().toast(t("复制失败"), "error"),
                  ),
              },
            ],
            x,
            y,
          );
        });
        void useClipboard.getState().syncFromSystem();

        // 启动静默检查更新（双源拉取失败即静默，不打扰）：结果驱动顶栏关于钮角标；
        // 发现新版本且此刻无弹窗/整页占用时，短暂延迟后自动弹「关于」浮窗
        // 供用户选择 Gitee/GitHub 下载（Gitee 国内网络更快，浮窗内已注明）
        void checkForUpdate().then((c) => {
          if (disposed) return;
          useUi.getState().setUpdateCheck(c);
          if (isUpdateAvailable(c)) {
            window.setTimeout(() => {
              const ui = useUi.getState();
              if (
                ui.dialog ||
                ui.settingsTab ||
                ui.menuPage ||
                ui.globalSearch ||
                ui.calendarOpen ||
                ui.statsOpen ||
                ui.aboutOpen
              ) {
                return; // 有界面占用：只留角标，用户点关于钮仍可见新版提示
              }
              ui.openAbout();
            }, UPDATE_PROMPT_DELAY_MS);
          }
        });
      } catch (e) {
        // 启动链路任何一步失败都兜底出默认布局，避免内容区白屏；错误上 toast 便于
        // 定位。已有布局树（后段 listen/initCliBridge 等失败）不重置——默认布局会
        // 覆盖已恢复的「上次会话」且被防抖保存落盘
        console.error(e);
        useUi.getState().toast(t("启动恢复失败：{e}", { e: String(e) }), "error");
        if (!useLayout.getState().tree) {
          useLayout.getState().init(applyPreset(mkPane(THIS_PC), "2x2"));
        }
      }
    })();
    return () => {
      disposed = true;
      offAutoScrollbar();
      offMouseNav();
      unsubJobs?.();
      unsubDrives?.();
      unsubOle?.();
      unsubSettings?.();
      unsubPastePane?.();
      unsubPasteFiles?.();
      unsubCalendar?.();
      unsubGsearch?.();
      unsubCli?.();
      unsubPvAction?.();
      unsubPvChanged?.();
      unsubPvFollow?.();
      window.removeEventListener("keydown", onGlobalKeyDown);
      window.removeEventListener("wheel", onZoomWheel);
      window.removeEventListener("pointerdown", onPvRecede);
      window.removeEventListener("focus", onFocusSyncClipboard);
      registerTextCopyMenu(null);
    };
  }, []);

  // "上次会话"自动保存：树变化防抖 1s（§6.9 原子写由后端完成）
  useEffect(() => {
    let t: number | undefined;
    const unsub = useLayout.subscribe((s) => {
      if (!s.tree || benchMode || !useSettings.getState().restoreLastSession) return;
      window.clearTimeout(t);
      t = window.setTimeout(
        () => api.saveWorkspace("上次会话", s.tree).catch(() => undefined),
        1000,
      );
    });
    return () => {
      unsub();
      window.clearTimeout(t);
    };
  }, []);

  // 跟随系统主题
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const h = () => applyTheme(useSettings.getState().theme);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);

  // 自绘悬浮提示全局单例（2026-10-21 定案 · 方案 B）：替代原生 title，见 lib/tooltip.ts
  useEffect(() => initTooltip(), []);

  // 静默更新完成感知（2026-11-12 用户反馈「更新后没有提示」）：Rust 启动时
  // 对比上次运行版本，变化即发 app-updated → 灵动岛回执「已更新到」，
  // 一键更新（退出 → NSIS 安装 → 看门狗/自启重启）落地后用户有明确感知
  useEffect(() => {
    let off: (() => void) | undefined;
    void listen<{ from: string; to: string }>("app-updated", ({ payload }) => {
      useIsland
        .getState()
        .pushReceipt(
          "ok",
          t("X-Dir 已更新到 v{to}（原 v{from}），配置全部保留", {
            to: payload.to,
            from: payload.from,
          }),
          {
            dwellMs: 6000,
          },
        );
    }).then((f) => {
      off = f;
    });
    return () => off?.();
  }, []);

  return (
    <div className="np-shell">
      {/* 蓝图皮肤尺子刻度边 + 双线图框（2026-12-26）：仅皮肤为 blueprint 时渲染，
          四周图框带由 .np-shell 皮肤作用域内 padding 让出 */}
      <BlueprintFrame />
      {/* 窗缘盖板×4（2026-10-17 顶缘 / 2026-10-21 扩四缘并拆小条）：弹层 portal 触发
          WebView2 固定层合成 glitch——顶缘 ~2px 蓝线 + backdrop 画不到的最外侧 ~1px
          亮边（合成器产物，elementsFromPoint 查无元素 = 逐像素实测定位）。画布色
          固定条盖住，遮罩在场时叠加同浓度遮罩色（index.css body:has 规则）；拆四条
          小条是为避免全视口大固定层在主题切换时与内容层栅格化不同步（弧波伪影） */}
      <div className="np-winedge np-winedge-top" aria-hidden />
      <div className="np-winedge np-winedge-bottom" aria-hidden />
      <div className="np-winedge np-winedge-left" aria-hidden />
      <div className="np-winedge np-winedge-right" aria-hidden />
      <TitleBar />
      {/* 布局方案条带（2026-12-08 用户需求「方案收进最上面功能栏」）：内置方案
          在前、自定义方案顺排，横向滑动切换；与侧栏解耦，整页打开时随主界面
          一起让位（条带操作只作用于主界面窗格） */}
      {!menuPage && !gsearchOpen && !calendarOpen && !statsOpen && <SchemeStrip />}
      <div className="np-body">
        {menuPage ? (
          <Suspense fallback={null}>
            <MenuEditorPage />
          </Suspense>
        ) : gsearchOpen ? (
          <Suspense fallback={null}>
            <GlobalSearchPage />
          </Suspense>
        ) : calendarOpen ? (
          <Suspense fallback={null}>
            <CalendarPage />
          </Suspense>
        ) : statsOpen ? (
          <Suspense fallback={null}>
            <StatsPage />
          </Suspense>
        ) : (
          <>
            {(favVisible || shelfVisible) && <Sidebar />}
            <NavTree />
            <main className="np-main">{tree ? <LayoutView node={tree} /> : null}</main>
          </>
        )}
      </div>
      <DialogHost />
      {/* 设置浮窗（Dialog）：常驻挂载，开合与直达分类由 useUi.settingsTab 驱动 */}
      <Suspense fallback={null}>
        <SettingsPanel />
      </Suspense>
      {/* 关于浮窗（Dialog）：常驻挂载，开合由 useUi.aboutOpen 驱动（顶栏信息钮/启动新版提示） */}
      <AboutDialog />
      {/* 欢迎引导 + 使用统计合并弹窗（2026-12-08 两弹窗合一）：常驻挂载，
          门闸 = 引导未看过 或 遥测未询问，配置页可重开/改开关 */}
      <WelcomeDialog />
      <QuickPreviewHost />
      <ContextMenu />
      {/* 功能库快速命令面板（2026-11-11 方案 C）：右键菜单「功能库…」唤起，常驻挂载 */}
      <CommandPalette />
      {/* 快捷键速查浮层（2026-12-14 友好度批）：Ctrl+/ 唤起，常驻挂载（同 90 档浮层契约） */}
      <ShortcutSheet />
      {/* 预览窗计数胶囊（2026-12-18 优化建议批）：有独立预览窗时右下角出现，
          点击弹平铺/层叠/全部关闭菜单 */}
      <PvBadge />
      {benchMode && <BenchFps />}
    </div>
  );
}

function onFocusSyncClipboard() {
  void useClipboard.getState().syncFromSystem();
}

/** 预览界面收回后台（2026-12-19 弹出/收回节奏）：主窗任意点击 / 主窗激活
 *  时触发——预览窗退到主窗之后（清 topmost + Z 序插到主窗后），不再挡住列
 *  表内容；下次空格 pv_raise_front 重弹。无预览窗时 Rust 侧幂等空转 */
function onPvRecede() {
  if (usePreview.getState().windowCount > 0) {
    void api.pvRecede().catch(() => undefined);
  }
}

/** Ctrl+滚轮 / 触控板捏合缩放：deltaY 累积过阈值才步进一档，
 *  避免捏合事件粒度过细导致缩放连跳；preventDefault 拦下页面原生缩放 */
let zoomAcc = 0;
function onZoomWheel(e: WheelEvent) {
  if (!e.ctrlKey) return;
  e.preventDefault();
  zoomAcc += e.deltaY;
  if (Math.abs(zoomAcc) < 40) return;
  const dir = zoomAcc < 0 ? 1 : -1;
  zoomAcc = 0;
  const s = useSettings.getState();
  s.update({ uiZoom: zoomStep(s.uiZoom, dir) });
}

/** rAF 帧率计（最近 30 帧滑动平均），仅供 --bench 验收读数；
 *  镜像到原生窗口标题（≥500ms 节流，避免高频 IPC），便于外部脚本采样 */
function BenchFps() {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    const win: number[] = [];
    let last = performance.now();
    let raf = 0;
    let lastTitleAt = 0;
    let lastTitle = -1;
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      win.push(dt);
      if (win.length > 30) win.shift();
      if (win.length === 30) {
        const avg = win.reduce((a, b) => a + b, 0) / win.length;
        const v = Math.round(1000 / avg);
        setFps(v);
        if (v !== lastTitle && now - lastTitleAt > 500) {
          lastTitle = v;
          lastTitleAt = now;
          // 附 V8 JS 堆（performance.memory），便于区分渲染进程内存构成
          const mem = (
            performance as Performance & {
              memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
            }
          ).memory;
          const heap = mem
            ? t("·JS堆{m}M", { m: Math.round(mem.usedJSHeapSize / 1048576) })
            : "";
          void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
            getCurrentWindow().setTitle(`X-Dir ${v}FPS ${heap}`),
          );
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div
      className="np-bench-fps"
      title={t("滚动帧率（最近 30 帧平均，验收标准 ≥55）")}
    >
      {fps} FPS
    </div>
  );
}
