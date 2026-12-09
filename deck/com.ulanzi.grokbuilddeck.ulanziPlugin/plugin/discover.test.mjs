import assert from "node:assert/strict";
import test from "node:test";
import { nextInstance, switchedPid } from "./shared/instance.mjs";
import { classifyLink, dialLayer, holdLink, installLabel, statusPhrase } from "./console.mjs";
import { stepLane } from "./focus.mjs";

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
  assert.equal(statusPhrase("no-plugin", "zh_CN"), "插件没开");
  assert.equal(statusPhrase("no-bridge", "zh_CN"), "MCP 没开");
  assert.equal(statusPhrase("unreachable", "zh_CN"), "端口没接上");
  assert.equal(statusPhrase("ok", "zh_CN"), "已接上");
  assert.equal(statusPhrase("", "zh_CN"), "未连接");
  assert.equal(statusPhrase("no-cursor", "en"), "Cursor is not open");
  assert.equal(statusPhrase("no-plugin", "en"), "Plugin is not on");
  assert.equal(statusPhrase("no-bridge", "en"), "MCP is not on");
  assert.equal(statusPhrase("unreachable", "en"), "Port did not answer");
  assert.equal(installLabel("en"), "Open install page");
  assert.equal(installLabel("zh_CN"), "打开安装页");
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
