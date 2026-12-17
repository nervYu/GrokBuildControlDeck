import { existsSync, watch } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import WebSocket from "ws";
import UlanziApi from "./plugin-common-node/index.js";
import {
  PLATFORM_KEYS,
  activateCursor,
  activateWindow,
  disposeWorker,
  focusWorkArea,
  foregroundWindow,
  listCursorWindows,
  listProcesses,
  netstat,
  scrollWindow,
} from "./win.mjs";
import { adoptWindows, describeWindows, mergeBridgeView, sameWindows } from "./windows.mjs";
import { moveKeys, resolveLane, stepLaneBy } from "./focus.mjs";
import {
  FAULTS,
  buildFeedbackPayload,
  buildStateItem,
  classifyLink,
  detectPluginInstalled,
  dialLayer,
  faultKeyLabel,
  holdDirection,
  holdLink,
  installLabel,
  isActiveEvent,
  isEncoderAction,
  normalizeAssetPath,
  shouldStayActive,
  statusPhrase,
  uiText,
} from "./console.mjs";
import {
  DialPressTracker,
  DialQueue,
  isHoldRotation,
  normalizeRotation,
  rotationDelta,
} from "./dial.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sharedDir = [
  join(here, "shared"),
  join(here, "../../../cursor-plugin/shared"),
].find((candidate) => existsSync(join(candidate, "contract.mjs")));
const { HOST, keepChip, normalizeChip } = await import(pathToFileURL(join(sharedDir, "contract.mjs")).href);
const {
  SERVICE,
  bridgesFromScan,
  chooseBridge,
  freshRecord,
  hasForeignHostAncestor,
  holdSessions,
  instanceHome,
  isCcdeckBridgeCommand,
  isCursorName,
  listenersFromNetstat,
  readInstanceRecords,
  rememberNames,
  selectInstance,
} = await import(pathToFileURL(join(sharedDir, "instance.mjs")).href);

const $UD = new UlanziApi();
const PLUGIN = "com.ulanzi.ulanzistudio.ccdeck";
const knownContexts = new Map();
const activeContexts = new Set();
const inspectors = new Set();

const HOTKEYS = {
  [`${PLUGIN}.accept`]: PLATFORM_KEYS.accept,
  [`${PLUGIN}.reject`]: PLATFORM_KEYS.reject,
  [`${PLUGIN}.newchat`]: PLATFORM_KEYS.newchat,
  [`${PLUGIN}.voice`]: PLATFORM_KEYS.voice,
  [`${PLUGIN}.build`]: PLATFORM_KEYS.build,
  [`${PLUGIN}.terminal`]: PLATFORM_KEYS.terminal,
  [`${PLUGIN}.palette`]: PLATFORM_KEYS.palette,
  [`${PLUGIN}.mode`]: PLATFORM_KEYS.mode,
  [`${PLUGIN}.undo`]: PLATFORM_KEYS.undo,
  [`${PLUGIN}.save`]: PLATFORM_KEYS.save,
  [`${PLUGIN}.find`]: PLATFORM_KEYS.find,
  [`${PLUGIN}.comment`]: PLATFORM_KEYS.comment,
};

const MODE_ICON = {
  agent: "./resources/mode-agent.png",
  ask: "./resources/mode-ask.png",
  plan: "./resources/mode-plan.png",
  debug: "./resources/mode-debug.png",
  multitask: "./resources/mode-multitask.png",
};

const ACTION_FACE = {
  accept: "./resources/accept.png",
  reject: "./resources/reject.png",
  newchat: "./resources/new.png",
  voice: "./resources/voice.png",
  build: "./resources/build.png",
  terminal: "./resources/terminal.png",
  palette: "./resources/palette.png",
  undo: "./resources/undo.png",
  save: "./resources/save.png",
  find: "./resources/find.png",
  comment: "./resources/comment.png",
  switchwin: "./resources/windows.png",
  model: "./resources/model.png",
};

function actionId(message) {
  const uuid = typeof message?.uuid === "string" ? message.uuid : "";
  if (uuid.startsWith(`${PLUGIN}.`)) return uuid;
  if (!message?.context) return "";
  const decoded = $UD.decodeContext(message.context).uuid ?? "";
  return decoded.startsWith(`${PLUGIN}.`) ? decoded : "";
}

function actionName(actionid) {
  return actionid.startsWith(`${PLUGIN}.`) ? actionid.slice(PLUGIN.length + 1) : "";
}

function laneNumber(actionid) {
  const match = actionid.match(/\.task([1-5])$/);
  return match ? Number(match[1]) : 0;
}

function clip(text) {
  const value = String(text || "").trim();
  return value.length > 12 ? `${value.slice(0, 12)}…` : value;
}

const lastSent = new Map();

function sendHotkey(message, key) {
  if (!key) return;
  const decoded = message?.context ? $UD.decodeContext(message.context) : {};
  $UD.send("hotkey", {
    uuid: message?.uuid || decoded.uuid || "",
    key: message?.key || decoded.key || "",
    actionid: message?.actionid || decoded.actionid || "",
    keylist: key,
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendKeys(message, keys, spacingMs = 100) {
  for (let step = 0; step < keys.length; step += 1) {
    sendHotkey(message, keys[step]);
    if (step + 1 < keys.length) await wait(spacingMs);
  }
}

const dialPresses = new DialPressTracker();
const dialQueue = new DialQueue({ delayMs: 55, maxAgeMs: 800, coalesceLimit: 12 });

let engineActive = false;
let link = "";
let port = 0;
let cursorPid = 0;
let laneMemory = null;
let helpShown = false;
let pinnedUntil = 0;
let pinnedPid = 0;
let lastSwitch = 0;
let lastToastAt = 0;
let socket = null;
let socketPort = 0;
let bridgeName = "";
let snapshot = { sessions: [], currentId: "", seen: {}, panel: "chat", chipMode: "", model: "", windows: [], folder: "" };
let bridgeOwnsWindows = false;
const painted = new Map();
const NAME_CACHE_MAX = 32;
let nameCache = new Map();

let discoverTimer = null;
let followTimer = null;
let watchTimer = null;
let paintTimer = null;
let thoughtTimer = null;
let countTimer = null;
let instancesWatcher = null;
let discoverBackoffMs = 2000;
const DISCOVER_MIN_MS = 2000;
const DISCOVER_MAX_MS = 5000;

function shownSessions() {
  const folder = String(snapshot.folder || "").trim().toLowerCase();
  const rows = Array.isArray(snapshot.sessions) ? snapshot.sessions : [];
  if (!folder) return rows;
  return rows.filter((row) => {
    const name = String(row?.folder || "").toLowerCase();
    return !name || name === folder;
  });
}

function laneSession(lane) {
  return shownSessions()[lane - 1];
}

function currentSession() {
  const rows = shownSessions();
  return rows.find((session) => session.id === snapshot.currentId) || rows[0];
}

function modeIcon() {
  return MODE_ICON[snapshot.chipMode] || "./resources/mode.png";
}

function applySnapshot(body) {
  const nextSessions = Array.isArray(body.sessions) ? body.sessions : [];
  const nextFolder = typeof body.folder === "string" ? body.folder : snapshot.folder;
  const hold = holdSessions(snapshot, { sessions: nextSessions, folder: nextFolder });
  const view = mergeBridgeView(snapshot, body);
  if (Array.isArray(body.windows) && body.windows.some((item) => item?.hwnd)) bridgeOwnsWindows = true;
  snapshot = {
    sessions: hold ? snapshot.sessions : nextSessions,
    currentId: String(body.currentId || ""),
    seen: body.seen && typeof body.seen === "object" ? body.seen : {},
    panel: body.panel === "terminal" ? "terminal" : "chat",
    chipMode: keepChip(snapshot.chipMode, body.chipMode),
    model: typeof body.model === "string" ? body.model : snapshot.model,
    windows: view.windows,
    folder: hold ? snapshot.folder : view.folder,
  };
  noteWindowCount(snapshot.windows);
  schedulePaint();
}

async function openOnFocus(file, width, height, top, param) {
  const area = await focusWorkArea();
  if (!area) {
    $UD.openView(file, width, height, undefined, undefined, param);
    return;
  }
  const x = Math.round(area.left + (area.right - area.left - width) / 2);
  const y = top ? Math.round(area.top + 36) : Math.round(area.top + (area.bottom - area.top - height) / 2);
  $UD.openView(file, width, height, x, y, param);
}

function notify(text) {
  if (!engineActive) return;
  const now = Date.now();
  if (now - lastToastAt < 3000) return;
  lastToastAt = now;
  $UD.toast(text);
}

const INSTALL_URL = "https://gitee.com/nervyu/controlDeck/tree/release/0.2.3";
let inspectorLanguage = "";

function activeLanguage() {
  return inspectorLanguage || $UD.language || "en";
}

function setInspectorLanguage(next) {
  const normalized = String(next || "").trim();
  if (!normalized || normalized === inspectorLanguage) return;
  inspectorLanguage = normalized;
  painted.clear();
  schedulePaint(0);
  pushStatusAll();
}

function pushStatus(context) {
  const lang = activeLanguage();
  $UD.sendToPropertyInspector({
    link,
    phrase: statusPhrase(link, lang),
    openLabel: installLabel(lang),
  }, context);
}

function pushStatusAll() {
  for (const context of inspectors) pushStatus(context);
}

function setLink(next) {
  if (next === link) return;
  link = next;
  $UD.logMessage(`ccdeck ${next} port=${port} pid=${cursorPid}`, next === "ok" ? "info" : "warn");
  pushStatusAll();
}

function closeLive() {
  socketPort = 0;
  if (!socket) return;
  socket.removeAllListeners();
  try {
    socket.close();
  } catch {
    /* ignore */
  }
  socket = null;
}

function openLive(nextPort) {
  if (!engineActive) return;
  if (
    socket &&
    socketPort === nextPort &&
    (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }
  closeLive();
  socketPort = nextPort;
  const ws = new WebSocket(`ws://${HOST}:${nextPort}/live`);
  socket = ws;
  ws.on("message", (data) => {
    if (socket !== ws || !engineActive) return;
    try {
      const body = JSON.parse(String(data));
      if (body?.ok && body.service === SERVICE) {
        if (body.cursorPid && cursorPid && Number(body.cursorPid) !== Number(cursorPid)) {
          closeLive();
          port = 0;
          scheduleDiscover(50, true);
          return;
        }
        applySnapshot(body);
      }
    } catch {
      /* 推送坏了就等下一次全量 */
    }
  });
  ws.on("close", () => {
    if (socket === ws) {
      socket = null;
      if (engineActive) void follow();
    }
  });
  ws.on("error", () => {});
}

async function checkHealth(nextPort, expectedPid) {
  try {
    const response = await fetch(`http://${HOST}:${nextPort}/health`, { signal: AbortSignal.timeout(400) });
    const body = await response.json();
    return response.ok && body?.service === SERVICE && Number(body.cursorPid) === Number(expectedPid);
  } catch {
    return false;
  }
}

async function scanForBridges(processes) {
  const withCommands = processes.some((item) => item.command) ? processes : await listProcesses({ includeNodeCmd: true });
  const listeners = listenersFromNetstat(await netstat());
  const bridgePids = new Set(
    withCommands
      .filter((item) => isCcdeckBridgeCommand(item.command) && !hasForeignHostAncestor(item.pid, withCommands))
      .map((item) => Number(item.pid)),
  );
  if (!bridgePids.size) return [];
  const ports = [...new Set(listeners.filter((item) => bridgePids.has(item.pid)).map((item) => item.port))].slice(0, 8);
  const healthByPort = new Map();
  await Promise.all(
    ports.map(async (item) => {
      try {
        const response = await fetch(`http://${HOST}:${item}/health`, { signal: AbortSignal.timeout(400) });
        const body = await response.json();
        if (response.ok) healthByPort.set(item, body);
      } catch {
        /* 这个端口不是我们的桥 */
      }
    }),
  );
  return bridgesFromScan({ processes: withCommands, listeners, healthByPort });
}

async function refreshState(fresh = false) {
  if (!port || link !== "ok" || !engineActive) return null;
  try {
    const path = fresh ? "/state?fresh=1" : "/state";
    const response = await fetch(`http://${HOST}:${port}${path}`, { signal: AbortSignal.timeout(1500) });
    const body = await response.json();
    if (!response.ok || !body?.ok) return null;
    if (body.cursorPid && cursorPid && Number(body.cursorPid) !== Number(cursorPid)) return null;
    applySnapshot(body);
    return body;
  } catch {
    return null;
  }
}

function isPluginInstalled() {
  return detectPluginInstalled();
}

function clearDiscoverTimer() {
  if (!discoverTimer) return;
  clearTimeout(discoverTimer);
  discoverTimer = null;
}

function scheduleDiscover(delayMs = discoverBackoffMs, force = false) {
  if (!engineActive) return;
  clearDiscoverTimer();
  discoverTimer = setTimeout(() => {
    discoverTimer = null;
    void discover(force);
  }, delayMs);
}

let discovering = false;

async function discover(force = false) {
  if (!engineActive || discovering) return;
  const now = Date.now();
  // Fast path: when connected over WS and sole instance heartbeat is fresh, skip all process/Win32 calls
  if (!force && link === "ok" && port && cursorPid && socket && socket.readyState === WebSocket.OPEN) {
    const roots = readInstanceRecords(instanceHome()).filter((item) => freshRecord(item, now));
    if (roots.length === 1 && Number(roots[0].cursorPid) === Number(cursorPid) && Number(roots[0].port) === Number(port)) {
      discoverBackoffMs = DISCOVER_MIN_MS;
      scheduleDiscover(DISCOVER_MAX_MS);
      return;
    }
  }
  discovering = true;
  try {
    let files = readInstanceRecords(instanceHome());
    const fresh = files.filter((item) => freshRecord(item, now));

    // Zero-PowerShell fast connect when exactly one fresh bridge record exists and answers /health
    if (!force && fresh.length === 1) {
      const candidate = fresh[0];
      const ok = await checkHealth(candidate.port, candidate.cursorPid);
      if (ok) {
        const same = Number(candidate.cursorPid) === Number(cursorPid) && Number(candidate.port) === Number(port);
        cursorPid = Number(candidate.cursorPid);
        port = Number(candidate.port);
        bridgeName = String(candidate.name || bridgeName);
        discoverBackoffMs = DISCOVER_MIN_MS;
        openLive(port);
        setLink("ok");
        if (!same || !socket || socket.readyState !== WebSocket.OPEN) await refreshState();
        scheduleDiscover(DISCOVER_MAX_MS);
        return;
      }
    }

    const processes = await listProcesses({ includeNodeCmd: false });
    const cursorRunning = processes.some((item) => isCursorName(item.name));
    if (!fresh.length && cursorRunning) {
      const scanned = await scanForBridges(processes);
      if (scanned.length) files = scanned;
    }
    const foreground = cursorRunning ? await foregroundWindow() : { pid: 0, title: "" };
    let selected = selectInstance({ foregroundPid: foreground.pid, processes, files, now: Date.now() });
    let healthOk = selected ? await checkHealth(selected.port, selected.cursorPid) : false;
    if (!healthOk && cursorRunning) {
      const scanned = await scanForBridges(processes);
      if (scanned.length) {
        files = scanned;
        selected = selectInstance({ foregroundPid: foreground.pid, processes, files, now: Date.now() });
        healthOk = selected ? await checkHealth(selected.port, selected.cursorPid) : false;
      }
    }
    if (Date.now() < pinnedUntil && pinnedPid) {
      const pinned = files.find((item) => freshRecord(item, Date.now()) && Number(item.cursorPid) === Number(pinnedPid));
      if (pinned) selected = pinned;
    } else if (!selected && cursorPid) {
      const stay = files.find((item) => freshRecord(item, Date.now()) && Number(item.cursorPid) === Number(cursorPid));
      if (stay) selected = stay;
    }
    if (selected) healthOk = await checkHealth(selected.port, selected.cursorPid);
    const pluginInstalled = isPluginInstalled();
    const nextLink = classifyLink({ cursorRunning, selected, healthOk, pluginInstalled });
    if (holdLink(nextLink, socket && socket.readyState === WebSocket.OPEN)) {
      scheduleDiscover(DISCOVER_MAX_MS);
      return;
    }
    if (nextLink === "ok") {
      const same = Number(selected.cursorPid) === Number(cursorPid) && Number(selected.port) === Number(port);
      cursorPid = Number(selected.cursorPid);
      port = Number(selected.port);
      bridgeName = String(selected.name || bridgeName);
      discoverBackoffMs = DISCOVER_MIN_MS;
      openLive(port);
      if (same && socket && socket.readyState === WebSocket.OPEN) {
        setLink(nextLink);
        scheduleDiscover(DISCOVER_MAX_MS);
        return;
      }
    } else {
      port = 0;
      closeLive();
      discoverBackoffMs = Math.min(DISCOVER_MAX_MS, Math.round(discoverBackoffMs * 1.5));
    }
    setLink(nextLink);
    if (nextLink === "ok") await refreshState();
    else schedulePaint();
  } finally {
    discovering = false;
    if (engineActive && !discoverTimer) {
      scheduleDiscover(link === "ok" ? DISCOVER_MAX_MS : discoverBackoffMs);
    }
  }
}

async function sendKey(command) {
  if (!port) return null;
  try {
    const response = await fetch(`http://${HOST}:${port}/key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(400),
    });
    const body = await response.json();
    if (!response.ok || !body?.ok) return null;
    applySnapshot(body);
    return body;
  } catch {
    return null;
  }
}

function refuse(message) {
  const fault = FAULTS[link];
  if (fault) {
    const lang = activeLanguage();
    notify(statusPhrase(link, lang));
    if ((link === "no-bridge" || link === "no-plugin") && !helpShown) {
      helpShown = true;
      void openOnFocus("help.html", 480, 420, false, { language: lang });
    }
    return;
  }
  $UD.showAlert(message?.context);
}

function ready(message) {
  if (link === "ok" && port) return true;
  refuse(message);
  return false;
}

async function activateTarget() {
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  const active = windows.find((item) => item.active) || windows[0];
  if (active?.hwnd) return activateWindow(active.hwnd);
  return activateCursor(cursorPid);
}

async function deliver(message, keys, spacingMs = 100) {
  const activated = await activateTarget();
  if (!activated) {
    $UD.showAlert(message?.context);
    return false;
  }
  await sendKeys(message, keys.filter(Boolean), spacingMs);
  return true;
}

async function switchWindow(message, direction = "next") {
  const now = Date.now();
  if (now - lastSwitch < 400) return;
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  if (windows.length < 2) {
    if (link === "ok") notify(uiText("onlyOneWindow", activeLanguage()));
    else refuse(message);
    return;
  }
  lastSwitch = now;
  const index = windows.findIndex((item) => item.active);
  const step = direction === "prev" ? -1 : 1;
  const start = index < 0 ? 0 : index;
  const next = windows[(start + step + windows.length) % windows.length];
  if (!(await activateWindow(next.hwnd))) {
    $UD.showAlert(message?.context);
    return;
  }
  snapshot = {
    ...snapshot,
    folder: next.folder || snapshot.folder,
    windows: windows.map((item) => ({ ...item, active: item.hwnd === next.hwnd })),
  };
  schedulePaint(0);
  await wait(300);
  await refreshState();
}

async function focusLane(message, lane) {
  const session = laneSession(lane);
  if (!session) {
    $UD.showAlert(message?.context);
    return;
  }
  const accepted = await sendKey({ action: "focus", sessionId: session.id });
  if (!accepted) {
    $UD.showAlert(message?.context);
    return;
  }
  const keys = moveKeys(laneMemory, lane, snapshot.panel === "terminal", PLATFORM_KEYS);
  if (!(await deliver(message, keys))) return;
  laneMemory = lane;
}

async function togglePanel(message) {
  if (!ready(message)) return false;
  const nextPanel = snapshot.panel === "terminal" ? "chat" : "terminal";
  if (!(await sendKey({ action: "panel", panel: nextPanel }))) {
    $UD.showAlert(message?.context);
    return false;
  }
  return deliver(message, [HOTKEYS[`${PLUGIN}.terminal`]]);
}

async function onPress(message) {
  markContext(message, true);
  const id = actionId(message);
  const name = actionName(id);
  // Encoder gestures use dialdown/dialup/dialrotate, never the keypad run alias.
  if (isEncoderAction(name)) return;
  const stamp = `${message?.key || ""}:${id}`;
  const now = Date.now();
  if (now - (lastSent.get(stamp) || 0) < 250) return;
  lastSent.set(stamp, now);
  if (name === "switchwin") {
    await switchWindow(message, "next");
    return;
  }
  if (!ready(message)) return;
  const lane = laneNumber(id);
  if (lane) {
    await focusLane(message, lane);
    return;
  }
  if (name === "model") {
    await turnModelSteps(message, 1);
    return;
  }
  if (name === "terminal") {
    if (!(await togglePanel(message))) return;
    flash(message, ACTION_FACE.terminal);
    return;
  }
  if (name === "newchat") {
    if (!(await sendKey({ action: "newchat" }))) {
      $UD.showAlert(message?.context);
      return;
    }
    laneMemory = 1;
    if (!(await deliver(message, [HOTKEYS[id]]))) return;
    flash(message, ACTION_FACE.newchat);
    return;
  }
  if (name === "mode") {
    await deliver(message, [HOTKEYS[id]]);
    return;
  }
  if (!(await deliver(message, [HOTKEYS[id]]))) return;
  flash(message, ACTION_FACE[name] || "");
}

function flash(message, icon) {
  if (!message?.context || !icon.endsWith(".png")) return;
  const pressed = icon.replace(/\.png$/, "-on.png");
  painted.set(message.context, `flash\n${pressed}`);
  $UD.setPathIcon(message.context, pressed, "");
  setTimeout(() => {
    painted.delete(message.context);
    schedulePaint(0);
  }, 200);
}

const THOUGHT_HOLD_MS = 1600;

function freshThought(session) {
  const at = Number(session?.thoughtAt) || 0;
  const label = String(session?.thought || "");
  if (session?.status !== "thinking" || !label || !at) return "";
  const left = THOUGHT_HOLD_MS - (Date.now() - at);
  if (left <= 0) return "";
  if (!thoughtTimer) {
    thoughtTimer = setTimeout(() => {
      thoughtTimer = null;
      schedulePaint(0);
    }, left);
  }
  return label;
}

function sessionFace(session) {
  if (session.status === "thinking") return { path: "./resources/thinking.gif", gif: true };
  if (session.status === "working") return { path: "./resources/working.gif", gif: true };
  if (session.status === "complete") return { path: "./resources/complete.png", gif: false };
  if (session.status === "error") return { path: "./resources/error.png", gif: false };
  if (session.id === snapshot.currentId) return { path: "./resources/current.png", gif: false };
  return { path: "./resources/idle.png", gif: false };
}

function switchNumber() {
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  if (!windows.length) return 0;
  const index = windows.findIndex((item) => item.active);
  return (index < 0 ? 0 : index) + 1;
}

let knownWindows = null;
let countUntil = 0;
let countShown = 0;

function noteWindowCount(windows) {
  const count = Array.isArray(windows) ? windows.length : 0;
  if (knownWindows == null) {
    knownWindows = count;
    return;
  }
  if (count === knownWindows) return;
  knownWindows = count;
  countShown = count;
  countUntil = Date.now() + 1500;
  if (countTimer) clearTimeout(countTimer);
  countTimer = setTimeout(() => {
    countTimer = null;
    countUntil = 0;
    schedulePaint(0);
  }, 1500);
}

function countFace(count) {
  if (count >= 1 && count <= 8) return `./resources/windows-${count}.png`;
  return ACTION_FACE.switchwin;
}

function computeVisual(id) {
  const lang = activeLanguage();
  const fault = FAULTS[link];
  if (fault) {
    return { icon: fault.icon, text: faultKeyLabel(link, lang), gif: Boolean(fault.gif) };
  }
  const name = actionName(id);
  const lane = laneNumber(id);
  if (lane) {
    const session = laneSession(lane);
    if (!session) return { icon: "./resources/empty.png", text: "", gif: false };
    const face = sessionFace(session);
    return { icon: face.path, text: freshThought(session) || clip(session.title || uiText("untitled", lang)), gif: face.gif };
  }
  if (name === "chatdial") {
    return { icon: "./resources/idle.png", text: clip(currentSession()?.title || "") || uiText("chat", lang), gif: false };
  }
  if (name === "modeldial") {
    return { icon: "./resources/model.png", text: clip(snapshot.model || "") || uiText("model", lang), gif: false };
  }
  if (name === "model") {
    return { icon: "./resources/model.png", text: clip(snapshot.model || ""), gif: false };
  }
  if (name === "scrolldial") {
    return {
      icon: snapshot.panel === "terminal" ? "./resources/terminal.png" : "./resources/idle.png",
      text: snapshot.panel === "terminal" ? uiText("terminal", lang) : uiText("scroll", lang),
      gif: false,
    };
  }
  if (name === "switchwin") {
    if (Date.now() < countUntil) {
      const numbered = countShown >= 1 && countShown <= 8;
      return { icon: countFace(countShown), text: numbered ? "" : String(countShown), gif: false };
    }
    const number = switchNumber();
    return { icon: number ? `./resources/windows-${number}.png` : ACTION_FACE.switchwin, text: "", gif: false };
  }
  if (name === "project") {
    const folder = link === "ok" ? clip(snapshot.folder || "") : "";
    return { icon: "./resources/project.png", text: folder, gif: false };
  }
  if (name === "mode") {
    return { icon: modeIcon(), text: snapshot.chipMode || "", gif: false };
  }
  const face = ACTION_FACE[name];
  if (face) return { icon: face, text: "", gif: false };
  return null;
}

function flushPaint() {
  paintTimer = null;
  if (!engineActive || !activeContexts.size) return;
  const batch = [];
  for (const context of activeContexts) {
    const id = knownContexts.get(context);
    if (!id) continue;
    const visual = computeVisual(id);
    if (!visual) continue;
    const signature = `${visual.gif ? "gif" : "png"}\n${visual.icon}\n${visual.text}`;
    if (painted.get(context) === signature) continue;
    painted.set(context, signature);
    const encoder = isEncoderAction(actionName(id));
    if (encoder) {
      $UD.setFeedback(context, buildFeedbackPayload(visual.icon, visual.text));
      batch.push(buildStateItem($UD.decodeContext(context), normalizeAssetPath(visual.icon), visual.text, false));
    } else {
      batch.push(buildStateItem($UD.decodeContext(context), visual.icon, visual.text, visual.gif));
    }
  }
  if (batch.length) $UD.setStateBatch(batch);
}

function schedulePaint(delayMs = 60) {
  if (!engineActive || !activeContexts.size) return;
  if (paintTimer) return;
  paintTimer = setTimeout(flushPaint, delayMs);
}

async function leaveTerminal(message) {
  if (snapshot.panel !== "terminal") return true;
  if (await sendKey({ action: "panel", panel: "chat" })) return true;
  $UD.showAlert(message?.context);
  return false;
}

async function homeLane(message) {
  if (!ready(message)) return;
  const rows = shownSessions();
  const current = resolveLane(laneMemory, rows, snapshot.currentId);
  const session = laneSession(1);
  if (session && !(await sendKey({ action: "focus", sessionId: session.id }))) {
    $UD.showAlert(message?.context);
    return;
  }
  const keys = moveKeys(current, 1, snapshot.panel === "terminal", PLATFORM_KEYS);
  if (!(await deliver(message, keys, 60))) return;
  laneMemory = 1;
}

async function turnChatDelta(message, delta) {
  if (!ready(message)) return;
  const rows = shownSessions();
  const maxLane = Math.max(1, Math.min(5, rows.length));
  const current = resolveLane(laneMemory, rows, snapshot.currentId);
  const target = stepLaneBy(current, delta, maxLane);
  if (target === current && laneMemory === target) return;
  const session = laneSession(target);
  if (session && !(await sendKey({ action: "focus", sessionId: session.id }))) {
    $UD.showAlert(message?.context);
    return;
  }
  const keys = moveKeys(current, target, snapshot.panel === "terminal", PLATFORM_KEYS);
  if (!(await deliver(message, keys, 60))) return;
  laneMemory = target;
}

async function turnModelSteps(message, steps = 1) {
  if (!ready(message)) return;
  const count = Math.max(1, Math.min(5, Math.abs(Math.trunc(Number(steps) || 1))));
  const keys = [];
  if (snapshot.panel === "terminal") keys.push(PLATFORM_KEYS.terminal);
  keys.push(PLATFORM_KEYS.focusChat);
  for (let i = 0; i < count; i += 1) keys.push(PLATFORM_KEYS.modelCycle);
  if (!(await leaveTerminal(message))) return;
  if (!(await deliver(message, keys, 120))) return;
  await wait(450);
  await refreshState();
}

async function turnScrollDelta(message, delta) {
  if (!ready(message)) return;
  const isUp = delta < 0;
  const steps = Math.max(1, Math.min(18, Math.abs(Math.trunc(Number(delta) || 1))));
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  const active = windows.find((item) => item.active) || windows[0];
  const wheeled = await scrollWindow({
    hwnd: active?.hwnd || "",
    pid: cursorPid,
    delta: (isUp ? 1 : -1) * steps * 120,
  });
  if (wheeled) return;
  const key = isUp ? PLATFORM_KEYS.scrollUp : PLATFORM_KEYS.scrollDown;
  const burst = Array(Math.min(steps, 6)).fill(key);
  if (PLATFORM_KEYS.scrollNeedsFocus) {
    await deliver(message, burst, 50);
    return;
  }
  await sendKeys(message, burst, 40);
}

function enqueueDialTurn(message, direction) {
  markContext(message, true);
  const ctx = message?.context || "";
  const name = actionName(actionId(message));
  if (isHoldRotation(direction)) dialPresses.markRotated(ctx);
  const layer = dialLayer(name, direction);
  if (layer === "window") {
    dialQueue.barrier();
    dialQueue.enqueue({
      key: `${ctx}:window:${direction}`,
      context: ctx,
      delta: 0,
      immediate: true,
      execute: () => switchWindow(message, holdDirection(direction)),
    });
    return;
  }
  if (layer === "lane") {
    dialQueue.enqueue({
      key: `${ctx}:lane`,
      context: ctx,
      delta: rotationDelta(direction, 1),
      coalesceLimit: 4,
      execute: (delta) => turnChatDelta(message, delta),
    });
    return;
  }
  if (layer === "model") {
    dialQueue.enqueue({
      key: `${ctx}:model`,
      context: ctx,
      delta: 1,
      coalesceLimit: 5,
      execute: (delta) => turnModelSteps(message, delta),
    });
    return;
  }
  if (layer === "scroll") {
    dialQueue.enqueue({
      key: `${ctx}:scroll`,
      context: ctx,
      delta: rotationDelta(direction, 3),
      coalesceLimit: 18,
      execute: (delta) => turnScrollDelta(message, delta),
    });
  }
}

function handleDialRelease(message) {
  const ctx = message?.context || "";
  const pressed = dialPresses.up(ctx);
  if (!pressed) return;
  markContext(message, true);
  const name = actionName(actionId(message));
  dialQueue.barrier();
  if (name === "chatdial") {
    dialQueue.enqueue({
      key: `${ctx}:press`,
      context: ctx,
      delta: 0,
      immediate: true,
      execute: () => homeLane(message),
    });
    return;
  }
  if (name === "modeldial") {
    dialQueue.enqueue({
      key: `${ctx}:press`,
      context: ctx,
      delta: 0,
      immediate: true,
      execute: () => turnModelSteps(message, 1),
    });
    return;
  }
  if (name === "scrolldial") {
    dialQueue.enqueue({
      key: `${ctx}:press`,
      context: ctx,
      delta: 0,
      immediate: true,
      execute: () => togglePanel(message),
    });
  }
}

let following = false;

async function adopt(record) {
  if (!engineActive) return false;
  const nextPort = Number(record?.port) || 0;
  const nextPid = Number(record?.cursorPid) || 0;
  const nextName = String(record?.name || "");
  if (!nextPort || !nextPid) return false;
  const healthOk = await checkHealth(nextPort, nextPid);
  if (!healthOk) return false;
  const changed = nextPort !== port || nextName !== bridgeName || nextPid !== cursorPid;
  if (changed) bridgeOwnsWindows = false;
  const kept = snapshot.chipMode;
  cursorPid = nextPid;
  port = nextPort;
  bridgeName = nextName;
  discoverBackoffMs = DISCOVER_MIN_MS;
  setLink("ok");
  if (changed) openLive(port);
  else if (!socket || (socket.readyState !== WebSocket.OPEN && socket.readyState !== WebSocket.CONNECTING)) openLive(port);
  const body = await refreshState();
  if (changed && kept && !normalizeChip(body?.chipMode)) await sendKey({ action: "remember-mode", mode: kept });
  return true;
}

async function follow() {
  if (!engineActive || following) return;
  following = true;
  try {
    const now = Date.now();
    const roots = readInstanceRecords(instanceHome()).filter((item) => freshRecord(item, now));
    const selected = chooseBridge({ cursorPid, records: roots, now });
    nameCache = rememberNames(nameCache, roots, NAME_CACHE_MAX);
    const open = socket && socket.readyState === WebSocket.OPEN;
    if (!selected) {
      if (port && !open) {
        port = 0;
        bridgeName = "";
        closeLive();
        setLink("no-bridge");
        schedulePaint();
      }
      return;
    }
    const moved = String(selected.name || "") !== bridgeName || Number(selected.port) !== port || Number(selected.cursorPid) !== Number(cursorPid);
    if (!moved && link === "ok") {
      if (open) return;
      const body = await refreshState();
      if (!body) {
        port = 0;
        bridgeName = "";
        closeLive();
        setLink("unreachable");
        schedulePaint();
      } else if (!socket || (socket.readyState !== WebSocket.OPEN && socket.readyState !== WebSocket.CONNECTING)) {
        openLive(port);
      }
      return;
    }
    const accepted = await adopt(selected);
    if (!accepted) {
      port = 0;
      bridgeName = "";
      closeLive();
      setLink("unreachable");
      schedulePaint();
    }
  } finally {
    following = false;
  }
}

let readingWindows = false;

async function watchWindows() {
  if (!engineActive || readingWindows || bridgeOwnsWindows || link !== "ok" || !cursorPid) return;
  readingWindows = true;
  try {
    const listed = await listCursorWindows();
    if (!listed) return;
    const next = adoptWindows(snapshot, describeWindows(listed, cursorPid));
    if (!next || sameWindows(snapshot, next)) return;
    snapshot = { ...snapshot, windows: next.windows, folder: next.folder };
    noteWindowCount(snapshot.windows);
    schedulePaint();
  } finally {
    readingWindows = false;
  }
}

function startInstancesWatcher() {
  if (instancesWatcher) return;
  const dir = join(instanceHome(), "instances");
  if (!existsSync(dir)) return;
  try {
    instancesWatcher = watch(dir, () => {
      if (engineActive) void follow();
    });
    instancesWatcher.on("error", () => {
      stopInstancesWatcher();
    });
  } catch {
    instancesWatcher = null;
  }
}

function stopInstancesWatcher() {
  if (!instancesWatcher) return;
  try {
    instancesWatcher.close();
  } catch {
    /* ignore */
  }
  instancesWatcher = null;
}

function enterActive() {
  if (engineActive) return;
  engineActive = true;
  discoverBackoffMs = DISCOVER_MIN_MS;
  startInstancesWatcher();
  followTimer = setInterval(() => {
    if (!instancesWatcher) startInstancesWatcher();
    void follow();
  }, 2000);
  watchTimer = setInterval(() => {
    void watchWindows();
  }, 2500);
  // Defer initial discovery slightly so burst add/setactive messages settle and never race Antigra Deck at startup
  scheduleDiscover(150, false);
}

function enterDormant() {
  if (!engineActive) return;
  engineActive = false;
  clearDiscoverTimer();
  if (followTimer) {
    clearInterval(followTimer);
    followTimer = null;
  }
  if (watchTimer) {
    clearInterval(watchTimer);
    watchTimer = null;
  }
  if (paintTimer) {
    clearTimeout(paintTimer);
    paintTimer = null;
  }
  if (thoughtTimer) {
    clearTimeout(thoughtTimer);
    thoughtTimer = null;
  }
  if (countTimer) {
    clearTimeout(countTimer);
    countTimer = null;
  }
  stopInstancesWatcher();
  closeLive();
  dialPresses.clearAll();
  dialQueue.clear();
  port = 0;
  bridgeName = "";
  link = "";
  painted.clear();
  disposeWorker();
}

function syncActivity() {
  if (shouldStayActive(activeContexts.size, inspectors.size)) enterActive();
  else enterDormant();
}

function markContext(message, active) {
  if (!message?.context) return;
  const id = actionId(message);
  if (!id) return;
  knownContexts.set(message.context, id);
  if (active) {
    const wasActive = activeContexts.has(message.context);
    activeContexts.add(message.context);
    syncActivity();
    if (!wasActive) {
      painted.delete(message.context);
      schedulePaint();
    }
  } else {
    activeContexts.delete(message.context);
    painted.delete(message.context);
    dialPresses.clear(message.context);
    dialQueue.cancelContext(message.context);
    syncActivity();
  }
}

function teardown() {
  activeContexts.clear();
  inspectors.clear();
  enterDormant();
}

$UD.connect(PLUGIN);
$UD.onClose(() => teardown());
$UD.onSendToPlugin((message) => {
  if (message?.context) {
    inspectors.add(message.context);
    syncActivity();
  }
  if (message?.payload?.language) {
    setInspectorLanguage(message.payload.language);
  }
  if (message?.payload?.open === "install") {
    $UD.openUrl(INSTALL_URL);
    return;
  }
  if (message?.context) pushStatus(message.context);
});
$UD.onAdd((message) => markContext(message, isActiveEvent(message)));
$UD.onSetActive((message) => markContext(message, isActiveEvent(message)));
$UD.onRun(onPress);
$UD.onKeyDown(onPress);
$UD.onDialDown((message) => {
  markContext(message, true);
  dialPresses.down(message?.context, { message });
});
$UD.onDialUp((message) => {
  handleDialRelease(message);
});
$UD.onDialRotate((message) => {
  const direction = normalizeRotation(message?.rotateEvent);
  if (direction) enqueueDialTurn(message, direction);
});
$UD.onClear((message) => {
  const items = Array.isArray(message?.param) ? message.param : [message];
  for (const item of items) {
    if (item?.context) {
      knownContexts.delete(item.context);
      activeContexts.delete(item.context);
      inspectors.delete(item.context);
      painted.delete(item.context);
      dialPresses.clear(item.context);
      dialQueue.cancelContext(item.context);
    }
  }
  syncActivity();
});
for (const command of ["applicationDidLaunch", "applicationDidTerminate"]) {
  $UD.on(command, () => {
    if (engineActive) scheduleDiscover(100, true);
  });
}

process.on("SIGTERM", () => {
  teardown();
  process.exit(0);
});
process.on("SIGINT", () => {
  teardown();
  process.exit(0);
});
process.on("beforeExit", teardown);
process.on("exit", teardown);
