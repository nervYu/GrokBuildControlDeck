import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { nextInstance, switchedPid } from "./shared/instance.mjs";
import {
  FAULTS,
  buildStateItem,
  classifyLink,
  detectPluginInstalled,
  dialLayer,
  faultKeyLabel,
  holdLink,
  installLabel,
  isActiveEvent,
  shouldStayActive,
  statusPhrase,
  uiText,
} from "./console.mjs";
import { stepLane } from "./focus.mjs";
import { packPlugin, verifyZip } from "../scripts/pack-ulanzi.mjs";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

test("连接状态能分开没开、没装、桥没起来和端口失败", () => {
  assert.equal(classifyLink({ cursorRunning: false, selected: null, healthOk: false, pluginInstalled: true }), "no-cursor");
  assert.equal(classifyLink({ cursorRunning: false, selected: { port: 1 }, healthOk: false, pluginInstalled: true }), "no-cursor");
  assert.equal(classifyLink({ cursorRunning: true, selected: null, healthOk: false, pluginInstalled: false }), "no-plugin");
  assert.equal(classifyLink({ cursorRunning: true, selected: null, healthOk: false, pluginInstalled: true }), "no-bridge");
  assert.equal(classifyLink({ cursorRunning: true, selected: { port: 1 }, healthOk: false, pluginInstalled: true }), "unreachable");
  assert.equal(classifyLink({ cursorRunning: true, selected: { port: 1 }, healthOk: true, pluginInstalled: false }), "ok");
  assert.equal(holdLink("no-plugin", true), true);
  assert.equal(holdLink("no-bridge", true), true);
  assert.equal(holdLink("unreachable", true), true);
  assert.equal(holdLink("no-cursor", true), false);
  assert.equal(holdLink("no-bridge", false), false);
  assert.equal(statusPhrase("no-cursor", "zh_CN"), "Grok Build 未启动");
  assert.equal(statusPhrase("no-plugin", "zh_CN"), "Grok Build 侧插件未安装");
  assert.equal(statusPhrase("no-bridge", "zh_CN"), "Grok Build MCP 未启动");
  assert.equal(statusPhrase("unreachable", "zh_CN"), "桥接端口无响应");
  assert.equal(statusPhrase("ok", "zh_CN"), "已连接");
  assert.equal(statusPhrase("", "zh_CN"), "未连接");
  assert.equal(statusPhrase("no-cursor", "en"), "Grok Build is not open");
  assert.equal(statusPhrase("no-plugin", "en"), "Grok Build plugin not installed");
  assert.equal(statusPhrase("no-bridge", "en"), "Grok Build MCP is not on");
  assert.equal(statusPhrase("unreachable", "en"), "Bridge port did not answer");
  assert.equal(statusPhrase("no-cursor", "ja"), "Grok Build is not open");
  assert.equal(faultKeyLabel("no-cursor", "en"), "Grok Build off");
  assert.equal(faultKeyLabel("no-plugin", "en"), "No IDE plugin");
  assert.equal(faultKeyLabel("no-plugin", "zh_CN"), "IDE 插件未装");
  assert.equal(uiText("chat", "en"), "Chat");
  assert.equal(uiText("model", "en"), "Model");
  assert.equal(uiText("terminal", "en"), "Terminal");
  assert.equal(uiText("scroll", "en"), "Scroll");
  assert.equal(uiText("untitled", "en"), "Untitled");
  assert.equal(uiText("onlyOneWindow", "en"), "Only one window");
  assert.equal(uiText("onlyOneWindow", "zh_CN"), "只有一个窗口");
  assert.equal(installLabel("en"), "Open install page");
  assert.equal(installLabel("zh_CN"), "打开安装页");
});

test("detectPluginInstalled 兼容默认目录、改名目录与全局 mcp.json", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ccdeck-home-"));
  try {
    assert.equal(detectPluginInstalled(tmp), false);

    const altDir = join(tmp, ".cursor", "plugins", "local", "grok-build-deck");
    mkdirSync(altDir, { recursive: true });
    writeFileSync(join(altDir, "mcp.json"), JSON.stringify({ mcpServers: { "ccdeck-bridge": { command: "node" } } }));
    assert.equal(detectPluginInstalled(tmp), true);

    rmSync(altDir, { recursive: true, force: true });
    assert.equal(detectPluginInstalled(tmp), false);

    writeFileSync(join(tmp, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { "ccdeck-bridge": { args: ["scripts/bridge.mjs"] } } }));
    assert.equal(detectPluginInstalled(tmp), true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("inspector.html 与 help.html 英文模式无残留中文或 Cursor 字样", () => {
  const inspector = readFileSync(join(pluginRoot, "property-inspector", "inspector.html"), "utf8");
  const help = readFileSync(join(pluginRoot, "help.html"), "utf8");
  assert.equal(inspector.includes("Cursor is not open"), false);
  assert.ok(inspector.includes("Grok Build is not open"));
  assert.ok(inspector.includes("open.textContent = language ? local.open"));
  assert.ok(help.includes("Install and enable the companion plugin in Grok Build"));
});

test("按住旋转切窗口，普通旋转只改车道", () => {
  const instances = [
    { cursorPid: 10, port: 1, heartbeat: 1 },
    { cursorPid: 30, port: 2, heartbeat: 1 },
  ];
  assert.equal(dialLayer("chatdial", "hold-right"), "window");
  assert.equal(dialLayer("chatdial", "right"), "lane");
  const next = nextInstance(instances, 10, "next");
  assert.equal(switchedPid(10, next, true), 30);
  assert.equal(switchedPid(10, next, false), 10);
  assert.equal(stepLane(2, "right"), 3);
  assert.equal(dialLayer("scrolldial", "left"), "scroll");
});

test("故障态全部使用静态 PNG，杜绝 12 路 GIF 并发卡死 Ulanzi Studio", () => {
  for (const [key, fault] of Object.entries(FAULTS)) {
    assert.equal(fault.gif, false, `${key} 不应启用 GIF`);
    assert.ok(fault.icon.endsWith(".png"), `${key} 应使用静态 PNG: ${fault.icon}`);
  }
  const pngItem = buildStateItem({ uuid: "u", key: "0_0", actionid: "a" }, "./resources/fault-app.png", "Grok Build 未启动", false);
  assert.equal(pngItem.type, 2);
  assert.equal(pngItem.path, "./resources/fault-app.png");
  assert.equal(pngItem.showtext, true);
  const gifItem = buildStateItem({ uuid: "u", key: "0_0", actionid: "a" }, "./resources/thinking.gif", "思考", true);
  assert.equal(gifItem.type, 4);
  assert.equal(gifItem.gifpath, "./resources/thinking.gif");
});

test("切页 active=false 进入休眠，不与 Antigra Deck 争抢资源", () => {
  assert.equal(isActiveEvent({ active: true }), true);
  assert.equal(isActiveEvent({}), true);
  assert.equal(isActiveEvent({ active: false }), false);
  assert.equal(shouldStayActive(0, 0), false);
  assert.equal(shouldStayActive(1, 0), true);
  assert.equal(shouldStayActive(0, 1), true);
});

test("manifest 兼容 D200X 与 D200H，且跨平台打包产物通过结构自检", () => {
  const manifest = JSON.parse(readFileSync(join(pluginRoot, "manifest.json"), "utf8"));
  const en = JSON.parse(readFileSync(join(pluginRoot, "en.json"), "utf8"));
  const zh = JSON.parse(readFileSync(join(pluginRoot, "zh_CN.json"), "utf8"));
  assert.equal(manifest.UUID, "com.ulanzi.ulanzistudio.ccdeck");
  assert.equal(manifest.Version, "0.2.3");
  assert.equal(en.Actions.length, manifest.Actions.length);
  assert.equal(zh.Actions.length, manifest.Actions.length);
  assert.ok(manifest.Actions.some((a) => a.UUID === "com.ulanzi.ulanzistudio.ccdeck.model"));
  for (const action of manifest.Actions) {
    if (action.Controllers.includes("Keypad")) {
      assert.equal(action.Devices, undefined, `Keypad Action 不应硬编码仅限单机型: ${action.UUID}`);
    }
    if (action.Controllers.includes("Encoder")) {
      assert.equal(action.Encoder?.layout, "$UA1", `Encoder Action 必须声明 $UA1 布局: ${action.UUID}`);
      assert.equal(action.Devices, undefined, `Encoder Action 不应仅写 ["D200X"] 触发拖拽兼容缺陷: ${action.UUID}`);
    }
  }

  const tmp = mkdtempSync(join(tmpdir(), "ccdeck-pack-"));
  try {
    const allOut = join(tmp, "com.ulanzi.grokbuilddeck.ulanziPlugin.zip");
    const winOut = join(tmp, "com.ulanzi.grokbuilddeck.ulanziPlugin-win.zip");
    const macOut = join(tmp, "com.ulanzi.grokbuilddeck.ulanziPlugin-mac.zip");
    const reportAll = packPlugin(allOut, pluginRoot, { target: "all" });
    const reportWin = packPlugin(winOut, pluginRoot, { target: "win" });
    const reportMac = packPlugin(macOut, pluginRoot, { target: "mac" });
    assert.ok(reportAll.fileCount > 20);
    assert.ok(reportAll.sizeBytes < 1024 * 1024);
    assert.deepEqual(reportWin.platforms, ["windows"]);
    assert.deepEqual(reportMac.platforms, ["mac"]);
    assert.equal(verifyZip(allOut, { target: "all" }).version, manifest.Version);
    assert.equal(verifyZip(winOut, { target: "win" }).version, manifest.Version);
    assert.equal(verifyZip(macOut, { target: "mac" }).version, manifest.Version);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
