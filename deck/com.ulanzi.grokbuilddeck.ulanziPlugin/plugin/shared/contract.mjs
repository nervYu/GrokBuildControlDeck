import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const contract = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "state-contract.json"), "utf8"),
);

export const HOST = contract.host;
export const MAX_SESSIONS = contract.maxSessions;
export const STATUSES = contract.statuses;

const BANNED_REPLY_KEYS = ["followup_message", "additional_context"];

export function replyFor(eventName) {
  if (eventName === "beforeSubmitPrompt") return { continue: true };
  if (eventName === "preToolUse") return { permission: "allow" };
  return {};
}

export function assertSafeReply(reply) {
  for (const key of BANNED_REPLY_KEYS) {
    if (Object.prototype.hasOwnProperty.call(reply, key)) {
      throw new Error(`回复里不能有 ${key}`);
    }
  }
  return reply;
}

export function titleFromPrompt(prompt) {
  const line = String(prompt ?? "")
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find(Boolean);
  return (line ?? "").replace(/\s+/g, " ").slice(0, 40);
}

const MODES = ["agent", "ask", "plan", "debug", "multitask", "edit"];
const MODE_CYCLE = ["agent", "plan", "debug", "multitask", "ask"];

export function stepMode(mode) {
  const name = normalizeMode(mode);
  const index = MODE_CYCLE.indexOf(name);
  if (index < 0) return "";
  return MODE_CYCLE[(index + 1) % MODE_CYCLE.length];
}

function folderName(root) {
  const text = String(root || "")
    .trim()
    .replace(/^\/([A-Za-z]:)/, "$1")
    .replace(/[\\/]+$/, "");
  const name = text.split(/[\\/]/).pop() || "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function normalizeMode(value) {
  const mode = String(value ?? "").trim().toLowerCase();
  if (mode === "chat") return "ask";
  return MODES.includes(mode) ? mode : "";
}

export function normalizeChip(value) {
  return normalizeMode(value);
}

export function chipFromLabel(label) {
  return normalizeMode(String(label ?? "").trim());
}

export function keepChip(previous, incoming) {
  return normalizeChip(incoming) || normalizeChip(previous);
}

export function applyEvent(sessions, event) {
  const name = event?.hook_event_name;
  const id = event?.conversation_id || event?.session_id;
  if (!id || !name) return sessions.slice(0, MAX_SESSIONS);
  const now = Date.now();
  const next = sessions.map((session) => ({ ...session }));
  let row = next.find((session) => session.id === id);
  if (!row) {
    row = { id: String(id), title: "", model: "", mode: "", status: "idle", updatedAt: now };
    next.unshift(row);
  }
  if (event.model) row.model = String(event.model);
  if (typeof event.title === "string" && event.title.trim()) {
    row.title = event.title.trim().replace(/\s+/g, " ").slice(0, 40);
  }
  const mode = normalizeMode(event.composer_mode);
  if (mode) row.mode = mode;
  const roots = Array.isArray(event.workspace_roots) ? event.workspace_roots : [];
  const folder = folderName(roots[0]);
  if (folder) row.folder = folder;
  row.thought = "";
  row.thoughtAt = 0;
  if (name === "beforeSubmitPrompt") {
    const title = titleFromPrompt(event.prompt);
    if (title) row.title = title;
    row.status = "thinking";
  } else if (name === "afterAgentThought") {
    row.status = "thinking";
    const duration = Number(event.duration_ms);
    if (Number.isFinite(duration) && duration > 0) {
      row.thought = `${Math.max(1, Math.round(duration / 1000))}s`;
      row.thoughtAt = now;
    }
  } else if (name === "preToolUse") {
    row.status = "working";
  } else if (name === "postToolUse") {
    row.status = "thinking";
  } else if (name === "stop") {
    if (event.status === "error") row.status = "error";
    else if (event.status === "aborted") row.status = "idle";
    else row.status = "complete";
  } else if (name === "sessionEnd") {
    row.status = "idle";
  } else if (name === "sessionStart") {
    if (!STATUSES.includes(row.status)) row.status = "idle";
  }
  if (!STATUSES.includes(row.status)) row.status = "idle";
  row.updatedAt = now;
  next.sort((a, b) => b.updatedAt - a.updatedAt);
  return next.slice(0, MAX_SESSIONS);
}
