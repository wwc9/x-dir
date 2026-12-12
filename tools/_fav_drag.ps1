# Real-machine OLE drag: file-list row -> favorites group header (SendInput mouse).
# Usage: powershell tools/_fav_drag.ps1 <rowX> <rowY> <headX> <headY> <dpr>
# Coords = webview CSS px; screen = window TL (physical) + CSS*dpr (borderless window).
param([double]$rowX,[double]$rowY,[double]$headX,[double]$headY,[double]$dpr)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class W {
  public delegate bool EP(IntPtr h, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr i);
  public struct RECT { public int L, T, R, Bt; }
  public static uint wantPid;
  public static IntPtr found;
  public static bool Cb(IntPtr h, IntPtr lp) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (pid != wantPid) return true;
    var sb = new StringBuilder(64);
    GetWindowText(h, sb, 64);
    if (sb.ToString() == "X-Dir" && IsWindowVisible(h)) { found = h; return false; }
    return true;
  }
  public static IntPtr FindMain(uint pid) {
    wantPid = pid; found = IntPtr.Zero;
    EnumWindows(new EP(Cb), IntPtr.Zero);
    return found;
  }
}
'@
[W]::SetProcessDPIAware() | Out-Null
$proc = Get-Process -Name "x-dir" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $proc) { Write-Error "x-dir process not found"; exit 1 }
$h = [W]::FindMain([uint32]$proc.Id)
if ($h -eq [IntPtr]::Zero) { Write-Error "x-dir main window not found"; exit 1 }
[W]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 400
$r = New-Object W+RECT
[W]::GetWindowRect($h, [ref]$r) | Out-Null
$sx = [int]($r.L + $rowX * $dpr)
$sy = [int]($r.T + $rowY * $dpr)
$tx = [int]($r.L + $headX * $dpr)
$ty = [int]($r.T + $headY * $dpr)
Write-Host "win=($($r.L),$($r.T)) src=($sx,$sy) dst=($tx,$ty)"
# Press source row -> multi-step moves (>4px arms drag, DoDragDrop reads real mouse) -> hover target -> release
[W]::SetCursorPos($sx, $sy) | Out-Null
Start-Sleep -Milliseconds 120
[W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)  # LEFTDOWN
Start-Sleep -Milliseconds 180
for ($i = 1; $i -le 12; $i++) {
  $cx = [int]($sx + ($tx - $sx) * $i / 12)
  $cy = [int]($sy + ($ty - $sy) * $i / 12)
  [W]::SetCursorPos($cx, $cy) | Out-Null
  Start-Sleep -Milliseconds 60
}
Start-Sleep -Milliseconds 350   # hover the target group header
[W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)  # LEFTUP
Start-Sleep -Milliseconds 400
Write-Host "drag done"
