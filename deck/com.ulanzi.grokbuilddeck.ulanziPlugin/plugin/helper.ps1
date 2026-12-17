$ErrorActionPreference = "Continue"
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type @"
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class CcdeckDeckHelper {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

  public class WinRow {
    public string hwnd;
    public uint pid;
    public string title;
    public bool foreground;
  }

  public class ProcRow {
    public uint pid;
    public uint ppid;
    public string name;
    public string command;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct PROCESSENTRY32W {
    public uint dwSize;
    public uint cntUsage;
    public uint th32ProcessID;
    public IntPtr th32DefaultHeapID;
    public uint th32ModuleID;
    public uint cntThreads;
    public uint th32ParentProcessID;
    public int pcPriClassBase;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
    public string szExeFile;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLengthW(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT pt);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT pt);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);

  [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", SetLastError = true)] public static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool QueryFullProcessImageNameW(IntPtr hProcess, uint flags, StringBuilder exeName, ref uint size);
  [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool Process32FirstW(IntPtr snapshot, ref PROCESSENTRY32W entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool Process32NextW(IntPtr snapshot, ref PROCESSENTRY32W entry);

  private static bool IsCursorPid(uint pid, Dictionary<uint, bool> cache) {
    bool hit;
    if (cache.TryGetValue(pid, out hit)) return hit;
    bool ok = false;
    // PROCESS_QUERY_LIMITED_INFORMATION (0x1000) succeeds without elevation
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h != IntPtr.Zero) {
      try {
        uint cap = 512;
        StringBuilder sb = new StringBuilder((int)cap);
        if (QueryFullProcessImageNameW(h, 0, sb, ref cap)) {
          string baseName = Path.GetFileNameWithoutExtension(sb.ToString());
          ok = string.Equals(baseName, "Cursor", StringComparison.OrdinalIgnoreCase);
        }
      } finally {
        CloseHandle(h);
      }
    }
    cache[pid] = ok;
    return ok;
  }

  public static WinRow[] ListCursorWindows() {
    long fg = GetForegroundWindow().ToInt64();
    List<WinRow> rows = new List<WinRow>();
    Dictionary<uint, bool> cache = new Dictionary<uint, bool>();
    EnumWindows((hwnd, l) => {
      if (!IsWindowVisible(hwnd)) return true;
      int len = GetWindowTextLengthW(hwnd);
      if (len < 1) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid == 0 || !IsCursorPid(pid, cache)) return true;
      StringBuilder sb = new StringBuilder(len + 1);
      GetWindowTextW(hwnd, sb, sb.Capacity);
      long handle = hwnd.ToInt64();
      rows.Add(new WinRow {
        hwnd = handle.ToString(),
        pid = pid,
        title = sb.ToString(),
        foreground = (handle == fg)
      });
      return true;
    }, IntPtr.Zero);
    return rows.ToArray();
  }

  public static ProcRow[] ListProcesses() {
    List<ProcRow> rows = new List<ProcRow>();
    IntPtr snap = CreateToolhelp32Snapshot(0x00000002, 0);
    if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return rows.ToArray();
    try {
      PROCESSENTRY32W entry = new PROCESSENTRY32W();
      entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
      if (Process32FirstW(snap, ref entry)) {
        do {
          if (entry.th32ProcessID > 0) {
            rows.Add(new ProcRow {
              pid = entry.th32ProcessID,
              ppid = entry.th32ParentProcessID,
              name = entry.szExeFile ?? "",
              command = ""
            });
          }
        } while (Process32NextW(snap, ref entry));
      }
    } finally {
      CloseHandle(snap);
    }
    return rows.ToArray();
  }

  public static string ForegroundInfo(out uint pid) {
    pid = 0;
    IntPtr hwnd = GetForegroundWindow();
    if (hwnd == IntPtr.Zero) return "";
    GetWindowThreadProcessId(hwnd, out pid);
    int len = GetWindowTextLengthW(hwnd);
    if (len < 1) return "";
    StringBuilder sb = new StringBuilder(Math.Min(len + 1, 513));
    GetWindowTextW(hwnd, sb, sb.Capacity);
    return sb.ToString();
  }

  public static string WorkArea() {
    IntPtr hwnd = GetForegroundWindow();
    if (hwnd == IntPtr.Zero) return "";
    IntPtr monitor = MonitorFromWindow(hwnd, 2);
    MONITORINFO info = new MONITORINFO();
    info.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(monitor, ref info)) return "";
    return info.rcWork.Left + "," + info.rcWork.Top + "," + info.rcWork.Right + "," + info.rcWork.Bottom;
  }

  public static bool ActivateHwnd(long rawHwnd) {
    IntPtr handle = new IntPtr(rawHwnd);
    IntPtr front = GetForegroundWindow();
    if (front == handle) return true;
    uint frontPid = 0, wantPid = 0;
    GetWindowThreadProcessId(front, out frontPid);
    GetWindowThreadProcessId(handle, out wantPid);
    if (frontPid != 0 && frontPid == wantPid) return true;
    if (IsIconic(handle)) ShowWindow(handle, 9);
    SetForegroundWindow(handle);
    front = GetForegroundWindow();
    if (front == handle) return true;
    GetWindowThreadProcessId(front, out frontPid);
    return (frontPid != 0 && frontPid == wantPid);
  }

  public static bool ActivatePid(uint targetPid) {
    if (targetPid == 0) return false;
    IntPtr found = IntPtr.Zero;
    EnumWindows((hwnd, l) => {
      if (!IsWindowVisible(hwnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid != targetPid) return true;
      if (GetWindowTextLengthW(hwnd) < 1) return true;
      found = hwnd;
      return false;
    }, IntPtr.Zero);
    if (found == IntPtr.Zero) return false;
    return ActivateHwnd(found.ToInt64());
  }

  public static bool ScrollWindowAtCursor(long rawHwnd, uint targetPid, int wheelDelta) {
    if (wheelDelta == 0) return false;
    IntPtr handle = rawHwnd > 0 ? new IntPtr(rawHwnd) : IntPtr.Zero;
    uint wantPid = targetPid;
    if (handle != IntPtr.Zero && wantPid == 0) {
      GetWindowThreadProcessId(handle, out wantPid);
    }
    POINT pt;
    if (!GetCursorPos(out pt)) return false;
    IntPtr under = WindowFromPoint(pt);
    if (under == IntPtr.Zero) return false;
    IntPtr root = GetAncestor(under, 2);
    if (root == IntPtr.Zero) root = under;
    uint underPid = 0;
    GetWindowThreadProcessId(root, out underPid);
    bool match = false;
    if (handle != IntPtr.Zero && root == handle) match = true;
    else if (wantPid != 0 && underPid == wantPid) match = true;
    if (!match) return false;
    if (handle != IntPtr.Zero) {
      RECT rect;
      if (GetWindowRect(handle, out rect)) {
        if (pt.X < rect.Left || pt.X > rect.Right || pt.Y < rect.Top || pt.Y > rect.Bottom) {
          if (wantPid == 0 || underPid != wantPid) return false;
        }
      }
    }
    mouse_event(0x0800, 0, 0, wheelDelta, UIntPtr.Zero);
    return true;
  }
}
"@

function Write-Reply($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 6))
  [Console]::Out.Flush()
}

Write-Reply @{ ready = $true }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $trimmed = $line.Trim()
  if (-not $trimmed) { continue }
  try {
    $req = $trimmed | ConvertFrom-Json
  } catch {
    continue
  }
  $id = $req.id
  $op = [string]$req.op
  if ($op -eq "exit") { break }
  try {
    switch ($op) {
      "foreground" {
        $procId = [uint32]0
        $title = [CcdeckDeckHelper]::ForegroundInfo([ref]$procId)
        Write-Reply @{ id = $id; ok = $true; pid = $procId; title = $title }
      }
      "workarea" {
        $area = [CcdeckDeckHelper]::WorkArea()
        Write-Reply @{ id = $id; ok = ([bool]$area); area = $area }
      }
      "activate" {
        $ok = [CcdeckDeckHelper]::ActivateHwnd([int64]$req.hwnd)
        Write-Reply @{ id = $id; ok = $ok }
      }
      "activatePid" {
        $ok = [CcdeckDeckHelper]::ActivatePid([uint32]$req.pid)
        Write-Reply @{ id = $id; ok = $ok }
      }
      "wheel" {
        $hwndVal = if ($req.hwnd) { [int64]$req.hwnd } else { [int64]0 }
        $pidVal = if ($req.pid) { [uint32]$req.pid } else { [uint32]0 }
        $deltaVal = if ($req.delta) { [int]$req.delta } else { 0 }
        $used = [CcdeckDeckHelper]::ScrollWindowAtCursor($hwndVal, $pidVal, $deltaVal)
        Write-Reply @{ id = $id; ok = $true; used = $used }
      }
      "windows" {
        $rows = [CcdeckDeckHelper]::ListCursorWindows()
        Write-Reply @{ id = $id; ok = $true; rows = @($rows) }
      }
      "processes" {
        $rows = [CcdeckDeckHelper]::ListProcesses()
        if ($req.includeNodeCmd) {
          $cmdMap = @{}
          try {
            $nodes = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
            foreach ($n in $nodes) {
              $cmdMap[[uint32]$n.ProcessId] = [string]$n.CommandLine
            }
          } catch {}
          foreach ($r in $rows) {
            if ($cmdMap.ContainsKey($r.pid)) { $r.command = $cmdMap[$r.pid] }
          }
        }
        Write-Reply @{ id = $id; ok = $true; rows = @($rows) }
      }
      default {
        Write-Reply @{ id = $id; ok = $false; error = "unknown-op" }
      }
    }
  } catch {
    Write-Reply @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
}
