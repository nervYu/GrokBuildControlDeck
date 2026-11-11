import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { assertWriteAllowed, classifyProduct } from "../src/gate.mjs";
import { planLayers } from "../src/keymap.mjs";
import { keysForQuestion } from "../src/decisions.mjs";
import { decisionLights } from "../src/lights.mjs";
import { handleMcp } from "../src/mcp.mjs";
import { observeDevice, selectProbe } from "../src/probe.mjs";
import { createSession, light, planKeymap, restoreFromBackup, say, setQuestion } from "../src/session.mjs";
import { RIGHT_CLUSTER } from "../src/layout.mjs";

const verified = {
  writeAllowed: true,
  toggleVerified: true,
  geometryVerified: true,
  modelId: "air100-v3",
  vendorId: 0x19f5,
  productId: 0x102d,
  indices: Object.fromEntries(RIGHT_CLUSTER.map((name, index) => [name, index])),
  layerToggle: { combo: ["Fn", "Num"], opcode: "verified-on-device" },
};

test("Air75 and Kick75 stay on the upstream write path", () => {
  assert.equal(classifyProduct(0x19f5, 0x1028).reason, "UPSTREAM_MODEL");
  assert.equal(classifyProduct(0x19f5, 0x1026).writeAllowed, false);
  assert.equal(classifyProduct(0x19f5, 0x1027).writeAllowed, false);
});

test("an attached but unread NuPhy does not open writes", () => {
  const probe = selectProbe([{ vendorId: 0x19f5, productId: 0x102d }]);
  assert.equal(probe.writeAllowed, false);
  assert.equal(probe.toggleVerified, false);
  assert.equal(observeDevice({ vendorId: 0x19f5, productId: 0x102d }).geometryVerified, false);
  assert.throws(() => planLayers(probe), { code: "WRITE_BLOCKED" });
});

test("Fn+Num must be verified before a layer plan exists", () => {
  const probe = { ...verified, toggleVerified: false, writeAllowed: false };
  assert.throws(() => assertWriteAllowed(probe), { code: "WRITE_BLOCKED" });
});

test("a verified probe plans both layers without using Air75 key positions", () => {
  const layers = planLayers(verified);
  assert.equal(layers.number.toggle.combo.join("+"), "Fn+Num");
  assert.equal(layers.code.toggle.combo.join("+"), "Fn+Num");
  assert.equal(layers.code.keys.home.action, "navigation");
  assert.equal(layers.code.keys.del.action, "delete");
  assert.equal(layers.code.knob.press, "confirm-armed");
  assert.equal(layers.number.knob.rotate, "scroll");
});

test("decision keys stay navigation until the matching question appears", () => {
  assert.deepEqual(keysForQuestion(null), { home: "Home", end: "End", pgup: "PgUp", pgdn: "PgDn" });
  assert.equal(keysForQuestion("yes-no").home, "Yes");
  assert.equal(keysForQuestion("yes-no").pgup, "PgUp");
  assert.equal(keysForQuestion("skip-switch").pgup, "Switch");
  assert.equal(keysForQuestion("skip-switch").pgdn, "Skip");
  assert.deepEqual(Object.keys(decisionLights("yes-no")), ["home", "end"]);
  assert.equal(decisionLights("skip-switch").pgup, "#21c45a");
  assert.equal(decisionLights("skip-switch").pgdn, "#e5484d");
});

test("MCP stores text locally and refuses lights outside the right cluster", () => {
  const session = createSession(selectProbe([{ vendorId: 0x19f5, productId: 0x102d }]));
  const said = handleMcp(session, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ccon_say", arguments: { text: "思考中" } } });
  assert.equal(said.result.displayedOnKeyboard, false);
  const blocked = handleMcp(session, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "ccon_light", arguments: { key: "f1", color: "#ffffff" } } });
  assert.equal(blocked.error.code, "KEY_OUTSIDE_CLUSTER");
  assert.equal(session.sentFrames.length, 0);
  assert.throws(() => planKeymap(session), { code: "WRITE_BLOCKED" });
});

test("questions can be planned without sending a HID frame", () => {
  const session = createSession(selectProbe([]));
  const asked = setQuestion(session, "both");
  assert.equal(asked.sent, false);
  assert.equal(asked.keys.home, "Yes");
  assert.equal(asked.keys.pgdn, "Skip");
  assert.equal(light(session, "home", "#21c45a").sent, false);
  assert.throws(() => say(session, ""), { code: "SAY_REJECTED" });
});

test("restore stays closed when readback does not match", () => {
  const backup = { layer: "number", keys: { home: "Home" } };
  const mismatch = restoreFromBackup(backup, { layer: "code" });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.writeAllowed, false);
  const match = restoreFromBackup(backup, { layer: "number", keys: { home: "Home" } });
  assert.equal(match.ok, true);
  assert.equal(match.writeAllowed, false);
});

test("vendored upstream still identifies only Air75 and Kick75", () => {
  const source = readFileSync(new URL("../../NuPhyLab-next/native/HIDBridge.swift", import.meta.url), "utf8");
  assert.match(source, /case 0x1028: return \.air75/);
  assert.match(source, /case 0x1026,0x1027: return \.kick75/);
  assert.doesNotMatch(source, /air100/);
});
