import assert from "node:assert/strict";
import test from "node:test";
import { createPlatformAdapter } from "../scripts/platform/index.mjs";
import { createDarwinAdapter, parseLsofToNetstat, parseMacWindowsOutput, parsePsOutput } from "../scripts/platform/darwin.mjs";
import { cursorDistance, cursorRoot, listenersFromNetstat } from "../shared/instance.mjs";

test("cursor-plugin 平台工厂自动按 OS 分派并实现统一接口", () => {
  const win = createPlatformAdapter("win32");
  const mac = createPlatformAdapter("darwin");
  const fallback = createPlatformAdapter("linux");
  assert.equal(win.name, "win32");
  assert.equal(mac.name, "darwin");
  assert.equal(fallback.name, "linux");
  for (const adapter of [win, mac, fallback]) {
    for (const method of ["listProcesses", "listCursorWindows", "netstat", "disposeWorker"]) {
      assert.equal(typeof adapter[method], "function");
    }
  }
});

test("cursor-plugin macOS 适配器可解析 Cursor 进程树、监听端口和窗口列表", async () => {
  const psRaw = [
    " 2001    1 /Applications/Cursor.app/Contents/MacOS/Cursor /Applications/Cursor.app/Contents/MacOS/Cursor",
    " 2042 2001 /usr/local/bin/node /Users/bob/.cursor/plugins/local/ccdeck/scripts/bridge.mjs",
    " 2088 2001 /bin/zsh -i",
    " 2099 2088 /usr/local/bin/node /Users/bob/.cursor/plugins/local/ccdeck/scripts/bridge.mjs",
  ].join("\n");
  const lsofRaw = "node 2042 bob 20u IPv4 0x1 0t0 TCP 127.0.0.1:51234 (LISTEN)\n";
  const winRaw = "mac:2001:1\t2001\t1\tapp.js - demo - Cursor\n";

  const procs = parsePsOutput(psRaw);
  assert.equal(cursorRoot(2042, procs), 2001);
  assert.equal(cursorDistance(2042, procs), 1);
  assert.equal(cursorDistance(2099, procs), Infinity);
  assert.deepEqual(listenersFromNetstat(parseLsofToNetstat(lsofRaw)), [{ port: 51234, pid: 2042 }]);
  assert.deepEqual(parseMacWindowsOutput(winRaw), [
    { hwnd: "mac:2001:1", pid: 2001, title: "app.js - demo - Cursor", foreground: true },
  ]);

  const mac = createDarwinAdapter({
    execFileFn(cmd, _args, _opts, cb) {
      if (cmd === "ps") return cb(null, psRaw);
      if (cmd === "lsof") return cb(null, lsofRaw);
      if (cmd === "osascript") return cb(null, winRaw);
      return cb(new Error("unexpected"));
    },
  });
  assert.equal((await mac.listProcesses()).length, 4);
  assert.equal((await mac.listCursorWindows()).length, 1);
  assert.equal(listenersFromNetstat(await mac.netstat())[0].port, 51234);
});
