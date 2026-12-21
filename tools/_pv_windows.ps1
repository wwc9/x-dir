param([string]$find)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WT {
  public delegate bool EP(IntPtr h, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP cb, IntPtr lp);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  public struct RECT { public int L, T, R, Bt; }
  public static System.Collections.Generic.List<string> Rows = new System.Collections.Generic.List<string>();
  public static bool Cb(IntPtr h, IntPtr lp) {
    if (!IsWindowVisible(h)) return true;
    var sb = new StringBuilder(64);
    GetWindowText(h, sb, 64);
    string title = sb.ToString();
    var cn = new StringBuilder(64);
    GetClassName(h, cn, 64);
    var r = new RECT();
    GetWindowRect(h, out r);
    int ex = GetWindowLong(h, -20);
    bool top = (ex & 0x8) != 0;
    Rows.Add(string.Format("0x{0:X} top={1} ({2},{3})-({4},{5}) {6}x{7} [{8}] <{9}>",
      h.ToInt64(), top, r.L, r.T, r.R, r.Bt, r.R - r.L, r.Bt - r.T, cn, title));
    return true;
  }
  public static void Scan() { EnumWindows(new EP(Cb), IntPtr.Zero); }
}
'@
[WT]::SetProcessDPIAware() | Out-Null
[WT]::Scan()
$findHex = 0
if ($find) { $findHex = [Convert]::ToInt64($find, 16) }
foreach ($line in [WT]::Rows) {
  if ($line -match "0x([0-9A-Fa-f]+)") { }
  if ($find -and $line.Contains($find)) { Write-Output ("MATCH " + $line) }
}
# 输出：覆盖 (0,0) 以上的可见顶层窗 + 前 25 行
Write-Output "---- all visible top-level windows (first 30) ----"
[WT]::Rows | Select-Object -First 30 | ForEach-Object { Write-Output $_ }
