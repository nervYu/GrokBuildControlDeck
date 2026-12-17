import { readdirSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export const STALE_MS = 5000;
export const SERVICE = "ccdeck-bridge";

export function instanceHome(env = process.env, platform = process.platform, fallbackHome = homedir()) {
  if (env.CCDECK_INSTANCE_DIR) return env.CCDECK_INSTANCE_DIR;
  if (platform === "darwin") {
    const home = env.HOME || fallbackHome || "";
    if (home) return join(home, "Library", "Caches", "ccdeck");
  }
  return join(env.LOCALAPPDATA || env.TEMP || tmpdir() || ".", "ccdeck");
}

export function isCursorName(name) {
  return /^cursor(\.exe)?$/i.test(String(name || ""));
}

const FOREIGN_HOSTS = /^(antigravity|language_server.*)(\.exe)?$/i;

export function isForeignHostName(name) {
  return FOREIGN_HOSTS.test(String(name || ""));
}

export function isCcdeckBridgeCommand(command) {
  const text = String(command || "").toLowerCase();
  if (!text.includes("bridge.mjs")) return false;
  if (text.includes("antigradeck") || text.includes("antigravity")) return false;
  return true;
}

export function hasForeignHostAncestor(pid, processes) {
  const byPid = new Map((processes || []).map((item) => [Number(item.pid), item]));
  let current = byPid.get(Number(pid));
  const seen = new Set();
  while (current && !seen.has(Number(current.pid))) {
    seen.add(Number(current.pid));
    if (isForeignHostName(current.name)) return true;
    const parent = Number(current.ppid);
    current = parent > 0 ? byPid.get(parent) : undefined;
  }
  return false;
}

export function cursorAbsent(processes, cursorPid) {
  const list = Array.isArray(processes) ? processes : [];
  if (!list.length || !Number(cursorPid)) return false;
  return !list.some((item) => Number(item.pid) === Number(cursorPid));
}

export function nextCursorMiss(misses, processes, cursorPid) {
  if (!cursorAbsent(processes, cursorPid)) return 0;
  return Number(misses) + 1;
}

const SHELLS = /^(powershell|pwsh|cmd|windowsterminal|zsh|bash|sh|fish)(\.exe)?$/i;

export function cursorDistance(pid, processes) {
  const byPid = new Map((processes || []).map((item) => [Number(item.pid), item]));
  let current = byPid.get(Number(pid));
  const seen = new Set();
  let steps = 0;
  while (current && !seen.has(Number(current.pid))) {
    seen.add(Number(current.pid));
    const parent = byPid.get(Number(current.ppid));
    if (!parent) return Infinity;
    steps += 1;
    if (SHELLS.test(parent.name)) return Infinity;
    if (isCursorName(parent.name)) return steps;
    current = parent;
  }
  return Infinity;
}

export function pickOwned(records) {
  const list = records || [];
  const owned = list.filter((item) => item?.owned === true);
  return (owned.length ? owned : list)[0] || null;
}

export function cursorRoot(pid, processes) {
  const byPid = new Map((processes || []).map((item) => [Number(item.pid), item]));
  let current = byPid.get(Number(pid));
  let found = 0;
  const seen = new Set();
  while (current && !seen.has(Number(current.pid))) {
    seen.add(Number(current.pid));
    if (isCursorName(current.name)) found = Number(current.pid);
    const parent = Number(current.ppid);
    current = parent > 0 ? byPid.get(parent) : undefined;
  }
  return found;
}

export function chooseBridge({ cursorPid = 0, records = [], now = Date.now(), staleMs = STALE_MS } = {}) {
  const roots = records.filter((item) => freshRecord(item, now, staleMs) && !item.indexedPid);
  if (cursorPid) return roots.find((item) => Number(item.cursorPid) === Number(cursorPid)) || null;
  return roots.length === 1 ? roots[0] : null;
}

export function rememberNames(cache, records, max = 32) {
  const next = new Map(cache || []);
  for (const record of records || []) {
    const id = Number(record?.cursorPid);
    if (!id) continue;
    next.set(id, { name: String(record.name || ""), port: Number(record.port) || 0 });
  }
  if (next.size <= max) return next;
  const ranked = [...(records || [])]
    .filter((record) => Number(record?.cursorPid))
    .sort((a, b) => Number(b.heartbeat) - Number(a.heartbeat));
  const fresh = new Map();
  for (const record of ranked) {
    const id = Number(record.cursorPid);
    if (fresh.has(id)) continue;
    if (fresh.size >= max) break;
    fresh.set(id, { name: String(record.name || ""), port: Number(record.port) || 0 });
  }
  return fresh;
}

export function holdSessions(previous, incoming) {
  const nextSessions = Array.isArray(incoming?.sessions) ? incoming.sessions : [];
  const nextFolder = typeof incoming?.folder === "string" ? incoming.folder : previous?.folder || "";
  return !String(nextFolder || "").trim() && nextSessions.length === 0 && (previous?.sessions || []).length > 0;
}

export function freshRecord(record, now, staleMs = STALE_MS) {
  if (!record?.cursorPid || !record.port || !record.heartbeat) return false;
  return Number(now) - Number(record.heartbeat) < staleMs;
}

export function selectInstance({ foregroundPid, processes = [], files = [], now, staleMs = STALE_MS }) {
  const fresh = files.filter((file) => freshRecord(file, now, staleMs) && !file.indexedPid);
  if (!fresh.length) return null;
  const root = cursorRoot(foregroundPid, processes);
  if (root) {
    const match = pickOwned(fresh.filter((file) => Number(file.cursorPid) === root));
    if (match) return match;
  }
  if (fresh.length === 1) return fresh[0];
  return null;
}

export function nextInstance(instances, currentPid, direction = "next") {
  const list = [...(instances || [])]
    .filter((item) => item?.cursorPid)
    .sort((a, b) => Number(a.cursorPid) - Number(b.cursorPid));
  if (!list.length) return null;
  const index = list.findIndex((item) => Number(item.cursorPid) === Number(currentPid));
  const step = direction === "prev" ? -1 : 1;
  const start = index < 0 ? (direction === "prev" ? 0 : -1) : index;
  return list[(start + step + list.length) % list.length];
}

export function switchedPid(currentPid, candidate, activated) {
  if (!activated || !candidate?.cursorPid) return Number(currentPid) || 0;
  return Number(candidate.cursorPid);
}

export function portForParent({ ppid, cursorPid, files = [], now, staleMs = STALE_MS }) {
  const fresh = files.filter((file) => freshRecord(file, now, staleMs));
  const byParent = fresh.find((file) => Number(file.indexedPid) === Number(ppid));
  if (byParent) return byParent;
  if (cursorPid) {
    return fresh.find((file) => Number(file.cursorPid) === Number(cursorPid)) || null;
  }
  const ids = [...new Set(fresh.map((file) => Number(file.cursorPid)).filter(Boolean))];
  if (ids.length !== 1) return null;
  return fresh.find((file) => !file.indexedPid && Number(file.cursorPid) === ids[0]) || null;
}

export function bridgesFromScan({ processes = [], listeners = [], healthByPort = new Map() }) {
  const found = [];
  for (const proc of processes) {
    if (!isCcdeckBridgeCommand(proc.command)) continue;
    if (hasForeignHostAncestor(proc.pid, processes)) continue;
    const root = cursorRoot(proc.pid, processes);
    const ports = listeners.filter((item) => Number(item.pid) === Number(proc.pid)).map((item) => Number(item.port));
    for (const port of ports) {
      const health = healthByPort.get(port);
      if (health?.service !== SERVICE || !health.cursorPid) continue;
      if (root && Number(health.cursorPid) !== root) continue;
      found.push({
        cursorPid: Number(health.cursorPid),
        bridgePid: Number(proc.pid),
        port,
        heartbeat: Date.now(),
        owned: cursorDistance(proc.pid, processes) < Infinity,
      });
    }
  }
  return found;
}

export function listenersFromNetstat(text) {
  const listeners = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = line.match(/127\.0\.0\.1:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i);
    if (!match) continue;
    listeners.push({ port: Number(match[1]), pid: Number(match[2]) });
  }
  return listeners;
}

function safeNames(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function readInstanceRecords(home) {
  const records = [];
  for (const name of safeNames(join(home, "instances"))) {
    if (!name.endsWith(".json")) continue;
    const record = readJson(join(home, "instances", name));
    if (record) records.push(record);
  }
  return records;
}

export function readPidRecord(home, pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) return null;
  const record = readJson(join(home, "by-pid", `${id}.json`));
  return record ? { ...record, indexedPid: id } : null;
}

export function readRecords(home) {
  const records = readInstanceRecords(home);
  for (const name of safeNames(join(home, "by-pid"))) {
    if (!name.endsWith(".json")) continue;
    const record = readJson(join(home, "by-pid", name));
    if (!record) continue;
    records.push({ ...record, indexedPid: Number(name.slice(0, -5)) });
  }
  return records;
}
