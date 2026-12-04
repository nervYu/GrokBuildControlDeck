import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { HOST } from "../shared/contract.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bridge = join(root, "scripts", "bridge.mjs");
const hook = join(root, "scripts", "hook.mjs");

function frame(message) {
  const json = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`;
}

function track(child) {
  let done = false;
  child.on("exit", () => {
    done = true;
  });
  return {
    stop: async () => {
      if (done) return;
      child.kill();
      await once(child, "exit");
    },
  };
}

async function startBridge(dir, cursorPid, extraEnv = {}) {
  const child = spawn(process.execPath, [bridge], {
    cwd: root,
    env: {
      ...process.env,
      CCDECK_INSTANCE_DIR: dir,
      CCDECK_CURSOR_PID: String(cursorPid),
      CCDECK_SKIP_WALK: "1",
      CCDECK_SKIP_DB: "1",
      CCDECK_SKIP_CHIP: "1",
      ...extraEnv,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  child.stdin.write(
    frame({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } },
    }),
  );
  const deadline = Date.now() + 4000;
  let port = 0;
  while (Date.now() < deadline) {
    const match = stderr.match(/ccdeck bridge [\d.]+:(\d+)/);
    if (match) {
      port = Number(match[1]);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(port, `没有听到端口: ${stderr}`);
  return { child, port, stop: track(child).stop };
}

function postHook(dir, cursorPid, event) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [hook], {
      cwd: root,
      env: { ...process.env, CCDECK_INSTANCE_DIR: dir, CCDECK_CURSOR_PID: cursorPid ? String(cursorPid) : "" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`hook exit ${code}: ${stdout}`));
    });
    child.stdin.end(JSON.stringify(event));
  });
}

async function state(port) {
  const response = await fetch(`http://${HOST}:${port}/state`);
  return response.json();
}

test("两个 Cursor 各用各的端口，焦点不会串", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ccdeck-"));
  const first = await startBridge(dir, 11, { CCDECK_INDEX_PIDS: String(process.pid) });
  const second = await startBridge(dir, 22);
  try {
    const health = await (await fetch(`http://${HOST}:${first.port}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.service, "ccdeck-bridge");
    assert.equal(health.cursorPid, 11);
    assert.notEqual(first.port, second.port);

    const prompt = "桥接验收这一句";
    const submitted = await postHook(dir, 0, {
      hook_event_name: "beforeSubmitPrompt",
      conversation_id: "live-1",
      model: "composer-2",
      prompt,
    });
    assert.equal(submitted, '{"continue":true}');
    let own = await state(first.port);
    assert.equal(own.sessions[0].title, prompt);
    assert.equal(own.sessions[0].status, "thinking");
    assert.equal((await state(second.port)).sessions.length, 0);

    const focused = await (
      await fetch(`http://${HOST}:${first.port}/key`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "focus", sessionId: "live-1" }),
      })
    ).json();
    assert.equal(focused.currentId, "live-1");
    assert.equal((await state(second.port)).currentId, "");

    const stopped = await postHook(dir, 11, { hook_event_name: "stop", conversation_id: "live-1" });
    assert.equal(stopped, "{}");
    own = await state(first.port);
    assert.equal(own.sessions[0].status, "complete");
    assert.equal((await state(second.port)).sessions.length, 0);
  } finally {
    await first.stop();
    await second.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("模式问一下就回答当前这一档，会话脸跟着这一条信号", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ccdeck-mode-"));
  const bridge = await startBridge(dir, 33, { CCDECK_INDEX_PIDS: String(process.pid) });
  try {
    const idle = await (
      await fetch(`http://${HOST}:${bridge.port}/key`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "step-mode" }),
      })
    ).json();
    assert.equal(idle.ok, true);
    assert.equal(idle.chipMode, "");

    await postHook(dir, 33, { hook_event_name: "sessionStart", conversation_id: "m1", composer_mode: "agent" });
    assert.equal((await state(bridge.port)).chipMode, "");
    await postHook(dir, 33, { hook_event_name: "beforeSubmitPrompt", conversation_id: "m1", composer_mode: "ask", prompt: "问一句" });
    assert.equal((await state(bridge.port)).chipMode, "ask");

    const remembered = await (
      await fetch(`http://${HOST}:${bridge.port}/key`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remember-mode", mode: "ask" }),
      })
    ).json();
    assert.equal(remembered.chipMode, "ask");

    const stepped = await (
      await fetch(`http://${HOST}:${bridge.port}/key`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "step-mode" }),
      })
    ).json();
    assert.equal(stepped.chipMode, "agent");

    await postHook(dir, 33, {
      hook_event_name: "beforeSubmitPrompt",
      conversation_id: "m1",
      prompt: "现在就思考",
    });
    const thinking = await state(bridge.port);
    assert.equal(thinking.sessions[0].status, "thinking");
    assert.equal(thinking.chipMode, "agent");
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("同一进程号换桥之后名字和端口都变，状态通道还在", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ccdeck-name-"));
  const first = await startBridge(dir, 77);
  const file = join(dir, "instances", "77.json");
  const before = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(before.cursorPid, 77);
  assert.equal(before.port, first.port);
  assert.equal(typeof before.name, "string");
  assert.ok(before.name);
  await first.stop();
  const second = await startBridge(dir, 77);
  try {
    const after = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(after.cursorPid, 77);
    assert.notEqual(after.name, before.name);
    assert.notEqual(after.port, before.port);
    assert.notEqual(after.bridgePid, before.bridgePid);
    const body = await state(after.port);
    assert.equal(body.ok, true);
    assert.equal(body.service, "ccdeck-bridge");
    let oldOpen = true;
    try {
      await fetch(`http://${HOST}:${before.port}/health`, { signal: AbortSignal.timeout(400) });
    } catch {
      oldOpen = false;
    }
    assert.equal(oldOpen, false);
    const pushed = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${HOST}:${after.port}/live`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("实时连接没有把快照推过来"));
      }, 2000);
      ws.addEventListener("message", (event) => {
        clearTimeout(timer);
        ws.close();
        resolve(JSON.parse(String(event.data)));
      });
      ws.addEventListener("error", () => {});
    });
    assert.equal(pushed.ok, true);
    assert.equal(pushed.service, "ccdeck-bridge");
  } finally {
    await second.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
