import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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

export function isChineseLanguage(language) {
  return String(language || "").toLowerCase().startsWith("zh");
}

// Static PNG fault icons prevent 12+ simultaneous looping GIF decoders from freezing Ulanzi Studio
export const FAULTS = {
  "no-cursor": { phrase: "Grok Build 未启动", icon: "./resources/fault-app.png", gif: false },
  "no-plugin": { phrase: "Grok Build 侧插件未安装", icon: "./resources/fault-plugin.png", gif: false },
  "no-bridge": { phrase: "Grok Build MCP 未启动", icon: "./resources/fault-bridge.png", gif: false },
  unreachable: { phrase: "桥接端口无响应", icon: "./resources/fault-port.png", gif: false },
};

export const LINK_TEXT = {
  ok: "已连接",
  "no-cursor": FAULTS["no-cursor"].phrase,
  "no-plugin": FAULTS["no-plugin"].phrase,
  "no-bridge": FAULTS["no-bridge"].phrase,
  unreachable: FAULTS.unreachable.phrase,
};

const STATUS_EN = {
  ok: "Connected",
  "no-cursor": "Grok Build is not open",
  "no-plugin": "Grok Build plugin not installed",
  "no-bridge": "Grok Build MCP is not on",
  unreachable: "Bridge port did not answer",
};

const FAULT_KEY_ZH = {
  "no-cursor": "Grok Build 未启动",
  "no-plugin": "IDE 插件未装",
  "no-bridge": "MCP 未启动",
  unreachable: "端口无响应",
};

const FAULT_KEY_EN = {
  "no-cursor": "Grok Build off",
  "no-plugin": "No IDE plugin",
  "no-bridge": "MCP is off",
  unreachable: "Port error",
};

const UI_TEXT_ZH = {
  onlyOneWindow: "只有一个窗口",
  untitled: "未命名",
  chat: "对话",
  model: "模型",
  terminal: "终端",
  scroll: "滚动",
};

const UI_TEXT_EN = {
  onlyOneWindow: "Only one window",
  untitled: "Untitled",
  chat: "Chat",
  model: "Model",
  terminal: "Terminal",
  scroll: "Scroll",
};

export function statusPhrase(link, language) {
  if (isChineseLanguage(language)) return LINK_TEXT[link] || "未连接";
  return STATUS_EN[link] || "Not connected";
}

export function faultKeyLabel(link, language) {
  if (isChineseLanguage(language)) return FAULT_KEY_ZH[link] || LINK_TEXT[link] || "未连接";
  return FAULT_KEY_EN[link] || STATUS_EN[link] || "Not connected";
}

export function installLabel(language) {
  return isChineseLanguage(language) ? "打开安装页" : "Open install page";
}

export function uiText(key, language) {
  if (isChineseLanguage(language)) return UI_TEXT_ZH[key] || "";
  return UI_TEXT_EN[key] || "";
}

function fileMentionsCcdeck(filePath) {
  if (!existsSync(filePath)) return false;
  try {
    const content = readFileSync(filePath, "utf8");
    return /ccdeck-bridge|bridge\.mjs|"name"\s*:\s*"ccdeck"|Grok Build Deck/i.test(content);
  } catch {
    return false;
  }
}

export function detectPluginInstalled(homeDir = "") {
  const home = String(homeDir || process.env.USERPROFILE || process.env.HOME || homedir() || "").trim();
  if (!home) return false;
  const cursorDir = join(home, ".cursor");
  if (existsSync(join(cursorDir, "plugins", "local", "ccdeck", "mcp.json"))) return true;
  if (fileMentionsCcdeck(join(cursorDir, "mcp.json"))) return true;
  const localDir = join(cursorDir, "plugins", "local");
  if (!existsSync(localDir)) return false;
  try {
    for (const entry of readdirSync(localDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const base = join(localDir, entry.name);
      if (fileMentionsCcdeck(join(base, "mcp.json"))) return true;
      if (fileMentionsCcdeck(join(base, ".cursor-plugin", "plugin.json"))) return true;
    }
  } catch {
    return false;
  }
  return false;
}
