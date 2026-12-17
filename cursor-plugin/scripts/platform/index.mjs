import { createDarwinAdapter } from "./darwin.mjs";
import { createWin32Adapter } from "./win32.mjs";

export function createFallbackAdapter(platform = process.platform) {
  return {
    name: platform || "unsupported",
    disposeWorker() {},
    async listProcesses() {
      return [];
    },
    async listCursorWindows() {
      return null;
    },
    async netstat() {
      return "";
    },
  };
}

export function createPlatformAdapter(platform = process.platform, options = {}) {
  if (platform === "win32") return createWin32Adapter(options);
  if (platform === "darwin") return createDarwinAdapter(options);
  return createFallbackAdapter(platform);
}

export const platform = createPlatformAdapter(process.platform);

export const disposeWorker = (...args) => platform.disposeWorker(...args);
export const listProcesses = (...args) => platform.listProcesses(...args);
export const listCursorWindows = (...args) => platform.listCursorWindows(...args);
export const netstat = (...args) => platform.netstat(...args);
