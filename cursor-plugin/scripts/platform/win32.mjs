import { execFile, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const helperScript = join(here, "..", "helper.ps1");
const IDLE_KILL_MS = 60_000;

export function createWin32Adapter({
  spawnFn = spawn,
  execFileFn = execFile,
  scriptPath = helperScript,
  powershellExe = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
} = {}) {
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

  async function callHelper(payload, timeoutMs = 3000) {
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

  function netstat() {
    return new Promise((resolve) => {
      execFileFn("netstat.exe", ["-ano", "-p", "tcp"], { timeout: 4000, windowsHide: true }, (error, stdout) => {
        resolve(error ? "" : String(stdout || ""));
      });
    });
  }

  return {
    name: "win32",
    disposeWorker,
    listProcesses,
    listCursorWindows,
    netstat,
  };
}
