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
  "no-cursor": { phrase: "Grok Build 未启动", icon: "./resources/fault-app.gif" },
  "no-plugin": { phrase: "插件没开", icon: "./resources/fault-plugin.gif" },
  "no-bridge": { phrase: "MCP 没开", icon: "./resources/fault-bridge.gif" },
  unreachable: { phrase: "端口没接上", icon: "./resources/fault-port.gif" },
};

export const LINK_TEXT = {
  ok: "已接上",
  "no-cursor": FAULTS["no-cursor"].phrase,
  "no-plugin": FAULTS["no-plugin"].phrase,
  "no-bridge": FAULTS["no-bridge"].phrase,
  unreachable: FAULTS.unreachable.phrase,
};

const STATUS_EN = {
  ok: "Connected",
  "no-cursor": "Cursor is not open",
  "no-plugin": "Plugin is not on",
  "no-bridge": "MCP is not on",
  unreachable: "Port did not answer",
};

export function statusPhrase(link, language) {
  if (String(language || "").toLowerCase().startsWith("en")) return STATUS_EN[link] || "Not connected";
  return LINK_TEXT[link] || "未连接";
}

export function installLabel(language) {
  return String(language || "").toLowerCase().startsWith("en") ? "Open install page" : "打开安装页";
}
