import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const powershellExe = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const childIo = { timeout: 4000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] };

function powershell(command) {
  return new Promise((resolve) => {
    execFile(
      powershellExe,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command],
      childIo,
      (error, stdout) => resolve(error ? "" : String(stdout || "")),
    );
  });
}

export async function listProcesses() {
  const stdout = await powershell(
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

export function listCursorWindows() {
  const script = join(dirname(fileURLToPath(import.meta.url)), "windows.ps1");
  return new Promise((resolve) => {
    execFile(
      powershellExe,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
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

export function netstat() {
  return new Promise((resolve) => {
    execFile("netstat.exe", ["-ano", "-p", "tcp"], { timeout: 4000, windowsHide: true }, (error, stdout) => {
      resolve(error ? "" : String(stdout || ""));
    });
  });
}
