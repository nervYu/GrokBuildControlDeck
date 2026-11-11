import { readFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const input = readStdin();
const event = process.argv[2] || input.hook_event_name || "";
const id = input.conversation_id || input.conversationId || input.generation_id || input.generationId || "slot-1";
const notice = noticeFor(event, input);
if (!notice) process.exit(0);

const pipe = pipeName();
if (!pipe) process.exit(0);

await new Promise((resolve) => {
  const socket = net.connect(pipe);
  const timer = setTimeout(() => {
    socket.destroy();
    resolve();
  }, 800);
  const done = () => {
    clearTimeout(timer);
    resolve();
  };
  socket.on("connect", () => {
    socket.end(JSON.stringify({ conversationId: String(id), ...notice }));
  });
  socket.on("error", done);
  socket.on("close", done);
});
process.exit(0);

function readStdin() {
  try {
    const raw = readFileSync(0, "utf8");
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function pipeName() {
  try {
    const dir = process.env.VIBECOMPOSER_DATA
      ? process.env.VIBECOMPOSER_DATA
      : (process.env.APPDATA ? path.join(process.env.APPDATA, "VibeComposer") : path.join(os.homedir(), "AppData", "Roaming", "VibeComposer"));
    const lock = JSON.parse(readFileSync(path.join(dir, "instance.json"), "utf8"));
    return typeof lock.pipe === "string" ? lock.pipe : "";
  } catch {
    return "";
  }
}

function noticeFor(event, input) {
  if (event === "beforeSubmitPrompt") return { phase: "status", tone: "working", label: "开始工作" };
  if (event === "postToolUse") {
    const tool = input.tool_name || input.toolName || input.tool?.name || "工具";
    return { phase: "status", tone: "working", label: `正在用 ${tool}`.slice(0, 40) };
  }
  if (event === "afterFileEdit") return { phase: "editing", tone: "working", label: "正在改文件" };
  if (event === "afterAgentResponse") return { phase: "status", tone: "done", label: "已回答" };
  if (event === "postToolUseFailure") return { phase: "error", tone: "error", label: "出错" };
  if (event === "stop") return { phase: "clear", label: "" };
  return null;
}
