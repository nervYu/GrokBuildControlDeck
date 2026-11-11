import { DECISION_COLORS, RIGHT_CLUSTER, STATUS_COLORS } from "./layout.mjs";
import { decisionOverlay } from "./decisions.mjs";

export function assertClusterKey(key) {
  if (!RIGHT_CLUSTER.includes(key) || key === "knob") {
    const error = new Error("灯效只允许打在右侧这组按键上。");
    error.code = "KEY_OUTSIDE_CLUSTER";
    throw error;
  }
}

export function statusColor(mode) {
  const color = STATUS_COLORS[mode];
  if (!color) {
    const error = new Error("未知的状态。");
    error.code = "UNKNOWN_MODE";
    throw error;
  }
  return color;
}

export function decisionLights(question) {
  const overlay = decisionOverlay(question);
  const lights = {};
  for (const key of Object.keys(overlay)) lights[key] = DECISION_COLORS[key];
  return lights;
}
