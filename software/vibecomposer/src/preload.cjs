const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vibe", {
  call(pathname, body) {
    return ipcRenderer.invoke("vibe", pathname, body ?? {});
  },
});
