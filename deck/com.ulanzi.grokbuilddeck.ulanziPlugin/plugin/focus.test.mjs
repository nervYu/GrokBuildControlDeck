import assert from "node:assert/strict";
import test from "node:test";
import { moveKeys, stepLane } from "./focus.mjs";

test("从第 3 格回到第 1 格只按两次上移", () => {
  assert.deepEqual(moveKeys(3, 1, false), ["Ctrl+Y", "Ctrl+[", "Ctrl+["]);
});

test("已经在第 1 格时只聚焦聊天", () => {
  assert.deepEqual(moveKeys(1, 1, false), ["Ctrl+Y"]);
});

test("记忆为空时只聚焦，不退回四次上移", () => {
  assert.deepEqual(moveKeys(null, 1, false), ["Ctrl+Y"]);
});

test("终端开着时先关掉，再走差额", () => {
  assert.deepEqual(moveKeys(1, 2, true), ["Ctrl+`", "Ctrl+Y", "Ctrl+]"]);
});

test("第 1 格左转停住，第 5 格右转停住", () => {
  assert.equal(stepLane(1, "left"), 1);
  assert.equal(stepLane(5, "right"), 5);
  assert.deepEqual(moveKeys(stepLane(1, "left"), 1, false), ["Ctrl+Y"]);
});
