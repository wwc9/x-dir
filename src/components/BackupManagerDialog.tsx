// 备份管理对话框（2026-12-12 用户需求「可以在本地备份区域用一个备份管理的
// 按钮来打开一个新的界面去管理」）：备份清单（新 zip / 旧版文件夹双格式）
// 集中管理——恢复 / 删除 / 立即备份 / 计数与保留上限回显；设置页不再内嵌
// 明细列表。恢复走与设置页同链（确认 → 冲刷防抖 → 恢复 + 热重载换档重放），
// 删除走 config_backup_delete（不可恢复，warn 确认）。
import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { Button, Dialog, DialogBody } from "@blueprintjs/core";
import { RefreshCw } from "lucide-react";

import { ic } from "./AppIcon";

import { api, type ConfigBackupInfo } from "../lib/ipc";
import { formatBytes } from "../lib/format";
import {
  backupCreateNow,
  backupDeleteFlow,
  backupRestoreFlow,
} from "../lib/backupFlow";

export function BackupManagerDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<ConfigBackupInfo[] | null>(null);
  const [maxKeep, setMaxKeep] = useState<number>(20);

  const refresh = () => {
    api
      .configBackupList()
      .then(setList)
      .catch(() => setList([]));
  };

  useEffect(() => {
    refresh();
    // 保留上限回显（只读一次即可）
    import("../stores/settings").then(({ useSettings }) => {
      const st = useSettings.getState();
      if (st.loaded) setMaxKeep(st.backupMaxKeep);
    });
  }, []);

  const busy = async (fn: () => Promise<void>) => {
    await fn();
    refresh();
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      className="np-dialog np-bkmgr"
      title={t("备份管理")}
      isCloseButtonShown={false}
    >
      <DialogBody className="np-bkmgr-body">
        <div className="np-bkmgr-toolbar">
          <span className="np-bkmgr-count">
            {list ? t("{n} 份备份", { n: list.length }) : ""}
            {list ? t("（保留上限 {n} 份）", { n: maxKeep }) : ""}
          </span>
          <span className="np-bkmgr-toolbar-spacer" />
          <Button
            minimal
            size="small"
            icon={ic(RefreshCw)}
            data-tip={t("刷新清单")}
            onClick={refresh}
          />
          <Button
            minimal
            size="small"
            onClick={() => void busy(() => backupCreateNow())}
          >
            {t("立即备份")}
          </Button>
        </div>
        <div className="np-bkmgr-list">
          {list === null ? null : list.length === 0 ? (
            <div className="np-bkmgr-empty">
              {t("暂无备份——点击「立即备份」后显示在此")}
            </div>
          ) : (
            list.map((b) => (
              <div key={b.name} className="np-cfgbak-row">
                <span className="np-cfgbak-kind">
                  {b.kind === "upgrade"
                    ? t("升级")
                    : b.kind === "manual"
                      ? t("手动")
                      : b.kind === "auto"
                        ? t("定时")
                        : t("恢复前")}
                </span>
                <span className="np-cfgbak-ver">
                  {b.kind === "upgrade" ? `${b.fromVersion} → ${b.toVersion}` : b.toVersion}
                </span>
                <span className="np-cfgbak-time">{b.stampText}</span>
                <span className="np-cfgbak-size">{formatBytes(b.bytes)}</span>
                <Button
                  minimal
                  size="small"
                  data-tip={t("用这份备份覆盖当前配置（当前配置会先自动备份）")}
                  onClick={() => void busy(() => backupRestoreFlow(b))}
                >
                  {t("恢复")}
                </Button>
                <Button
                  minimal
                  size="small"
                  className="np-bkmgr-del"
                  data-tip={t("删除这份备份文件（不可恢复）")}
                  onClick={() => void busy(() => backupDeleteFlow(b))}
                >
                  {t("删除")}
                </Button>
              </div>
            ))
          )}
        </div>
        <div className="np-bkmgr-note">
          {t("恢复会覆盖当前设置与布局方案（恢复前自动备份当前配置）；删除仅移除备份文件本身。")}
        </div>
      </DialogBody>
    </Dialog>
  );
}
