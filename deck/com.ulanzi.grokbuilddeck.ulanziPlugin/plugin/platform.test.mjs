import assert from "node:assert/strict";
import test from "node:test";
import { createPlatformAdapter } from "./platform/index.mjs";
import { DARWIN_KEYS, WIN32_KEYS, keysForPlatform } from "./platform/keys.mjs";
import {
  createDarwinAdapter,
  parseLsofToNetstat,
  parseMacForegroundOutput,
  parseMacWindowId,
  parseMacWindowsOutput,
  parseMacWorkAreaOutput,
  parsePsOutput,
} from "./platform/darwin.mjs";
import { moveKeys } from "./focus.mjs";
import { cursorDistance, cursorRoot, instanceHome, listenersFromNetstat } from "./shared/instance.mjs";

test("平台工厂按 OS 自动选择适配器并暴露统一接口", () => {
  const win = createPlatformAdapter("win32");
  const mac = createPlatformAdapter("darwin");
  const fallback = createPlatformAdapter("linux");

  assert.equal(win.name, "win32");
  assert.equal(mac.name, "darwin");
  assert.equal(fallback.name, "linux");
  assert.equal(win.keys, WIN32_KEYS);
  assert.equal(mac.keys, DARWIN_KEYS);

  for (const adapter of [win, mac, fallback]) {
    for (const method of [
      "listProcesses",
      "netstat",
      "foregroundWindow",
      "focusWorkArea",
      "activateWindow",
      "activateCursor",
      "scrollWindow",
      "listCursorWindows",
      "cursorWindows",
      "disposeWorker",
    ]) {
      assert.equal(typeof adapter[method], "function", `${adapter.name} 缺少统一方法 ${method}`);
    }
  }
});

test("Windows 与 macOS 快捷键按协议 V3.1.0 自动映射", () => {
  assert.equal(keysForPlatform("win32").newchat, "Ctrl+N");
  assert.equal(keysForPlatform("win32").terminal, "Ctrl+`");
  assert.equal(keysForPlatform("win32").scrollUp, "PageUp");
  assert.equal(keysForPlatform("win32").scrollNeedsFocus, true);

  assert.equal(keysForPlatform("darwin").newchat, "⌘ N");
  assert.equal(keysForPlatform("darwin").terminal, "⌃ `");
  assert.equal(keysForPlatform("darwin").modelCycle, "⌘ ⇧ /");
  assert.equal(keysForPlatform("darwin").scrollUp, "SCROLL UP");
  assert.equal(keysForPlatform("darwin").scrollDown, "SCROLL DOWN");
  assert.equal(keysForPlatform("darwin").scrollNeedsFocus, false);

  assert.deepEqual(moveKeys(1, 3, true, DARWIN_KEYS), ["⌃ `", "⌘ Y", "⌘ ]", "⌘ ]"]);
  assert.deepEqual(moveKeys(3, 1, false, WIN32_KEYS), ["Ctrl+Y", "Ctrl+[", "Ctrl+["]);
});

test("macOS 适配器解析 ps / lsof / osascript 输出并与 shared/instance 兼容", async () => {
  const psRaw = [
    "  501     1 /Applications/Cursor.app/Contents/MacOS/Cursor /Applications/Cursor.app/Contents/MacOS/Cursor",
    "  510   501 /Applications/Cursor.app/Contents/Frameworks/Cursor Helper.app/Contents/MacOS/Cursor Helper --type=renderer",
    "  520   501 /usr/local/bin/node /Users/alice/.cursor/plugins/local/ccdeck/scripts/bridge.mjs",
    "  600   501 /bin/zsh -l",
    "  601   600 /usr/local/bin/node /Users/alice/.cursor/plugins/local/ccdeck/scripts/bridge.mjs",
  ].join("\n");
  const procs = parsePsOutput(psRaw);
  assert.equal(procs.length, 5);
  assert.equal(procs[0].name, "Cursor");
  assert.equal(cursorRoot(520, procs), 501);
  assert.equal(cursorDistance(520, procs), 1);
  // Terminal zsh-spawned bridge yields to Cursor-owned bridge
  assert.equal(cursorDistance(601, procs), Infinity);

  const lsofRaw = [
    "COMMAND   PID  USER   FD   TYPE DEVICE SIZE/OFF NODE NAME",
    "node      520 alice   21u  IPv4 0x1234      0t0  TCP 127.0.0.1:49152 (LISTEN)",
    "node      520 alice   22u  IPv4 0x5678      0t0  TCP localhost:49153 (LISTEN)",
  ].join("\n");
  const listeners = listenersFromNetstat(parseLsofToNetstat(lsofRaw));
  assert.deepEqual(listeners, [
    { port: 49152, pid: 520 },
    { port: 49153, pid: 520 },
  ]);

  assert.deepEqual(parseMacForegroundOutput("501\tapp.js - 260809_Ccon - Cursor\n"), {
    pid: 501,
    title: "app.js - 260809_Ccon - Cursor",
  });
  assert.deepEqual(parseMacWorkAreaOutput("0, 25, 1728, 1117\n"), {
    left: 0,
    top: 25,
    right: 1728,
    bottom: 1117,
  });
  assert.deepEqual(
    parseMacWindowsOutput("mac:501:1\t501\t1\tapp.js - 260809_Ccon - Cursor\nmac:501:2\t501\t0\tREADME.md - other - Cursor\n"),
    [
      { hwnd: "mac:501:1", pid: 501, title: "app.js - 260809_Ccon - Cursor", foreground: true },
      { hwnd: "mac:501:2", pid: 501, title: "README.md - other - Cursor", foreground: false },
    ],
  );
  assert.deepEqual(parseMacWindowId("mac:501:2"), { pid: 501, index: 2 });
  assert.equal(parseMacWindowId("12345"), null);

  // Mocked darwin adapter end-to-end invocation
  const calls = [];
  const adapter = createDarwinAdapter({
    execFileFn(cmd, args, _opts, cb) {
      calls.push([cmd, args[0]]);
      if (cmd === "ps") return cb(null, psRaw);
      if (cmd === "lsof") return cb(null, lsofRaw);
      if (cmd === "osascript") return cb(null, "1\n");
      return cb(new Error("unexpected"));
    },
  });
  assert.equal((await adapter.listProcesses()).length, 5);
  assert.equal(listenersFromNetstat(await adapter.netstat()).length, 2);
  assert.equal(await adapter.activateWindow("mac:501:1"), true);
  assert.equal(await adapter.activateWindow("not-a-mac-id"), false);
  assert.equal(await adapter.activateCursor(501), true);
  assert.equal(await adapter.scrollWindow({ hwnd: "mac:501:1", pid: 501, delta: 120 }), false);
  assert.ok(calls.some(([cmd]) => cmd === "ps"));
  assert.ok(calls.some(([cmd]) => cmd === "lsof"));
  assert.ok(calls.some(([cmd]) => cmd === "osascript"));
});

test("instanceHome 在 macOS 与 Windows 上各自落到稳定共享路径", () => {
  assert.equal(
    instanceHome({ HOME: "/Users/alice" }, "darwin"),
    "/Users/alice/Library/Caches/ccdeck",
  );
  assert.equal(
    instanceHome({}, "darwin", "/Users/fallback"),
    "/Users/fallback/Library/Caches/ccdeck",
  );
  assert.equal(
    instanceHome({ LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" }, "win32"),
    "C:\\Users\\alice\\AppData\\Local/ccdeck".replace(/\//g, process.platform === "win32" ? "\\" : "/"),
  );
  assert.equal(
    instanceHome({ CCDECK_INSTANCE_DIR: "/custom/dir", HOME: "/Users/alice" }, "darwin"),
    "/custom/dir",
  );
});

test("macOS 适配器在 GUI 最小 PATH 找不到 lsof 时自动回退到 /usr/sbin/lsof", async () => {
  const seen = [];
  const adapter = createDarwinAdapter({
    execFileFn(cmd, _args, _opts, cb) {
      seen.push(cmd);
      if (cmd === "lsof") return cb(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
      if (cmd === "/usr/sbin/lsof") {
        return cb(null, "COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nnode 700 alice 10u IPv4 0x1 0t0 TCP 127.0.0.1:50001 (LISTEN)\n");
      }
      return cb(new Error("unexpected"));
    },
  });
  const listeners = listenersFromNetstat(await adapter.netstat());
  assert.deepEqual(listeners, [{ port: 50001, pid: 700 }]);
  assert.deepEqual(seen, ["lsof", "/usr/sbin/lsof"]);
});
