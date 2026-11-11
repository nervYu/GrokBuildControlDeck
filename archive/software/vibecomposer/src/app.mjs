import { statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { CODE_ACTIONS, NAVIGATION_KEYS, RIGHT_CLUSTER } from "../../ccon/src/layout.mjs";
import { decisionLights, statusColor } from "../../ccon/src/lights.mjs";
import { say as storeSay } from "../../ccon/src/session.mjs";
import { saveRead } from "./backup.mjs";
import { discoverLatch } from "./latch.mjs";
import { matchCluster, selectFnLayer } from "./match.mjs";
import { dataDir } from "./instance.mjs";
import { assertAir100, inspectGeometry } from "./profile.mjs";
import { readLayer } from "./read.mjs";
import { remainingTargets } from "./targets.mjs";
import { CURSOR_STEPS, detectEntry, layer6IsEmpty } from "./test-layer.mjs";
import { CHORD_KEYS, describeChord, encodeChord } from "./chords.mjs";
import { assertAssign, assertCodeChord, assertRestore, assertShortcut, assertTestLatch, CODE_CHORDS, codeChordReplaceable, keyAddress, KNOB_SLOTS, vocabulary } from "./writer.mjs";

const READ_LAYERS = [4, 0, 1, 5];

export function createApp() {
  return {
    connected: false,
    error: null,
    firmware: null,
    geometry: null,
    profile: null,
    layers: null,
    backup: null,
    backupReady: false,
    indices: {},
    fnLayer: null,
    latch: null,
    ledCount: null,
    writeAllowed: false,
    toggleVerified: false,
    phase: "idle",
    question: null,
    mode: "idle",
    notes: [],
    lights: {},
    sessionKey: 0,
    transport: null,
    productId: null,
    vendorId: null,
    writes: 0,
    remaining: [],
    restoring: false,
    hidLog: [],
    numProbe: null,
    layerSnap: null,
    testOriginal: null,
    testPhase: "idle",
    lightFollow: null,
    baseLight: null,
    lightBusy: false,
    lightAgain: false,
    codingFailedMode: null,
    dataDir: null,
    shortcuts: null,
    connecting: false,
    cursorInFront: false,
    fastOn: false,
    fastLit: null,
    testNote: "",
    cursorStep: -1,
    agentSlots: [null, null, null],
    pushedMode: null,
  };
}

export async function connectApp(app, transport, device, dir) {
  assertAir100(device);
  attachLog(app, transport);
  const identity = await transport.identify();
  const geometry = await transport.request(0xa0, 8, 0, identity.key);
  const profile = inspectGeometry(Array.from(geometry));
  const b1 = {};
  const b2 = {};
  for (const layer of READ_LAYERS) {
    b1[layer] = await readLayer(transport, 0xb1, layer, profile.keymapKeyCount, identity.key);
    b2[layer] = await readLayer(transport, 0xb2, layer, profile.keymapKeyCount, identity.key);
  }
  let ledCount = null;
  try {
    const led = await transport.request(0xd1, 1, 0, identity.key);
    ledCount = led?.[0] ?? null;
  } catch {
    ledCount = null;
  }
  const snapshot = {
    productId: device.productId,
    vendorId: device.vendorId,
    firmware: identity.firmware,
    geometry: Array.from(geometry),
    activeLayer: profile.activeLayer,
    keymapKeyCount: profile.keymapKeyCount,
    layers: { b1, b2 },
  };
  const saved = await saveRead(dir, snapshot);
  const indices = matchCluster(b2[profile.activeLayer] ?? []);
  const fnLayer = selectFnLayer(b2, profile.activeLayer);
  const latch = discoverLatch(b2, indices, fnLayer);
  Object.assign(app, {
    connected: true,
    error: null,
    firmware: identity.firmware,
    geometry: snapshot.geometry,
    profile,
    layers: { b1, b2 },
    backup: saved.original,
    backupReady: saved.backupReady,
    indices,
    fnLayer,
    latch,
    ledCount,
    writeAllowed: false,
    toggleVerified: false,
    phase: latch ? "latch" : "no-latch",
    sessionKey: identity.key,
    transport,
    productId: device.productId,
    vendorId: device.vendorId,
    remaining: [],
    dataDir: dir,
    error: null,
  });
  if (latch && saved.backupReady) await beginLatch(app);
  return view(app);
}

export async function beginLatch(app) {
  requireBackup(app);
  if (!app.latch) fail("NO_LATCH", "Fn 层上没有可核对的锁存码。");
  const live = await readWord(app, app.latch.fnLayer, app.latch.index);
  if (live !== app.latch.opcode) await writeWord(app, app.latch.fnLayer, app.latch.index, app.latch.opcode, "assign");
  app.phase = "await-enter";
  return view(app);
}

export async function confirmLayer(app, result) {
  requireBackup(app);
  if (!app.latch) fail("NO_LATCH", "Fn 层上没有可核对的锁存码。");
  if (result === "stuck") {
    await restoreAll(app);
    app.writeAllowed = false;
    app.toggleVerified = false;
    app.phase = "stuck";
    return view(app);
  }
  if (result === "entered" && app.phase === "await-enter") {
    app.phase = "await-return";
    return view(app);
  }
  if (result === "returned" && app.phase === "await-return") {
    const live = await readLayer(app.transport, 0xb2, app.profile.activeLayer, app.profile.keymapKeyCount, app.sessionKey);
    const backup = app.backup.layers.b2[app.profile.activeLayer];
    if (live.join(",") !== backup.join(",")) {
      await restoreAll(app);
      app.writeAllowed = false;
      app.toggleVerified = false;
      app.phase = "stuck";
      fail("RETURN_MISMATCH", "数字层没有回到备份，已恢复并关闭写入。");
    }
    app.layers.b2[app.profile.activeLayer] = live;
    app.toggleVerified = true;
    app.writeAllowed = true;
    app.phase = "ready";
    app.remaining = await confirmRemaining(app);
    return view(app);
  }
  fail("BAD_PHASE", "当前还不能做这一步确认。");
}

export function dropKeyboard(app) {
  const close = app.closeHid;
  app.closeHid = null;
  app.transport = null;
  app.connected = false;
  app.sessionKey = 0;
  app.connecting = false;
  app.lightFollow = null;
  app.lightAgain = false;
  app.codingFailedMode = null;
  app.error = "键盘已断开。";
  if (close) {
    try {
      close();
    } catch {
      /* 设备已经不在。 */
    }
  }
}

function rememberPadRoles(shortcuts) {
  const keys = shortcuts?.keys;
  if (!keys || keys["1"] !== 0x0138 || keys["2"] !== 0x022b) return false;
  keys["1"] = 0x022b;
  keys["2"] = 0x0138;
  return true;
}

export async function loadProfile(app) {
  const file = path.join(app.dataDir, "profile.json");
  try {
    const saved = JSON.parse(await readFile(file, "utf8"));
    if (saved?.keys && saved?.knob) {
      app.shortcuts = saved;
      if (rememberPadRoles(saved)) await writeFile(file, `${JSON.stringify(saved, null, 2)}\n`);
      return saved;
    }
  } catch {
    /* 没有配置时从层 6 收一次。 */
  }
  const keys = {};
  for (const name of RIGHT_CLUSTER) {
    if (name === "knob") continue;
    const index = app.indices?.[name];
    if (!Number.isInteger(index)) continue;
    keys[name] = await readWord(app, 6, index);
  }
  const knob = {};
  for (const [slot, index] of Object.entries(KNOB_SLOTS)) knob[slot] = await readWord(app, 6, index);
  app.shortcuts = { keys, knob };
  rememberPadRoles(app.shortcuts);
  await writeFile(file, `${JSON.stringify(app.shortcuts, null, 2)}\n`);
  return app.shortcuts;
}

export async function applyProfile(app) {
  if (!app.connected || !app.shortcuts) return view(app);
  for (const [name, value] of Object.entries(app.shortcuts.keys ?? {})) {
    const index = app.indices?.[name];
    if (!Number.isInteger(index) || !Number.isInteger(value)) continue;
    if ((await readWord(app, 6, index)) !== value) await writeWord(app, 6, index, value, "shortcut");
  }
  for (const [slot, index] of Object.entries(KNOB_SLOTS)) {
    const value = app.shortcuts.knob?.[slot];
    if (!Number.isInteger(value)) continue;
    if ((await readWord(app, 6, index)) !== value) await writeWord(app, 6, index, value, "shortcut");
  }
  return view(app);
}

export async function saveShortcut(app, body) {
  if (!app.connected) fail("DISCONNECTED", "键盘还没连上。");
  requireBackup(app);
  const value = encodeChord(body);
  const knobSlot = body.name === "knob-left" ? "left" : body.name === "knob-right" ? "right" : body.name === "knob-press" ? "press" : null;
  const index = knobSlot ? KNOB_SLOTS[knobSlot] : app.indices?.[body.name];
  await writeWord(app, 6, index, value, "shortcut");
  if (!app.shortcuts) app.shortcuts = { keys: {}, knob: {} };
  if (knobSlot) app.shortcuts.knob[knobSlot] = value;
  else app.shortcuts.keys[body.name] = value;
  if (app.dataDir) await writeFile(path.join(app.dataDir, "profile.json"), `${JSON.stringify(app.shortcuts, null, 2)}\n`);
  return view(app);
}

export async function assignKey(app, name, value) {
  if (!app.writeAllowed || !app.toggleVerified) fail("WRITE_BLOCKED", "Fn+Num 还没确认能退回数字层。");
  const index = app.indices?.[name];
  const word = Number(value);
  await writeWord(app, app.profile.activeLayer, index, word, "assign");
  app.layers.b2[app.profile.activeLayer][index] = word;
  return view(app);
}

export async function restoreApp(app) {
  requireBackup(app);
  await restoreAll(app);
  app.writeAllowed = false;
  app.toggleVerified = false;
  app.phase = app.latch ? "await-enter" : "no-latch";
  return view(app);
}

export function setQuestion(app, question) {
  const allowed = new Set([null, "yes-no", "skip-switch", "both"]);
  if (!allowed.has(question)) fail("UNKNOWN_QUESTION", "未知的提问类型。");
  app.question = question;
  return view(app);
}

export function reactApp(app, mode) {
  app.mode = mode;
  return { mode, color: statusColor(mode), sent: false };
}

export function sayApp(app, text) {
  return storeSay(app, text);
}

export function lightApp(app, key, color) {
  if (!RIGHT_CLUSTER.includes(key) || key === "knob") fail("KEY_OUTSIDE_CLUSTER", "灯效只允许打在右侧这组按键上。");
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) fail("INVALID_COLOR", "颜色需要是 #rrggbb。");
  app.lights[key] = color.toLowerCase();
  return { key, color: app.lights[key], sent: false };
}

export function applyLiveCursor(app, body) {
  if (typeof body?.mode === "string" && body.mode) app.pushedMode = body.mode;
  const id = body?.conversationId == null ? "" : String(body.conversationId);
  if (!id) return view(app);
  if (!Array.isArray(app.agentSlots) || app.agentSlots.length !== 3) app.agentSlots = [null, null, null];
  const phase = body.phase;
  if (phase === "clear") {
    const occupied = app.agentSlots.findIndex((slot) => slot?.id === id);
    if (occupied >= 0) app.agentSlots[occupied] = null;
    return view(app);
  }
  if (phase !== "status" && phase !== "editing" && phase !== "error") return view(app);
  const tone = ["working", "done", "waiting", "error"].includes(body.tone) ? body.tone : (phase === "error" ? "error" : "working");
  const label = String(body.label || "").slice(0, 40);
  const found = app.agentSlots.findIndex((slot) => slot?.id === id);
  if (found >= 0) {
    app.agentSlots[found].phase = phase;
    app.agentSlots[found].tone = tone;
    if (label) app.agentSlots[found].label = label;
    return view(app);
  }
  const empty = app.agentSlots.findIndex((slot) => !slot);
  if (empty < 0) return view(app);
  app.agentSlots[empty] = { id, phase, tone, label };
  return view(app);
}

export function view(app) {
  const active = app.profile ? app.layers?.b2?.[app.profile.activeLayer] ?? [] : [];
  const overlay = app.question ? decisionLights(app.question) : {};
  const preview = app.question ? {} : previewLights(app);
  const keys = RIGHT_CLUSTER.map((name) => {
    const index = app.indices?.[name];
    const code = Number.isInteger(index) ? active[index] ?? null : null;
    return {
      name,
      index: Number.isInteger(index) ? index : null,
      code,
      chord: describeChord(app.shortcuts?.keys?.[name]),
      action: actionFor(name),
      mark: markFor(app, name),
      light: overlay[name] ?? (app.question ? null : preview[name] ?? app.lights[name] ?? null),
    };
  });
  return {
    title: "VibeComposer",
    modelId: app.connected ? "air100-v3" : null,
    connected: app.connected,
    error: app.error,
    firmware: app.firmware,
    productId: app.productId,
    columns: app.profile?.columns ?? null,
    keymapKeyCount: app.profile?.keymapKeyCount ?? null,
    activeLayer: app.profile?.activeLayer ?? null,
    fnLayer: app.fnLayer,
    ledCount: app.ledCount,
    backupReady: app.backupReady,
    writeAllowed: app.writeAllowed,
    toggleVerified: app.toggleVerified,
    phase: app.phase,
    latch: app.latch ? { combo: app.latch.combo, opcode: app.latch.opcode, fnLayer: app.latch.fnLayer } : null,
    question: app.question,
    mode: app.mode,
    statusColor: safeStatus(app.mode),
    notes: app.notes.slice(-5),
    keys,
    knobChords: {
      left: describeChord(app.shortcuts?.knob?.left),
      right: describeChord(app.shortcuts?.knob?.right),
      press: describeChord(app.shortcuts?.knob?.press),
    },
    chordKeys: CHORD_KEYS,
    remaining: app.remaining,
    vocabulary: app.backupReady ? [...vocabulary(app.backup.layers.b2)] : [],
    writes: app.writes,
    hidColorWrites: false,
    numProbe: app.numProbe,
    testPhase: app.testPhase,
    testNote: app.testNote,
    cursorStep: app.cursorStep,
    summary: !app.question && app.pad
      ? [modeTitle(app.pad.mode), String(app.pad.modelId || "模型"), effortTitle(app.pad.effort), app.pad.fast === true ? "Fast 开" : "Fast 关"].join(" · ")
      : "",
    agents: (app.agentSlots || []).flatMap((slot, index) => (slot ? [`${["7", "8", "9"][index]} ${slot.label || "表态"}`] : [])),
    hidLog: app.hidLog.slice(-12),
  };
}

export async function probeNum(app) {
  const index = requireNum(app);
  const codes = {};
  const snaps = {};
  for (const layer of [4, 5, 6, 7]) codes[layer] = await readWord(app, layer, index);
  snaps[4] = await readLayer(app.transport, 0xb2, 4, app.profile.keymapKeyCount, app.sessionKey);
  snaps[6] = await readLayer(app.transport, 0xb2, 6, app.profile.keymapKeyCount, app.sessionKey);
  app.numProbe = codes;
  app.layerSnap = snaps;
  if (!app.testOriginal) app.testOriginal = { 5: codes[5], 6: codes[6] };
  app.testPhase = layer6IsEmpty(codes[6]) ? "ready" : "blocked";
  app.testNote = app.testPhase === "ready" ? "层 6 的 Num 是空的，可以写入 TG(6)。" : "层 6 的 Num 已有映射，停止，不写。";
  return view(app);
}

export async function applyCodeChords(app) {
  requireBackup(app);
  requireNum(app);
  const names = ["6", "7", "8", "9", "4", "5", "1", "2", "0", "slash", "star", "minus", "3"];
  for (const name of names) {
    const index = app.indices[name];
    const value = CODE_CHORDS[name];
    if (!Number.isInteger(index) || !Number.isInteger(value)) continue;
    const live = await readWord(app, 6, index);
    if (live === value) continue;
    if (!codeChordReplaceable(name, live)) fail("LAYER6_OCCUPIED", `${name} 上已有别的键码，没有继续改。`);
    await writeWord(app, 6, index, value, "code-chord");
  }
  const six = Number.isInteger(app.indices["6"]) ? await readWord(app, 6, app.indices["6"]) : null;
  app.testNote = `切到 Code 层后，1 循环工作模式，2 选择模型，3 切换思考档，6 是 Ctrl+Alt+/。层 6 的 6 回读为 0x${(six ?? 0).toString(16)}。数字层不变。`;
  return view(app);
}

export async function writeTg6(app) {
  requireBackup(app);
  const index = requireNum(app);
  if (!app.numProbe || !layer6IsEmpty(app.numProbe[6])) fail("LAYER6_OCCUPIED", "层 6 的 Num 不是空码或透明码。");
  await writeWord(app, 5, index, 0x5266, "test-latch");
  app.numProbe[5] = 0x5266;
  app.testPhase = "await-fn-num";
  app.testNote = "层 5 的 Num 已回读为 TG(6)。请按 Fn+Num，再点确认。";
  return view(app);
}

export async function confirmFnNum(app) {
  requireBackup(app);
  if ((app.testPhase !== "await-fn-num" && app.testPhase !== "still-base") || !app.layerSnap) fail("BAD_PHASE", "还没有写入 TG(6)。");
  const active = await readLayer(app.transport, 0xb2, 4, app.profile.keymapKeyCount, app.sessionKey);
  const entry = detectEntry(active, app.layerSnap[4], app.layerSnap[6]);
  if (entry !== "entered") {
    app.testPhase = "still-base";
    app.testNote = entry === "indistinguishable" ? "层 4 和层 6 的键表一样，回读分不出是否进入层 6。" : "回读仍是层 4，没有写入返回键。";
    return view(app);
  }
  await writeWord(app, 6, app.indices.num, 0x5204, "test-latch");
  app.testPhase = "await-num";
  app.testNote = "已进入层 6，Num 已写成 TO(4)。请再按 Num，确认回到层 4。";
  return view(app);
}

export async function confirmBack(app) {
  requireBackup(app);
  if (app.testPhase !== "await-num") fail("BAD_PHASE", "还没有写回层 4 的键。");
  const active = await readLayer(app.transport, 0xb2, 4, app.profile.keymapKeyCount, app.sessionKey);
  if (!active.every((word, index) => word === app.layerSnap[4][index])) {
    await restoreAll(app);
    app.testPhase = "restored";
    app.testNote = "没有回到层 4，已从备份恢复。";
    fail("RETURN_MISMATCH", app.testNote);
  }
  app.testPhase = "returned";
  app.testNote = "回读已回到层 4。";
  return view(app);
}

export async function tryStockLight(app) {
  if (!app.connected || !app.transport) fail("DISCONNECTED", "键盘还没连上。");
  const handle = app.geometry?.[0] === 0 ? 0 : 1;
  const current = await app.transport.request(0xd5, 17, 0, app.sessionKey, [], handle);
  if (!current || current.length !== 17 || current[0] > 21 || current[1] > 100) fail("LIGHT_UNREAD", "没有读到能用的灯效，所以没有写。");
  const file = path.join(dataDir(), "lighting-before.json");
  try {
    await readFile(file, "utf8");
  } catch {
    await writeFile(file, `${JSON.stringify({ handle, state: [...current] })}\n`);
  }
  const next = current.slice();
  next[0] = 3;
  next[1] = 60;
  next[4] = 0;
  next[6] = 255;
  next[7] = 255;
  next[8] = 255;
  const echo = await app.transport.request(0xd6, 17, 0, app.sessionKey, next, handle);
  if (!echo || echo.length !== 17 || echo[0] !== 3) fail("LIGHT_UNREAD", "键盘没有确认这盏灯。");
  await new Promise((resolve) => setTimeout(resolve, 150));
  const back = await app.transport.request(0xd5, 17, 0, app.sessionKey, [], handle);
  const applied = Boolean(back && back[0] === 3 && back[1] > 0);
  app.testNote = applied ? "整盘常亮已经打开。" : "键盘没有把灯打开。灯的总开关如果关着，按住 Fn 再按一下上方向键。";
  return view(app);
}

const GREEN = [0x21, 0xc4, 0x5a];
const RED = [0xe5, 0x48, 0x4d];
const BLUE = [0x2f, 0x6b, 0xff];
const AMBER = [0xf5, 0xa5, 0x24];
const WHITE = [0xff, 0xff, 0xff];
const ROSE = [0xe5, 0x48, 0x8d];
const PURPLE = [0xa8, 0x55, 0xf7];
const LOW = [0x3d, 0x6b, 0x8a];
const YELLOW = [0x8a, 0x73, 0x40];
const FAST_LED = 69;
const MODE_LED = 83;
const MODEL_LED = 84;
const THINK_LED = 85;
const AGENT_LEDS = [50, 51, 52];
const BLUE_LEDS = [32, 33, 34, 35, 53, 67, 68, 86, 97, 98];
const TONE_RGB = { working: BLUE, done: GREEN, waiting: AMBER, error: RED };
const CURSOR_STATE_KEY = "src.vs.platform.reactivestorage.browser.reactiveStorageServiceImpl.persistentStorage.applicationUser";
const MODE_COLORS = {
  agent: WHITE,
  plan: AMBER,
  chat: GREEN,
  ask: GREEN,
  debug: ROSE,
  multitask: PURPLE,
  spec: [0x4a, 0xa3, 0xdf],
  triage: [0xe0, 0x7a, 0x2f],
};

function led(index, rgb) {
  return [index, rgb[0], rgb[1], rgb[2]];
}

function sameRgb(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left[0] === right[0] && left[1] === right[1] && left[2] === right[2];
}

function sameLit(left, right) {
  if (!left || !right) return false;
  for (const name of ["mode", "model", "effort", "fast", "home", "end", "pgup", "pgdn"]) {
    if (!sameRgb(left[name], right[name])) return false;
  }
  const next = right.slots ?? [];
  const prev = left.slots ?? [];
  if (prev.length !== next.length) return false;
  for (let place = 0; place < next.length; place += 1) {
    if (prev[place]?.index !== next[place]?.index || !sameRgb(prev[place]?.rgb, next[place]?.rgb)) return false;
  }
  return true;
}

function modeColor(mode) {
  return MODE_COLORS[String(mode ?? "").toLowerCase()] ?? YELLOW;
}

function effortColor(effort) {
  const name = String(effort ?? "").toLowerCase().replaceAll("_", "").replaceAll("-", "").replaceAll(" ", "");
  if (name === "medium" || name === "med") return BLUE;
  if (name === "high") return AMBER;
  if (name === "xhigh" || name === "extrahigh" || name === "max") return RED;
  return LOW;
}

function modelColor(modelId) {
  const name = String(modelId ?? "").toLowerCase();
  if (name.includes("grok")) return [0xc4, 0xa3, 0x5a];
  if (name.includes("composer")) return GREEN;
  if (name.includes("claude")) return [0xd4, 0x8a, 0x5a];
  if (name.includes("gemini")) return [0x4a, 0xa3, 0xdf];
  if (name.includes("gpt") || /^o\d/.test(name)) return BLUE;
  return YELLOW;
}

function padColors(pad) {
  return {
    mode: modeColor(pad?.mode),
    model: modelColor(pad?.modelId),
    effort: effortColor(pad?.effort),
    fast: pad?.fast === true ? GREEN : RED,
  };
}

function scaleRgb(rgb, ratio) {
  if (ratio === 1) return rgb.slice();
  return rgb.map((part) => Math.round(part * ratio));
}

function rgbHex(rgb) {
  if (!rgb || rgb.every((part) => part === 0)) return null;
  return `#${rgb.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

function keyLights(app, pad) {
  const colors = padColors(pad);
  const editing = (app.agentSlots || []).some((slot) => slot?.phase === "editing");
  const dim = editing ? 1 : 0.25;
  return {
    mode: scaleRgb(colors.mode, dim),
    model: scaleRgb(colors.model, dim),
    effort: scaleRgb(colors.effort, dim),
    fast: colors.fast.slice(),
    home: scaleRgb(GREEN, 0.5),
    end: scaleRgb(RED, 0.5),
    pgup: scaleRgb(GREEN, 0.5),
    pgdn: scaleRgb(RED, 0.5),
    slots: AGENT_LEDS.map((index, place) => {
      const slot = app.agentSlots?.[place];
      if (!slot) return { index, rgb: [0, 0, 0] };
      const color = TONE_RGB[slot.tone] || (slot.phase === "error" ? RED : BLUE);
      return { index, rgb: scaleRgb(color, slot.phase === "editing" ? 1 : 0.25) };
    }),
  };
}

function recordsFromLit(lit) {
  return [
    led(14, lit.home),
    led(15, lit.end),
    led(16, lit.pgup),
    led(17, lit.pgdn),
    ...BLUE_LEDS.map((index) => led(index, BLUE)),
    led(MODE_LED, lit.mode),
    led(MODEL_LED, lit.model),
    led(THINK_LED, lit.effort),
    led(FAST_LED, lit.fast),
    ...lit.slots.map((slot) => led(slot.index, slot.rgb)),
  ];
}

function modeTitle(mode) {
  const name = String(mode ?? "").toLowerCase();
  const names = { agent: "Agent", plan: "Plan", chat: "Ask", ask: "Ask", debug: "Debug", multitask: "Multitask", spec: "Spec", triage: "Triage" };
  return names[name] || (name ? name : "模式");
}

function effortTitle(effort) {
  const name = String(effort ?? "").toLowerCase().replaceAll("_", "").replaceAll("-", "").replaceAll(" ", "");
  if (name === "medium" || name === "med") return "中";
  if (name === "high") return "高";
  if (name === "xhigh" || name === "extrahigh" || name === "max") return "更高";
  return "低";
}

function modelTitle(modelId) {
  const raw = String(modelId ?? "").trim();
  const name = raw.toLowerCase();
  if (name.includes("grok")) return "Grok";
  if (name.includes("composer")) return "Composer";
  if (name.includes("claude")) return "Claude";
  if (name.includes("gemini")) return "Gemini";
  if (name.includes("gpt") || /^o\d/.test(name)) return "GPT";
  return raw ? raw.slice(0, 10) : "模型";
}

function previewLights(app) {
  const lights = {};
  if (app.pad) {
    const colors = padColors(app.pad);
    lights["1"] = rgbHex(colors.mode);
    lights["2"] = rgbHex(colors.model);
    lights["3"] = rgbHex(colors.effort);
    lights["6"] = rgbHex(colors.fast);
    lights.home = rgbHex(GREEN);
    lights.end = rgbHex(RED);
    lights.pgup = rgbHex(GREEN);
    lights.pgdn = rgbHex(RED);
  }
  (app.agentSlots || []).forEach((slot, place) => {
    if (!slot) return;
    const color = TONE_RGB[slot.tone] || (slot.phase === "error" ? RED : BLUE);
    const hex = rgbHex(color);
    if (hex) lights[["7", "8", "9"][place]] = hex;
  });
  return lights;
}

function markFor(app, name) {
  const decision = { home: "Yes", end: "No", pgup: "Switch", pgdn: "Skip" };
  if (app.question) return decisionLights(app.question)[name] ? decision[name] : null;
  if (!app.pad) return null;
  if (name === "1") return modeTitle(app.pad.mode);
  if (name === "2") return modelTitle(app.pad.modelId);
  if (name === "3") return effortTitle(app.pad.effort);
  if (name === "6") return app.pad.fast === true ? "Fast 开" : "Fast 关";
  if (decision[name]) return decision[name];
  const place = { 7: 0, 8: 1, 9: 2 }[name];
  if (place == null || !app.agentSlots?.[place]) return null;
  return app.agentSlots[place].label || "表态";
}

function followSignature(app, pad) {
  const slots = (app.agentSlots || []).map((slot) => (slot ? `${slot.id}:${slot.phase}:${slot.tone}` : "")).join(",");
  return `${pad?.mode ?? ""}|${pad?.modelId ?? ""}|${pad?.effort ?? ""}|${pad?.fast === true}|${slots}`;
}

const MODE_CYCLE = ["agent", "plan", "debug", "multitask", "chat"];

export function stepMode(mode) {
  const name = typeof mode === "string" ? mode.toLowerCase() : "";
  const index = MODE_CYCLE.indexOf(name);
  if (index < 0) return null;
  return MODE_CYCLE[(index + 1) % MODE_CYCLE.length];
}

export function stepPushedMode(app) {
  const next = stepMode(currentPad(app).mode);
  if (!next) return null;
  app.pushedMode = next;
  return next;
}

function currentPad(app) {
  let read = null;
  try {
    const live = typeof app.readPad === "function" ? app.readPad() : readCursorPad();
    if (live && typeof live === "object") {
      read = {
        mode: typeof live.mode === "string" && live.mode ? live.mode : null,
        modelId: typeof live.modelId === "string" ? live.modelId : null,
        effort: typeof live.effort === "string" ? live.effort : null,
        fast: live.fast === true,
      };
    }
  } catch {
    read = null;
  }
  if (!read) {
    const kept = app.pad ?? { mode: null, modelId: null, effort: null, fast: app.fastOn === true };
    if (typeof app.pushedMode === "string" && app.pushedMode) return { ...kept, mode: app.pushedMode };
    return kept;
  }
  const dbMode = read.mode == null ? null : read.mode.toLowerCase();
  if (app.lastDbMode !== undefined && dbMode !== app.lastDbMode) app.pushedMode = null;
  app.lastDbMode = dbMode;
  app.fastOn = read.fast;
  if (typeof app.pushedMode === "string" && app.pushedMode) {
    const pad = { ...read, mode: app.pushedMode };
    app.pad = pad;
    return pad;
  }
  app.pad = read;
  return read;
}

export function readCursorFast() {
  return readCursorPad()?.fast ?? null;
}

export function readCursorPad() {
  const root = process.env.APPDATA;
  if (!root) return null;
  const file = path.join(root, "Cursor", "User", "globalStorage", "state.vscdb");
  try {
    statSync(file);
  } catch {
    return null;
  }
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: 1000 });
    const row = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get(CURSOR_STATE_KEY);
    const selected = row && typeof row.value === "string"
      ? JSON.parse(row.value)?.aiSettings?.modelConfig?.composer?.selectedModels
      : null;
    const model = Array.isArray(selected) ? selected[0] : null;
    const parameters = Array.isArray(model?.parameters) ? model.parameters : [];
    const fast = parameters.find((item) => item?.id === "fast");
    const effort = parameters.find((item) => item?.id === "reasoning_effort");
    let mode = null;
    try {
      const header = db.prepare("SELECT value FROM composerHeaders WHERE isArchived = 0 AND isSubagent = 0 ORDER BY recency DESC LIMIT 1").get();
      const text = typeof header?.value === "string" ? header.value : null;
      mode = text ? JSON.parse(text).unifiedMode ?? null : null;
    } catch {
      mode = null;
    }
    return {
      mode: typeof mode === "string" ? mode : null,
      modelId: typeof model?.modelId === "string" ? model.modelId : null,
      effort: typeof effort?.value === "string" ? effort.value : null,
      fast: fast ? fast.value === "true" : false,
    };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

async function sendLedRecords(app, records) {
  const bytes = records.flat();
  for (let offset = 0; offset < bytes.length; offset += 52) {
    const chunk = bytes.slice(offset, offset + 52);
    await app.transport.request(0xd8, chunk.length, 0, app.sessionKey, chunk, 0);
  }
}

function lightHandle(app) {
  return app.geometry?.[0] === 0 ? 0 : 1;
}

async function readLight(app) {
  const current = await app.transport.request(0xd5, 17, 0, app.sessionKey, [], lightHandle(app));
  if (!current || current.length !== 17) return null;
  return Array.from(current);
}

export async function syncCursorLight(app, inCursor) {
  if (!app.connected || !app.transport) return view(app);
  app.cursorWanted = inCursor;
  if (app.lightBusy) {
    app.lightAgain = true;
    return view(app);
  }
  app.lightBusy = true;
  try {
    do {
      app.lightAgain = false;
      await followOnce(app, app.cursorWanted);
    } while (app.lightAgain);
  } catch {
    /* 灯写不上时，键位会话照常留下。 */
  } finally {
    app.lightBusy = false;
  }
  return view(app);
}

function validBase(state) {
  return Array.isArray(state) && state.length === 17 && state[0] >= 1 && state[0] <= 20;
}

async function readSavedBase(app) {
  const dir = app.dataDir || dataDir();
  try {
    const saved = JSON.parse(await readFile(path.join(dir, "lighting-before.json"), "utf8"));
    return validBase(saved?.state) ? saved.state.slice() : null;
  } catch {
    return null;
  }
}

async function rememberBase(app) {
  if (validBase(app.baseLight)) return;
  let current = null;
  try {
    current = await readLight(app);
  } catch {
    current = null;
  }
  if (validBase(current)) {
    app.baseLight = current.slice();
    return;
  }
  const saved = await readSavedBase(app);
  if (validBase(saved)) app.baseLight = saved;
}

async function restoreBase(app) {
  await rememberBase(app);
  if (!validBase(app.baseLight)) return false;
  app.fastLit = null;
  app.padLit = null;
  app.codingFailedMode = null;
  await app.transport.request(0xd6, 17, 0, app.sessionKey, app.baseLight, lightHandle(app));
  await new Promise((resolve) => setTimeout(resolve, 150));
  let back = null;
  try {
    back = await readLight(app);
  } catch {
    back = null;
  }
  const ok = Boolean(back && back[0] === app.baseLight[0]);
  app.testNote = ok ? "已回到键盘自己的灯效。" : "灯效没有写回去。";
  return ok;
}

async function followOnce(app, inCursor) {
  if (inCursor) {
    if (app.lightFollow === true) {
      await followWhileCursor(app);
      return;
    }
    await rememberBase(app);
    app.lightFollow = true;
    await paintCoding(app);
    return;
  }
  let current = null;
  try {
    current = await readLight(app);
  } catch {
    current = null;
  }
  if (!current) {
    if (app.lightFollow === true && await restoreBase(app)) app.lightFollow = false;
    return;
  }
  if (validBase(current)) {
    app.baseLight = current.slice();
    app.lightFollow = false;
    return;
  }
  if (current[0] !== 21 && app.lightFollow === false) return;
  if (await restoreBase(app)) app.lightFollow = false;
}

async function followWhileCursor(app) {
  const pad = currentPad(app);
  const lit = keyLights(app, pad);
  const signature = followSignature(app, pad);
  let effect = null;
  try {
    effect = await readLight(app);
  } catch {
    effect = null;
  }
  const onCoding = effect?.[0] === 21;
  if ((onCoding || effect == null) && sameLit(app.padLit, lit)) {
    if (onCoding) app.codingFailedMode = null;
    return;
  }
  if (app.codingFailedMode === signature) return;
  if (effect && effect[0] >= 1 && effect[0] <= 20) app.baseLight = effect.slice();
  await paintCoding(app);
}

async function paintCoding(app) {
  const signature = followSignature(app, currentPad(app));
  const before = app.padLit;
  await tryKeyLights(app);
  if (app.padLit && app.padLit !== before) app.codingFailedMode = null;
  else app.codingFailedMode = signature;
}

export async function restoreStockLight(app) {
  if (!app.connected || !app.transport) fail("DISCONNECTED", "键盘还没连上。");
  const handle = app.geometry?.[0] === 0 ? 0 : 1;
  const current = await app.transport.request(0xd5, 17, 0, app.sessionKey, [], handle);
  if (!current || current.length !== 17) fail("LIGHT_UNREAD", "没有读到灯效。");
  const reactive = current[0] === 11 || current[0] === 12 || current[0] === 13;
  if (current[0] >= 1 && current[0] <= 20 && !reactive && (current[1] > 0 || current[10] > 0)) {
    app.testNote = "灯还在原来的 20 种灯效里，没有改。";
    return view(app);
  }
  let saved = null;
  try {
    saved = JSON.parse(await readFile(path.join(dataDir(), "lighting-before.json"), "utf8"));
  } catch {
    saved = null;
  }
  const stock = Array.isArray(saved?.state) && saved.state.length === 17 && saved.state[0] >= 1 && saved.state[0] <= 20
    ? saved.state.slice()
    : [3, 100, 2, 0, 0, 0, 0, 219, 255, 4, 100, 0, 0, 0, 0, 128, 0];
  if (current[0] === 0 || current[0] > 20 || reactive) stock[0] = 3;
  await app.transport.request(0xd6, 17, 0, app.sessionKey, stock, handle);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const back = await app.transport.request(0xd5, 17, 0, app.sessionKey, [], handle);
  app.testNote = back && back[0] >= 1 && back[0] <= 20 && (back[1] > 0 || back[10] > 0)
    ? "灯已经回到原来的整盘灯效，键盘上的切换又能用了。"
    : "灯效没有写回去。";
  return view(app);
}

export async function tryKeyLights(app) {
  if (!app.connected || !app.transport) fail("DISCONNECTED", "键盘还没连上。");
  const handle = app.geometry?.[0] === 0 ? 0 : 1;
  const current = await app.transport.request(0xd5, 17, 0, app.sessionKey, [], handle);
  if (!current || current.length !== 17 || current[1] > 100) fail("LIGHT_UNREAD", "没有读到能用的灯效，所以没有写。");
  const next = current.slice();
  next[0] = 21;
  next[4] = 0;
  if (next[1] < 60) next[1] = 80;
  try {
    await app.transport.request(0xd6, 17, 0, app.sessionKey, next, handle);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const mode = await app.transport.request(0xd5, 17, 0, app.sessionKey, [], handle);
    if (!mode || mode[0] !== 21) throw new Error("mode");
    const pad = currentPad(app);
    const lit = keyLights(app, pad);
    await sendLedRecords(app, Array.from({ length: 99 }, (_, index) => [index, 0, 0, 0]));
    await sendLedRecords(app, recordsFromLit(lit));
    await new Promise((resolve) => setTimeout(resolve, 80));
    const sample = await app.transport.request(0xd2, 12, 42, app.sessionKey, [], 0);
    const home = sample && sample[0] === lit.home[0] && sample[1] === lit.home[1] && sample[2] === lit.home[2];
    const end = sample && sample[3] === lit.end[0] && sample[4] === lit.end[1] && sample[5] === lit.end[2];
    if (!home || !end) throw new Error("color");
    app.padLit = lit;
    app.fastLit = sameRgb(lit.fast, GREEN);
  } catch {
    await app.transport.request(0xd6, 17, 0, app.sessionKey, current, handle).catch(() => {});
    app.testNote = "逐键颜色没有点上，已改回刚才的整盘灯。";
    return view(app);
  }
  app.testNote = "字母键灭了。1 跟着工作模式变色，2 跟着模型变色，3 跟着思考档变色，6 跟着 Fast。";
  return view(app);
}

export function advanceCursorTest(app) {
  app.cursorStep = (app.cursorStep + 1) % CURSOR_STEPS.length;
  const step = CURSOR_STEPS[app.cursorStep];
  app.mode = step.mode;
  app.question = step.question;
  app.testNote = step.label;
  return view(app);
}

async function confirmRemaining(app) {
  const targets = remainingTargets(app.indices);
  for (const target of targets) {
    if (!target.reason.startsWith("KEEP_") || !Number.isInteger(target.index)) continue;
    const live = await readWord(app, app.profile.activeLayer, target.index);
    const expected = app.backup.layers.b2[app.profile.activeLayer][target.index];
    if (live !== expected) {
      await restoreAll(app);
      app.writeAllowed = false;
      app.toggleVerified = false;
      app.phase = "stuck";
      fail("READBACK_MISMATCH", "保留键和备份不一致，已恢复并关闭写入。");
    }
  }
  return targets;
}

async function restoreAll(app) {
  if (app.restoring) return;
  app.restoring = true;
  try {
    for (const [layer, words] of Object.entries(app.backup.layers.b2)) {
      for (let index = 0; index < words.length; index += 1) {
        const live = await readWord(app, Number(layer), index);
        if (live === words[index]) continue;
        await writeWord(app, Number(layer), index, words[index], "restore");
        if (app.layers?.b2?.[layer]) app.layers.b2[layer][index] = words[index];
      }
    }
    if (Number.isInteger(app.testOriginal?.[6]) && Number.isInteger(app.indices?.num)) {
      const live = await readWord(app, 6, app.indices.num);
      if (live !== app.testOriginal[6]) await writeWord(app, 6, app.indices.num, app.testOriginal[6], "test-restore");
    }
  } finally {
    app.restoring = false;
  }
}

async function writeWord(app, layer, index, value, mode) {
  if (mode === "assign") assertAssign({ backupLayers: app.backup.layers.b2, indices: app.indices, index, value });
  else if (mode === "code-chord") assertCodeChord({ index, indices: app.indices, layer, value });
  else if (mode === "shortcut") assertShortcut({ layer, index, indices: app.indices });
  else if (mode === "test-latch") assertTestLatch({ index, numIndex: app.indices.num, layer, value });
  else if (mode === "test-restore") {
    if (layer !== 6 || index !== app.indices.num || value !== app.testOriginal?.[6]) fail("RESTORE_MISMATCH", "测试恢复只能写回层 6 原来的 Num。");
  } else assertRestore({ backupLayers: app.backup.layers.b2, layer, index, value });
  const address = keyAddress(layer, index, app.profile.keymapKeyCount);
  const payload = [(value >> 8) & 255, value & 255];
  await app.transport.request(0xb3, 2, address, app.sessionKey, payload);
  app.writes += 1;
  const seen = await readWord(app, layer, index);
  if (seen !== value) {
    app.writeAllowed = false;
    app.toggleVerified = false;
    if (!app.restoring) await restoreAll(app);
    fail("READBACK_MISMATCH", "回读和写入不一致，已恢复备份并关闭写入。");
  }
}

async function readWord(app, layer, index) {
  const address = keyAddress(layer, index, app.profile.keymapKeyCount);
  const bytes = await app.transport.request(0xb2, 2, address, app.sessionKey);
  if (!bytes || bytes.length !== 2) fail("LAYER_UNREAD", "单键回读不完整。");
  return (bytes[0] << 8) | bytes[1];
}

function requireBackup(app) {
  if (!app.backupReady || !app.backup?.layers?.b2) fail("BACKUP_REQUIRED", "还没有原厂备份，不能写入。");
}

function actionFor(name) {
  if (NAVIGATION_KEYS.includes(name)) return "navigation";
  if (name === "num") return "layer";
  if (name === "knob") return "knob";
  return CODE_ACTIONS[name]?.action ?? null;
}

function safeStatus(mode) {
  try {
    return statusColor(mode);
  } catch {
    return statusColor("idle");
  }
}

function requireNum(app) {
  if (!app.connected || !Number.isInteger(app.indices?.num)) fail("NUM_UNMATCHED", "还没有对上 Num 的下标。");
  return app.indices.num;
}

function attachLog(app, transport) {
  if (transport.logged) return;
  const request = transport.request.bind(transport);
  const identify = transport.identify.bind(transport);
  transport.request = async (command, length, address, key, payload = [], handle = 0) => {
    const entry = { at: Date.now(), command: command.toString(16), address, out: [...payload] };
    try {
      const result = await request(command, length, address, key, payload, handle);
      entry.in = result ? [...result].slice(0, 8) : [];
      app.hidLog.push(entry);
      if (app.hidLog.length > 40) app.hidLog.shift();
      return result;
    } catch (error) {
      entry.error = error.code ?? error.message;
      app.hidLog.push(entry);
      throw error;
    }
  };
  transport.identify = async () => {
    const found = await identify();
    app.hidLog.push({ at: Date.now(), command: "a1", address: 0, out: [], in: [found.firmware] });
    return found;
  };
  transport.logged = true;
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}
