# 前台化指定 pid 的预览窗（AttachThreadInput 绕前台锁，复刻 pv_raise_front 效果）
# 用法：powershell tools/_pv_focus.ps1 <pid>
param([int]$targetPid)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WF {
  public delegate bool EP(IntPtr h, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  public struct RECT { public int L, T, R, Bt; }
  public static uint wantPid;
  public static IntPtr pvHwnd;
  public static bool Cb(IntPtr h, IntPtr lp) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (pid != wantPid || !IsWindowVisible(h)) return true;
    var sb = new StringBuilder(64);
    GetWindowText(h, sb, 64);
    string tt = sb.ToString();
    if (tt == "预览界面" || tt == "X-Dir 预览") { pvHwnd = h; return false; }
    return true;
  }
  public static IntPtr FindPv(uint pid) {
    wantPid = pid; pvHwnd = IntPtr.Zero;
    EnumWindows(new EP(Cb), IntPtr.Zero);
    return pvHwnd;
  }
  public static bool FocusPv(IntPtr h) {
    uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
    uint myThread = GetCurrentThreadId();
    AttachThreadInput(myThread, fgThread, true);
    bool ok = SetForegroundWindow(h);
    AttachThreadInput(myThread, fgThread, false);
    return ok;
  }
}
'@
[WF]::SetProcessDPIAware() | Out-Null
$h = [WF]::FindPv([uint32]$targetPid)
if ($h -eq [IntPtr]::Zero) { Write-Error "preview window not found (pid=$targetPid)"; exit 1 }
$ok = [WF]::FocusPv($h)
Start-Sleep -Milliseconds 200
$fg = [WF]::GetForegroundWindow()
Write-Output ("focus_ok={0} now_foreground_is_pv={1}" -f $ok, ($fg -eq $h))
