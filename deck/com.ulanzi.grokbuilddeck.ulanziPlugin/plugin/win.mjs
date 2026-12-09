import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const powershellExe = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const childIo = { timeout: 4000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] };

const winType = `
Add-Type -ErrorAction SilentlyContinue @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class CcdeckWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  public static string WorkArea() {
    IntPtr hwnd = GetForegroundWindow();
    if (hwnd == IntPtr.Zero) return "";
    IntPtr monitor = MonitorFromWindow(hwnd, 2);
    MONITORINFO info = new MONITORINFO();
    info.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(monitor, ref info)) return "";
    return info.rcWork.Left + "," + info.rcWork.Top + "," + info.rcWork.Right + "," + info.rcWork.Bottom;
  }
}
"@`;

function run(command, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(
      powershellExe,
      ["-NoProfile", "-NonInteractive", "-Command", command],
      { ...childIo, timeout },
      (error, stdout) => resolve({ ok: !error, stdout: String(stdout || ""), code: error ? 1 : 0 }),
    );
  });
}

export async function listProcesses() {
  const { stdout } = await run(
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress",
  );
  if (!stdout.trim()) return [];
  try {
    const parsed = JSON.parse(stdout);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows
      .map((row) => ({
        pid: Number(row.ProcessId),
        ppid: Number(row.ParentProcessId),
        name: String(row.Name || ""),
        command: String(row.CommandLine || ""),
      }))
      .filter((row) => row.pid > 0);
  } catch {
    return [];
  }
}

export function netstat() {
  return new Promise((resolve) => {
    execFile("netstat.exe", ["-ano", "-p", "tcp"], { timeout: 4000, windowsHide: true }, (error, stdout) => {
      resolve(error ? "" : String(stdout || ""));
    });
  });
}

export async function foregroundWindow() {
  const { stdout } = await run(`
    ${winType}
    $hwnd = [CcdeckWin]::GetForegroundWindow()
    $procId = [uint32]0
    [void][CcdeckWin]::GetWindowThreadProcessId($hwnd, [ref]$procId)
    $title = New-Object System.Text.StringBuilder 512
    [void][CcdeckWin]::GetWindowText($hwnd, $title, $title.Capacity)
    @{ pid = $procId; title = $title.ToString() } | ConvertTo-Json -Compress
  `);
  try {
    const body = JSON.parse(stdout);
    return { pid: Number(body.pid) || 0, title: String(body.title || "") };
  } catch {
    return { pid: 0, title: "" };
  }
}

export async function focusWorkArea() {
  const { stdout } = await run(`
    ${winType}
    [CcdeckWin]::WorkArea()
  `);
  const parts = stdout.trim().split(",").map((item) => Number(item));
  if (parts.length !== 4 || parts.some((item) => !Number.isFinite(item))) return null;
  const [left, top, right, bottom] = parts;
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

export function activateWindow(hwnd) {
  const id = String(hwnd || "");
  if (!/^\d+$/.test(id)) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(
      powershellExe,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
          ${winType}
          $handle = New-Object IntPtr ([int64]${id})
          [void][CcdeckWin]::ShowWindow($handle, 9)
          if (-not [CcdeckWin]::SetForegroundWindow($handle)) { exit 3 }
          $front = [CcdeckWin]::GetForegroundWindow()
          if ($front -eq $handle) { exit 0 }
          $frontPid = [uint32]0
          $wantPid = [uint32]0
          [void][CcdeckWin]::GetWindowThreadProcessId($front, [ref]$frontPid)
          [void][CcdeckWin]::GetWindowThreadProcessId($handle, [ref]$wantPid)
          if ($frontPid -ne 0 -and $frontPid -eq $wantPid) { exit 0 }
          exit 3
        `,
      ],
      { ...childIo, timeout: 1500 },
      (error) => resolve(!error),
    );
  });
}

export function activateCursor(pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(
      powershellExe,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
          ${winType}
          $proc = Get-Process -Id ${id} -ErrorAction SilentlyContinue
          if (-not $proc -or $proc.MainWindowHandle -eq [IntPtr]::Zero) { exit 2 }
          [void][CcdeckWin]::ShowWindow($proc.MainWindowHandle, 9)
          if (-not [CcdeckWin]::SetForegroundWindow($proc.MainWindowHandle)) { exit 3 }
          $front = [CcdeckWin]::GetForegroundWindow()
          $frontPid = [uint32]0
          [void][CcdeckWin]::GetWindowThreadProcessId($front, [ref]$frontPid)
          if ($frontPid -eq ${id}) { exit 0 }
          exit 3
        `,
      ],
      { ...childIo, timeout: 1500 },
      (error) => resolve(!error),
    );
  });
}

export function listCursorWindows() {
  const script = join(dirname(fileURLToPath(import.meta.url)), "windows.ps1");
  return new Promise((resolve) => {
    execFile(
      powershellExe,
      ["-NoProfile", "-NonInteractive", "-File", script],
      childIo,
      (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout || "").trim() || "[]");
          const rows = Array.isArray(parsed) ? parsed : [parsed];
          resolve(
            rows
              .map((row) => ({
                hwnd: String(row.hwnd || ""),
                pid: Number(row.pid) || 0,
                title: String(row.title || ""),
                foreground: Boolean(row.foreground),
              }))
              .filter((row) => row.hwnd),
          );
        } catch {
          resolve(null);
        }
      },
    );
  });
}

export async function cursorWindows() {
  const { stdout } = await run(
    "Get-Process Cursor -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object Id,MainWindowTitle | ConvertTo-Json -Compress",
  );
  if (!stdout.trim()) return [];
  try {
    const parsed = JSON.parse(stdout);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows
      .map((row) => ({ pid: Number(row.Id), title: String(row.MainWindowTitle || "") }))
      .filter((row) => row.pid > 0);
  } catch {
    return [];
  }
}
