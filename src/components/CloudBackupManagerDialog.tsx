// 云端备份管理对话框（2026-12-12 用户需求「参考 Cherry Studio 做一个通用的
// WebDAV 云端备份的功能」+「对坚果云这个备份文件夹的备份文件进行管理，包括
// 管理它的备份上限、删除、恢复等」）：云端清单（PROPFIND 远端备份文件夹，
// 与本地同名同法解析）集中管理——恢复（下载 + 本地恢复链）/ 删除（远端
// DELETE，本地副本不受影响）/ 立即备份（本地创建 + 云同步）/ 计数与保留上
// 限回显。样式复用 np-bkmgr 家族（与本地备份管理同语言）。
import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { Button, Dialog, DialogBody } from "@blueprintjs/core";
import { RefreshCw } from "lucide-react";

import { ic } from "./AppIcon";

import { api, type ConfigBackupInfo } from "../lib/ipc";
import { formatBytes } from "../lib/format";
import {
  backupCreateNow,
  cloudBackupDeleteFlow,
  cloudBackupRestoreFlow,
} from "../lib/backupFlow";

export function CloudBackupManagerDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<ConfigBackupInfo[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [maxKeep, setMaxKeep] = useState<number>(20);

  const refresh = () => {
    setErr(null);
    api
      .cloudBackupList()
      .then(setList)
      .catch((e) => {
        setList([]);
        setErr(String(e));
      });
  };

  useEffect(() => {
    refresh();
    // 保留上限回显（只读一次即可；云端与本地共用同一上限）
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
      title={t("云端备份管理")}
      isCloseButtonShown={false}
    >
      <DialogBody className="np-bkmgr-body">
        <div className="np-bkmgr-toolbar">
          <span className="np-bkmgr-count">
            {list ? t("{n} 份云端备份", { n: list.length }) : ""}
            {list ? t("（保留上限 {n} 份）", { n: maxKeep }) : ""}
          </span>
          <span className="np-bkmgr-toolbar-spacer" />
          <Button
            minimal
            size="small"
            icon={ic(RefreshCw)}
            data-tip={t("刷新云端清单")}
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
              {err ? (
                <span className="np-cloud-err">{err}</span>
              ) : (
                t("云端暂无备份——点击「立即备份」后将同步显示在此")
              )}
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
                  data-tip={t("下载这份云端备份并覆盖当前配置（当前配置会先自动备份）")}
                  onClick={() => void busy(() => cloudBackupRestoreFlow(b))}
                >
                  {t("恢复")}
                </Button>
                <Button
                  minimal
                  size="small"
                  className="np-bkmgr-del"
                  data-tip={t("删除这份云端备份副本（本地备份不受影响，不可恢复）")}
                  onClick={() => void busy(() => cloudBackupDeleteFlow(b))}
                >
                  {t("删除")}
                </Button>
              </div>
            ))
          )}
        </div>
        <div className="np-bkmgr-note">
          {t(
            "恢复会从云端下载备份并覆盖当前设置与布局方案（恢复前自动备份当前配置）；删除仅移除云端副本，本地备份不受影响。",
          )}
        </div>
      </DialogBody>
    </Dialog>
  );
}
