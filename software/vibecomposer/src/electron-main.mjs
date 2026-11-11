import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dispatch, start } from "./server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let running = null;
let quitting = false;

app.whenReady().then(async () => {
  try {
    running = await start({ exitOnShutdown: true });
  } catch (error) {
    console.error(error.message);
    app.quit();
    return;
  }
  ipcMain.handle("vibe", async (_event, pathname, body) => {
    const result = await dispatch(running.app, pathname, body ?? {});
    if (result.status >= 400) {
      const error = new Error(result.body.message || result.body.error || "请求没有完成");
      error.code = result.body.error;
      throw error;
    }
    return result.body;
  });
  const win = new BrowserWindow({
    width: 1120,
    height: 820,
    title: "VibeComposer",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  await win.loadFile(path.join(here, "../ui/index.html"));
  console.log("VibeComposer 已打开");
  win.on("closed", () => finish());
});

app.on("window-all-closed", () => {});

app.on("before-quit", (event) => {
  if (!running || quitting) return;
  event.preventDefault();
  finish();
});

function finish() {
  if (quitting) return;
  quitting = true;
  const current = running;
  running = null;
  Promise.resolve(current?.close()).finally(() => app.quit());
}
