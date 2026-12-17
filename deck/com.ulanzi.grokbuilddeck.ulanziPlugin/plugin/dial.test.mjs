import assert from "node:assert/strict";
import test from "node:test";
import {
  DialPressTracker,
  DialQueue,
  isHoldRotation,
  isLeftRotation,
  normalizeRotation,
  rotationDelta,
} from "./dial.mjs";
import { resolveLane, stepLaneBy } from "./focus.mjs";
import { buildFeedbackPayload, buildStateItem, isEncoderAction, normalizeAssetPath } from "./console.mjs";

test("normalizeRotation 规范化全角破折号并识别方向与按住态", () => {
  assert.equal(normalizeRotation("left"), "left");
  assert.equal(normalizeRotation("right"), "right");
  assert.equal(normalizeRotation("hold-left"), "hold-left");
  assert.equal(normalizeRotation("hold—right"), "hold-right");
  assert.equal(normalizeRotation("hold–left"), "hold-left");
  assert.equal(normalizeRotation("invalid"), "");

  assert.equal(isLeftRotation("left"), true);
  assert.equal(isLeftRotation("hold-left"), true);
  assert.equal(isLeftRotation("right"), false);
  assert.equal(isLeftRotation("hold-right"), false);

  assert.equal(isHoldRotation("hold-left"), true);
  assert.equal(isHoldRotation("hold-right"), true);
  assert.equal(isHoldRotation("left"), false);

  assert.equal(rotationDelta("left", 3), -1);
  assert.equal(rotationDelta("right", 3), 1);
  assert.equal(rotationDelta("hold-left", 3), -3);
  assert.equal(rotationDelta("hold-right", 3), 3);
});

test("DialPressTracker 按住旋转后松手不再误触发短按，纯点击正常触发", () => {
  let now = 1000;
  const tracker = new DialPressTracker({ staleMs: 5000, clock: () => now });

  // Pure short press
  tracker.down("ctx-chat", { action: "home" });
  now += 80;
  assert.deepEqual(tracker.up("ctx-chat"), { action: "home" });
  assert.equal(tracker.up("ctx-chat"), null);

  // Hold + rotate -> release must NOT trigger short press
  tracker.down("ctx-chat", { action: "home" });
  now += 50;
  tracker.markRotated("ctx-chat");
  now += 100;
  assert.equal(tracker.up("ctx-chat"), null);

  // Stale press (> 5s) ignored
  tracker.down("ctx-chat", { action: "home" });
  now += 6000;
  assert.equal(tracker.up("ctx-chat"), null);
});

test("DialQueue 合并同向连续刻度、遇到 barrier/反向分批、并丢弃过期事件", async () => {
  const executed = [];
  const queue = new DialQueue({ delayMs: 25, maxAgeMs: 500, coalesceLimit: 10 });

  // Three rapid right detents coalesce into delta = 3
  queue.enqueue({ key: "c1:scroll", context: "c1", delta: 1, execute: async (d) => executed.push(["r", d]) });
  queue.enqueue({ key: "c1:scroll", context: "c1", delta: 1, execute: async (d) => executed.push(["r", d]) });
  queue.enqueue({ key: "c1:scroll", context: "c1", delta: 1, execute: async (d) => executed.push(["r", d]) });
  // Opposite direction starts a separate batch
  queue.enqueue({ key: "c1:scroll", context: "c1", delta: -1, execute: async (d) => executed.push(["l", d]) });
  queue.enqueue({ key: "c1:scroll", context: "c1", delta: -1, execute: async (d) => executed.push(["l", d]) });

  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(executed, [["r", 3], ["l", -2]]);

  // Stale item dropped
  let fakeNow = 1000;
  const staleLog = [];
  const staleQueue = new DialQueue({ delayMs: 10, maxAgeMs: 100, clock: () => fakeNow });
  staleQueue.enqueue({ key: "c2:lane", context: "c2", delta: 1, execute: async (d) => staleLog.push(d) });
  fakeNow += 250;
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(staleLog, []);
});

test("chatdial 首次旋转从当前会话起步并按实际会话数裁剪", () => {
  const sessions = [{ id: "s1" }, { id: "s2" }, { id: "s3" }];
  assert.equal(resolveLane(null, sessions, "s1"), 1);
  assert.equal(resolveLane(null, sessions, "s2"), 2);
  assert.equal(resolveLane(3, sessions, ""), 3);
  assert.equal(resolveLane(5, sessions, ""), 3);

  // First right turn from lane 1 moves to lane 2 instead of stalling on lane 1
  assert.equal(stepLaneBy(resolveLane(null, sessions, "s1"), 1, sessions.length), 2);
  // Coalesced +5 clamps to actual session count 3
  assert.equal(stepLaneBy(1, 5, sessions.length), 3);
  // Left turn at lane 1 stays at 1
  assert.equal(stepLaneBy(1, -2, sessions.length), 1);
});

test("Encoder 渲染载荷符合 V3.1.0 setFeedback 与双字段 state 规范", () => {
  assert.equal(isEncoderAction("chatdial"), true);
  assert.equal(isEncoderAction("modeldial"), true);
  assert.equal(isEncoderAction("scrolldial"), true);
  assert.equal(isEncoderAction("model"), false);
  assert.equal(normalizeAssetPath("./resources/model.png"), "resources/model.png");

  assert.deepEqual(buildFeedbackPayload("./resources/model.png", "grok-4"), {
    icon: { value: "resources/model.png" },
    title: { text: "grok-4" },
  });

  const item = buildStateItem({ uuid: "u", key: "0_0", actionid: "a" }, "resources/idle.png", "对话", false);
  assert.equal(item.textdata, "对话");
  assert.equal(item.textData, "对话");
  assert.equal(item.showtext, true);
});
