export const RIGHT_CLUSTER = [
  "knob", "home", "end", "pgup", "pgdn",
  "num", "slash", "star", "minus",
  "7", "8", "9", "plus",
  "4", "5", "6",
  "1", "2", "3", "enter",
  "0", "del",
];

export const NAVIGATION_KEYS = ["home", "end", "pgup", "pgdn"];

export const CODE_ACTIONS = {
  slash: { action: "mode", chord: "Ctrl+." , verified: true },
  star: { action: "arm-model", chord: null, verified: false },
  minus: { action: "cancel", chord: null, verified: false },
  7: { action: "edit", chord: "Ctrl+K", verified: true },
  8: { action: "chat", chord: "Ctrl+L", verified: true },
  9: { action: "agent", chord: "Ctrl+I", verified: true },
  plus: { action: "accept-diff", chord: null, verified: false },
  4: { action: "add-to-chat", chord: "Ctrl+Shift+L", verified: true },
  5: { action: "palette", chord: "Ctrl+Shift+P", verified: true },
  6: { action: "fast", chord: "Ctrl+Alt+/", verified: true },
  1: { action: "cycle-agent-mode", chord: "Shift+Tab", verified: true },
  2: { action: "cycle-model", chord: "Ctrl+/", verified: true },
  3: { action: "cycle-thinking", chord: "Ctrl+Shift+/", verified: true },
  enter: { action: "send", chord: null, verified: false },
  0: { action: "accept-word", chord: "Ctrl+Right", verified: true },
  del: { action: "delete", chord: "Delete", verified: true },
};

export const LAYER_TOGGLE = { combo: ["Fn", "Num"], action: "toggle-layer" };

export const STATUS_COLORS = {
  idle: "#ffffff",
  thinking: "#2f6bff",
  working: "#2f6bff",
  success: "#21c45a",
  waiting: "#f5a524",
  error: "#e5484d",
};

export const DECISION_COLORS = {
  home: "#21c45a",
  end: "#e5484d",
  pgup: "#21c45a",
  pgdn: "#e5484d",
};
