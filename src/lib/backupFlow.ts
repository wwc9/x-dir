// 配置备份操作流（2026-12-12 自 SettingsPanel 抽出，设置页与备份管理对话框
// 共用单源）：立即备份 / 恢复（确认 → 冲刷防抖 → 恢复 + 热重载换档重放）/
// 删除（warn 确认）/ 换档重放（热键重建 + 剪贴板重推 + 自启拉齐）。
// 三者 fire-and-forget 式容错：失败 toast，成功按需刷新清单。
import { t } from "./i18n";
import { api, type ConfigBackupInfo } from "./ipc";
import { settlePendingSave, useSettings } from "../stores/settings";
import { hotkeySpecs } from "./hotkey";
import { useUi } from "../stores/ui";

/** 配置换档后重放（2026-12-09 自 onImportConfig 抽出，导入/恢复备份共用）：
 *  热键全量重建 + 剪贴板监听/护栏重推 + 开机自启注册表拉齐——三者只在启动
 *  与设置页显式改动时推送，换档后不重推则旧键位仍生效、已禁用的剪贴板继续
 *  采集，直到重启才对齐 */
export function replayAfterConfigSwap() {
  const st = useSettings.getState();
  void api.hotkeysSync(hotkeySpecs(st)).catch(() => undefined);
  void api
    .cliphistConfigure(
      st.cliphistEnabled,
      st.cliphistCapacity,
      st.cliphistKeepDays,
      st.cliphistExcludeApps,
      st.cliphistRichText,
    )
    .catch(() => undefined);
  void api.autostartSet(st.autostart).catch(() => undefined);
}

/** 手动备份（设置页「立即备份」与备份管理对话框共用）：先冲刷防抖待写
 *  （最新改动进备份），整份快照 config/ 为单个 zip。云端备份开启时同一份
 *  zip 顺路上传（2026-12-12 WebDAV 云端备份语义：手动与定时备份同步云端，
 *  升级/恢复前快照仅本地）——本地已成功的事实不因上传失败而否定，失败
 *  单独提示 */
export async function backupCreateNow(): Promise<void> {
  try {
    await settlePendingSave();
    const b = await api.configBackupCreate();
    if (useSettings.getState().webDavEnabled) {
      try {
        await api.cloudBackupUpload(b.name);
        useUi.getState().toast(t("已创建备份并同步云端（{time}）", { time: b.stampText }));
      } catch (e) {
        useUi
          .getState()
          .toast(t("本地备份已创建，云端同步失败：{e}", { e: String(e) }), "error");
      }
    } else {
      useUi.getState().toast(t("已创建备份（{time}）", { time: b.stampText }));
    }
  } catch (e) {
    useUi.getState().toast(t("备份失败：{e}", { e: String(e) }), "error");
  }
}

/** 恢复备份：确认（warn）→ 丢弃挂起防抖批量（整体覆盖语义）→ 后端恢复
 *  （当前配置先自动快照一份 prerestore 安全备份）→ 热重载 + 换档重放
 *  （与导入同链）→ 回执。refresh = 可选清单刷新钩子（备份管理对话框传） */
export async function backupRestoreFlow(
  b: ConfigBackupInfo,
  refresh?: () => void,
): Promise<void> {
  const ok = await useUi.getState().openDialog<boolean | null>({
    type: "confirm",
    title: t("恢复配置备份"),
    message: t(
      "将用 {time} 的备份覆盖当前设置与布局方案，当前配置会先自动备份一份，确定继续吗？",
      { time: b.stampText },
    ),
    kind: "warn",
    okText: t("恢复"),
  });
  if (!ok) return;
  try {
    await settlePendingSave(true);
    await api.configBackupRestore(b.name);
    await useSettings.getState().load();
    window.dispatchEvent(new Event("xdir-workspaces-changed"));
    replayAfterConfigSwap();
    refresh?.();
    useUi.getState().toast(t("已恢复备份（{time}）", { time: b.stampText }));
  } catch (e) {
    useUi.getState().toast(t("恢复失败：{e}", { e: String(e) }), "error");
  }
}

/** 删除备份（备份管理对话框）：warn 确认（不可恢复）→ 后端按形态删除
 *  zip 文件/旧版文件夹。refresh = 可选清单刷新钩子 */
export async function backupDeleteFlow(
  b: ConfigBackupInfo,
  refresh?: () => void,
): Promise<void> {
  const ok = await useUi.getState().openDialog<boolean | null>({
    type: "confirm",
    title: t("删除备份"),
    message: t("确定删除 {time} 的这份备份吗？删除后不可恢复。", {
      time: b.stampText,
    }),
    kind: "warn",
    okText: t("删除"),
  });
  if (!ok) return;
  try {
    await api.configBackupDelete(b.name);
    refresh?.();
    useUi.getState().toast(t("已删除备份（{time}）", { time: b.stampText }));
  } catch (e) {
    useUi.getState().toast(t("删除失败：{e}", { e: String(e) }), "error");
  }
}

// ── WebDAV 云端备份流（2026-12-12）：与本地流同构——恢复同链（确认 → 冲刷
//  防抖 → 下载+恢复 + 热重载换档重放），删除仅移除云端副本 ──

/** 云端备份恢复：确认（warn）→ 丢弃挂起防抖批量 → 后端下载 zip 并复用本地
 *  恢复链（当前配置先自动快照 prerestore）→ 热重载 + 换档重放 → 回执。
 *  refresh = 可选云端清单刷新钩子 */
export async function cloudBackupRestoreFlow(
  b: ConfigBackupInfo,
  refresh?: () => void,
): Promise<void> {
  const ok = await useUi.getState().openDialog<boolean | null>({
    type: "confirm",
    title: t("恢复云端备份"),
    message: t(
      "将从云端下载 {time} 的备份并覆盖当前设置与布局方案，当前配置会先自动备份一份，确定继续吗？",
      { time: b.stampText },
    ),
    kind: "warn",
    okText: t("恢复"),
  });
  if (!ok) return;
  try {
    await settlePendingSave(true);
    await api.cloudBackupRestore(b.name);
    await useSettings.getState().load();
    window.dispatchEvent(new Event("xdir-workspaces-changed"));
    replayAfterConfigSwap();
    refresh?.();
    useUi.getState().toast(t("已恢复云端备份（{time}）", { time: b.stampText }));
  } catch (e) {
    useUi.getState().toast(t("恢复失败：{e}", { e: String(e) }), "error");
  }
}

/** 删除云端备份副本：warn 确认 → DELETE 远端文件（本地同名备份不受影响）。
 *  refresh = 可选云端清单刷新钩子 */
export async function cloudBackupDeleteFlow(
  b: ConfigBackupInfo,
  refresh?: () => void,
): Promise<void> {
  const ok = await useUi.getState().openDialog<boolean | null>({
    type: "confirm",
    title: t("删除云端备份"),
    message: t(
      "确定删除云端 {time} 的这份备份副本吗？本地备份不受影响，删除后不可恢复。",
      { time: b.stampText },
    ),
    kind: "warn",
    okText: t("删除"),
  });
  if (!ok) return;
  try {
    await api.cloudBackupDelete(b.name);
    refresh?.();
    useUi.getState().toast(t("已删除云端备份（{time}）", { time: b.stampText }));
  } catch (e) {
    useUi.getState().toast(t("删除失败：{e}", { e: String(e) }), "error");
  }
}
