import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { advanceCursorTest, applyCodeChords, applyLiveCursor, applyProfile, confirmBack, confirmFnNum, connectApp, createApp, dropKeyboard, lightApp, loadProfile, probeNum, saveShortcut, stepMode, syncCursorLight, view, writeTg6 } from "../src/app.mjs";
import { chordPress } from "../src/foreground.mjs";
import { describeChord, encodeChord } from "../src/chords.mjs";
import { saveRead } from "../src/backup.mjs";
import { discoverLatch } from "../src/latch.mjs";
import { matchCluster } from "../src/match.mjs";
import { inspectGeometry, modelForKeyCount } from "../src/profile.mjs";
import { handleMcp } from "../src/mcp.mjs";
import { dispatch, handleForeground, sendPipe, start } from "../src/server.mjs";
import { frame } from "../src/s4.mjs";
import { remainingTargets } from "../src/targets.mjs";

const device = { vendorId: 0x19f5, productId: 0x102d };

test("Air100 geometry is 18 columns and 110 keys", () => {
  const profile = inspectGeometry([1, 8, 4, 6, 18, 130, 207, 207]);
  assert.equal(profile.modelId, "air100-v3");
  assert.equal(profile.columns, 18);
  assert.equal(profile.activeLayer, 4);
  assert.equal(profile.keymapKeyCount, 110);
  assert.equal(modelForKeyCount(110), "air100-v3");
  assert.throws(() => inspectGeometry([1, 8, 4, 6, 16, 130, 0, 0]), { code: "GEOMETRY" });
  assert.throws(() => modelForKeyCount(84), { code: "NOT_AIR100" });
  assert.throws(() => modelForKeyCount(80), { code: "NOT_AIR100" });
});

test("a single-key frame can address the numpad and still rejects lighting writes", () => {
  const bytes = frame(0xb3, 2, 1080, 0, [0x7e, 0x07]);
  assert.equal(bytes[1], 0xb3);
  assert.equal(bytes[5], 1080 & 255);
  const stock = frame(0xd6, 17, 0, 0, [3, 50, 2, 0, 0, 0, 255, 255, 255, 2, 50, 0, 0, 0, 255, 255, 255], 1);
  assert.equal(stock[1], 0xd6);
  assert.equal(stock[7], 1);
  assert.equal(stock[8], 3);
  const oneKey = frame(0xd8, 4, 0, 0, [14, 0x21, 0xc4, 0x5a], 0);
  assert.equal(oneKey[1], 0xd8);
  assert.equal(oneKey[8], 14);
  assert.throws(() => frame(0xd8, 4, 0, 0, [99, 0, 0, 0], 0), { code: "WRITE_BLOCKED" });
  assert.throws(() => frame(0xd6, 1, 0, 0), { code: "WRITE_BLOCKED" });
  assert.throws(() => frame(0xd8, 1, 0, 0), { code: "WRITE_BLOCKED" });
  assert.throws(() => frame(0xb3, 2, 1, 0, [0, 1]), { code: "INVALID_FRAME" });
});

test("numpad Del follows the key under 3, not the main Delete", () => {
  const words = Array.from({ length: 110 }, (_, index) => 0x3000 + index);
  words[13] = 0x4c;
  words[104] = 0x62;
  words[87] = 0x5b;
  words[105] = 0x63;
  const indices = matchCluster(words);
  assert.equal(indices.del, 105);
  assert.equal(indices[0], 104);
  assert.equal(indices[3], 87);
});

test("Fn+Num is discovered only from a non-plain code already on the Fn layer", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const transport = memory(latching());
  const app = createApp();
  const state = await connectApp(app, transport, device, dir);
  assert.equal(state.backupReady, true);
  assert.equal(state.latch.opcode, 0x7e07);
  assert.equal(state.phase, "await-enter");
  assert.equal(state.writes, 0);
  assert.equal(state.keys.find((key) => key.name === "num").index, 20);
  const plain = latching();
  plain.b2[5][20] = 0x53;
  assert.equal(discoverLatch(plain.b2, { num: 20 }, 5), null);
});

test("layer confirmation stays closed until the number layer is back", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const transport = memory(latching());
  const app = createApp();
  await connectApp(app, transport, device, dir);
  const blocked = await dispatch(app, "/api/keys/apply", { name: "home", value: 0x53 });
  assert.equal(blocked.status, 400);
  await dispatch(app, "/api/layers/confirm", { result: "entered" });
  const ready = await dispatch(app, "/api/layers/confirm", { result: "returned" });
  const body = ready.body;
  assert.equal(body.writeAllowed, true);
  assert.equal(body.remaining.find((item) => item.name === "7").reason, "CODE_CHORD");
  assert.equal(body.remaining.some((item) => item.reason === "CHORD_UNVERIFIED"), true);
  assert.equal(body.remaining.every((item) => item.write === false), true);
  const applied = await dispatch(app, "/api/keys/apply", { name: "home", value: 0x53 });
  assert.equal(applied.status, 200);
  const invented = await dispatch(app, "/api/keys/apply", { name: "home", value: 0x010e });
  assert.equal(invented.status, 400);
});

test("a failed readback restores the backup and closes writes", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const transport = memory(latching());
  const app = createApp();
  await connectApp(app, transport, device, dir);
  await appConfirm(app);
  let armed = false;
  const base = transport.request;
  transport.request = async (...args) => {
    if (args[0] === 0xb3) armed = true;
    const result = await base(...args);
    if (armed && args[0] === 0xb2) {
      armed = false;
      return [0, 1];
    }
    return result;
  };
  await assert.rejects(appAssign(app), { code: "READBACK_MISMATCH" });
  assert.equal(app.writeAllowed, false);
  assert.equal(transport.b2[4][21], 0x4a);
});

test("questions only light the right cluster inside the process", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, memory(latching()), device, dir);
  const asked = await dispatch(app, "/api/question", { question: "yes-no" });
  const state = asked.body;
  assert.equal(state.keys.find((key) => key.name === "home").light, "#21c45a");
  assert.equal(state.keys.find((key) => key.name === "pgup").light, null);
  assert.equal(state.hidColorWrites, false);
  const denied = handleMcp(app, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "ccon_light", arguments: { key: "f1", color: "#ffffff" } } }, {
    light: (key, color) => lightApp(app, key, color),
  });
  assert.equal(denied.error.code, "KEY_OUTSIDE_CLUSTER");
  assert.throws(() => lightApp(app, "knob", "#ffffff"), { code: "KEY_OUTSIDE_CLUSTER" });
});

test("the first keymap backup is kept", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const snapshot = { productId: 0x102d, keymapKeyCount: 110, activeLayer: 4, layers: { b2: { 4: [1] } } };
  await saveRead(dir, snapshot);
  await saveRead(dir, { ...snapshot, firmware: "changed" });
  const original = JSON.parse(await readFile(path.join(dir, "original-keymap.json"), "utf8"));
  assert.equal(original.firmware, undefined);
});

test("a second launch closes the old window and backend", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const first = await start({ dir, stopLegacy: false, connect: false });
  try {
    const script = `import { start } from "./src/server.mjs"; const second = await start({ dir: ${JSON.stringify(dir)}, stopLegacy: false, connect: false }); console.log(JSON.stringify({ focused: second.focused, pid: process.pid })); await second.close();`;
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], { cwd: path.resolve(import.meta.dirname, "..") });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(result.status, 0, result.stderr);
    const second = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(second.focused, false);
    assert.notEqual(second.pid, process.pid);
    await assert.rejects(sendPipe(first.pipe, { conversationId: "gone" }));
  } finally {
    await first.close();
  }
});

test("Num on layer 6 must be empty before TG(6), and TO(4) waits for a readback", async () => {
  const banks = upperLayers(latching(), 1);
  const transport = memory(banks);
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, transport, device, dir);
  const probed = await probeNum(app);
  assert.equal(probed.testPhase, "ready");
  assert.equal(probed.numProbe[6], 1);
  assert.equal(probed.hidLog.some((entry) => entry.command === "b2"), true);
  assert.equal((await writeTg6(app)).testPhase, "await-fn-num");
  assert.equal(transport.b2[5][20], 0x5266);
  assert.equal((await confirmFnNum(app)).testPhase, "still-base");
  assert.equal(transport.b2[6][20], 1);
  transport.presentLayer6 = true;
  assert.equal((await confirmFnNum(app)).testPhase, "await-num");
  assert.equal(transport.b2[6][20], 0x5204);
  transport.presentLayer6 = false;
  assert.equal((await confirmBack(app)).testPhase, "returned");
  const before = app.writes;
  assert.equal(advanceCursorTest(app).mode, "idle");
  assert.equal(advanceCursorTest(app).mode, "thinking");
  let cursor = app;
  for (let step = 0; step < 4; step += 1) cursor = advanceCursorTest(app);
  assert.equal(cursor.question, "yes-no");
  assert.equal(cursor.keys.find((key) => key.name === "home").light, "#21c45a");
  assert.equal(app.writes, before);
});

test("an occupied layer 6 blocks the latch write", async () => {
  const banks = upperLayers(latching(), 0x53);
  const transport = memory(banks);
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, transport, device, dir);
  assert.equal((await probeNum(app)).testPhase, "blocked");
  await assert.rejects(writeTg6(app), { code: "LAYER6_OCCUPIED" });
  assert.equal(transport.b2[5][20], 0x7e07);
});

test("verified shortcuts land only on the empty code layer", async () => {
  const banks = upperLayers(latching(), 1);
  const transport = memory(banks);
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, transport, device, dir);
  const view = await applyCodeChords(app);
  assert.equal(transport.b2[6][37], 0x010e);
  assert.equal(transport.b2[6][38], 0x010f);
  assert.equal(transport.b2[6][39], 0x010c);
  assert.equal(transport.b2[6][36], 0x0538);
  assert.equal(transport.b2[6][33], 0x0338);
  assert.equal(transport.b2[4][33], 0x5b);
  assert.equal(transport.b2[4][37], 0x5f);
  assert.equal(transport.b2[6][26], 0x0137);
  assert.equal(transport.b2[6][27], 0x0138);
  assert.equal(transport.b2[6][28], 0x29);
  assert.equal(transport.b2[4][26], 0x54);
  assert.match(view.testNote, /工作模式/);
});

test("keypad operator characters on the code layer become functions", async () => {
  const banks = upperLayers(latching(), 1);
  banks.b2[6][26] = 0x54;
  banks.b2[6][27] = 0x55;
  banks.b2[6][28] = 0x56;
  banks.b2[6][82] = 0x38;
  const transport = memory(banks);
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, transport, device, dir);
  await applyCodeChords(app);
  assert.equal(transport.b2[6][26], 0x0137);
  assert.equal(transport.b2[6][27], 0x0138);
  assert.equal(transport.b2[6][28], 0x29);
  assert.equal(transport.b2[4][26], 0x54);
  assert.equal(transport.b2[4][27], 0x55);
  assert.equal(transport.b2[4][28], 0x56);
  assert.equal(transport.b2[6][82], 0x38);
});

test("1 and 2 replace their old shortcuts with agent mode and model", async () => {
  const banks = upperLayers(latching(), 1);
  banks.b2[6][31] = 0x0113;
  banks.b2[6][32] = 0x0609;
  banks.b2[6][33] = 0x68;
  const transport = memory(banks);
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, transport, device, dir);
  await applyCodeChords(app);
  assert.equal(transport.b2[6][31], 0x022b);
  assert.equal(transport.b2[6][32], 0x0138);
  assert.equal(transport.b2[6][33], 0x0338);
  assert.equal(transport.b2[4][31], 0x59);
  assert.equal(transport.b2[4][32], 0x5a);
  assert.equal(transport.b2[4][33], 0x5b);
});

test("key 6 replaces the old terminal chord and leaves layer 4", async () => {
  const banks = upperLayers(latching(), 1);
  banks.b2[6][36] = 0x0135;
  const transport = memory(banks);
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, transport, device, dir);
  await applyCodeChords(app);
  assert.equal(transport.b2[6][36], 0x0538);
  assert.equal(transport.b2[4][36], 0x5e);
  assert.equal(transport.b2[4][31], 0x59);
  assert.equal(transport.b2[4][32], 0x5a);
  assert.equal(transport.b2[4][33], 0x5b);
});

test("an unknown code on key 6 is left alone", async () => {
  const banks = upperLayers(latching(), 1);
  banks.b2[6][36] = 0x2222;
  const transport = memory(banks);
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, transport, device, dir);
  await assert.rejects(applyCodeChords(app), { code: "LAYER6_OCCUPIED" });
  assert.equal(transport.b2[6][36], 0x2222);
  assert.equal(transport.b2[4][36], 0x5e);
});

test("an unknown code on slash is left alone", async () => {
  const banks = upperLayers(latching(), 1);
  banks.b2[6][26] = 0x1111;
  const transport = memory(banks);
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const app = createApp();
  await connectApp(app, transport, device, dir);
  await assert.rejects(applyCodeChords(app), { code: "LAYER6_OCCUPIED" });
  assert.equal(transport.b2[6][26], 0x1111);
  assert.equal(transport.b2[4][26], 0x54);
});

test("coding lights follow mode, model, thinking, and Fast", async () => {
  const board = lightBoard(5);
  const app = createApp();
  app.connected = true;
  app.transport = board;
  app.geometry = [1];
  app.sessionKey = 1;
  const pad = { mode: "agent", modelId: "grok-4.7", effort: "low", fast: false };
  app.readPad = () => pad;
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#ffffff", 0.25));
  assert.equal(ledColor(board, 84), scaled("#c4a35a", 0.25));
  assert.equal(ledColor(board, 85), scaled("#3d6b8a", 0.25));
  assert.equal(ledColor(board, 69), "#e5484d");
  assert.equal(ledColor(board, 68), "#2f6bff");
  assert.equal(ledColor(board, 14), scaled("#21c45a", 0.5));
  assert.equal(ledColor(board, 15), scaled("#e5484d", 0.5));
  assert.equal(ledColor(board, 50), "#000000");
  const effectWrites = board.writes.length;
  const ledWrites = board.ledWrites.length;
  await syncCursorLight(app, true);
  assert.equal(board.writes.length, effectWrites);
  assert.equal(board.ledWrites.length, ledWrites);
  pad.mode = "chat";
  pad.effort = "high";
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#21c45a", 0.25));
  assert.equal(ledColor(board, 85), scaled("#f5a524", 0.25));
  assert.equal(ledColor(board, 84), scaled("#c4a35a", 0.25));
  pad.effort = "xhigh";
  pad.fast = true;
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 85), scaled("#e5484d", 0.25));
  assert.equal(ledColor(board, 69), "#21c45a");
  assert.equal(ledColor(board, 83), scaled("#21c45a", 0.25));
  pad.mode = "plan";
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#f5a524", 0.25));
  pad.mode = "debug";
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#e5488d", 0.25));
  pad.mode = "multitask";
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#a855f7", 0.25));
});

test("a mode change while the coding light is missing still updates key 1", async () => {
  const board = lightBoard(5);
  const app = createApp();
  app.connected = true;
  app.transport = board;
  app.geometry = [1];
  app.sessionKey = 1;
  const pad = { mode: "agent", modelId: "grok-4.7", effort: "low", fast: false };
  app.readPad = () => pad;
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#ffffff", 0.25));
  app.padLit = null;
  pad.mode = "plan";
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#f5a524", 0.25));
});

test("a mode change during a light write is painted afterwards", async () => {
  const board = lightBoard(5);
  const app = createApp();
  app.connected = true;
  app.transport = board;
  app.geometry = [1];
  app.sessionKey = 1;
  const pad = { mode: "agent", modelId: "grok-4.7", effort: "low", fast: false };
  app.readPad = () => pad;
  const original = board.request.bind(board);
  board.request = async (...args) => {
    if (args[0] === 0xd8 && !board.release) {
      await new Promise((resolve) => { board.release = resolve; });
    }
    return original(...args);
  };
  const pending = syncCursorLight(app, true);
  for (let i = 0; i < 50 && !board.release; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  pad.mode = "plan";
  await syncCursorLight(app, true);
  board.release();
  await pending;
  assert.equal(ledColor(board, 83), scaled("#f5a524", 0.25));
});

test("coding lights follow Cursor and the keyboard effect comes back", async () => {
  const board = lightBoard(5);
  const app = createApp();
  app.connected = true;
  app.transport = board;
  app.geometry = [1];
  app.sessionKey = 1;
  await syncCursorLight(app, false);
  assert.equal(board.writes.length, 0);
  assert.equal(board.state[0], 5);
  await syncCursorLight(app, true);
  assert.equal(board.state[0], 21);
  assert.equal(app.baseLight[0], 5);
  const writesAfterEnter = board.writes.length;
  await syncCursorLight(app, true);
  assert.equal(board.writes.length, writesAfterEnter);
  await syncCursorLight(app, false);
  assert.equal(board.state[0], 5);
  assert.equal(board.state[1], 80);
});

test("a coding light already on comes back from the saved effect", async () => {
  const board = lightBoard(21);
  const app = createApp();
  app.connected = true;
  app.transport = board;
  app.geometry = [1];
  app.sessionKey = 1;
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const saved = [13, 100, 3, 0, 0, 0, 0, 219, 255, 4, 100, 0, 0, 0, 0, 128, 0];
  await writeFile(path.join(dir, "lighting-before.json"), JSON.stringify({ handle: 1, state: saved }));
  app.dataDir = dir;
  await syncCursorLight(app, false);
  assert.equal(board.state[0], 13);
  assert.equal(board.state[1], 100);
  assert.equal(JSON.parse(await readFile(path.join(dir, "lighting-before.json"), "utf8")).state[0], 13);
  board.state[0] = 21;
  await syncCursorLight(app, true);
  assert.equal(board.state[0], 21);
  assert.equal(app.baseLight[0], 13);
  await syncCursorLight(app, false);
  assert.equal(board.state[0], 13);
});

test("agent slots stay dim until a file edit and a fourth conversation waits", async () => {
  const board = lightBoard(5);
  const app = createApp();
  app.connected = true;
  app.transport = board;
  app.geometry = [1];
  app.sessionKey = 1;
  app.readPad = () => ({ mode: "agent", modelId: "grok-4.7", effort: "low", fast: false });
  await syncCursorLight(app, true);
  applyLiveCursor(app, { conversationId: "a", phase: "status", tone: "working", label: "开始工作" });
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 50), scaled("#2f6bff", 0.25));
  assert.equal(ledColor(board, 83), scaled("#ffffff", 0.25));
  assert.match(app.agentSlots[0].label, /开始工作/);
  applyLiveCursor(app, { conversationId: "a", phase: "editing", tone: "working", label: "正在改文件" });
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 50), "#2f6bff");
  assert.equal(ledColor(board, 83), "#ffffff");
  applyLiveCursor(app, { conversationId: "b", phase: "status", tone: "done", label: "已回答" });
  applyLiveCursor(app, { conversationId: "c", phase: "error", tone: "error", label: "出错" });
  applyLiveCursor(app, { conversationId: "d", phase: "status", tone: "working", label: "没位子" });
  await syncCursorLight(app, true);
  assert.equal(app.agentSlots.filter(Boolean).length, 3);
  assert.equal(app.agentSlots.some((slot) => slot?.id === "d"), false);
  assert.equal(ledColor(board, 51), scaled("#21c45a", 0.25));
  assert.equal(ledColor(board, 52), scaled("#e5484d", 0.25));
  applyLiveCursor(app, { conversationId: "a", phase: "clear" });
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 50), "#000000");
  assert.equal(ledColor(board, 83), scaled("#ffffff", 0.25));
  applyLiveCursor(app, { conversationId: "d", phase: "status", tone: "working", label: "补上" });
  assert.equal(app.agentSlots[0].id, "d");
});

test("a file-edit hook tells the local server which conversation is editing", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const running = await start({ dir, stopLegacy: false, connect: false });
  try {
    const hook = path.resolve(import.meta.dirname, "../hooks/notify-cursor.mjs");
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, [hook, "afterFileEdit"], {
        env: { ...process.env, VIBECOMPOSER_DATA: dir },
      });
      let stderr = "";
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      child.stdin.end(JSON.stringify({ conversation_id: "hook-1" }));
      child.on("close", (status) => resolve({ status, stderr }));
    });
    assert.equal(result.status, 0, result.stderr);
    const state = await dispatch(running.app, "/api/state");
    assert.equal(state.body.agents[0], "7 正在改文件");
  } finally {
    await running.close();
  }
});

test("the window names the mode in full color", () => {
  const app = createApp();
  app.pad = { mode: "agent", modelId: "grok-4.7", effort: "high", fast: false };
  const state = view(app);
  const one = state.keys.find((key) => key.name === "1");
  const two = state.keys.find((key) => key.name === "2");
  const three = state.keys.find((key) => key.name === "3");
  const six = state.keys.find((key) => key.name === "6");
  assert.equal(one.light, "#ffffff");
  assert.equal(one.mark, "Agent");
  assert.equal(two.light, "#c4a35a");
  assert.equal(two.mark, "Grok");
  assert.equal(state.summary, "Agent · grok-4.7 · 高 · Fast 关");
  assert.equal(three.light, "#f5a524");
  assert.equal(three.mark, "高");
  assert.equal(six.light, "#e5484d");
  assert.equal(six.mark, "Fast 关");
  assert.equal(state.keys.find((key) => key.name === "home").mark, "Yes");
  assert.equal(state.keys.find((key) => key.name === "4").mark, null);
});

test("key 1 steps one mode and a later database mode replaces that step", async () => {
  const board = lightBoard(5);
  const app = createApp();
  app.connected = true;
  app.transport = board;
  app.geometry = [1];
  app.sessionKey = 1;
  const pad = { mode: "agent", modelId: "grok-4.7", effort: "low", fast: false };
  app.readPad = () => pad;
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#ffffff", 0.25));
  let wasDown = false;
  let steps = 0;
  for (const down of [true, true, true]) {
    if (chordPress(wasDown, down, "Cursor")) {
      steps += 1;
      await handleForeground(app, "shift-tab");
    }
    wasDown = down;
  }
  assert.equal(steps, 1);
  assert.equal(chordPress(true, true, "Cursor"), false);
  assert.equal(chordPress(false, true, "explorer"), false);
  assert.equal(ledColor(board, 83), scaled("#f5a524", 0.25));
  const held = board.ledWrites.length;
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#f5a524", 0.25));
  assert.equal(board.ledWrites.length, held);
  app.readPad = () => { throw new Error("busy"); };
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#f5a524", 0.25));
  app.readPad = () => pad;
  pad.mode = "chat";
  await syncCursorLight(app, true);
  assert.equal(ledColor(board, 83), scaled("#21c45a", 0.25));
  assert.equal(app.pushedMode, null);
  assert.equal(stepMode("spec"), null);
});

test("shortcut names and a saved Code layer stay off the number layer", async () => {
  assert.equal(describeChord(encodeChord({ ctrl: true, shift: true, alt: false, key: "/" })), "Ctrl+Shift+/");
  assert.equal(describeChord(0x29), "Esc");
  assert.equal(describeChord(0x1111), "自定义");
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  const banks = upperLayers(latching(), 0x5204);
  const transport = memory(banks);
  const app = createApp();
  await connectApp(app, transport, device, dir);
  await loadProfile(app);
  assert.equal(app.shortcuts.keys["7"], 1);
  assert.equal(app.shortcuts.knob.press, 1);
  const numberLayer = transport.b2[4][37];
  const numberPress = transport.b2[4][13];
  await saveShortcut(app, { name: "7", ctrl: false, shift: false, alt: false, key: "Esc" });
  await saveShortcut(app, { name: "knob-left", ctrl: true, shift: false, alt: false, key: "/" });
  await saveShortcut(app, { name: "knob-press", ctrl: false, shift: false, alt: false, key: "Delete" });
  assert.equal(transport.b2[6][37], 0x29);
  assert.equal(transport.b2[6][108], 0x0138);
  assert.equal(transport.b2[6][13], 0x4c);
  assert.equal(transport.b2[4][37], numberLayer);
  assert.equal(transport.b2[4][13], numberPress);
  assert.equal(transport.b2[6][105], 1);
  transport.b2[6][37] = 1;
  await applyProfile(app);
  assert.equal(transport.b2[6][37], 0x29);
  const saved = JSON.parse(await readFile(path.join(dir, "profile.json"), "utf8"));
  assert.equal(saved.keys["7"], 0x29);
  assert.equal(describeChord(saved.knob.left), "Ctrl+/");
  dropKeyboard(app);
  assert.equal(app.connected, false);
  assert.equal(app.error, "键盘已断开。");
});

test("saved pad roles move mode to 1 and model to 2", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vibe-"));
  await writeFile(path.join(dir, "profile.json"), `${JSON.stringify({ keys: { 1: 0x0138, 2: 0x022b, 3: 0x0338 }, knob: { left: 1, right: 1, press: 1 } })}\n`);
  const app = createApp();
  app.dataDir = dir;
  await loadProfile(app);
  assert.equal(app.shortcuts.keys["1"], 0x022b);
  assert.equal(app.shortcuts.keys["2"], 0x0138);
  assert.equal(app.shortcuts.keys["3"], 0x0338);
});

test("ccon probe no longer rewrites the Air100 probe file", () => {
  const probePath = path.resolve(import.meta.dirname, "../../../hardware/air100-probe.json");
  const before = spawnSync(process.execPath, ["-e", `console.log(require('fs').readFileSync(${JSON.stringify(probePath)},'utf8'))`], { encoding: "utf8" }).stdout;
  const result = spawnSync(process.execPath, ["src/cli.mjs", "probe"], { cwd: path.resolve(import.meta.dirname, "../../ccon"), encoding: "utf8" });
  assert.equal(result.status, 1);
  const after = spawnSync(process.execPath, ["-e", `console.log(require('fs').readFileSync(${JSON.stringify(probePath)},'utf8'))`], { encoding: "utf8" }).stdout;
  assert.equal(after, before);
  assert.equal(remainingTargets({ home: 1, 7: 2 }).find((item) => item.name === "7").value, 0x010e);
});

function scaled(hex, ratio) {
  const value = Number.parseInt(hex.slice(1), 16);
  const parts = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((part) => Math.round(part * ratio));
  return `#${parts.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

function latching() {
  const active = Array.from({ length: 110 }, (_, index) => 0x2000 + index);
  const at = { num: 20, home: 21, end: 22, pgup: 23, pgdn: 24, del: 25, slash: 26, star: 27, minus: 28, plus: 29, enter: 30, 1: 31, 2: 32, 3: 33, 4: 34, 5: 35, 6: 36, 7: 37, 8: 38, 9: 39, 0: 40 };
  const usage = { num: 0x53, home: 0x4a, end: 0x4d, pgup: 0x4b, pgdn: 0x4e, del: 0x4c, slash: 0x54, star: 0x55, minus: 0x56, plus: 0x57, enter: 0x58, 1: 0x59, 2: 0x5a, 3: 0x5b, 4: 0x5c, 5: 0x5d, 6: 0x5e, 7: 0x5f, 8: 0x60, 9: 0x61, 0: 0x62 };
  for (const [name, index] of Object.entries(at)) active[index] = usage[name];
  const fn = active.slice();
  fn[20] = 0x7e07;
  const same = active.slice();
  return { b1: { 0: same, 1: same, 4: active.slice(), 5: fn.slice() }, b2: { 0: same, 1: same.slice(), 4: active, 5: fn } };
}

function upperLayers(banks, numCode) {
  const blank = Array.from({ length: 110 }, () => 1);
  blank[20] = numCode;
  banks.b2[6] = blank.slice();
  banks.b2[7] = blank.slice();
  banks.b1[6] = blank.slice();
  banks.b1[7] = blank.slice();
  return banks;
}

function lightBoard(effect) {
  const state = [effect, 80, 2, 0, 0, 0, 0, 1, 2, 3, 40, 0, 0, 0, 0, 0, 0];
  const rgb = Array.from({ length: 99 * 3 }, () => 0);
  const board = {
    state,
    rgb,
    writes: [],
    ledWrites: [],
    async request(command, length, address, key, payload = []) {
      if (command === 0xd5) return state.slice();
      if (command === 0xd6) {
        board.writes.push(payload.slice());
        for (let i = 0; i < payload.length && i < state.length; i += 1) state[i] = payload[i];
        return payload.slice();
      }
      if (command === 0xd8) {
        board.ledWrites.push(payload.slice());
        for (let i = 0; i + 3 < payload.length; i += 4) {
          const index = payload[i];
          rgb[index * 3] = payload[i + 1];
          rgb[index * 3 + 1] = payload[i + 2];
          rgb[index * 3 + 2] = payload[i + 3];
        }
        return payload.slice();
      }
      if (command === 0xd2) return rgb.slice(address, address + length);
      return [];
    },
  };
  return board;
}

function ledColor(board, index) {
  const hex = [board.rgb[index * 3], board.rgb[index * 3 + 1], board.rgb[index * 3 + 2]]
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("");
  return `#${hex}`;
}

function memory(banks) {
  const b2 = structuredClone(banks.b2);
  const transport = {
    b2,
    async identify() {
      return { key: 7, firmware: "1.0.6.6" };
    },
    async request(command, length, address, key, payload = []) {
      if (command === 0xa0) return [1, 8, 4, 6, 18, 130, 207, 207];
      if (command === 0xd1) return [12];
      const layer = Math.floor(address / 220);
      const offset = address % 220;
      const source = command === 0xb2 && transport.presentLayer6 && layer === 4 ? 6 : layer;
      const bank = command === 0xb1 ? banks.b1 : b2;
      if (command === 0xb3) {
        bank[layer][offset / 2] = (payload[0] << 8) | payload[1];
        return payload.slice();
      }
      const words = bank[source];
      const out = [];
      for (let i = 0; i < length; i += 2) {
        const word = words[(offset + i) / 2];
        out.push((word >> 8) & 255, word & 255);
      }
      return out;
    },
  };
  return transport;
}

async function appConfirm(app) {
  const { confirmLayer } = await import("../src/app.mjs");
  await confirmLayer(app, "entered");
  await confirmLayer(app, "returned");
}

async function appAssign(app) {
  const { assignKey } = await import("../src/app.mjs");
  return assignKey(app, "home", 0x53);
}
