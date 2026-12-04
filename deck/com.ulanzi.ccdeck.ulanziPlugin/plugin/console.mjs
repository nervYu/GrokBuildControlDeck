export function classifyLink({ cursorRunning, selected, healthOk, pluginInstalled = true }) {
  if (selected && healthOk) return "ok";
  if (!cursorRunning) return "no-cursor";
  if (!pluginInstalled) return "no-plugin";
  if (!selected) return "no-bridge";
  return "unreachable";
}

export function holdLink(nextLink, socketOpen) {
  return Boolean(socketOpen) && (nextLink === "no-plugin" || nextLink === "no-bridge" || nextLink === "unreachable");
}

export function dialLayer(actionName, rotation) {
  if (actionName === "chatdial" && (rotation === "hold-left" || rotation === "hold-right")) return "window";
  if (actionName === "chatdial") return "lane";
  if (actionName === "modeldial") return "model";
  if (actionName === "scrolldial") return "scroll";
  return "";
}

export function holdDirection(rotation) {
  if (rotation === "hold-left") return "prev";
  if (rotation === "hold-right") return "next";
  return "";
}

export const FAULTS = {
  "no-cursor": { phrase: "软件没打开", lit: "./resources/fault-white.png", dim: "./resources/fault-white-dim.png" },
  "no-plugin": { phrase: "插件没装上", lit: "./resources/fault-yellow.png", dim: "./resources/fault-yellow-dim.png" },
  "no-bridge": { phrase: "桥接没起来", lit: "./resources/fault-orange.png", dim: "./resources/fault-orange-dim.png" },
  unreachable: { phrase: "端口没接上", lit: "./resources/fault-red.png", dim: "./resources/fault-red-dim.png" },
};

export const LINK_TEXT = {
  ok: "已接上",
  "no-cursor": FAULTS["no-cursor"].phrase,
  "no-plugin": FAULTS["no-plugin"].phrase,
  "no-bridge": FAULTS["no-bridge"].phrase,
  unreachable: FAULTS.unreachable.phrase,
};
