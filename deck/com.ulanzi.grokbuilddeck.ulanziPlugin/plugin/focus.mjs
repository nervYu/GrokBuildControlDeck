import { WIN32_KEYS } from "./platform/keys.mjs";

export const FOCUS_CHAT = WIN32_KEYS.focusChat;
export const HOME_KEY = WIN32_KEYS.prevLane;
export const NEXT_KEY = WIN32_KEYS.nextLane;
export const LANE_MIN = 1;
export const LANE_MAX = 5;

export function moveKeys(from, to, terminalOpen, keys = WIN32_KEYS) {
  const palette = keys || WIN32_KEYS;
  const result = [];
  if (terminalOpen) result.push(palette.terminal);
  result.push(palette.focusChat);
  if (from == null) return result;
  const source = clampLane(from);
  const target = clampLane(to);
  const delta = target - source;
  const key = delta > 0 ? palette.nextLane : palette.prevLane;
  for (let step = 0; step < Math.abs(delta); step += 1) result.push(key);
  return result;
}

export function stepLane(lane, direction) {
  if (lane == null) return null;
  const next = lane + (direction === "right" ? 1 : -1);
  if (next < LANE_MIN || next > LANE_MAX) return lane;
  return next;
}

export function resolveLane(laneMemory, sessions, currentId) {
  const rows = Array.isArray(sessions) ? sessions : [];
  const hi = Math.max(LANE_MIN, Math.min(LANE_MAX, rows.length || LANE_MAX));
  if (currentId) {
    const idx = rows.findIndex((item) => item?.id === currentId);
    if (idx >= 0) return Math.max(LANE_MIN, Math.min(hi, idx + 1));
  }
  if (laneMemory != null && Number.isFinite(Number(laneMemory))) {
    return Math.max(LANE_MIN, Math.min(hi, Number(laneMemory)));
  }
  return LANE_MIN;
}

export function stepLaneBy(currentLane, delta, maxLane = LANE_MAX) {
  const hi = Math.max(LANE_MIN, Math.min(LANE_MAX, Number(maxLane) || LANE_MAX));
  const base = currentLane == null ? LANE_MIN : Math.max(LANE_MIN, Math.min(hi, Number(currentLane) || LANE_MIN));
  const next = base + (Number(delta) || 0);
  return Math.max(LANE_MIN, Math.min(hi, next));
}

function clampLane(lane) {
  return Math.max(LANE_MIN, Math.min(LANE_MAX, lane));
}
