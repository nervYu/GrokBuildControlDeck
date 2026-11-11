import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export function dataDir() {
  const base = process.env.VIBECOMPOSER_DATA ?? (process.env.APPDATA ? path.join(process.env.APPDATA, "VibeComposer") : path.join(os.homedir(), "AppData", "Roaming", "VibeComposer"));
  mkdirSync(base, { recursive: true });
  return base;
}

export function readLock(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, "instance.json"), "utf8"));
  } catch {
    return null;
  }
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function pipePath(dir) {
  const hash = createHash("sha256").update(path.resolve(dir)).digest("hex").slice(0, 16);
  return `\\\\.\\pipe\\VibeComposer-${hash}`;
}

export function claimLock(dir, info = {}) {
  const current = readLock(dir);
  if (current && pidAlive(current.pid) && current.pid !== process.pid) return { owned: false, current };
  const profile = path.join(dir, "edge-profile");
  const record = { pid: process.pid, pipe: info.pipe, profile };
  if (info.port) record.port = info.port;
  writeFileSync(path.join(dir, "instance.json"), `${JSON.stringify(record)}\n`);
  return { owned: true };
}

export function releaseLock(dir) {
  const current = readLock(dir);
  if (current?.pid === process.pid) rmSync(path.join(dir, "instance.json"), { force: true });
}

export function clearStaleLock(dir, pid) {
  const current = readLock(dir);
  if (current?.pid === pid && !pidAlive(pid)) rmSync(path.join(dir, "instance.json"), { force: true });
}

export function focusWindow() {
  if (process.platform !== "win32") return;
  const script = `
Add-Type -Namespace VibeComposer -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int n);'
Get-Process | Where-Object { $_.MainWindowTitle -eq 'VibeComposer' } | ForEach-Object {
  [VibeComposer.Win]::ShowWindow($_.MainWindowHandle, 9) | Out-Null
  [VibeComposer.Win]::SetForegroundWindow($_.MainWindowHandle) | Out-Null
}
`;
  spawnSync("powershell", ["-NoProfile", "-Command", script], { stdio: "ignore" });
}

export function closeWindow(dir) {
  if (process.platform !== "win32") return;
  const profile = path.join(dir, "edge-profile");
  const script = `
$profile = $env:VIBE_EDGE_PROFILE
Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profile) } | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
`;
  spawnSync("powershell", ["-NoProfile", "-Command", script], {
    stdio: "ignore",
    env: { ...process.env, VIBE_EDGE_PROFILE: profile },
  });
}

export function openWindow(url, dir) {
  if (process.env.VIBECOMPOSER_NO_WINDOW === "1") return null;
  const profile = path.join(dir, "edge-profile");
  mkdirSync(profile, { recursive: true });
  const edge = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "Edge", "Application", "msedge.exe"),
  ].find((candidate) => candidate && existsSync(candidate));
  if (!edge) return null;
  const child = spawn(edge, [`--app=${url}`, `--user-data-dir=${profile}`, "--window-size=1120,820"], { detached: true, stdio: "ignore" });
  child.unref();
  return child.pid;
}
