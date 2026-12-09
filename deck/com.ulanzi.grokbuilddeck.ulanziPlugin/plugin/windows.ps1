Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class CcdeckWindows {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$foreground = [CcdeckWindows]::GetForegroundWindow().ToInt64()
$rows = New-Object System.Collections.Generic.List[object]
[CcdeckWindows]::EnumWindows({
  param($hwnd, $l)
  if (-not [CcdeckWindows]::IsWindowVisible($hwnd)) { return $true }
  $len = [CcdeckWindows]::GetWindowTextLength($hwnd)
  if ($len -lt 1) { return $true }
  $procId = [uint32]0
  [void][CcdeckWindows]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if ($proc.ProcessName -ne "Cursor") { return $true }
  $sb = New-Object System.Text.StringBuilder ($len + 1)
  [void][CcdeckWindows]::GetWindowText($hwnd, $sb, $sb.Capacity)
  $handle = $hwnd.ToInt64()
  $rows.Add([pscustomobject]@{ hwnd = "$handle"; pid = $procId; title = $sb.ToString(); foreground = ($handle -eq $foreground) })
  return $true
}, [IntPtr]::Zero) | Out-Null
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
if ($rows.Count -eq 0) { Write-Output "[]" } else { $rows | ConvertTo-Json -Compress }
