// 欢迎引导 + 使用统计合并弹窗（2026-12-08 用户需求「两个弹窗优化成一个」）：
// 一个首启对话框两段式按需显示——
// · 功能亮点卡（!welcomeSeen 时显示）与使用统计选择块（telemetryEnabled 未
//   询问时显示）独立门闸；升级用户（引导已看过、遥测未询问）只看紧凑
//   「使用统计」卡；设置 → 配置「查看…」重开时已决定项不再出现。
// · 任意关闭路径（按钮/Esc/点外部）一次性落盘 welcomeSeen=true 与
//   telemetryEnabled=开关当前值（开关默认开，不动开关关闭即视为开启），
//   立即冲刷防「选完即崩重复询问」；之后永不再问，配置页开关可随时更改。
// 打开门闸在 App.tsx（!welcomeSeen || telemetryEnabled === null）；
// 原 ui.telemetryOpen 串行通道随合并删除。
import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Switch,
} from "@blueprintjs/core";
import {
  ChartColumn,
  Columns2,
  Eye,
  Search,
  Sparkles,
  WandSparkles,
} from "lucide-react";

import { t } from "../lib/i18n";
import { getList } from "../lib/listRegistry";
import { DENSITY } from "../lib/tokens";
import { useLayout } from "../stores/layout";
import { settlePendingSave, useSettings } from "../stores/settings";
import { usePreview } from "../stores/preview";
import { useUi } from "../stores/ui";
import { AppIcon, ic } from "./AppIcon";

// 亮点卡点击即演示（2026-12-16 用户友好度批）：首次上手从「读说明」变「动手
// 试」——每张卡可点击，关闭欢迎窗后立即执行对应动作（分裂/预览/搜索/定制页）；
// 动作做不了（如列表无文件可预览）回落人话提示，不空转
function demoSplitPane(): void {
  const created = useLayout.getState().split("horizontal");
  if (created) useUi.getState().firePaneFx("create", [created]);
}

function demoPreview(): void {
  const pane = useLayout.getState().activePane();
  const tabId = pane?.tabs[pane.activeTab]?.id;
  const snap = tabId ? getList(tabId)?.getSnapshot() : null;
  // 只取真实文件（文件夹/此电脑盘行走元信息卡会触发整树体积计算，不做演示对象）
  const files = (snap?.entries ?? []).filter((e) => !e.isDir);
  if (!files.length) {
    useUi
      .getState()
      .toast(t("进入一个有文件的文件夹后，选中文件按空格即可预览"));
    return;
  }
  usePreview.getState().openPreview(files, 0);
}

// 文案模块级 t() 定值（TAG_COLORS 同先例）：i18nCoverage 审计按字面量键扫描，
// 动态键会漏翻；语言切换随重载生效
const HIGHLIGHTS = [
  {
    icon: Columns2,
    title: t("多窗格自由分割"),
    desc: t("任意窗格横向 / 纵向分裂，布局方案一键切换"),
    kbd: "Ctrl+Shift+H / V",
    run: demoSplitPane,
  },
  {
    icon: Eye,
    title: t("空格快速预览"),
    desc: t("选中文件按空格即看，Office / PDF / 表格等 40+ 格式"),
    kbd: "Space",
    run: demoPreview,
  },
  {
    icon: Search,
    title: t("全盘秒搜"),
    desc: t("全盘文件名搜索，支持拼音与 ext: / size: / dm: 语法"),
    kbd: "Ctrl+Alt+F",
    run: () => useUi.getState().openGlobalSearch(),
  },
  {
    icon: WandSparkles,
    title: t("右键菜单可定制"),
    desc: t("内置功能自由拖入右键菜单与窗格工具栏"),
    kbd: t("定制"),
    run: () => useUi.getState().openMenuPage(),
  },
];

export function WelcomeDialog() {
  const open = useUi((s) => s.welcomeOpen);
  const showCards = !useSettings((s) => s.welcomeSeen);
  const telPending = useSettings((s) => s.telemetryEnabled === null);
  // 遥测开关默认开（2026-12-08 用户定案）：每次打开重置，不动开关关闭即视为开启
  const [telOn, setTelOn] = useState(true);
  useEffect(() => {
    if (open) setTelOn(true);
  }, [open]);
  // 任何关闭路径一次性落盘：仍为未询问才写遥测值（设置页重开场景不得
  // 覆盖既有选择）
  const close = () => {
    useUi.getState().closeWelcome();
    const s = useSettings.getState();
    if (s.telemetryEnabled === null)
      s.update({ welcomeSeen: true, telemetryEnabled: telOn });
    else s.update({ welcomeSeen: true });
    void settlePendingSave();
  };
  return (
    <Dialog
      isOpen={open}
      onClose={close}
      className="np-dialog np-welcomedlg"
      title={showCards ? t("欢迎使用 X-Dir") : t("使用统计")}
      icon={showCards ? ic(Sparkles) : ic(ChartColumn)}
    >
      <DialogBody>
        {showCards && (
          <div className="np-welcome-grid">
            {HIGHLIGHTS.map((h) => (
              <div
                key={h.title}
                className="np-welcome-card is-action"
                role="button"
                tabIndex={0}
                aria-label={t("点击体验：{title}", { title: h.title })}
                onClick={() => {
                  close();
                  h.run();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    close();
                    h.run();
                  }
                }}
              >
                <span className="np-welcome-icon">
                  <AppIcon icon={h.icon} size={DENSITY.iconLg} />
                </span>
                <span className="np-welcome-main">
                  <span className="np-welcome-title">{h.title}</span>
                  <span className="np-welcome-desc">{h.desc}</span>
                  <span className="np-welcome-kbd np-kbd">{h.kbd}</span>
                </span>
              </div>
            ))}
          </div>
        )}
        {telPending && (
          <div className="np-welcome-tel">
            <Switch
              checked={telOn}
              label={t("开启使用统计")}
              onChange={(e) => setTelOn(e.currentTarget.checked)}
            />
            <div className="np-dialog-note">
              <div className="np-dialog-note-row">
                {t("✔ 仅上报随机安装 ID、应用版本与系统平台，帮助我们改进功能。")}
              </div>
              <div className="np-dialog-note-row">
                {t("× 永不上报文件与个人隐私。")}
              </div>
              <div className="np-dialog-note-row">
                {t("⚙ 设置 → 配置 中可随时更改。")}
              </div>
            </div>
          </div>
        )}
        {showCards && (
          <div className="np-welcome-hint">
            {t("点击任一亮点卡片立即体验 · 更多能力见右键「功能库…」与设置（快捷键清单、外观、性能模式一应俱全）")}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button intent="primary" autoFocus onClick={close}>
          {showCards ? t("开始使用") : t("知道了")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
