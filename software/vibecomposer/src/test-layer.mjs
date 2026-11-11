export function layer6IsEmpty(code) {
  return code === 0 || code === 1;
}

export function detectEntry(activeNow, layer4, layer6) {
  if (!Array.isArray(activeNow) || !Array.isArray(layer4) || !Array.isArray(layer6)) return "unread";
  if (same(layer4, layer6)) return "indistinguishable";
  if (same(activeNow, layer6)) return "entered";
  return "still-base";
}

export function same(left, right) {
  return left.length === right.length && left.every((word, index) => word === right[index]);
}

export const CURSOR_STEPS = [
  { mode: "idle", question: null, label: "空闲" },
  { mode: "thinking", question: null, label: "思考" },
  { mode: "waiting", question: null, label: "等待" },
  { mode: "success", question: null, label: "完成" },
  { mode: "error", question: null, label: "报错" },
  { mode: "idle", question: "yes-no", label: "Yes / No" },
];
