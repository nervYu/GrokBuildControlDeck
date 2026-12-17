import { execFile } from "node:child_process";
import { DARWIN_KEYS } from "./keys.mjs";

function basename(raw) {
  const clean = String(raw || "").trim().replace(/[\\/]+$/, "");
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export function parsePsOutput(stdout) {
  const rows = [];
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const comm = match[3];
    const command = match[4] || comm;
    const name = basename(comm);
    rows.push({ pid, ppid, name, command });
  }
  return rows;
}

/**
 * Formats macOS `lsof -nP -iTCP -sTCP:LISTEN` output into lines compatible with
 * `listenersFromNetstat()` in shared/instance.mjs (`127.0.0.1:<port> 0.0.0.0:0 LISTENING <pid>`).
 */
export function parseLsofToNetstat(stdout) {
  const out = [];
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("COMMAND")) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 9) continue;
    const pid = Number(parts[1]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const addrMatch = trimmed.match(/(?:127\.0\.0\.1|localhost|\[::1\]|\*):(\d+)\s+\(LISTEN\)/i);
    if (!addrMatch) continue;
    out.push(`  TCP    127.0.0.1:${addrMatch[1]}         0.0.0.0:0              LISTENING       ${pid}`);
  }
  return out.join("\n");
}

export function parseMacForegroundOutput(stdout) {
  const line = String(stdout || "").trim();
  if (!line) return { pid: 0, title: "" };
  const tab = line.indexOf("\t");
  if (tab < 0) return { pid: Number(line) || 0, title: "" };
  return {
    pid: Number(line.slice(0, tab)) || 0,
    title: line.slice(tab + 1).trim(),
  };
}

export function parseMacWorkAreaOutput(stdout) {
  const parts = String(stdout || "")
    .trim()
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [left, top, right, bottom] = parts;
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

export function parseMacWindowsOutput(stdout) {
  const rows = [];
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [rawHwnd, rawPid, rawFg, ...titleParts] = trimmed.split("\t");
    const hwnd = String(rawHwnd || "").trim();
    const pid = Number(rawPid) || 0;
    const foreground = rawFg === "1" || rawFg === "true";
    const title = titleParts.join("\t").trim();
    if (!hwnd || !title) continue;
    rows.push({ hwnd, pid, title, foreground });
  }
  return rows;
}

export function parseMacWindowId(hwnd) {
  const match = String(hwnd || "").match(/^mac:(\d+):(\d+)$/);
  if (!match) return null;
  return { pid: Number(match[1]), index: Number(match[2]) };
}

const FOREGROUND_SCRIPT = [
  'tell application "System Events"',
  "  set fp to first application process whose frontmost is true",
  "  set pidVal to unix id of fp",
  '  set winTitle to ""',
  "  try",
  "    set winTitle to name of front window of fp",
  "  end try",
  '  return (pidVal as text) & tab & winTitle',
  "end tell",
].join("\n");

const LIST_WINDOWS_SCRIPT = [
  'tell application "System Events"',
  '  set outLines to {}',
  '  set targetProcs to (every application process whose bundle identifier is "com.todesktop.230313mzl4w4u92" or name is "Cursor")',
  "  repeat with p in targetProcs",
  "    set pidVal to unix id of p",
  "    set isFront to frontmost of p",
  "    try",
  "      set winList to windows of p",
  "      repeat with idx from 1 to count of winList",
  "        set w to item idx of winList",
  "        set wName to name of w",
  '        if wName is not "" then',
  "          set fgFlag to 0",
  "          if isFront and idx is 1 then set fgFlag to 1",
  '          set end of outLines to ("mac:" & (pidVal as text) & ":" & (idx as text) & tab & (pidVal as text) & tab & (fgFlag as text) & tab & wName)',
  "        end if",
  "      end repeat",
  "    end try",
  "  end repeat",
  "  set AppleScript's text item delimiters to linefeed",
  "  return outLines as text",
  "end tell",
].join("\n");

const WORKAREA_SCRIPT = 'tell application "Finder" to get bounds of window of desktop';

function buildActivateWindowScript(pid, index) {
  return [
    'tell application "System Events"',
    `  set targetProcs to (every application process whose unix id is ${pid})`,
    "  if (count of targetProcs) is 0 then",
    '    set targetProcs to (every application process whose bundle identifier is "com.todesktop.230313mzl4w4u92" or name is "Cursor")',
    "  end if",
    "  if (count of targetProcs) is 0 then return 0",
    "  set p to item 1 of targetProcs",
    "  set frontmost of p to true",
    "  try",
    `    perform action "AXRaise" of window ${index} of p`,
    "  end try",
    "  return 1",
    "end tell",
  ].join("\n");
}

function buildActivatePidScript(pid) {
  return [
    'tell application "System Events"',
    `  set targetProcs to (every application process whose unix id is ${pid})`,
    "  if (count of targetProcs) is 0 then",
    '    set targetProcs to (every application process whose bundle identifier is "com.todesktop.230313mzl4w4u92" or name is "Cursor")',
    "  end if",
    "  if (count of targetProcs) is 0 then return 0",
    "  set frontmost of item 1 of targetProcs to true",
    "  return 1",
    "end tell",
  ].join("\n");
}

const FALLBACK_BINS = {
  ps: "/bin/ps",
  lsof: "/usr/sbin/lsof",
  osascript: "/usr/bin/osascript",
};

export function createDarwinAdapter({ execFileFn = execFile } = {}) {
  function execOnce(cmd, args, timeout) {
    return new Promise((resolve) => {
      execFileFn(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        resolve(error ? null : String(stdout || ""));
      });
    });
  }

  async function run(cmd, args, timeout = 3000) {
    const first = await execOnce(cmd, args, timeout);
    if (first != null) return first;
    const fallback = FALLBACK_BINS[cmd];
    if (!fallback) return null;
    return execOnce(fallback, args, timeout);
  }

  async function listProcesses() {
    const stdout = await run("ps", ["-ax", "-o", "pid=,ppid=,comm=,args="], 4000);
    return stdout == null ? [] : parsePsOutput(stdout);
  }

  async function netstat() {
    const stdout = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"], 4000);
    return stdout == null ? "" : parseLsofToNetstat(stdout);
  }

  async function foregroundWindow() {
    const stdout = await run("osascript", ["-e", FOREGROUND_SCRIPT], 1500);
    return stdout == null ? { pid: 0, title: "" } : parseMacForegroundOutput(stdout);
  }

  async function focusWorkArea() {
    const stdout = await run("osascript", ["-e", WORKAREA_SCRIPT], 1500);
    return stdout == null ? null : parseMacWorkAreaOutput(stdout);
  }

  async function listCursorWindows() {
    const stdout = await run("osascript", ["-e", LIST_WINDOWS_SCRIPT], 2500);
    if (stdout == null) return null;
    return parseMacWindowsOutput(stdout);
  }

  async function cursorWindows() {
    const rows = await listCursorWindows();
    if (!rows) return [];
    return rows.map((row) => ({ pid: row.pid, title: row.title })).filter((row) => row.pid > 0);
  }

  async function activateWindow(hwnd) {
    const parsed = parseMacWindowId(hwnd);
    if (!parsed) return false;
    const stdout = await run("osascript", ["-e", buildActivateWindowScript(parsed.pid, parsed.index)], 1500);
    return String(stdout || "").trim() === "1";
  }

  async function activateCursor(pid) {
    const id = Number(pid);
    if (!Number.isInteger(id) || id <= 0) return false;
    const stdout = await run("osascript", ["-e", buildActivatePidScript(id)], 1500);
    return String(stdout || "").trim() === "1";
  }

  async function scrollWindow() {
    // macOS delegates scrolling to Ulanzi Studio's native SCROLL UP / SCROLL DOWN hotkey.
    return false;
  }

  function disposeWorker() {
    /* no persistent worker on macOS */
  }

  return {
    name: "darwin",
    keys: DARWIN_KEYS,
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
