import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  bridgesFromScan,
  cursorDistance,
  cursorRoot,
  chooseBridge,
  hasForeignHostAncestor,
  isCcdeckBridgeCommand,
  nextCursorMiss,
  holdSessions,
  nextInstance,
  portForParent,
  readInstanceRecords,
  readPidRecord,
  rememberNames,
  selectInstance,
  switchedPid,
} from "../shared/instance.mjs";

const processes = [
  { pid: 10, ppid: 1, name: "Cursor.exe" },
  { pid: 20, ppid: 10, name: "Cursor.exe" },
  { pid: 21, ppid: 20, name: "node.exe" },
  { pid: 30, ppid: 1, name: "Cursor.exe" },
  { pid: 31, ppid: 30, name: "node.exe" },
];

test("走到最外层的 Cursor", () => {
  assert.equal(cursorRoot(21, processes), 10);
  assert.equal(cursorRoot(31, processes), 30);
});

test("壳子拉起的桥让给 Cursor 自己拉起的桥", () => {
  const tree = [
    { pid: 10, ppid: 1, name: "Cursor.exe" },
    { pid: 21, ppid: 10, name: "node.exe" },
    { pid: 40, ppid: 10, name: "powershell.exe" },
    { pid: 41, ppid: 40, name: "node.exe" },
  ];
  assert.equal(cursorDistance(21, tree), 1);
  assert.equal(cursorDistance(41, tree), Infinity);
  const now = 10_000;
  const files = [
    { cursorPid: 10, port: 14902, heartbeat: now, bridgePid: 41, owned: false },
    { cursorPid: 10, port: 8106, heartbeat: now, bridgePid: 21, owned: true },
  ];
  assert.equal(selectInstance({ foregroundPid: 21, processes: tree, files, now }).port, 8106);
});

test("过期索引不选，前台 pid 选对实例", () => {
  const now = 10_000;
  const files = [
    { cursorPid: 10, port: 4100, heartbeat: now - 100, bridgePid: 21 },
    { cursorPid: 30, port: 4200, heartbeat: now - 100, bridgePid: 31 },
    { cursorPid: 99, port: 4300, heartbeat: now - 9_000, bridgePid: 1 },
  ];
  assert.equal(selectInstance({ foregroundPid: 21, processes, files, now }).port, 4100);
  assert.equal(selectInstance({ foregroundPid: 31, processes, files, now }).port, 4200);
  assert.equal(selectInstance({ foregroundPid: 0, processes: [], files: files.slice(0, 2), now }), null);
  assert.equal(selectInstance({ foregroundPid: 0, processes: [], files: [files[0]], now }).port, 4100);
});

test("父进程索引把 hook 送到对应端口", () => {
  const now = 5_000;
  const files = [
    { cursorPid: 10, port: 4100, heartbeat: now, indexedPid: 21 },
    { cursorPid: 30, port: 4200, heartbeat: now, indexedPid: 31 },
    { cursorPid: 10, port: 4100, heartbeat: now },
  ];
  assert.equal(portForParent({ ppid: 21, files, now }).port, 4100);
  assert.equal(portForParent({ ppid: 31, files, now }).port, 4200);
  assert.equal(portForParent({ ppid: 99, cursorPid: 30, files, now }).port, 4200);
  assert.equal(portForParent({ ppid: 99, files, now }), null);
  assert.equal(portForParent({ ppid: 99, files: [files[2]], now }).port, 4100);
});

test("同一窗口换进程只认最新的名字和端口", () => {
  const now = 20_000;
  const first = { cursorPid: 10, port: 4100, heartbeat: now, name: "alpha", bridgePid: 1 };
  const second = { cursorPid: 10, port: 4200, heartbeat: now, name: "beta", bridgePid: 2 };
  const other = { cursorPid: 30, port: 4300, heartbeat: now, name: "gamma", bridgePid: 3 };
  assert.equal(chooseBridge({ cursorPid: 10, records: [first, other], now }).name, "alpha");
  assert.equal(chooseBridge({ cursorPid: 10, records: [second, other], now }).port, 4200);
  assert.equal(chooseBridge({ records: [first, other], now }), null);
  assert.equal(chooseBridge({ records: [first], now }).port, 4100);
  let cache = rememberNames(new Map(), [first]);
  cache = rememberNames(cache, [second]);
  assert.equal(cache.get(10).name, "beta");
  assert.equal(cache.get(10).port, 4200);
  const many = [];
  for (let index = 0; index < 40; index += 1) {
    many.push({ cursorPid: 1000 + index, port: 5000 + index, heartbeat: now + index, name: `n${index}` });
  }
  const capped = rememberNames(cache, many, 32);
  assert.equal(capped.size, 32);
  assert.equal(capped.has(10), false);
  assert.equal(holdSessions({ sessions: [{ id: "a" }], folder: "260809_Ccon" }, { sessions: [], folder: "" }), true);
  assert.equal(holdSessions({ sessions: [{ id: "a" }] }, { sessions: [{ id: "b" }], folder: "260809_Ccon" }), false);
  assert.equal(holdSessions({ sessions: [] }, { sessions: [], folder: "" }), false);
});

test("多个 Cursor 按顺序轮换，激活失败则不改", () => {
  const instances = [
    { cursorPid: 30, port: 2, heartbeat: 1 },
    { cursorPid: 10, port: 1, heartbeat: 1 },
  ];
  assert.equal(nextInstance(instances, 10, "next").cursorPid, 30);
  assert.equal(nextInstance(instances, 30, "next").cursorPid, 10);
  assert.equal(nextInstance(instances, 30, "prev").cursorPid, 10);
  assert.equal(switchedPid(10, nextInstance(instances, 10, "next"), true), 30);
  assert.equal(switchedPid(10, nextInstance(instances, 10, "next"), false), 10);
});

test("一次扫丢不退出，连续两次才退出", () => {
  const seen = [{ pid: 10, name: "Cursor.exe" }];
  const elsewhere = [{ pid: 99, name: "node.exe" }];
  assert.equal(nextCursorMiss(0, [], 10), 0);
  assert.equal(nextCursorMiss(1, [], 10), 0);
  assert.equal(nextCursorMiss(0, seen, 10), 0);
  const once = nextCursorMiss(0, elsewhere, 10);
  assert.equal(once, 1);
  assert.equal(once >= 2, false);
  const twice = nextCursorMiss(once, elsewhere, 10);
  assert.equal(twice >= 2, true);
});

test("扫描桥进程时严格隔离 Antigra Deck，避免跨插件互探", () => {
  assert.equal(isCcdeckBridgeCommand("node scripts/bridge.mjs"), true);
  assert.equal(isCcdeckBridgeCommand("node C:\\Users\\u\\.cursor\\plugins\\local\\ccdeck\\scripts\\bridge.mjs"), true);
  assert.equal(isCcdeckBridgeCommand("node C:\\Users\\u\\.gemini\\config\\plugins\\antigra-deck\\antigradeck\\bridge.mjs"), false);
  assert.equal(isCcdeckBridgeCommand("node D:\\antigravity-plugin\\scripts\\bridge.mjs"), false);

  const mixed = [
    { pid: 10, ppid: 1, name: "Cursor.exe", command: "" },
    { pid: 11, ppid: 10, name: "node.exe", command: "node scripts/bridge.mjs" },
    { pid: 50, ppid: 1, name: "Antigravity.exe", command: "" },
    { pid: 51, ppid: 50, name: "node.exe", command: "node scripts/bridge.mjs" },
  ];
  assert.equal(hasForeignHostAncestor(11, mixed), false);
  assert.equal(hasForeignHostAncestor(51, mixed), true);

  const found = bridgesFromScan({
    processes: mixed,
    listeners: [
      { pid: 11, port: 41001 },
      { pid: 51, port: 42002 },
    ],
    healthByPort: new Map([
      [41001, { service: "ccdeck-bridge", cursorPid: 10 }],
      [42002, { service: "ccdeck-bridge", cursorPid: 50 }],
    ]),
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].port, 41001);
});

test("readInstanceRecords 与 readPidRecord 按需精确读取，不扫全量 by-pid", () => {
  const dir = mkdtempSync(join(tmpdir(), "ccdeck-inst-"));
  try {
    mkdirSync(join(dir, "instances"), { recursive: true });
    mkdirSync(join(dir, "by-pid"), { recursive: true });
    writeFileSync(join(dir, "instances", "10.json"), JSON.stringify({ cursorPid: 10, port: 5001, heartbeat: 100 }));
    writeFileSync(join(dir, "by-pid", "99.json"), JSON.stringify({ cursorPid: 10, port: 5001, heartbeat: 100 }));
    const roots = readInstanceRecords(dir);
    assert.equal(roots.length, 1);
    assert.equal(roots[0].port, 5001);
    const hit = readPidRecord(dir, 99);
    assert.equal(hit.indexedPid, 99);
    assert.equal(hit.port, 5001);
    assert.equal(readPidRecord(dir, 12345), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
