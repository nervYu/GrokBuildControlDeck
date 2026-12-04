export const FOCUS_CHAT = "Ctrl+Y";
export const HOME_KEY = "Ctrl+[";
export const NEXT_KEY = "Ctrl+]";
export const LANE_MIN = 1;
export const LANE_MAX = 5;

export function moveKeys(from, to, terminalOpen) {
  const keys = [];
  if (terminalOpen) keys.push("Ctrl+`");
  keys.push(FOCUS_CHAT);
  if (from == null) return keys;
  const source = clampLane(from);
  const target = clampLane(to);
  const delta = target - source;
  const key = delta > 0 ? NEXT_KEY : HOME_KEY;
  for (let step = 0; step < Math.abs(delta); step += 1) keys.push(key);
  return keys;
}

export function stepLane(lane, direction) {
  if (lane == null) return null;
  const next = lane + (direction === "right" ? 1 : -1);
  if (next < LANE_MIN || next > LANE_MAX) return lane;
  return next;
}

function clampLane(lane) {
  return Math.max(LANE_MIN, Math.min(LANE_MAX, lane));
}
