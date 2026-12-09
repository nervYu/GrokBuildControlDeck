import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import WebSocket from "ws";
import UlanziApi from "./plugin-common-node/index.js";
import { activateCursor, activateWindow, focusWorkArea, foregroundWindow, listCursorWindows, listProcesses, netstat } from "./win.mjs";
import { adoptWindows, describeWindows, mergeBridgeView, sameWindows } from "./windows.mjs";
import { moveKeys, stepLane } from "./focus.mjs";
import { FAULTS, classifyLink, dialLayer, holdDirection, holdLink, installLabel, statusPhrase } from "./console.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sharedDir = [
  join(here, "shared"),
  join(here, "../../../cursor-plugin/shared"),
].find((candidate) => existsSync(join(candidate, "contract.mjs")));
const { HOST, keepChip, normalizeChip } = await import(pathToFileURL(join(sharedDir, "contract.mjs")).href);
const {
  SERVICE,
  bridgesFromScan,
  freshRecord,
  instanceHome,
  isCursorName,
  listenersFromNetstat,
  chooseBridge,
  holdSessions,
  readRecords,
  rememberNames,
  selectInstance,
} = await import(pathToFileURL(join(sharedDir, "instance.mjs")).href);

const $UD = new UlanziApi();
const PLUGIN = "com.ulanzi.ulanzistudio.ccdeck";
const contexts = new Map();

const HOTKEYS = {
  [`${PLUGIN}.accept`]: "Ctrl+Enter",
  [`${PLUGIN}.reject`]: "Ctrl+Shift+Backspace",
  [`${PLUGIN}.newchat`]: "Ctrl+N",
  [`${PLUGIN}.voice`]: "Ctrl+Shift+Space",
  [`${PLUGIN}.build`]: "Ctrl+Enter",
  [`${PLUGIN}.terminal`]: "Ctrl+`",
  [`${PLUGIN}.palette`]: "Ctrl+Shift+P",
  [`${PLUGIN}.mode`]: "Shift+Tab",
  [`${PLUGIN}.undo`]: "Ctrl+Z",
  [`${PLUGIN}.save`]: "Ctrl+S",
  [`${PLUGIN}.find`]: "Ctrl+F",
  [`${PLUGIN}.comment`]: "Ctrl+/",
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

async function sendKeys(message, keys) {
  for (let step = 0; step < keys.length; step += 1) {
    sendHotkey(message, keys[step]);
    if (step + 1 < keys.length) await wait(120);
  }
}

let link = "";
let port = 0;
let cursorPid = 0;
let instances = [];
let laneMemory = null;
let helpShown = false;
let pinnedUntil = 0;
let pinnedPid = 0;
let lastSwitch = 0;
let socket = null;
let socketPort = 0;
let bridgeName = "";
let snapshot = { sessions: [], currentId: "", seen: {}, panel: "chat", chipMode: "", model: "", windows: [], folder: "" };
let bridgeOwnsWindows = false;
const painted = new Map();
const contextsRemembered = contexts;
const NAME_CACHE_MAX = 32;
let nameCache = new Map();

function remember(message) {
  if (!message?.context) return;
  const id = actionId(message);
  if (!id) return;
  const known = contextsRemembered.get(message.context) === id;
  contextsRemembered.set(message.context, id);
  if (!known) paint();
}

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
  paint();
}

async function openOnFocus(file, width, height, top) {
  const area = await focusWorkArea();
  if (!area) {
    $UD.openView(file, width, height);
    return;
  }
  const x = Math.round(area.left + (area.right - area.left - width) / 2);
  const y = top ? Math.round(area.top + 36) : Math.round(area.top + (area.bottom - area.top - height) / 2);
  $UD.openView(file, width, height, x, y);
}

function notify(text) {
  $UD.toast(text);
}

const INSTALL_URL = "https://gitee.com/nervyu/controlDeck";
const inspectors = new Set();

function pushStatus(context) {
  $UD.sendToPropertyInspector({
    link,
    phrase: statusPhrase(link, $UD.language),
    openLabel: installLabel($UD.language),
  }, context);
}

function pushStatusAll() {
  for (const context of inspectors) pushStatus(context);
}

function setLink(next) {
  if (next === link) return;
  link = next;
  const fault = FAULTS[next];
  if (fault) notify(fault.phrase);
  $UD.logMessage(`ccdeck ${next} port=${port} pid=${cursorPid}`, next === "ok" ? "info" : "warn");
  pushStatusAll();
}

function closeLive() {
  socketPort = 0;
  if (!socket) return;
  socket.removeAllListeners();
  socket.close();
  socket = null;
}

function openLive(nextPort) {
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
    if (socket !== ws) return;
    try {
      const body = JSON.parse(String(data));
      if (body?.ok && body.service === SERVICE) {
        if (body.cursorPid && cursorPid && Number(body.cursorPid) !== Number(cursorPid)) {
          closeLive();
          port = 0;
          void discover();
          return;
        }
        applySnapshot(body);
      }
    } catch {
      /* 推送坏了就等下一次全量 */
    }
  });
  ws.on("close", () => {
    if (socket === ws) socket = null;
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
  const listeners = listenersFromNetstat(await netstat());
  const bridgePids = new Set(
    processes.filter((item) => String(item.command || "").includes("bridge.mjs")).map((item) => Number(item.pid)),
  );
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
  return bridgesFromScan({ processes, listeners, healthByPort });
}

async function refreshState(fresh = false) {
  if (!port || link !== "ok") return null;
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

let discovering = false;

async function discover() {
  if (discovering) return;
  discovering = true;
  try {
    const now = Date.now();
    const processes = await listProcesses();
    const cursorRunning = processes.some((item) => isCursorName(item.name));
    let files = readRecords(instanceHome()).filter((item) => !item.indexedPid);
    const fresh = files.filter((item) => freshRecord(item, now));
    if (!fresh.length && cursorRunning) {
      const scanned = await scanForBridges(processes);
      if (scanned.length) files = scanned;
    }
    const foreground = await foregroundWindow();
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
    instances = files.filter((item) => freshRecord(item, Date.now()));
    const pluginInstalled = existsSync(join(process.env.USERPROFILE || "", ".cursor", "plugins", "local", "ccdeck", "mcp.json"));
    const nextLink = classifyLink({ cursorRunning, selected, healthOk, pluginInstalled });
    if (holdLink(nextLink, socket && socket.readyState === WebSocket.OPEN)) return;
    if (nextLink === "ok") {
      const same = Number(selected.cursorPid) === Number(cursorPid) && Number(selected.port) === Number(port);
      cursorPid = Number(selected.cursorPid);
      port = Number(selected.port);
      openLive(port);
      if (same && socket && socket.readyState === WebSocket.OPEN) {
        setLink(nextLink);
        return;
      }
    } else {
      port = 0;
      closeLive();
    }
    setLink(nextLink);
    if (nextLink === "ok") await refreshState();
    else paint();
  } finally {
    discovering = false;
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
    notify(fault.phrase);
    if ((link === "no-bridge" || link === "no-plugin") && !helpShown) {
      helpShown = true;
      openOnFocus("help.html", 480, 420);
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

async function deliver(message, keys) {
  const activated = await activateTarget();
  if (!activated) {
    $UD.showAlert(message?.context);
    return false;
  }
  await sendKeys(message, keys.filter(Boolean));
  return true;
}

async function switchWindow(message, direction = "next") {
  const now = Date.now();
  if (now - lastSwitch < 400) return;
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  if (windows.length < 2) {
    if (link === "ok") notify("只有一个窗口");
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
  paint();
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
  const keys = moveKeys(laneMemory, lane, snapshot.panel === "terminal");
  if (!(await deliver(message, keys))) return;
  laneMemory = lane;
}

async function onPress(message) {
  remember(message);
  const id = actionId(message);
  const stamp = `${message?.key || ""}:${id}`;
  const now = Date.now();
  if (now - (lastSent.get(stamp) || 0) < 250) return;
  lastSent.set(stamp, now);
  const name = actionName(id);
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
  if (name === "terminal") {
    const nextPanel = snapshot.panel === "terminal" ? "chat" : "terminal";
    if (!(await sendKey({ action: "panel", panel: nextPanel }))) {
      $UD.showAlert(message?.context);
      return;
    }
    if (!(await deliver(message, [HOTKEYS[id]]))) return;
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
    paint();
  }, 200);
}

function paintKey(context, icon, text, gif) {
  const signature = `${gif ? "gif" : "png"}\n${icon}\n${text}`;
  if (painted.get(context) === signature) return;
  painted.set(context, signature);
  if (gif) $UD.setGifPathIcon(context, icon, text);
  else $UD.setPathIcon(context, icon, text);
}

const THOUGHT_HOLD_MS = 1600;
let thoughtTimer = null;

function freshThought(session) {
  const at = Number(session?.thoughtAt) || 0;
  const label = String(session?.thought || "");
  if (session?.status !== "thinking" || !label || !at) return "";
  const left = THOUGHT_HOLD_MS - (Date.now() - at);
  if (left <= 0) return "";
  if (!thoughtTimer) {
    thoughtTimer = setTimeout(() => {
      thoughtTimer = null;
      paint();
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

function paintSession(context, session) {
  if (!session) {
    paintKey(context, "./resources/empty.png", "", false);
    return;
  }
  const face = sessionFace(session);
  paintKey(context, face.path, freshThought(session) || clip(session.title || "未命名"), face.gif);
}

function switchNumber() {
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  if (!windows.length) return 0;
  const index = windows.findIndex((item) => item.active);
  return (index < 0 ? 0 : index) + 1;
}

let projectText = "";

function projectIcon() {
  const text = String(snapshot.folder || "").trim();
  if (!text) return "./resources/project.png";
  const stamp = Buffer.from(text).toString("hex").slice(0, 40);
  const rel = `./resources/project-${stamp}.png`;
  if (text === projectText) return rel;
  const dest = join(here, "..", "resources", `project-${stamp}.png`);
  try {
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", join(here, "label.ps1"), "-Text", text, "-Out", dest], {
      windowsHide: true,
      timeout: 4000,
    });
    projectText = text;
    return rel;
  } catch {
    return "./resources/project.png";
  }
}

let knownWindows = null;
let countUntil = 0;
let countShown = 0;
let countTimer = null;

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
    paint();
  }, 1500);
}

function countFace(count) {
  if (count >= 1 && count <= 8) return `./resources/windows-${count}.png`;
  return ACTION_FACE.switchwin;
}

function paintFault(context) {
  const fault = FAULTS[link];
  if (!fault) return false;
  paintKey(context, fault.icon, fault.phrase, true);
  return true;
}

function paintDial(context, name) {
  if (paintFault(context)) return;
  if (name === "chatdial") {
    paintKey(context, "./resources/idle.png", clip(currentSession()?.title || ""), false);
    return;
  }
  if (name === "modeldial") {
    paintKey(context, "./resources/model.png", clip(snapshot.model || ""), false);
    return;
  }
  paintKey(context, snapshot.panel === "terminal" ? "./resources/terminal.png" : "./resources/idle.png", snapshot.panel === "terminal" ? "终端" : "聊天", false);
}

function paint() {
  if (FAULTS[link]) {
    for (const [context] of contextsRemembered) paintFault(context);
    return;
  }
  for (const [context, id] of contextsRemembered) {
    const name = actionName(id);
    const lane = laneNumber(id);
    if (lane) {
      paintSession(context, laneSession(lane));
      continue;
    }
    if (name === "chatdial" || name === "modeldial" || name === "scrolldial") {
      paintDial(context, name);
      continue;
    }
    if (name === "switchwin") {
      if (Date.now() < countUntil) {
        const numbered = countShown >= 1 && countShown <= 8;
        paintKey(context, countFace(countShown), numbered ? "" : String(countShown), false);
        continue;
      }
      if (paintFault(context)) continue;
      const number = switchNumber();
      const face = number ? `./resources/windows-${number}.png` : ACTION_FACE.switchwin;
      paintKey(context, face, "", false);
      continue;
    }
    if (name === "project") {
      if (!paintFault(context)) paintKey(context, link === "ok" ? projectIcon() : "./resources/project.png", "", false);
      continue;
    }
    if (name === "mode") {
      paintKey(context, modeIcon(), snapshot.chipMode || "", false);
      continue;
    }
    const face = ACTION_FACE[name];
    if (face) paintKey(context, face, "", false);
  }
}

async function leaveTerminal(message) {
  if (snapshot.panel !== "terminal") return true;
  if (await sendKey({ action: "panel", panel: "chat" })) return true;
  $UD.showAlert(message?.context);
  return false;
}

async function homeLane(message) {
  if (!ready(message)) return;
  const session = laneSession(1);
  if (session && !(await sendKey({ action: "focus", sessionId: session.id }))) {
    $UD.showAlert(message?.context);
    return;
  }
  const keys = moveKeys(laneMemory, 1, snapshot.panel === "terminal");
  if (!(await deliver(message, keys))) return;
  laneMemory = 1;
}

async function turnChat(message, direction) {
  if (!ready(message)) return;
  const next = stepLane(laneMemory, direction);
  const lane = next == null ? 1 : next;
  const session = laneSession(lane);
  if (session && !(await sendKey({ action: "focus", sessionId: session.id }))) {
    $UD.showAlert(message?.context);
    return;
  }
  const keys = next == null ? moveKeys(null, 1, snapshot.panel === "terminal") : moveKeys(laneMemory, next, snapshot.panel === "terminal");
  if (!(await deliver(message, keys))) return;
  laneMemory = lane;
}

async function turnModel(message) {
  if (!ready(message)) return;
  const keys = [];
  if (snapshot.panel === "terminal") keys.push("Ctrl+`");
  keys.push("Ctrl+Y", "Ctrl+Shift+/");
  if (!(await leaveTerminal(message))) return;
  if (!(await deliver(message, keys))) return;
  await wait(400);
  await refreshState();
}

async function turnScroll(message, direction) {
  if (!ready(message)) return;
  const keys = [];
  if (snapshot.panel === "terminal") keys.push("Ctrl+`");
  keys.push("Ctrl+Y", direction === "left" ? "PageUp" : "PageDown");
  if (!(await leaveTerminal(message))) return;
  await deliver(message, keys);
}

function rotateDirection(message) {
  const rotation = String(message?.rotateEvent || "").replace(/[—–]/g, "-");
  if (rotation === "left" || rotation === "right" || rotation === "hold-left" || rotation === "hold-right") return rotation;
  return "";
}

async function turn(message, direction) {
  remember(message);
  const name = actionName(actionId(message));
  if (dialLayer(name, direction) === "window") {
    await switchWindow(message, holdDirection(direction));
    return;
  }
  if (dialLayer(name, direction) === "lane") await turnChat(message, direction);
  else if (dialLayer(name, direction) === "model") await turnModel(message);
  else if (dialLayer(name, direction) === "scroll") await turnScroll(message, direction);
}

$UD.connect(PLUGIN);
$UD.onSendToPlugin((message) => {
  if (message?.context) inspectors.add(message.context);
  if (message?.payload?.open === "install") {
    $UD.openUrl(INSTALL_URL);
    return;
  }
  if (message?.context) pushStatus(message.context);
});
$UD.onAdd(remember);
$UD.onSetActive(remember);
$UD.onRun(onPress);
$UD.onKeyDown(onPress);
$UD.onDialDown((message) => {
  remember(message);
  if (actionName(actionId(message)) === "chatdial") void homeLane(message);
});
$UD.onDialRotate((message) => {
  const direction = rotateDirection(message);
  if (direction) void turn(message, direction);
});
$UD.onClear((message) => {
  const items = Array.isArray(message?.param) ? message.param : [message];
  for (const item of items) {
    if (item?.context) {
      contextsRemembered.delete(item.context);
      painted.delete(item.context);
    }
  }
});
for (const command of ["applicationDidLaunch", "applicationDidTerminate"]) {
  $UD.on(command, () => {
    void discover();
  });
}

let following = false;

async function adopt(record) {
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
  setLink("ok");
  if (changed) openLive(port);
  else if (!socket || (socket.readyState !== WebSocket.OPEN && socket.readyState !== WebSocket.CONNECTING)) openLive(port);
  const body = await refreshState();
  if (changed && kept && !normalizeChip(body?.chipMode)) await sendKey({ action: "remember-mode", mode: kept });
  return true;
}

async function follow() {
  if (following) return;
  following = true;
  try {
    const now = Date.now();
    const roots = readRecords(instanceHome()).filter((item) => freshRecord(item, now) && !item.indexedPid);
    const selected = chooseBridge({ cursorPid, records: roots, now });
    nameCache = rememberNames(nameCache, roots, NAME_CACHE_MAX);
    const open = socket && socket.readyState === WebSocket.OPEN;
    if (!selected) {
      if (port && !open) {
        port = 0;
        bridgeName = "";
        closeLive();
        setLink("no-bridge");
        paint();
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
        paint();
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
      paint();
    }
  } finally {
    following = false;
  }
}

let readingWindows = false;

async function watchWindows() {
  if (readingWindows || bridgeOwnsWindows || link !== "ok" || !cursorPid) return;
  readingWindows = true;
  try {
    const listed = await listCursorWindows();
    if (!listed) return;
    const next = adoptWindows(snapshot, describeWindows(listed, cursorPid));
    if (!next || sameWindows(snapshot, next)) return;
    snapshot = { ...snapshot, windows: next.windows, folder: next.folder };
    noteWindowCount(snapshot.windows);
    paint();
  } finally {
    readingWindows = false;
  }
}

setInterval(() => {
  void discover();
}, 1000);
setInterval(() => {
  void follow();
}, 250);
setInterval(() => {
  void watchWindows();
}, 1000);
void discover();
