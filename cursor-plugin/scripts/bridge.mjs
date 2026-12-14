import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyEvent, chipFromLabel, HOST, normalizeChip, stepMode } from "../shared/contract.mjs";
import { cursorDistance, cursorRoot, instanceHome, isCcdeckBridgeCommand, nextCursorMiss, SERVICE } from "../shared/instance.mjs";
import { applyKey, folderFromTitle, viewOf, visibleSessions } from "../shared/snapshot.mjs";
import { attachLive } from "./live.mjs";
import { disposeWorker, listCursorWindows, listProcesses } from "./win.mjs";

let sessions = [];
let currentId = "";
let seen = {};
let panel = "chat";
let chipMode = "";
let chipModel = "";
let cursorPid = 0;
let port = 0;
let buffer = Buffer.alloc(0);
let server = null;
let live = null;
let heartbeatTimer = null;
let scanTimer = null;
let windowTimer = null;
let chipIdleTimer = null;
let indexedPids = new Set();
let lastByPidHeartbeat = 0;
let readingWindows = false;
let activeFolder = "";
let windowList = [];
let owned = false;
let cursorMisses = 0;
const bridgeName = randomUUID();

function log(message) {
  process.stderr.write(`${message}\n`);
}

function writeMessage(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handleMcp(message) {
  if (!message || message.jsonrpc !== "2.0") return;
  const id = message.id;
  if (message.method === "initialize" && id != null) {
    writeMessage({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: message.params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: SERVICE, version: "0.2.2" },
      },
    });
    return;
  }
  if (message.method === "notifications/initialized" || message.method === "initialized") return;
  if (id == null) return;
  if (message.method === "tools/list") {
    writeMessage({ jsonrpc: "2.0", id, result: { tools: [] } });
    return;
  }
  writeMessage({ jsonrpc: "2.0", id, result: {} });
}

function takeMessages() {
  const messages = [];
  while (buffer.length) {
    if (buffer[0] === 0x7b || buffer[0] === 0x20 || buffer[0] === 0x0a || buffer[0] === 0x0d) {
      const newline = buffer.indexOf(0x0a);
      if (newline === -1) break;
      const line = buffer.subarray(0, newline).toString("utf8").trim();
      buffer = buffer.subarray(newline + 1);
      if (line) messages.push(JSON.parse(line));
      continue;
    }
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd === -1) break;
    const header = buffer.subarray(0, headerEnd).toString("utf8");
    const match = header.match(/Content-Length:\s*(\d+)/i);
    if (!match) break;
    const length = Number(match[1]);
    const start = headerEnd + 4;
    if (buffer.length < start + length) break;
    messages.push(JSON.parse(buffer.subarray(start, start + length).toString("utf8")));
    buffer = buffer.subarray(start + length);
  }
  return messages;
}

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  try {
    for (const message of takeMessages()) handleMcp(message);
  } catch (error) {
    log(`mcp ${error.message}`);
  }
});

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
    Connection: "close",
  });
  res.end(json);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function rememberWindows(listed) {
  if (!listed) return false;
  const next = listed
    .map((item) => ({
      hwnd: String(item.hwnd || ""),
      pid: Number(item.pid) || 0,
      title: String(item.title || ""),
      folder: folderFromTitle(item.title),
      active: Boolean(item.foreground),
    }))
    .filter((item) => item.hwnd && item.folder);
  if (!next.length) return false;
  const prevFolder = activeFolder;
  const focused = next.find((item) => item.active);
  if (focused) activeFolder = focused.folder;
  else if (!next.some((item) => item.folder === activeFolder)) activeFolder = next[0].folder;
  if (!next.some((item) => item.active) && activeFolder) {
    const keep = next.find((item) => item.folder === activeFolder);
    if (keep) keep.active = true;
  }
  const fresh = new Map(next.map((item) => [item.hwnd, item]));
  const ordered = [];
  for (const item of windowList) {
    const found = fresh.get(item.hwnd);
    if (!found) continue;
    ordered.push(found);
    fresh.delete(item.hwnd);
  }
  for (const item of next) {
    if (!fresh.has(item.hwnd)) continue;
    ordered.push(item);
    fresh.delete(item.hwnd);
  }
  const changed =
    prevFolder !== activeFolder ||
    ordered.length !== windowList.length ||
    ordered.some(
      (item, idx) =>
        item.hwnd !== windowList[idx]?.hwnd ||
        item.folder !== windowList[idx]?.folder ||
        item.active !== windowList[idx]?.active,
    );
  windowList = ordered;
  return changed;
}

async function refreshWindows(forcePublish = false) {
  if (readingWindows) return;
  readingWindows = true;
  try {
    const changed = rememberWindows(await listCursorWindows());
    if (changed || forcePublish) publish();
  } finally {
    readingWindows = false;
  }
}

function currentSnapshot() {
  return viewOf({
    sessions: visibleSessions(sessions, activeFolder),
    currentId,
    seen,
    panel,
    chipMode,
    model: chipModel,
    port,
    cursorPid,
    windows: windowList.map(({ hwnd, title, folder, active }) => ({ hwnd, title, folder, active })),
    folder: activeFolder,
  });
}

function publish() {
  live?.publish(currentSnapshot());
}

function applyCommand(command) {
  if (command?.action === "remember-mode") {
    const mode = normalizeChip(command.mode);
    if (mode) chipMode = mode;
    const snapshot = currentSnapshot();
    publish();
    return snapshot;
  }
  if (command?.action === "step-mode") {
    const next = stepMode(chipMode);
    if (next) chipMode = next;
    const snapshot = currentSnapshot();
    publish();
    return snapshot;
  }
  const result = applyKey(currentSnapshot(), command);
  if (!result.ok) return null;
  currentId = result.currentId;
  seen = result.seen;
  panel = result.panel;
  const snapshot = currentSnapshot();
  publish();
  return snapshot;
}

function onRequest(req, res) {
  Promise.resolve()
    .then(async () => {
      const url = new URL(req.url ?? "/", `http://${HOST}`);
      if (req.method === "GET" && url.pathname === "/health") {
        send(res, 200, { ok: true, service: SERVICE, port, cursorPid });
        return;
      }
      if (req.method === "GET" && url.pathname === "/state") {
        if (url.searchParams.get("fresh") === "1") await refreshWindows(false);
        send(res, 200, currentSnapshot());
        return;
      }
      if (req.method === "POST" && url.pathname === "/event") {
        const event = JSON.parse(await readBody(req));
        sessions = applyEvent(sessions, event);
        if (event.hook_event_name !== "sessionStart") {
          const mode = normalizeChip(event.composer_mode);
          if (mode) chipMode = mode;
        }
        if (event.model && !chipModel) chipModel = String(event.model);
        publish();
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && url.pathname === "/key") {
        const command = JSON.parse(await readBody(req));
        const snapshot = applyCommand(command);
        send(res, snapshot ? 200 : 400, snapshot || { ok: false });
        return;
      }
      send(res, 404, { ok: false });
    })
    .catch((error) => {
      log(error.message);
      if (!res.headersSent) send(res, 400, { ok: false });
    });
}

function listen() {
  return new Promise((resolve, reject) => {
    const next = createServer(onRequest);
    next.once("error", reject);
    next.listen(0, HOST, () => {
      next.on("error", (error) => log(error.message));
      resolve(next);
    });
  });
}

function record() {
  return { cursorPid, bridgePid: process.pid, port, heartbeat: Date.now(), owned, name: bridgeName };
}

function readOwned(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function isPidAlive(pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) return false;
  try {
    process.kill(id, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function writeHeartbeat() {
  if (!cursorPid || !port) return;
  if (process.env.CCDECK_SKIP_WALK !== "1" && !isPidAlive(cursorPid)) {
    cursorMisses += 1;
    if (cursorMisses >= 2) {
      shutdown();
      return;
    }
  } else {
    cursorMisses = 0;
  }
  const home = instanceHome();
  const instancesDir = join(home, "instances");
  mkdirSync(instancesDir, { recursive: true });
  const body = JSON.stringify(record());
  writeFileSync(join(instancesDir, `${cursorPid}.json`), body);
  // Refresh by-pid heartbeat so hook.mjs sees fresh records without needing frequent process-tree walks
  const now = Date.now();
  if (indexedPids.size && now - lastByPidHeartbeat >= 2000) {
    const byPidDir = join(home, "by-pid");
    mkdirSync(byPidDir, { recursive: true });
    for (const pid of indexedPids) writeFileSync(join(byPidDir, `${pid}.json`), body);
    lastByPidHeartbeat = now;
  }
}

function writeIndexes(pids) {
  if (!cursorPid || !port) return;
  const home = instanceHome();
  const byPidDir = join(home, "by-pid");
  mkdirSync(byPidDir, { recursive: true });
  const body = JSON.stringify(record());
  const instancesDir = join(home, "instances");
  mkdirSync(instancesDir, { recursive: true });
  writeFileSync(join(instancesDir, `${cursorPid}.json`), body);

  const next = new Set([Number(cursorPid), process.pid, ...pids.map(Number)].filter((pid) => pid > 0));
  if (process.env.CCDECK_SKIP_WALK !== "1" && process.ppid > 0) next.add(process.ppid);
  for (const part of String(process.env.CCDECK_INDEX_PIDS || "").split(",")) {
    const id = Number(part);
    if (id > 0) next.add(id);
  }
  for (const pid of next) writeFileSync(join(byPidDir, `${pid}.json`), body);
  for (const pid of indexedPids) {
    if (next.has(pid)) continue;
    const path = join(byPidDir, `${pid}.json`);
    if (readOwned(path)?.bridgePid === process.pid) {
      try {
        unlinkSync(path);
      } catch {
        /* 索引已经不在 */
      }
    }
  }
  indexedPids = next;
  lastByPidHeartbeat = Date.now();
}

function clearIndexes() {
  if (!cursorPid) return;
  const home = instanceHome();
  const instancePath = join(home, "instances", `${cursorPid}.json`);
  if (readOwned(instancePath)?.bridgePid === process.pid) {
    try {
      unlinkSync(instancePath);
    } catch {
      /* 退出时文件可能已被删掉 */
    }
  }
  for (const pid of indexedPids) {
    const path = join(home, "by-pid", `${pid}.json`);
    if (readOwned(path)?.bridgePid !== process.pid) continue;
    try {
      unlinkSync(path);
    } catch {
      /* 退出时文件可能已被删掉 */
    }
  }
}

let firstIndexDone = false;

async function indexTree() {
  if (process.env.CCDECK_SKIP_WALK === "1") {
    writeIndexes([]);
    return;
  }
  // Only ask for node.exe CommandLine on first scan (for sibling bridge dedup) to avoid repeated WMI calls
  const processes = await listProcesses({ includeNodeCmd: !firstIndexDone });
  cursorMisses = nextCursorMiss(cursorMisses, processes, cursorPid);
  if (cursorMisses >= 2) {
    shutdown();
    return;
  }
  if (cursorMisses) return;
  const mine = cursorDistance(process.pid, processes);
  if (!firstIndexDone) {
    const closer = processes.some((item) => {
      if (Number(item.pid) === process.pid) return false;
      if (!isCcdeckBridgeCommand(item.command)) return false;
      if (cursorRoot(item.pid, processes) !== cursorPid) return false;
      return cursorDistance(item.pid, processes) < mine;
    });
    if (closer) {
      shutdown();
      return;
    }
    firstIndexDone = true;
  }
  owned = mine < Infinity;
  const descendants = processes
    .filter((item) => cursorRoot(item.pid, processes) === cursorPid)
    .map((item) => item.pid);
  writeIndexes(descendants);
}

async function resolveCursorPid() {
  const fromEnv = Number(process.env.CCDECK_CURSOR_PID || 0);
  if (fromEnv > 0) return fromEnv;
  if (process.env.CCDECK_SKIP_WALK === "1") return 0;
  const processes = await listProcesses({ includeNodeCmd: false });
  return cursorRoot(process.pid, processes);
}

let chipChild = null;
let closing = false;
const powershellExe = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

function clearChipIdleTimer() {
  if (!chipIdleTimer) return;
  clearTimeout(chipIdleTimer);
  chipIdleTimer = null;
}

function stopChipWatch() {
  clearChipIdleTimer();
  const child = chipChild;
  chipChild = null;
  if (!child || child.killed) return;
  try {
    child.kill();
  } catch {
    /* ignore */
  }
}

function applyChipLine(line) {
  const text = String(line || "").trim();
  if (!text) return;
  const [rawMode, ...rest] = text.split("\t");
  const mode = chipFromLabel(rawMode);
  const model = rest.join("\t").trim();
  let changed = false;
  if (mode && mode !== chipMode) {
    chipMode = mode;
    changed = true;
  }
  if (model && model !== chipModel) {
    chipModel = model;
    changed = true;
  }
  if (changed) publish();
}

function startChipWatch() {
  if (
    closing ||
    chipChild ||
    process.platform !== "win32" ||
    process.env.CCDECK_SKIP_CHIP === "1" ||
    !cursorPid ||
    !live?.clientCount()
  ) {
    return;
  }
  const script = join(dirname(fileURLToPath(import.meta.url)), "modechip.ps1");
  const child = spawn(
    powershellExe,
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-CursorPid",
      String(cursorPid),
    ],
    {
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    },
  );
  chipChild = child;
  let pending = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) applyChipLine(line);
  });
  child.on("exit", () => {
    if (chipChild === child) chipChild = null;
    if (!closing && live?.clientCount()) setTimeout(startChipWatch, 4000);
  });
  child.on("error", () => {
    if (chipChild === child) chipChild = null;
  });
}

function handleClientsChange(count) {
  if (count > 0) {
    clearChipIdleTimer();
    if (!windowTimer) {
      windowTimer = setInterval(() => {
        void refreshWindows();
      }, 2000);
    }
    void refreshWindows();
    startChipWatch();
    return;
  }
  if (windowTimer) {
    clearInterval(windowTimer);
    windowTimer = null;
  }
  clearChipIdleTimer();
  chipIdleTimer = setTimeout(() => {
    chipIdleTimer = null;
    if (!live?.clientCount()) stopChipWatch();
  }, 10_000);
  chipIdleTimer.unref?.();
}

function shutdown() {
  if (closing) return;
  closing = true;
  stopChipWatch();
  disposeWorker();
  clearInterval(heartbeatTimer);
  clearInterval(scanTimer);
  if (windowTimer) clearInterval(windowTimer);
  clearIndexes();
  server?.close();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
process.stdin.on("end", () => {
  if (process.env.CCDECK_KEEP === "1") return;
  shutdown();
});

cursorPid = await resolveCursorPid();
if (!cursorPid) log("ccdeck bridge 没有找到 Cursor 父进程");
server = await listen();
port = server.address().port;
live = attachLive(
  server,
  currentSnapshot,
  (command) => {
    applyCommand(command);
  },
  handleClientsChange,
);
writeHeartbeat();
heartbeatTimer = setInterval(writeHeartbeat, 1500);
scanTimer = setInterval(() => {
  void indexTree();
}, 15_000);
void indexTree();
log(`ccdeck bridge ${HOST}:${port}`);
