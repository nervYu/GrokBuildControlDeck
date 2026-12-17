import { createDarwinAdapter } from "./darwin.mjs";
import { keysForPlatform } from "./keys.mjs";
import { createWin32Adapter } from "./win32.mjs";

export function createFallbackAdapter(platform = process.platform) {
  return {
    name: platform || "unsupported",
    keys: keysForPlatform(platform),
    disposeWorker() {},
    async listProcesses() {
      return [];
    },
    async netstat() {
      return "";
    },
    async foregroundWindow() {
      return { pid: 0, title: "" };
    },
    async focusWorkArea() {
      return null;
    },
    async activateWindow() {
      return false;
    },
    async activateCursor() {
      return false;
    },
    async scrollWindow() {
      return false;
    },
    async listCursorWindows() {
      return null;
    },
    async cursorWindows() {
      return [];
    },
  };
}

export function createPlatformAdapter(platform = process.platform, options = {}) {
  if (platform === "win32") return createWin32Adapter(options);
  if (platform === "darwin") return createDarwinAdapter(options);
  return createFallbackAdapter(platform);
}

export const platform = createPlatformAdapter(process.platform);

export const PLATFORM_KEYS = platform.keys;
export const disposeWorker = (...args) => platform.disposeWorker(...args);
export const listProcesses = (...args) => platform.listProcesses(...args);
export const netstat = (...args) => platform.netstat(...args);
export const foregroundWindow = (...args) => platform.foregroundWindow(...args);
export const focusWorkArea = (...args) => platform.focusWorkArea(...args);
export const activateWindow = (...args) => platform.activateWindow(...args);
export const activateCursor = (...args) => platform.activateCursor(...args);
export const scrollWindow = (...args) => platform.scrollWindow(...args);
export const listCursorWindows = (...args) => platform.listCursorWindows(...args);
export const cursorWindows = (...args) => platform.cursorWindows(...args);
