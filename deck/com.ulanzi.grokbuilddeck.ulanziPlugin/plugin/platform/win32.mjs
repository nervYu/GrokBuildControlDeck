import { execFile, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WIN32_KEYS } from "./keys.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const helperScript = join(here, "..", "helper.ps1");
const IDLE_KILL_MS = 60_000;

export function createWin32Adapter({
  spawnFn = spawn,
  execFileFn = execFile,
  scriptPath = helperScript,
  powershellExe = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
} = {}) {
  // Lazy-started persistent Win32 PowerShell worker:
  // - Never pre-warmed at import time (avoids colliding with Antigra Deck on Ulanzi Studio startup)
  // - Always launched with -ExecutionPolicy Bypass and least-privilege Win32 (PROCESS_QUERY_LIMITED_INFORMATION)
  // - Auto-recycled after idle timeout and explicitly disposed on dormancy/exit
  let worker = null;
  let workerReady = null;
  let idleTimer = null;
  let nextReqId = 1;
  const pending = new Map();

  function clearIdle() {
    if (!idleTimer) return;
    clearTimeout(idleTimer);
    idleTimer = null;
  }

  function scheduleIdle() {
    clearIdle();
    idleTimer = setTimeout(() => {
      if (pending.size === 0) disposeWorker();
    }, IDLE_KILL_MS);
    idleTimer.unref?.();
  }

  function dropWorker() {
    clearIdle();
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false });
    }
    pending.clear();
    worker = null;
    workerReady = null;
  }

  function disposeWorker() {
    clearIdle();
    const child = worker;
    dropWorker();
    if (!child || child.killed) return;
    try {
      child.stdin?.end('{"op":"exit"}\n');
    } catch {
      /* ignore */
    }
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }

  function ensureWorker() {
    if (worker && !worker.killed && workerReady) return workerReady;
    const child = spawnFn(
      powershellExe,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
      { stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
    );
    worker = child;
    let buf = "";
    let resolveReady;
    workerReady = new Promise((resolve) => {
      resolveReady = resolve;
    });
    const bootTimer = setTimeout(() => resolveReady(false), 6000);
    bootTimer.unref?.();

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (msg.ready) {
          clearTimeout(bootTimer);
          resolveReady(true);
          continue;
        }
        const entry = pending.get(msg.id);
        if (!entry) continue;
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        entry.resolve(msg);
        if (pending.size === 0) scheduleIdle();
      }
    });
    child.on("exit", () => {
      if (worker === child) {
        clearTimeout(bootTimer);
        resolveReady(false);
        dropWorker();
      }
    });
    child.on("error", () => {
      if (worker === child) {
        clearTimeout(bootTimer);
        resolveReady(false);
        dropWorker();
      }
    });
    return workerReady;
  }

  async function callHelper(payload, timeoutMs = 2000) {
    clearIdle();
    const ready = await ensureWorker();
    if (!ready || !worker || worker.killed) return { ok: false };
    const activeWorker = worker;
    const id = nextReqId;
    nextReqId += 1;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        if (worker === activeWorker) {
          try {
            activeWorker.kill();
          } catch {
            /* ignore */
          }
          dropWorker();
        }
        resolve({ ok: false });
      }, timeoutMs);
      pending.set(id, { resolve, timer });
      try {
        activeWorker.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
      } catch {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ ok: false });
      }
    });
  }

  async function listProcesses({ includeNodeCmd = false } = {}) {
    const res = await callHelper({ op: "processes", includeNodeCmd }, 4000);
    if (!res.ok) return [];
    const rows = Array.isArray(res.rows) ? res.rows : res.rows ? [res.rows] : [];
    return rows
      .map((row) => ({
        pid: Number(row.pid),
        ppid: Number(row.ppid),
        name: String(row.name || ""),
        command: String(row.command || ""),
      }))
      .filter((row) => row.pid > 0);
  }

  function netstat() {
    return new Promise((resolve) => {
      execFileFn("netstat.exe", ["-ano", "-p", "tcp"], { timeout: 4000, windowsHide: true }, (error, stdout) => {
        resolve(error ? "" : String(stdout || ""));
      });
    });
  }

  async function foregroundWindow() {
    const res = await callHelper({ op: "foreground" }, 1500);
    if (!res.ok) return { pid: 0, title: "" };
    return { pid: Number(res.pid) || 0, title: String(res.title || "") };
  }

  async function focusWorkArea() {
    const res = await callHelper({ op: "workarea" }, 1500);
    if (!res.ok || !res.area) return null;
    const parts = String(res.area).trim().split(",").map((item) => Number(item));
    if (parts.length !== 4 || parts.some((item) => !Number.isFinite(item))) return null;
    const [left, top, right, bottom] = parts;
    if (right <= left || bottom <= top) return null;
    return { left, top, right, bottom };
  }

  async function activateWindow(hwnd) {
    const id = String(hwnd || "");
    if (!/^\d+$/.test(id)) return false;
    const res = await callHelper({ op: "activate", hwnd: id }, 1500);
    return Boolean(res.ok);
  }

  async function activateCursor(pid) {
    const id = Number(pid);
    if (!Number.isInteger(id) || id <= 0) return false;
    const res = await callHelper({ op: "activatePid", pid: id }, 1500);
    return Boolean(res.ok);
  }

  async function scrollWindow({ hwnd = "", pid = 0, delta = 0 } = {}) {
    const amount = Math.trunc(Number(delta) || 0);
    if (!amount) return false;
    const cleanHwnd = /^\d+$/.test(String(hwnd || "")) ? String(hwnd) : "";
    const cleanPid = Number.isInteger(Number(pid)) && Number(pid) > 0 ? Number(pid) : 0;
    if (!cleanHwnd && !cleanPid) return false;
    const res = await callHelper({ op: "wheel", hwnd: cleanHwnd, pid: cleanPid, delta: amount }, 1200);
    return Boolean(res.ok && res.used);
  }

  async function listCursorWindows() {
    const res = await callHelper({ op: "windows" }, 3000);
    if (!res.ok) return null;
    const rows = Array.isArray(res.rows) ? res.rows : res.rows ? [res.rows] : [];
    return rows
      .map((row) => ({
        hwnd: String(row.hwnd || ""),
        pid: Number(row.pid) || 0,
        title: String(row.title || ""),
        foreground: Boolean(row.foreground),
      }))
      .filter((row) => row.hwnd);
  }

  async function cursorWindows() {
    const rows = await listCursorWindows();
    if (!rows) return [];
    return rows.map((row) => ({ pid: row.pid, title: row.title })).filter((row) => row.pid > 0);
  }

  return {
    name: "win32",
    keys: WIN32_KEYS,
    disposeWorker,
    listProcesses,
    netstat,
    foregroundWindow,
    focusWorkArea,
    activateWindow,
    activateCursor,
    scrollWindow,
    listCursorWindows,
    cursorWindows,
  };
}
