import { spawnSync } from "node:child_process";
import net from "node:net";
import { advanceCursorTest, applyCodeChords, applyLiveCursor, applyProfile, assignKey, confirmBack, confirmFnNum, confirmLayer, connectApp, createApp, dropKeyboard, lightApp, loadProfile, probeNum, reactApp, restoreApp, restoreStockLight, saveShortcut, sayApp, setQuestion, stepPushedMode, syncCursorLight, tryKeyLights, tryStockLight, view, writeTg6 } from "./app.mjs";
import { watchForeground } from "./foreground.mjs";
import { listAir100, openAir100 } from "./hid.mjs";
import { claimLock, clearStaleLock, closeWindow, dataDir, pidAlive, pipePath, readLock, releaseLock } from "./instance.mjs";
import { stopLegacyCcon } from "./legacy.mjs";

export function handleForeground(app, line) {
  if (line === "shift-tab") {
    app.cursorInFront = true;
    const next = stepPushedMode(app);
    if (!next || !app.connected) return Promise.resolve();
    return syncCursorLight(app, true);
  }
  if (!line) return Promise.resolve();
  app.cursorInFront = line.toLowerCase() === "cursor";
  if (!app.connected) return Promise.resolve();
  return syncCursorLight(app, app.cursorInFront);
}

export async function dispatch(app, pathname, body = {}) {
  try {
    if (pathname === "/api/state") return { status: 200, body: view(app) };
    if (pathname === "/api/keys/apply") return { status: 200, body: await assignKey(app, body.name, body.value) };
    if (pathname === "/api/shortcut") return { status: 200, body: await saveShortcut(app, body) };
    if (pathname === "/api/restore") return { status: 200, body: await restoreApp(app) };
    if (pathname === "/api/layers/confirm") return { status: 200, body: await confirmLayer(app, body.result) };
    if (pathname === "/api/question") return { status: 200, body: setQuestion(app, body.question ?? null) };
    if (pathname === "/api/react") return { status: 200, body: reactApp(app, body.mode) };
    if (pathname === "/api/say") return { status: 200, body: sayApp(app, body.text) };
    if (pathname === "/api/light") return { status: 200, body: lightApp(app, body.key, body.color) };
    if (pathname === "/api/test/probe") return { status: 200, body: await probeNum(app) };
    if (pathname === "/api/test/tg6") return { status: 200, body: await writeTg6(app) };
    if (pathname === "/api/test/entered") return { status: 200, body: await confirmFnNum(app) };
    if (pathname === "/api/test/returned") return { status: 200, body: await confirmBack(app) };
    if (pathname === "/api/test/cursor") return { status: 200, body: advanceCursorTest(app) };
    if (pathname === "/api/test/light") return { status: 200, body: await tryStockLight(app) };
    if (pathname === "/api/test/keys") return { status: 200, body: await tryKeyLights(app) };
    if (pathname === "/api/test/stock-light") return { status: 200, body: await restoreStockLight(app) };
    if (pathname === "/api/test/chords") return { status: 200, body: await applyCodeChords(app) };
    if (pathname === "/api/cursor/live") {
      applyLiveCursor(app, body);
      if (app.connected) await syncCursorLight(app, app.cursorInFront);
      return { status: 200, body: view(app) };
    }
    return { status: 404, body: { error: "NOT_FOUND" } };
  } catch (error) {
    return { status: 400, body: { error: error.code ?? "ERROR", message: error.message } };
  }
}

export function sendPipe(pipe, message, timeout = 800) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipe);
    let settled = false;
    const timer = setTimeout(() => {
      socket.destroy();
      finish(new Error("pipe"));
    }, timeout);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    socket.on("connect", () => socket.end(JSON.stringify(message)));
    socket.on("error", finish);
    socket.on("close", () => finish());
  });
}

export async function start(options = {}) {
  const dir = options.dir ?? dataDir();
  const existing = readLock(dir);
  if (!options.ignoreLock && existing && existing.pid !== process.pid) await retireExisting(dir, existing);
  if (options.stopLegacy !== false) {
    try {
      stopLegacyCcon();
    } catch {
      /* 旧进程不在时继续启动。 */
    }
  }
  const app = options.app ?? createApp();
  if (options.transport) {
    await connectApp(app, options.transport, options.device, dir);
  }
  const live = !options.transport && options.connect !== false;
  if (live) await connectLive(app, dir);
  const stopWatch = live
    ? watchForeground((line) => {
      handleForeground(app, line).catch(() => {});
    })
    : null;
  const poll = live
    ? setInterval(() => {
      const present = listAir100().length > 0;
      if (!present && app.connected) dropKeyboard(app);
      else if (present && !app.connected && !app.connecting) connectLive(app, dir).catch(() => {});
    }, 2000)
    : null;
  if (poll) poll.unref?.();
  const pipe = pipePath(dir);
  let closed = false;
  let pipeServer;
  const close = async () => {
    if (closed) return;
    closed = true;
    if (poll) clearInterval(poll);
    if (stopWatch) stopWatch();
    if (app.closeHid) app.closeHid();
    const server = pipeServer;
    pipeServer = null;
    if (server) await new Promise((resolve) => server.close(resolve));
    releaseLock(dir);
    closeWindow(dir);
  };
  pipeServer = await listenPipe(pipe, async (message) => {
    if (message?.type === "shutdown") {
      await close();
      if (options.exitOnShutdown) process.exit(0);
      return;
    }
    await dispatch(app, "/api/cursor/live", message ?? {});
  });
  const lock = claimLock(dir, { pipe });
  if (!lock.owned) {
    await close();
    throw new Error("已经有一个 VibeComposer 占着这份数据。");
  }
  return { focused: false, pipe, dir, app, close };
}

function listenPipe(pipe, onMessage) {
  const server = net.createServer((socket) => {
    const chunks = [];
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      socket.destroy();
      if (!text) return;
      try {
        onMessage(JSON.parse(text)).catch(() => {});
      } catch {
        /* 坏消息丢掉。 */
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(pipe, () => {
      server.removeAllListeners("error");
      server.on("error", () => {});
      resolve(server);
    });
  });
}

async function retireExisting(dir, existing) {
  if (pidAlive(existing.pid)) {
    if (existing.port) {
      await fetch(`http://127.0.0.1:${existing.port}/shutdown`, { method: "POST" }).catch(() => {});
    }
    if (existing.pipe) {
      await sendPipe(existing.pipe, { type: "shutdown" }).catch(() => {});
    }
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const lock = readLock(dir);
      if (!lock || lock.pid !== existing.pid || !pidAlive(existing.pid)) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  closeWindow(dir);
  if (pidAlive(existing.pid) && readLock(dir)?.pid === existing.pid) {
    stopPid(existing.pid);
    const hard = Date.now() + 1500;
    while (Date.now() < hard && pidAlive(existing.pid)) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  clearStaleLock(dir, existing.pid);
}

function stopPid(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  if (process.platform === "win32") {
    spawnSync("powershell", ["-NoProfile", "-Command", `Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    /* 进程已经不在。 */
  }
}

async function connectLive(app, dir) {
  if (app.connecting || app.connected) return;
  app.connecting = true;
  let transport;
  try {
    transport = openAir100();
    transport.onDisconnect = () => dropKeyboard(app);
    app.closeHid = () => {
      try {
        transport.close();
      } catch {
        /* 设备已经不在。 */
      }
    };
    await connectApp(app, transport, { vendorId: transport.info.vendorId, productId: transport.info.productId }, dir);
    await loadProfile(app);
    await applyProfile(app);
    if (app.cursorInFront) await syncCursorLight(app, true);
  } catch (error) {
    if (app.closeHid) {
      try {
        app.closeHid();
      } catch {
        /* 设备已经不在。 */
      }
      app.closeHid = null;
    }
    app.connected = false;
    app.transport = null;
    app.error = error.message;
  } finally {
    app.connecting = false;
  }
}

export function defaultDataDir() {
  return dataDir();
}
