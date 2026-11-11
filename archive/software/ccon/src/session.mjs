import { assertWriteAllowed } from "./gate.mjs";
import { planLayers } from "./keymap.mjs";
import { keysForQuestion } from "./decisions.mjs";
import { assertClusterKey, decisionLights, statusColor } from "./lights.mjs";
import { verifyRestore } from "./restore.mjs";

export function createSession(probe) {
  return {
    probe,
    question: null,
    mode: "idle",
    notes: [],
    sentFrames: [],
  };
}

export function commit(session, frame) {
  assertWriteAllowed(session.probe);
  session.sentFrames.push(frame);
  return frame;
}

export function status(session) {
  return {
    online: session.probe?.geometryVerified === true,
    writeAllowed: session.probe?.writeAllowed === true && session.probe?.toggleVerified === true,
    modelId: session.probe?.modelId ?? null,
    productId: session.probe?.productId ?? null,
    question: session.question,
    mode: session.mode,
  };
}

export function react(session, mode) {
  const color = statusColor(mode);
  session.mode = mode;
  return { mode, color, sent: false };
}

export function say(session, text) {
  const message = String(text ?? "").trim();
  if (!message || message.length > 80) {
    const error = new Error("短句需要 1 到 80 个字符，并且不会写到键盘上。");
    error.code = "SAY_REJECTED";
    throw error;
  }
  session.notes.push(message);
  return { stored: true, displayedOnKeyboard: false, text: message };
}

export function light(session, key, color) {
  assertClusterKey(key);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
    const error = new Error("颜色需要是 #rrggbb。");
    error.code = "INVALID_COLOR";
    throw error;
  }
  return { key, color, sent: false, lights: decisionLights(session.question) };
}

export function setQuestion(session, question) {
  session.question = question;
  return { keys: keysForQuestion(question), lights: decisionLights(question), sent: false };
}

export function clearQuestion(session) {
  return setQuestion(session, null);
}

export function planKeymap(session) {
  return planLayers(session.probe);
}

export function restoreFromBackup(backup, readback) {
  return verifyRestore(backup, readback);
}
