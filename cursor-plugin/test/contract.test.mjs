import assert from "node:assert/strict";
import test from "node:test";
import { applyEvent, assertSafeReply, chipFromLabel, keepChip, normalizeChip, replyFor, stepMode, titleFromPrompt } from "../shared/contract.mjs";

test("提交变成思考，工具开始才干活，stop 才收尾", () => {
  let sessions = applyEvent([], {
    hook_event_name: "beforeSubmitPrompt",
    conversation_id: "c1",
    model: "composer-2",
    composer_mode: "chat",
    prompt: "  给键面加标题\n第二行不要",
  });
  assert.equal(sessions[0].status, "thinking");
  assert.equal(sessions[0].title, "给键面加标题");
  assert.equal(sessions[0].model, "composer-2");
  assert.equal(sessions[0].mode, "ask");
  sessions = applyEvent(sessions, {
    hook_event_name: "preToolUse",
    conversation_id: "c1",
    workspace_roots: ["d:\\project\\260809_Ccon"],
  });
  assert.equal(sessions[0].status, "working");
  assert.equal(sessions[0].folder, "260809_Ccon");
  sessions = applyEvent(sessions, { hook_event_name: "afterAgentThought", conversation_id: "c1", duration_ms: 4000 });
  assert.equal(sessions[0].status, "thinking");
  assert.equal(sessions[0].thought, "4s");
  sessions = applyEvent(sessions, { hook_event_name: "preToolUse", conversation_id: "c1" });
  assert.equal(sessions[0].status, "working");
  assert.equal(sessions[0].thought, "");
  sessions = applyEvent(sessions, { hook_event_name: "postToolUse", conversation_id: "c1" });
  assert.equal(sessions[0].status, "thinking");
  sessions = applyEvent(sessions, { hook_event_name: "afterAgentResponse", conversation_id: "c1" });
  assert.equal(sessions[0].status, "thinking");
  sessions = applyEvent(sessions, { hook_event_name: "stop", conversation_id: "c1", status: "completed" });
  assert.equal(sessions[0].status, "complete");
  sessions = applyEvent(sessions, { hook_event_name: "sessionEnd", session_id: "c1" });
  assert.equal(sessions[0].status, "idle");
});

test("只保留最近五个", () => {
  let sessions = [];
  for (let index = 0; index < 6; index += 1) {
    sessions = applyEvent(sessions, {
      hook_event_name: "sessionStart",
      session_id: `s${index}`,
    });
  }
  assert.equal(sessions.length, 5);
  assert.equal(sessions[0].id, "s5");
  assert.equal(sessions.some((session) => session.id === "s0"), false);
});

test("标题取第一行并截断", () => {
  assert.equal(titleFromPrompt("\n  hello   world \nmore"), "hello world");
  assert.equal(titleFromPrompt("a".repeat(50)).length, 40);
});

test("思考途中工具失败不改灯，停止按结果收尾", () => {
  let sessions = applyEvent([], {
    hook_event_name: "beforeSubmitPrompt",
    conversation_id: "c1",
    prompt: "跑一个工具",
  });
  assert.equal(sessions[0].status, "thinking");
  sessions = applyEvent(sessions, { hook_event_name: "postToolUseFailure", conversation_id: "c1" });
  assert.equal(sessions[0].status, "thinking");
  sessions = applyEvent(sessions, { hook_event_name: "preToolUse", conversation_id: "c1" });
  assert.equal(sessions[0].status, "working");
  sessions = applyEvent(sessions, { hook_event_name: "postToolUse", conversation_id: "c1" });
  assert.equal(sessions[0].status, "thinking");
  sessions = applyEvent(sessions, { hook_event_name: "postToolUseFailure", conversation_id: "c1" });
  assert.equal(sessions[0].status, "thinking");
  sessions = applyEvent(sessions, { hook_event_name: "stop", conversation_id: "c1", status: "error" });
  assert.equal(sessions[0].status, "error");
  sessions = applyEvent(sessions, { hook_event_name: "stop", conversation_id: "c1", status: "aborted" });
  assert.equal(sessions[0].status, "idle");
  sessions = applyEvent(sessions, { hook_event_name: "stop", conversation_id: "c1", status: "completed" });
  assert.equal(sessions[0].status, "complete");
});

test("空回答不抹掉已有的模式", () => {
  assert.equal(keepChip("ask", ""), "ask");
  assert.equal(keepChip("ask", "agent"), "agent");
  assert.equal(keepChip("", ""), "");
});

test("模式按菜单顺序切一档，没有当前档就回答空", () => {
  assert.equal(stepMode("agent"), "plan");
  assert.equal(stepMode("plan"), "debug");
  assert.equal(stepMode("debug"), "multitask");
  assert.equal(stepMode("multitask"), "ask");
  assert.equal(stepMode("ask"), "agent");
  assert.equal(stepMode("chat"), "agent");
  assert.equal(stepMode(""), "");
  assert.equal(stepMode("edit"), "");
});

test("界面上的模式文字对到档位", () => {
  assert.equal(chipFromLabel("Agent"), "agent");
  assert.equal(chipFromLabel("Ask"), "ask");
  assert.equal(chipFromLabel("Chat"), "ask");
  assert.equal(chipFromLabel("Plan"), "plan");
  assert.equal(chipFromLabel("Debug"), "debug");
  assert.equal(chipFromLabel("Multitask"), "multitask");
  assert.equal(chipFromLabel("  plan "), "plan");
  assert.equal(chipFromLabel("Stop"), "");
  assert.equal(chipFromLabel(""), "");
});

test("芯片模式保留菜单里的 Multitask", () => {
  assert.equal(normalizeChip("multitask"), "multitask");
  assert.equal(normalizeChip("agent"), "agent");
  assert.equal(normalizeChip("chat"), "ask");
  assert.equal(normalizeChip("plan"), "plan");
  assert.equal(normalizeChip("debug"), "debug");
  assert.equal(normalizeChip("edit"), "edit");
  assert.equal(normalizeChip("ask"), "ask");
  assert.equal(normalizeChip("other"), "");
  assert.equal(normalizeChip(""), "");
});

test("放行回复不含会注入对话的字段", () => {
  for (const name of ["sessionStart", "beforeSubmitPrompt", "preToolUse", "stop", "postToolUseFailure", "sessionEnd", ""]) {
    const reply = name === "" ? { continue: true } : replyFor(name);
    assertSafeReply(reply);
    assert.equal("followup_message" in reply, false);
    assert.equal("additional_context" in reply, false);
  }
  assert.deepEqual(replyFor("beforeSubmitPrompt"), { continue: true });
  assert.deepEqual(replyFor("preToolUse"), { permission: "allow" });
  assert.deepEqual(replyFor("stop"), {});
});
