import assert from "node:assert/strict";
import test from "node:test";
import { applyKey, folderFromTitle, takeWorkspace, visibleSessions, workspaceFolder } from "../shared/snapshot.mjs";

test("一条信号就是当前这张脸", () => {
  const shown = visibleSessions(
    [
      { id: "c1", title: "给键面加标题", status: "thinking", folder: "260809_Ccon" },
      { id: "c2", title: "另一个项目", status: "working", folder: "260812_MLC" },
      { id: "c3", title: "还没标明项目", status: "complete", folder: "" },
    ],
    "260809_Ccon",
  );
  assert.deepEqual(
    shown.map((row) => row.id),
    ["c1", "c3"],
  );
  assert.equal(shown[0].status, "thinking");
  assert.deepEqual(
    visibleSessions([{ id: "c2", status: "working", folder: "260812_MLC" }], "").map((row) => row.status),
    ["working"],
  );
});

test("窗口标题对应项目名，对话只留这个项目", () => {
  assert.equal(folderFromTitle("笔记.md - 260809_Ccon - Grok Build"), "260809_Ccon");
  assert.equal(folderFromTitle("260809_Ccon - Cursor"), "260809_Ccon");
  assert.equal(workspaceFolder({ uri: { fsPath: "d:\\project\\260809_Ccon" } }), "260809_Ccon");
  const picked = takeWorkspace(
    [
      { id: "a", folder: "260809_Ccon", title: "这个窗口" },
      { id: "b", folder: "260812_MLC", title: "另一个项目" },
    ],
    "260809_Ccon",
  );
  assert.deepEqual(picked.map((row) => row.id), ["a"]);
});

test("焦点只记住这一路快照里的对话", () => {
  const accepted = applyKey(
    {
      sessions: [{ id: "live-1", title: "甲", status: "complete", updatedAt: 8 }],
      currentId: "",
      seen: {},
      panel: "chat",
    },
    { action: "focus", sessionId: "live-1" },
  );
  assert.equal(accepted.ok, true);
  assert.equal(accepted.currentId, "live-1");
  assert.equal(accepted.seen["live-1"], 8);
  const missing = applyKey(accepted, { action: "focus", sessionId: "other" });
  assert.equal(missing.ok, false);
});
