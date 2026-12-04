import { MAX_SESSIONS } from "./contract.mjs";
import { SERVICE } from "./instance.mjs";

export function folderFromTitle(title) {
  const parts = String(title || "")
    .replace(/^[●•*]\s*/, "")
    .split(" - ")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return "";
  return parts[parts.length - 2];
}

export function workspaceFolder(identifier) {
  const uri = identifier?.uri;
  const fsPath = typeof uri === "string" ? uri : uri?.fsPath || "";
  const name = String(fsPath).replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function takeWorkspace(composers, folder, max = MAX_SESSIONS) {
  if (!folder) return [];
  const wanted = String(folder).toLowerCase();
  return (composers || []).filter((row) => String(row.folder || "").toLowerCase() === wanted).slice(0, max);
}

export function viewOf({ sessions = [], currentId = "", seen = {}, panel = "chat", chipMode = "", model = "", port = 0, cursorPid = 0, windows = [], folder = "" }) {
  return {
    ok: true,
    service: SERVICE,
    sessions,
    currentId: currentId || "",
    seen,
    panel: panel === "terminal" ? "terminal" : "chat",
    chipMode: chipMode || "",
    model: model || "",
    port,
    cursorPid,
    windows,
    folder: folder || "",
  };
}

export function visibleSessions(sessions, folder, max = MAX_SESSIONS) {
  const rows = Array.isArray(sessions) ? sessions : [];
  if (!folder) return rows.slice(0, max);
  const wanted = String(folder).toLowerCase();
  return rows
    .filter((row) => {
      const name = String(row?.folder || "").toLowerCase();
      return !name || name === wanted;
    })
    .slice(0, max);
}

export function applyKey(snapshot, command) {
  const sessions = (snapshot.sessions || []).map((session) => ({ ...session }));
  const seen = { ...(snapshot.seen || {}) };
  let currentId = snapshot.currentId || "";
  let panel = snapshot.panel === "terminal" ? "terminal" : "chat";
  const action = command?.action;
  if (action === "focus") {
    const id = String(command.sessionId || "");
    const row = sessions.find((session) => session.id === id);
    if (!row) return { ok: false };
    currentId = id;
    seen[id] = row.updatedAt;
  } else if (action === "panel") {
    if (command.panel !== "chat" && command.panel !== "terminal") return { ok: false };
    panel = command.panel;
  } else if (action === "newchat") {
    panel = "chat";
  } else {
    return { ok: false };
  }
  return { ok: true, currentId, seen, panel, sessions };
}
