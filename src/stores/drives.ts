// 盘符清单共享 store（2026-11-27 审查修复）：此前导航树 / 顶栏收藏 / 窗格
// 面包屑各自挂载时拉一次 getDrives，U 盘插拔后重启前盘符列表冻结（树的
// 「刷新」钮只清子目录缓存救不了盘符）。后端 drive_watch 以 message-only
// 窗收 WM_DEVICECHANGE → "drives-changed" 事件，此处统一重拉并广播订阅方。

import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";

import { api, type CloudRootInfo, type DriveInfo } from "../lib/ipc";
import { diagLog } from "../lib/diag";

interface DrivesStore {
  drives: DriveInfo[];
  /** 云同步根（OneDrive 等，2026-12-10）：非逻辑盘，注册表账号枚举；
   *  与盘符同一刷新通道（清单重拉 + drives-changed 事件） */
  clouds: CloudRootInfo[];
  ready: boolean;
  refresh(): void;
  init(): Promise<() => void>;
}

export const useDrives = create<DrivesStore>()((set, get) => ({
  drives: [],
  clouds: [],
  ready: false,

  refresh() {
    Promise.all([
      api.getDrives(),
      // 云根 IPC 失败回落 null 而非 []（2026-12-28 状态列消失修复）：空清单
      // 回写曾把已生效的云根门控整条清死到下一次设备事件（窗格状态列/云角标
      // 同帧消失的复盘根因），失败 = 保留旧值等下一次重拉；空清单本体（后端
      // 10 分钟宽限到期后的真卸载/拔盘终态）仍如实回写
      api.getCloudRoots().catch(() => null as CloudRootInfo[] | null),
    ])
      .then(([drives, clouds]) => {
        // 诊断日志：盘符 / 云根清单每次重拉的结果（云根清单是状态列门控的
        // 数据源——数量掉到 0 即整条状态列消失）
        diagLog(
          "I",
          "cloud",
          `drives refresh drives=${drives.length} clouds=${clouds === null ? "kept" : clouds.length} ready=${get().ready ? 1 : 0}`,
        );
        set(clouds === null ? { drives, ready: true } : { drives, clouds, ready: true });
      })
      .catch((e) => {
        diagLog("W", "cloud", `drives refresh fail err=${String(e)}`);
      });
  },

  async init() {
    get().refresh();
    const un = await listen("drives-changed", () => get().refresh());
    return un;
  },
}));
