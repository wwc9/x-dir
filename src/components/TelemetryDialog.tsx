// 使用量遥测首启询问（2026-12-08，docs/telemetry-api.md 契约）：首次安装启动
// 时一次性弹出，让用户选择是否上传匿名使用统计——上报仅随机安装 ID / 版本 /
// 平台三字段，不含文件路径与隐私数据。任何关闭路径（按钮/Esc/点外部）都落盘
// telemetryEnabled（「不开启」），之后永不再问、设置 → 配置页可随时更改。
// opt-in：未询问前 Rust 端零网络请求。打开时机 = settings 载入后且欢迎引导
// 未在场（其关闭后串行弹出），均经浮层占用守卫防堆叠。
import { useEffect } from "react";
import { Button, Dialog, DialogBody, DialogFooter } from "@blueprintjs/core";
import { ChartColumn } from "lucide-react";

import { t } from "../lib/i18n";
import { settlePendingSave, useSettings } from "../stores/settings";
import { useUi } from "../stores/ui";
import { ic } from "./AppIcon";

export function TelemetryDialog() {
  const open = useUi((s) => s.telemetryOpen);
  // 打开时机编排：settings 载入完成且 telemetryEnabled 仍为未询问（null）时
  // 评估弹出；欢迎引导/任何浮层在场则跳过（其关闭引发的状态变更会再次触发
  // 评估）。双重复核防评估与定时器窗口内的竞态
  useEffect(() => {
    let timer: number | undefined;
    const occupied = () => {
      const ui = useUi.getState();
      return (
        ui.welcomeOpen ||
        ui.dialog !== null ||
        ui.settingsTab !== null ||
        ui.menuPage ||
        ui.globalSearch ||
        ui.calendarOpen ||
        ui.statsOpen ||
        ui.aboutOpen
      );
    };
    const evaluate = () => {
      const st = useSettings.getState();
      if (!st.loaded || st.telemetryEnabled !== null || useUi.getState().telemetryOpen)
        return;
      if (occupied()) return;
      // 首启场景欢迎引导 900ms 后开：错后到 1.6s 让欢迎先落位，本评估在
      // 定时器触发时复核（欢迎在场即放弃，待其关闭后由状态变更重评估串行弹出）
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const st2 = useSettings.getState();
        if (st2.loaded && st2.telemetryEnabled === null && !occupied()) {
          useUi.getState().openTelemetry();
        }
      }, 1600);
    };
    evaluate();
    const unsubUi = useUi.subscribe(evaluate);
    const unsubSettings = useSettings.subscribe(evaluate);
    return () => {
      window.clearTimeout(timer);
      unsubUi();
      unsubSettings();
    };
  }, []);

  // 选择落盘：立即冲刷（绕过 800ms 防抖）——选完即崩不应重复询问
  const decide = (enabled: boolean) => {
    useSettings.getState().update({ telemetryEnabled: enabled });
    void settlePendingSave();
    useUi.getState().closeTelemetry();
  };
  return (
    <Dialog
      isOpen={open}
      onClose={() => decide(false)}
      className="np-dialog"
      title={t("使用统计")}
      icon={ic(ChartColumn)}
    >
      <DialogBody>
        <p className="np-tel-body">
          {t("帮助我们了解 X-Dir 的使用情况，持续改进功能。会上报的内容只有：")}
        </p>
        <div className="np-dialog-note">
          <div className="np-dialog-note-row">
            {t("随机生成的安装 ID（不含任何个人信息）、应用版本号、操作系统平台")}
          </div>
          <div className="np-dialog-note-row">
            {t("任何文件路径、文件名或个人隐私数据都不会上报")}
          </div>
        </div>
        <p className="np-dialog-muted">{t("默认不开启；可随时在 设置 → 配置 中更改。")}</p>
      </DialogBody>
      <DialogFooter>
        <Button onClick={() => decide(false)}>{t("不开启")}</Button>
        <Button intent="primary" autoFocus onClick={() => decide(true)}>
          {t("开启统计")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
