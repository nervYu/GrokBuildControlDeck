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

const ENCODER_ACTIONS = new Set(["chatdial", "modeldial", "scrolldial"]);

export function isEncoderAction(actionName) {
  return ENCODER_ACTIONS.has(String(actionName || ""));
}

export function normalizeAssetPath(icon) {
  return String(icon || "").replace(/^\.\//, "");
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

export function isActiveEvent(message) {
  return message?.active !== false;
}

export function shouldStayActive(activeCount, inspectorCount = 0) {
  return Number(activeCount) > 0 || Number(inspectorCount) > 0;
}

export function buildStateItem({ uuid, key, actionid }, icon, text, gif = false) {
  const textData = text || "";
  const showtext = Boolean(textData);
  if (gif) {
    return { uuid, key, actionid, type: 4, gifpath: icon, textData, textdata: textData, showtext };
  }
  return { uuid, key, actionid, type: 2, path: icon, textData, textdata: textData, showtext };
}

export function buildFeedbackPayload(icon, text) {
  return {
    icon: { value: normalizeAssetPath(icon) },
    title: { text: String(text || "") },
  };
}

// Static PNG fault icons prevent 12+ simultaneous looping GIF decoders from freezing Ulanzi Studio
export const FAULTS = {
  "no-cursor": { phrase: "Grok Build 未启动", icon: "./resources/fault-app.png", gif: false },
  "no-plugin": { phrase: "插件没开", icon: "./resources/fault-plugin.png", gif: false },
  "no-bridge": { phrase: "MCP 没开", icon: "./resources/fault-bridge.png", gif: false },
  unreachable: { phrase: "端口没接上", icon: "./resources/fault-port.png", gif: false },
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
