// 盘符清单 store：云根清单失败不回写空（2026-12-28「云状态列刚打开能显示、
// 过一会儿就没了」修复）。根因链：云根所在盘短暂不可见的窗口（休眠唤醒重
// 挂载 / USB 重枚举 / BitLocker 解锁，WM_DEVICECHANGE 先于卷可挂载到达）里
// get_cloud_roots 一次空读取或 IPC 失败，经 refresh 回写 [] 即把前端 cloudDir
// 门控死到下一次设备事件——设备事件不再来就死到重启。修复 = 失败保留旧值；
// 空清单本体（后端 10 分钟宽限到期后的真卸载终态）仍如实回写
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, type CloudRootInfo } from "../../lib/ipc";
import { useDrives } from "../drives";

const ROOT: CloudRootInfo = { name: "OneDrive", path: "C:\\u\\OneDrive", custom: false };

const drivesSpy = () =>
  vi.spyOn(api as unknown as Record<string, () => Promise<unknown>>, "getDrives");
const rootsSpy = () =>
  vi.spyOn(api as unknown as Record<string, () => Promise<unknown>>, "getCloudRoots");

beforeEach(() => {
  vi.clearAllMocks();
  useDrives.setState({ drives: [], clouds: [], ready: false });
});

describe("drives store 云根清单", () => {
  it("正常重拉写入云根清单", async () => {
    drivesSpy().mockResolvedValue([]);
    rootsSpy().mockResolvedValue([ROOT]);
    useDrives.getState().refresh();
    await vi.waitFor(() => expect(useDrives.getState().clouds).toEqual([ROOT]));
    expect(useDrives.getState().ready).toBe(true);
  });

  it("getCloudRoots IPC 失败保留旧清单不被清空（复盘根因）", async () => {
    useDrives.setState({ clouds: [ROOT] });
    drivesSpy().mockResolvedValue([]);
    rootsSpy().mockRejectedValue(new Error("ipc down"));
    useDrives.getState().refresh();
    // ready 只在 refresh 的 set 落袋后翻转（drives 初值本就是 []，不能当门槛）
    await vi.waitFor(() => expect(useDrives.getState().ready).toBe(true));
    expect(useDrives.getState().clouds).toHaveLength(1);
    expect(useDrives.getState().clouds[0].path).toBe(ROOT.path);
  });

  it("后端宽限到期下发的空清单如实回写（真卸载/拔盘终态不被无限掩盖）", async () => {
    useDrives.setState({ clouds: [ROOT] });
    drivesSpy().mockResolvedValue([]);
    rootsSpy().mockResolvedValue([]);
    useDrives.getState().refresh();
    await vi.waitFor(() => expect(useDrives.getState().clouds).toEqual([]));
  });
});
